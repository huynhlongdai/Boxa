package e2e

// v2.2 customer webhooks (M19) + transactional email + workspace audit (M20):
// endpoint CRUD and validation, workspace isolation, signed deliveries for
// box lifecycle events, test send, secret rotation (two signatures), retries
// with backoff, auto-disable after repeated failures (owner mailed),
// redelivery, quota.exceeded, audit filters / cursor / CSV export, retention,
// and the mail language from Accept-Language.

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"boxmes/core/internal/manager"
	"boxmes/core/internal/model"
	"boxmes/core/internal/secret"
)

type hookReq struct {
	hdr  http.Header
	body []byte
	typ  string
	data map[string]any
}

type receiver struct {
	mu     sync.Mutex
	reqs   []hookReq
	status atomic.Int32
	srv    *httptest.Server
}

func newReceiver(t *testing.T) *receiver {
	rc := &receiver{}
	rc.status.Store(200)
	rc.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		var p struct {
			Type string         `json:"type"`
			Data map[string]any `json:"data"`
		}
		json.Unmarshal(b, &p)
		rc.mu.Lock()
		rc.reqs = append(rc.reqs, hookReq{r.Header.Clone(), b, p.Type, p.Data})
		rc.mu.Unlock()
		w.WriteHeader(int(rc.status.Load()))
		w.Write([]byte("ok"))
	}))
	t.Cleanup(rc.srv.Close)
	return rc
}

func (rc *receiver) find(typ string) *hookReq {
	rc.mu.Lock()
	defer rc.mu.Unlock()
	for i := len(rc.reqs) - 1; i >= 0; i-- {
		if rc.reqs[i].typ == typ {
			r := rc.reqs[i]
			return &r
		}
	}
	return nil
}

func (rc *receiver) count(typ string) int {
	rc.mu.Lock()
	defer rc.mu.Unlock()
	n := 0
	for _, r := range rc.reqs {
		if typ == "" || r.typ == typ {
			n++
		}
	}
	return n
}

func waitLong(t *testing.T, ok func() bool, what string, d time.Duration) {
	t.Helper()
	deadline := time.Now().Add(d)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("timeout waiting for %s", what)
		}
		time.Sleep(25 * time.Millisecond)
	}
}

