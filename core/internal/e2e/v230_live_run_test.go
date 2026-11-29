package e2e

// v2.3 run path (spec §13.7 #1, #5, #7): GET /v1/providers/{id}/servers
// lists every account's sandboxes tagged with the account (and flags the
// untracked ones); a 429 a live T3 shim gets from the provider puts the
// box's account on cooldown so new boxes fail over; a learned limit expires
// after BOXMES_ACCOUNT_LEARNED_LIMIT_TTL; notify + first admin from env.

import (
	"context"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"boxmes/core/internal/manager"
	"boxmes/core/internal/model"
	"boxmes/core/internal/provider"
	"boxmes/core/internal/sandbox"
	"boxmes/core/internal/store"
)

// listSandbox adds List and per-key exec failures to acctSandbox.
type listSandbox struct {
	*acctSandbox
	execFail map[string]*sandbox.HTTPError
	extra    map[string][]string // key → sandboxes created outside Boxmes
}

func (f *listSandbox) Exec(ctx context.Context, c sandbox.Cred, id string, r sandbox.ExecRequest) (*sandbox.ExecResult, error) {
	f.mu.Lock()
	e := f.execFail[c.Token()]
	f.mu.Unlock()
	if e != nil {
		return nil, e
	}
	return f.acctSandbox.Exec(ctx, c, id, r)
}

func (f *listSandbox) List(ctx context.Context, c sandbox.Cred) ([]sandbox.Sandbox, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	tok := c.Token()
	if !f.valid[tok] {
		return nil, &sandbox.HTTPError{Status: 401, Body: "bad key"}
	}
	var out []sandbox.Sandbox
	for id, owner := range f.owner {
		if owner == tok && f.running[id] {
			out = append(out, sandbox.Sandbox{ID: id, State: sandbox.StateRunning, Template: "base"})
		}
	}
	for _, id := range f.extra[tok] {
		out = append(out, sandbox.Sandbox{ID: id, State: sandbox.StateRunning, Template: "base"})
	}
	return out, nil
}

func TestV230LiveRunPath(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("bash required")
	}
	t.Setenv("BOXMES_ACCOUNT_LEARNED_LIMIT_TTL", "1s")
	dir := t.TempDir()
	fake := &listSandbox{acctSandbox: newAcctSandbox(dir), execFail: map[string]*sandbox.HTTPError{}, extra: map[string][]string{"tokB": {"stray-1"}}}
	reg := provider.NewRegistry(&provider.Local{})
	reg.Add(sandbox.AsProvider(fake))
	e := setupReg(t, reg, func(c *manager.Config) {
		c.AutoSandbox = true
		c.ProviderChain = []string{"fsb"}
		c.HealthInterval = time.Hour
		c.SandboxEmptyAfter = 200 * time.Millisecond
		c.SandboxMode = "shim"
	}, 0)
	u, adm, ctx := e.srv.URL, "bx_admin_e2e", e.ctx
	ag, _ := e.agentClient("v230", 0)
	do := func(method, path string, body any, want int) map[string]any {
		t.Helper()
		st, v := call(t, u, method, path, adm, body)
		if st != want {
			t.Fatalf("%s %s: %d (want %d) %v", method, path, st, want, v)
		}
		return v
	}
	up := func(slug string) *model.Box {
		t.Helper()
		var b model.Box
		e.must(ag, "POST", "/boxes", map[string]any{"template": "base", "slug": slug, "lifecycle": "task",
			"requirements": map[string]any{"cpu": 1, "ram_mb": 512, "disk_gb": 5, "isolation": "sandbox"}}, &b)
		deadline := time.Now().Add(20 * time.Second)
		for {
			cur, _ := e.m.Store.GetBox(ctx, b.ID)
			if cur != nil && cur.Status == model.StatusRunning {
				return cur
			}
			if cur != nil && cur.Status == model.StatusFailed || time.Now().After(deadline) {
				t.Fatalf("box %s: %+v", slug, cur)
			}
			time.Sleep(30 * time.Millisecond)
		}
	}
	hostAcct := func(b *model.Box) string {
		h, err := e.m.Store.GetHost(ctx, b.HostID)
		if err != nil {
			t.Fatal(err)
		}
		return h.AccountID
	}

	do("PUT", "/v1/admin/providers/fsb/strategy", map[string]any{"strategy": "priority"}, 200)
	idA := do("POST", "/v1/admin/providers/fsb/accounts", map[string]any{"label": "Project A", "token": "tokA", "priority": 1, "external_id": "prj-a"}, 201)["id"].(string)
	idB := do("POST", "/v1/admin/providers/fsb/accounts", map[string]any{"label": "Project B", "token": "tokB", "priority": 2, "external_id": "prj-b"}, 201)["id"].(string)

	b1 := up("first")
	if hostAcct(b1) != idA {
		t.Fatalf("priority: first box on %s", hostAcct(b1))
	}

	// ---- #1: servers of every account, tagged ----
	sv := do("GET", "/v1/providers/fsb/servers", nil, 200)
	rows := map[string]map[string]any{}
	for _, it := range sv["items"].([]any) {
		r := it.(map[string]any)
		rows[r["ref"].(string)] = r
	}
	h1, _ := e.m.Store.GetHost(ctx, b1.HostID)
	if r := rows[h1.ProviderRef]; r == nil || r["account_id"] != idA || r["host_id"] != h1.ID || r["untracked"] == true {
		t.Fatalf("box sandbox row %v (all %v)", r, sv)
	}
	if r := rows["stray-1"]; r == nil || r["account_id"] != idB || r["untracked"] != true || r["account_label"] != "Project B" {
		t.Fatalf("second account's stray sandbox not listed / tagged: %v", sv)
	}
	if accts := sv["accounts"].([]any); len(accts) != 2 {
		t.Fatalf("per-account outcome %v", accts)
	}
	// one account failing does not hide the other
	fake.set(func() { fake.valid["tokB"] = false })
	sv = do("GET", "/v1/providers/fsb/servers", nil, 200)
	failed := 0
	for _, a := range sv["accounts"].([]any) {
		if a.(map[string]any)["error"] != nil {
			failed++
		}
	}
	if failed != 1 || len(sv["items"].([]any)) != 1 {
		t.Fatalf("partial list %v", sv)
	}
	fake.set(func() { fake.valid["tokB"] = true })

	// ---- #7: a 429 seen by the live shim cools the box's account down ----
	fake.set(func() {
		fake.execFail["tokA"] = &sandbox.HTTPError{Status: 429, Body: `{"code":429,"message":"rate limit exceeded"}`, RetryAfter: 40}
	})
	if st, _, _ := ag.Do(ctx, "POST", "/boxes/"+b1.ID+"/exec", map[string]any{"command": "echo hi"}); st < 400 {
		t.Fatalf("exec should fail while throttled: %d", st)
	}
	ga := do("GET", "/v1/admin/providers/fsb/accounts/"+idA, nil, 200)
	if ga["status"] != model.AccountRateLimited || ga["cooldown_until"] == nil {
		t.Fatalf("account A after shim 429: %v", ga)
	}
	if cu, err := time.Parse(time.RFC3339Nano, ga["cooldown_until"].(string)); err != nil || time.Until(cu) < 30*time.Second {
		t.Fatalf("cooldown should follow Retry-After 40 s: %v %v", ga["cooldown_until"], err)
	}
	if evs, _ := e.m.Store.ListEvents(ctx, store.EventFilter{Type: "provider_account.shim_throttled"}); len(evs) != 1 || evs[0].Data["account_id"] != idA {
		t.Fatalf("shim_throttled event %+v", evs)
	}
	fake.set(func() { delete(fake.execFail, "tokA") })
	b2 := up("second")
	if hostAcct(b2) != idB {
		t.Fatalf("new box should fail over to B while A cools down, got %s", hostAcct(b2))
	}
	// the throttled box itself keeps working once the provider lets it
	var res model.ExecResult
	e.must(ag, "POST", "/boxes/"+b1.ID+"/exec", map[string]any{"command": "echo back"}, &res)
	if !strings.Contains(res.StdoutTail, "back") {
		t.Fatalf("exec after throttle %v", res)
	}
	// a non-429 failure (e.g. 500) is not fed back
	fake.set(func() { fake.execFail["tokB"] = &sandbox.HTTPError{Status: 500, Body: "boom"} })
	ag.Do(ctx, "POST", "/boxes/"+b2.ID+"/exec", map[string]any{"command": "echo hi"})
	if gb := do("GET", "/v1/admin/providers/fsb/accounts/"+idB, nil, 200); gb["status"] != model.AccountActive {
		t.Fatalf("a 500 from exec must not change the account: %v", gb)
	}
	fake.set(func() { delete(fake.execFail, "tokB") })

	// ---- #5: a learned limit expires ----
	fake.set(func() { fake.cap["tokB"] = 1 }) // B already runs b2: its next create answers 429 concurrency
	do("POST", "/v1/admin/providers/fsb/accounts/"+idA+"/reset", nil, 200)
	do("POST", "/v1/admin/providers/fsb/accounts/"+idA+"/drain", nil, 200) // force the next box onto B
	st, raw, _ := ag.Do(ctx, "POST", "/boxes", map[string]any{"template": "base", "slug": "third", "lifecycle": "task",
		"requirements": map[string]any{"cpu": 1, "ram_mb": 512, "disk_gb": 5, "isolation": "sandbox"}})
	_ = raw
	_ = st
	deadline := time.Now().Add(10 * time.Second)
	var lim map[string]any
	for time.Now().Before(deadline) {
		gb := do("GET", "/v1/admin/providers/fsb/accounts/"+idB, nil, 200)
		if l, ok := gb["limits"].(map[string]any)["concurrent_sandboxes"].(map[string]any); ok && l["source"] == "learned" {
			lim = l
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if lim == nil || lim["expires_at"] == nil {
		t.Fatalf("learned limit with expiry expected, got %v", lim)
	}
	time.Sleep(1100 * time.Millisecond)
	if err := e.m.AccountsTickNow(ctx); err != nil {
		t.Fatal(err)
	}
	gb := do("GET", "/v1/admin/providers/fsb/accounts/"+idB, nil, 200)
	if l, ok := gb["limits"].(map[string]any)["concurrent_sandboxes"]; ok {
		t.Fatalf("learned limit should have expired: %v", l)
	}
	if evs, _ := e.m.Store.ListEvents(ctx, store.EventFilter{Type: "provider_account.limit_expired"}); len(evs) == 0 || evs[0].Data["account_id"] != idB {
		t.Fatalf("limit_expired event %+v", evs)
	}
	// a manual limit never expires
	do("PATCH", "/v1/admin/providers/fsb/accounts/"+idB, map[string]any{"limits": map[string]any{"concurrent_sandboxes": 7}}, 200)
	time.Sleep(1100 * time.Millisecond)
	e.m.AccountsTickNow(ctx)
	gb = do("GET", "/v1/admin/providers/fsb/accounts/"+idB, nil, 200)
	if l, _ := gb["limits"].(map[string]any)["concurrent_sandboxes"].(map[string]any); l == nil || l["limit"].(float64) != 7 || l["source"] != "manual" {
		t.Fatalf("manual limit %v", gb["limits"])
	}
}

func TestV230EnvBootstrapAndNotify(t *testing.T) {
	e := setup(t)
	env := map[string]string{
		"BOXMES_BOOTSTRAP_ADMIN_EMAIL":    "owner@example.test",
		"BOXMES_BOOTSTRAP_ADMIN_PASSWORD": "correct-horse-1",
		"BOXMES_TELEGRAM_BOT_TOKEN":       "123:abc",
		"BOXMES_TELEGRAM_CHAT_ID":         "-1001",
	}
	get := func(k string) string { return env[k] }
	msg, err := e.m.BootstrapAdminFromEnv(e.ctx, get)
	if err != nil || !strings.Contains(msg, "owner@example.test") {
		t.Fatalf("bootstrap: %q %v", msg, err)
	}
	if msg, err := e.m.BootstrapAdminFromEnv(e.ctx, get); err != nil || msg != "" {
		t.Fatalf("second bootstrap must do nothing: %q %v", msg, err)
	}
	st, v := call(t, e.srv.URL, "POST", "/v1/auth/login", "", map[string]any{"email": "owner@example.test", "password": "correct-horse-1"})
	if st != 200 || v["token"] == nil {
		t.Fatalf("login %d %v", st, v)
	}
	st, me := call(t, e.srv.URL, "GET", "/v1/auth/me", v["token"].(string), nil)
	if st != 200 || me["platform_admin"] != true {
		t.Fatalf("me %d %v", st, me)
	}
	names, err := e.m.ConfigureNotifyFromEnv(e.ctx, get)
	if err != nil || len(names) != 2 {
		t.Fatalf("notify env %v %v", names, err)
	}
	st, nv := call(t, e.srv.URL, "GET", "/v1/notify", "bx_admin_e2e", nil)
	evs := ""
	if l, ok := nv["events"].([]any); ok {
		for _, x := range l {
			evs += x.(string) + ","
		}
	}
	if st != 200 || nv["telegram_configured"] != true || !strings.Contains(evs, "infra_alert,") || !strings.Contains(evs, "infra_digest,") {
		t.Fatalf("notify view %d %v", st, nv)
	}
	env["BOXMES_NOTIFY_EVENTS"] = "box_failed,nope"
	if _, err := e.m.ConfigureNotifyFromEnv(e.ctx, get); err == nil {
		t.Fatal("unknown event must be refused")
	}
	_ = os.Getenv
}