func TestV222Webhooks(t *testing.T) {
	mb := &mailbox{}
	e := setupWith(t, func(c *manager.Config) {
		c.VerifyResendCooldown = -1 // resends right after sign-up below
		c.Mailer = mb.send
		c.SignupMode = manager.SignupOpen
		c.DefaultPlan = model.PlanPro
		c.Webhooks = manager.WebhookConfig{AllowPrivate: true, AllowHTTP: true, Interval: 100 * time.Millisecond,
			Schedule: []time.Duration{150 * time.Millisecond, 150 * time.Millisecond}, DisableAfter: 2, Timeout: 3 * time.Second}
	}, 1)
	u := e.srv.URL
	const admin = "bx_admin_e2e"
	rc := newReceiver(t)

	st, v := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "alice@example.com", "password": "password123", "workspace": "Alice Co"})
	if st != 201 {
		t.Fatalf("alice signup %d %v", st, v)
	}
	tok, ws := v["token"].(string), v["workspace"].(map[string]any)["id"].(string)
	_, v = call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "bob@example.com", "password": "password123"})
	bob := v["token"].(string)

	// ---- catalog + validation ----
	_, v = call(t, u, "GET", "/v1/webhooks/event-types", tok, nil)
	if n := len(items(t, v)); n < 17 {
		t.Fatalf("event types %d", n)
	}
	for _, bad := range []map[string]any{
		{"url": "ftp://example.com/x", "events": []string{"box.*"}},
		{"url": rc.srv.URL, "events": []string{"box.exploded"}},
		{"url": rc.srv.URL, "events": []string{}},
		{"url": "https://user:pw@example.com/", "events": []string{"*"}},
	} {
		if st, v := call(t, u, "POST", "/v1/webhooks", tok, bad); st != 400 || errCode(v) != "INVALID" {
			t.Fatalf("bad input %v: %d %v", bad, st, v)
		}
	}

	// ---- create ----
	st, v = call(t, u, "POST", "/v1/webhooks", tok, map[string]any{"url": rc.srv.URL + "/hook", "description": "ci", "events": []string{"box.*", "quota.exceeded", "job.finished"}})
	if st != 201 || !strings.HasPrefix(v["secret"].(string), "whsec_") || v["enabled"] != true {
		t.Fatalf("create %d %v", st, v)
	}
	ep, sec := v["id"].(string), v["secret"].(string)
	_, v = call(t, u, "GET", "/v1/webhooks", tok, nil)
	if l := items(t, v); len(l) != 1 || l[0]["secret"] != nil || !strings.HasSuffix(l[0]["secret_preview"].(string), sec[len(sec)-4:]) {
		t.Fatalf("list %v", v)
	}
	// another workspace sees nothing
	if st, _ := call(t, u, "GET", "/v1/webhooks/"+ep, bob, nil); st != 404 {
		t.Fatalf("bob reads alice's webhook: %d", st)
	}
	if _, v := call(t, u, "GET", "/v1/webhooks", bob, nil); len(items(t, v)) != 0 {
		t.Fatalf("bob list %v", v)
	}

	// ---- box lifecycle → signed deliveries ----
	if st, _ := call(t, u, "POST", "/v1/auth/verify-email", "", map[string]any{"token": mb.token(t, "alice@example.com", "Confirm")}); st != 200 {
		t.Fatal("verify")
	}
	spec := map[string]any{"template": "base", "spec": map[string]any{"cpu": 1, "ram_mb": 256, "disk_gb": 5}}
	st, box := call(t, u, "POST", "/v1/boxes", tok, spec)
	if st != 201 {
		t.Fatalf("create box %d %v", st, box)
	}
	boxID := box["id"].(string)
	waitStatus(t, e.m, boxID, model.StatusRunning, 20*time.Second)
	waitLong(t, func() bool { return rc.find("box.created") != nil && rc.find("box.running") != nil }, "box.created + box.running deliveries", 10*time.Second)
	r := rc.find("box.running")
	if !manager.VerifyWebhook(sec, r.hdr.Get("X-Boxmes-Signature"), r.body, 5*time.Minute, time.Now()) {
		t.Fatalf("signature does not verify: %q", r.hdr.Get("X-Boxmes-Signature"))
	}
	if manager.VerifyWebhook("whsec_wrong", r.hdr.Get("X-Boxmes-Signature"), r.body, 5*time.Minute, time.Now()) {
		t.Fatal("wrong secret verifies")
	}
	if r.hdr.Get("X-Boxmes-Event") != "box.running" || !strings.HasPrefix(r.hdr.Get("X-Boxmes-Event-Id"), "evt_") || !strings.HasPrefix(r.hdr.Get("X-Boxmes-Delivery"), "whd_") {
		t.Fatalf("headers %v", r.hdr)
	}
	if b, _ := r.data["box"].(map[string]any); b == nil || b["id"] != boxID || r.data["box_id"] != boxID {
		t.Fatalf("payload data %v", r.data)
	}
	if rc.find("webhook.created") != nil || rc.find("member.joined") != nil {
		t.Fatal("non-catalog event delivered")
	}

	// ---- test send ----
	st, v = call(t, u, "POST", "/v1/webhooks/"+ep+"/test", tok, map[string]any{})
	if st != 200 || v["status"] != "succeeded" || v["test"] != true || len(v["attempts"].([]any)) != 1 {
		t.Fatalf("test send %d %v", st, v)
	}
	if r := rc.find("webhook.test"); r == nil || r.data["test"] != true {
		t.Fatal("test event not received")
	}
	if st, _ := call(t, u, "POST", "/v1/webhooks/"+ep+"/test", tok, map[string]any{"event": "nope"}); st != 400 {
		t.Fatalf("test unknown event %d", st)
	}

	// ---- rotation: two signatures for 24 h ----
	st, v = call(t, u, "POST", "/v1/webhooks/"+ep+"/rotate-secret", tok, nil)
	sec2, _ := v["secret"].(string)
	if st != 200 || sec2 == "" || sec2 == sec || v["previous_secret_expires_at"] == nil {
		t.Fatalf("rotate %d %v", st, v)
	}
	call(t, u, "POST", "/v1/webhooks/"+ep+"/test", tok, map[string]any{"event": "box.failed"})
	r = rc.find("box.failed")
	if r == nil || strings.Count(r.hdr.Get("X-Boxmes-Signature"), "v1=") != 2 ||
		!manager.VerifyWebhook(sec2, r.hdr.Get("X-Boxmes-Signature"), r.body, time.Minute, time.Now()) ||
		!manager.VerifyWebhook(sec, r.hdr.Get("X-Boxmes-Signature"), r.body, time.Minute, time.Now()) {
		t.Fatalf("rotated signatures %v", r)
	}

	// ---- a failing endpoint: retries, then auto-disable after 2 failed deliveries ----
	bad := newReceiver(t)
	bad.status.Store(500)
	st, v = call(t, u, "POST", "/v1/webhooks", tok, map[string]any{"url": bad.srv.URL, "events": []string{"box.sleeping", "box.running"}})
	if st != 201 {
		t.Fatalf("create bad %d %v", st, v)
	}
	ep2 := v["id"].(string)
	if st, _ := call(t, u, "POST", "/v1/boxes/"+boxID+"/sleep", tok, nil); st != 200 {
		t.Fatalf("sleep %d", st)
	}
	waitStatus(t, e.m, boxID, model.StatusSleeping, 10*time.Second)
	waitLong(t, func() bool { return bad.count("box.sleeping") == 3 }, "3 attempts of box.sleeping", 10*time.Second)
	var failed string
	waitLong(t, func() bool {
		_, v := call(t, u, "GET", "/v1/webhooks/"+ep2+"/deliveries?status=failed", tok, nil)
		if l := items(t, v); len(l) == 1 {
			failed = l[0]["id"].(string)
			return len(l[0]["attempts"].([]any)) == 3
		}
		return false
	}, "failed delivery", 10*time.Second)
	if _, v := call(t, u, "GET", "/v1/webhooks/"+ep2, tok, nil); v["consecutive_failures"] != float64(1) || v["enabled"] != true {
		t.Fatalf("after 1 failure %v", v)
	}
	if st, _ := call(t, u, "POST", "/v1/boxes/"+boxID+"/wake", tok, nil); st != 200 {
		t.Fatalf("wake %d", st)
	}
	waitLong(t, func() bool {
		_, v := call(t, u, "GET", "/v1/webhooks/"+ep2, tok, nil)
		return v["enabled"] == false && v["disabled_reason"] == "auto_disabled"
	}, "auto-disable", 15*time.Second)
	waitLong(t, func() bool {
		mb.mu.Lock()
		defer mb.mu.Unlock()
		for _, m := range mb.msgs {
			if m.to == "alice@example.com" && strings.Contains(m.subject, "Webhook endpoint disabled") && strings.Contains(m.body, bad.srv.URL) {
				return true
			}
		}
		return false
	}, "disabled mail", 5*time.Second)
	// the healthy endpoint is untouched
	if _, v := call(t, u, "GET", "/v1/webhooks/"+ep, tok, nil); v["enabled"] != true || v["last_status"] != "succeeded" {
		t.Fatalf("healthy endpoint %v", v)
	}

	// ---- manual redelivery once the receiver is fixed; re-enable ----
	bad.status.Store(204)
	st, v = call(t, u, "POST", "/v1/webhooks/deliveries/"+failed+"/redeliver", tok, nil)
	if st != 200 || v["status"] != "succeeded" || v["redelivery_of"] != failed {
		t.Fatalf("redeliver %d %v", st, v)
	}
	_, old := call(t, u, "GET", "/v1/webhooks/deliveries/"+failed, tok, nil)
	if old["event_id"] != v["event_id"] {
		t.Fatalf("redelivery changed the event id: %v vs %v", old["event_id"], v["event_id"])
	}
	if st, _ := call(t, u, "GET", "/v1/webhooks/deliveries/"+failed, bob, nil); st != 404 {
		t.Fatalf("bob reads delivery %d", st)
	}
	if st, v = call(t, u, "PATCH", "/v1/webhooks/"+ep2, tok, map[string]any{"enabled": true}); st != 200 || v["enabled"] != true || v["consecutive_failures"] != float64(0) || v["disabled_reason"] != nil {
		t.Fatalf("re-enable %d %v", st, v)
	}

	// ---- quota: max_webhooks and the quota.exceeded event ----
	two := 2
	if st, v := call(t, u, "PATCH", "/v1/admin/workspaces/"+ws, admin, map[string]any{"quota_overrides": map[string]any{"max_webhooks": two}}); st != 200 {
		t.Fatalf("override %d %v", st, v)
	}
	if st, v = call(t, u, "POST", "/v1/webhooks", tok, map[string]any{"url": rc.srv.URL, "events": []string{"*"}}); errCode(v) != model.ErrQuotaExceeded {
		t.Fatalf("3rd webhook %d %v", st, v)
	}
	waitLong(t, func() bool { r := rc.find("quota.exceeded"); return r != nil && r.data["quota"] == "max_webhooks" }, "quota.exceeded delivery", 5*time.Second)

	// ---- audit: actor, IP, target, outcome, cursor, export ----
	_, v = call(t, u, "GET", "/v1/workspaces/current/audit?types=webhook.created", tok, nil)
	l := items(t, v)
	if len(l) != 2 || l[0]["actor_kind"] != "user" || l[0]["actor_label"] != "alice@example.com" || l[0]["ip"] != "127.0.0.1" || l[0]["outcome"] != "success" {
		t.Fatalf("audit webhook.created %v", v)
	}
	if tg, _ := l[0]["target"].(map[string]any); tg == nil || tg["kind"] != "webhook" || tg["id"] != ep2 {
		t.Fatalf("audit target %v", l[0])
	}
	_, v = call(t, u, "GET", "/v1/workspaces/current/audit?type=quota.&actor_kind=user", tok, nil)
	if l := items(t, v); len(l) != 1 || l[0]["outcome"] != "failure" {
		t.Fatalf("audit quota %v", v)
	}
	_, p1 := call(t, u, "GET", "/v1/workspaces/current/audit?limit=3", tok, nil)
	cur, _ := p1["next_cursor"].(string)
	if cur == "" || len(items(t, p1)) != 3 {
		t.Fatalf("page 1 %v", p1)
	}
	_, p2 := call(t, u, "GET", "/v1/workspaces/current/audit?limit=3&before="+cur, tok, nil)
	if l2 := items(t, p2); len(l2) != 3 || l2[0]["id"] == items(t, p1)[2]["id"] || l2[0]["ts"].(string) > items(t, p1)[2]["ts"].(string) {
		t.Fatalf("page 2 %v", p2)
	}
	if st, v := call(t, u, "GET", "/v1/workspaces/current/audit?actor_kind=robot", tok, nil); st != 400 {
		t.Fatalf("bad actor_kind %d %v", st, v)
	}
	req, _ := http.NewRequest("GET", u+"/v1/workspaces/current/audit/export?format=csv&type=webhook.", nil)
	req.Header.Set("Authorization", "Bearer "+tok)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	csvBody, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/csv") ||
		!strings.HasPrefix(string(csvBody), "id,ts,actor,actor_kind,actor_label,ip,type,outcome") || !strings.Contains(string(csvBody), "webhook.created") {
		t.Fatalf("csv export %d %s", res.StatusCode, csvBody)
	}
	req, _ = http.NewRequest("GET", u+"/v1/workspaces/current/audit/export?format=json", nil)
	req.Header.Set("Authorization", "Bearer "+bob)
	res, _ = http.DefaultClient.Do(req)
	nd, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || strings.Contains(string(nd), ws) {
		t.Fatalf("bob's export leaks alice's workspace: %d", res.StatusCode)
	}
	if _, v := call(t, u, "GET", "/v1/workspaces/current/audit?type=audit.exported", tok, nil); len(items(t, v)) != 1 {
		t.Fatalf("audit.exported %v", v)
	}

	// ---- retention: the first sign-up owns ws_default (unlimited: kept forever) → 90 days by override ----
	if st, v := call(t, u, "PATCH", "/v1/admin/workspaces/"+ws, admin, map[string]any{"quota_overrides": map[string]any{"max_webhooks": two, "audit_retention_days": 90}}); st != 200 {
		t.Fatalf("retention override %d %v", st, v)
	}
	old1 := &model.Event{ID: secret.ID("evt"), TS: time.Now().AddDate(0, 0, -100), Actor: "system", Type: "box.ancient", Message: "old", WorkspaceID: ws}
	e.m.Store.AddEvent(e.ctx, old1)
	if _, v := call(t, u, "GET", "/v1/workspaces/current/audit?type=box.ancient", tok, nil); len(items(t, v)) != 1 {
		t.Fatal("old event not stored")
	}
	if err := e.m.AuditRetentionTick(e.ctx); err != nil {
		t.Fatal(err)
	}
	if _, v := call(t, u, "GET", "/v1/workspaces/current/audit?type=box.ancient", tok, nil); len(items(t, v)) != 0 {
		t.Fatal("retention kept a 100-day-old event")
	}
	if _, v := call(t, u, "GET", "/v1/workspaces/current/audit?type=webhook.", tok, nil); len(items(t, v)) == 0 {
		t.Fatal("retention removed recent events")
	}

	// ---- delete ----
	if st, _ := call(t, u, "DELETE", "/v1/webhooks/"+ep2, tok, nil); st != 204 {
		t.Fatalf("delete %d", st)
	}
	if st, _ := call(t, u, "GET", "/v1/webhooks/"+ep2, tok, nil); st != 404 {
		t.Fatalf("deleted still there %d", st)
	}

	// ---- mail language: Accept-Language at sign-up, PATCH /auth/me ----
	body := strings.NewReader(`{"email":"kenji@example.com","password":"password123"}`)
	req, _ = http.NewRequest("POST", u+"/v1/auth/signup", body)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept-Language", "ja-JP,ja;q=0.9")
	res, _ = http.DefaultClient.Do(req)
	var kv map[string]any
	json.NewDecoder(res.Body).Decode(&kv)
	res.Body.Close()
	if res.StatusCode != 201 {
		t.Fatalf("kenji signup %d %v", res.StatusCode, kv)
	}
	mb.token(t, "kenji@example.com", "メールアドレスの確認")
	if st, v := call(t, u, "PATCH", "/v1/auth/me", kv["token"].(string), map[string]any{"locale": "xx"}); st != 400 {
		t.Fatalf("bad locale %d %v", st, v)
	}
	if st, v := call(t, u, "PATCH", "/v1/auth/me", kv["token"].(string), map[string]any{"locale": "vi"}); st != 200 || v["locale"] != "vi" {
		t.Fatalf("locale vi %d %v", st, v)
	}
	if st, _ := call(t, u, "POST", "/v1/auth/verify-email/resend", kv["token"].(string), nil); st >= 300 {
		t.Fatalf("resend %d", st)
	}
	mb.token(t, "kenji@example.com", "Xác nhận email")
}
