package e2e

// v2.1 billing (M15/M16): fake payment provider top-up → usage debits →
// wallet reaches 0 → session box sleeps, create / wake answer
// PAYMENT_REQUIRED → top-up → create works again; Polar webhook replay is
// de-duplicated; Free cannot get a public URL until $10 was topped up;
// refunds, admin credits, the service grace period, auto top-up and the
// per-workspace × endpoint-group rate limit.

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"boxmes/core/internal/billing"
	"boxmes/core/internal/manager"
	"boxmes/core/internal/model"
	"boxmes/core/internal/store"
)

func num(v any) float64 {
	f, _ := v.(float64)
	return f
}

// postWebhook delivers a signed Polar-format webhook.
func postWebhook(t *testing.T, base string, d *billing.Delivery) (int, map[string]any) {
	t.Helper()
	req, _ := http.NewRequest("POST", base+"/v1/billing/webhooks/polar", bytes.NewReader(d.Body))
	for k, v := range d.Header {
		req.Header[k] = v
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	out := map[string]any{}
	raw, _ := io.ReadAll(resp.Body)
	decodeJSON(bytes.NewReader(raw), &out)
	return resp.StatusCode, out
}

func waitUntil(t *testing.T, what string, d time.Duration, f func() bool) {
	t.Helper()
	deadline := time.Now().Add(d)
	for !f() {
		if time.Now().After(deadline) {
			t.Fatalf("timeout waiting for %s", what)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func TestV210Billing(t *testing.T) {
	mb := &mailbox{}
	e := setupWith(t, func(c *manager.Config) {
		c.Mailer = mb.send
		c.SignupMode = manager.SignupOpen
		// $0.10 per second for a 1 vCPU box; $0.20 free credit lasts ~2 s
		c.Billing = billing.Config{Enabled: true, Provider: "fake", FreeCreditUSD: 0.2, Grace: 1500 * time.Millisecond,
			Prices: billing.Prices{VCPUHourUSD: 360, GBHourUSD: 0.0001, Markup: 1}}
	}, 1)
	u := e.srv.URL
	if st, _ := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "root@example.com", "password": "rootrootroot"}); st != 201 {
		t.Fatal("root signup")
	}
	st, v := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "alice@example.com", "password": "password123", "workspace": "Alice Co"})
	if st != 201 {
		t.Fatalf("signup %d %v", st, v)
	}
	tok, ws := v["token"].(string), v["workspace"].(map[string]any)["id"].(string)

	// ---- the operator's own workspace is never billed ----
	if st, b := call(t, u, "GET", "/v1/billing", "bx_admin_e2e", nil); st != 200 || b["enabled"] != true || b["billable"] != false {
		t.Fatalf("ws_default billing %d %v", st, b)
	}

	// ---- signup grant ($0.20 once), Free tier locked ----
	st, b := call(t, u, "GET", "/v1/billing", tok, nil)
	tier := b["tier"].(map[string]any)
	if st != 200 || b["billable"] != true || b["provider"] != "fake" || b["provider_ready"] != true || num(b["balance_credits"]) != 20 ||
		num(b["free_credit_credits"]) != 20 || tier["unlocked"] != false || tier["public_url"] != false || b["plan"] != "free" {
		t.Fatalf("billing %d %v", st, b)
	}
	// Free tier: an explicit public box is refused (v2.0 gap: POST /boxes now passes the flag)
	st, v = call(t, u, "POST", "/v1/boxes", tok, map[string]any{"template": "base", "public": true, "ports": []int{8080}, "spec": map[string]any{"cpu": 1, "ram_mb": 256, "disk_gb": 5}})
	if st != 403 || errCode(v) != "QUOTA_EXCEEDED" || v["error"].(map[string]any)["details"].(map[string]any)["quota"] != "public_url" {
		t.Fatalf("public on free: %d %v", st, v)
	}

	// ---- usage debits the wallet until it is empty; the session box sleeps ----
	st, box := call(t, u, "POST", "/v1/boxes", tok, map[string]any{"template": "base", "lifecycle": "session", "spec": map[string]any{"cpu": 1, "ram_mb": 256, "disk_gb": 5}})
	if st != 201 {
		t.Fatalf("create %d %v", st, box)
	}
	boxID := box["id"].(string)
	waitStatus(t, e.m, boxID, model.StatusSleeping, 20*time.Second)
	_, b = call(t, u, "GET", "/v1/billing", tok, nil)
	if num(b["balance_credits"]) > 0 || b["payment_required"] != true || b["empty_since"] == nil || num(b["free_credit_credits"]) != 0 {
		t.Fatalf("after drain %v", b)
	}
	_, tx := call(t, u, "GET", "/v1/billing/transactions?type=usage", tok, nil)
	if len(items(t, tx)) == 0 {
		t.Fatalf("no usage rows %v", tx)
	}
	// the ledger carries the sale price next to the cost
	ld, _ := e.m.Store.ListLedger(e.ctx, storeLedger(ws))
	if len(ld) == 0 || ld[0].PriceUSD <= 0 {
		t.Fatalf("ledger price %+v", ld)
	}
	waitUntil(t, "empty-wallet mail", 5*time.Second, func() bool { return mb.has("alice@example.com", "boxes are sleeping") }) // v2.2: owner mail in the user's language (none set → BOXMES_MAIL_LOCALE, en)

	// ---- empty wallet: create and wake → PAYMENT_REQUIRED (402) ----
	st, v = call(t, u, "POST", "/v1/boxes", tok, map[string]any{"template": "base", "spec": map[string]any{"cpu": 1, "ram_mb": 256, "disk_gb": 5}})
	if st != 402 || errCode(v) != "PAYMENT_REQUIRED" || v["error"].(map[string]any)["details"].(map[string]any)["billing_url"] == nil {
		t.Fatalf("create on empty wallet %d %v", st, v)
	}
	if st, v = call(t, u, "POST", "/v1/boxes/"+boxID+"/wake", tok, nil); st != 402 || errCode(v) != "PAYMENT_REQUIRED" {
		t.Fatalf("wake on empty wallet %d %v", st, v)
	}

	// ---- role / scope gating: a boxes:read key reads billing but cannot buy ----
	st, k := call(t, u, "POST", "/v1/keys", tok, map[string]any{"name": "ro", "scopes": []string{"boxes:read"}})
	if st != 201 {
		t.Fatalf("key %d %v", st, k)
	}
	ro := k["key"].(string)
	if st, _ := call(t, u, "GET", "/v1/billing", ro, nil); st != 200 {
		t.Fatalf("ro read %d", st)
	}
	if st, v := call(t, u, "POST", "/v1/billing/checkout", ro, map[string]any{"pack": "5"}); st != 401 || !strings.Contains(fmt.Sprint(v), "billing:write") {
		t.Fatalf("ro checkout %d %v", st, v)
	}
	// a workspace key may carry billing:write (scope form in the web, SDK create_key)
	st, k = call(t, u, "POST", "/v1/keys", tok, map[string]any{"name": "bw", "scopes": []string{"billing:write"}})
	if st != 201 {
		t.Fatalf("billing:write key %d %v", st, k)
	}
	if st, v := call(t, u, "PUT", "/v1/billing/auto-topup", k["key"].(string), map[string]any{"enabled": false}); st != 200 {
		t.Fatalf("billing:write key auto-topup %d %v", st, v)
	}
	if st, v := call(t, u, "POST", "/v1/billing/checkout", tok, map[string]any{"pack": "7"}); st != 400 || errCode(v) != "INVALID" {
		t.Fatalf("bad pack %d %v", st, v)
	}

	// ---- top-up through the (fake) provider: credited at once ----
	before := num(b["balance_credits"])
	st, ck := call(t, u, "POST", "/v1/billing/checkout", tok, map[string]any{"pack": "5"})
	if st != 201 || ck["status"] != "succeeded" || num(ck["credits"]) != 500 {
		t.Fatalf("checkout %d %v", st, ck)
	}
	nb := ck["billing"].(map[string]any)
	if num(nb["balance_credits"]) < before+490 || nb["payment_required"] != false || num(nb["lifetime_topup_usd"]) != 5 || nb["tier"].(map[string]any)["unlocked"] != false {
		t.Fatalf("after topup %v", nb)
	}
	// create works again (the sleeping box holds no concurrency slot)
	st, box2 := call(t, u, "POST", "/v1/boxes", tok, map[string]any{"template": "base", "spec": map[string]any{"cpu": 1, "ram_mb": 256, "disk_gb": 5}})
	if st != 201 {
		t.Fatalf("create after topup %d %v", st, box2)
	}
	if st, _ := call(t, u, "DELETE", "/v1/boxes/"+box2["id"].(string), tok, nil); st != 200 && st != 204 {
		t.Fatalf("delete %d", st)
	}
	_, inv := call(t, u, "GET", "/v1/billing/invoices", tok, nil)
	if l := items(t, inv); len(l) != 1 || l[0]["status"] != "paid" || !strings.Contains(fmt.Sprint(l[0]["url"]), "fake-invoice") {
		t.Fatalf("invoices %v", inv)
	}
	if st, p := call(t, u, "POST", "/v1/billing/portal", tok, nil); st != 200 || !strings.Contains(fmt.Sprint(p["url"]), "fake-portal") {
		t.Fatalf("portal %d %v", st, p)
	}

	// ---- Polar webhook: verified, credited once, replay de-duplicated ----
	fake := billing.NewFake("")
	md := map[string]any{"workspace_id": ws, "kind": "pack", "pack": "10", "credits": 1000}
	d := fake.OrderPaid("ord_e2e_1", ws, "cus_e2e", 1000, "purchase", md)
	_, b = call(t, u, "GET", "/v1/billing", tok, nil)
	bal := num(b["balance_credits"])
	if st, r := postWebhook(t, u, d); st != 200 || r["status"] != "processed" || r["duplicate"] == true {
		t.Fatalf("webhook %d %v", st, r)
	}
	if st, r := postWebhook(t, u, d); st != 200 || r["duplicate"] != true {
		t.Fatalf("replay %d %v", st, r)
	}
	// same order under a new event id (e.g. a manual resend) is still credited once
	if st, r := postWebhook(t, u, fake.OrderPaid("ord_e2e_1", ws, "cus_e2e", 1000, "purchase", md)); st != 200 || r["status"] != "processed" {
		t.Fatalf("same order new event %d %v", st, r)
	}
	_, b = call(t, u, "GET", "/v1/billing", tok, nil)
	if got := num(b["balance_credits"]); got < bal+990 || got > bal+1000 {
		t.Fatalf("credited %v → %v (want +1000 once)", bal, got)
	}
	// tampered body → 403, nothing credited
	bad := &billing.Delivery{Header: d.Header.Clone(), Body: bytes.Replace(d.Body, []byte("1000"), []byte("9999"), 1)}
	bad.Header.Set("webhook-id", "evt_tampered")
	if st, _ := postWebhook(t, u, bad); st != 403 {
		t.Fatalf("tampered webhook %d", st)
	}

	// ---- $15 topped up in total → public URL + open egress unlocked ----
	tier = b["tier"].(map[string]any)
	if tier["unlocked"] != true || tier["public_url"] != true || tier["egress"] != "open" || num(b["lifetime_topup_usd"]) != 15 {
		t.Fatalf("tier %v", b)
	}
	st, pub := call(t, u, "POST", "/v1/boxes", tok, map[string]any{"template": "base", "public": true, "ports": []int{8080}, "spec": map[string]any{"cpu": 1, "ram_mb": 256, "disk_gb": 5}})
	if st != 201 {
		t.Fatalf("public box after unlock %d %v", st, pub)
	}
	call(t, u, "DELETE", "/v1/boxes/"+pub["id"].(string), tok, nil)

	// ---- refund takes the credit back and re-locks the tier ----
	rb := []byte(strings.Replace(strings.Replace(string(d.Body), `"order.paid"`, `"order.refunded"`, 1), `"refunded_amount":0`, `"refunded_amount":1000`, 1))
	rb = bytes.Replace(rb, []byte(`"status":"paid"`), []byte(`"status":"refunded"`), 1)
	if st, r := postWebhook(t, u, &billing.Delivery{Header: billing.SignStandardWebhook(billing.FakeWebhookSecret, "evt_refund_1", time.Now(), rb), Body: rb}); st != 200 || r["status"] != "processed" {
		t.Fatalf("refund %d %v", st, r)
	}
	_, b = call(t, u, "GET", "/v1/billing", tok, nil)
	if num(b["lifetime_topup_usd"]) != 5 || b["tier"].(map[string]any)["public_url"] != false {
		t.Fatalf("after refund %v", b)
	}
	_, tx = call(t, u, "GET", "/v1/billing/transactions?type=refund", tok, nil)
	if l := items(t, tx); len(l) != 1 || num(l[0]["amount_credits"]) != -1000 {
		t.Fatalf("refund rows %v", tx)
	}

	// ---- admin credits ----
	if st, _ := call(t, u, "POST", "/v1/admin/workspaces/"+ws+"/credits", tok, map[string]any{"amount_usd": 1, "reason": "x"}); st != 401 {
		t.Fatalf("member admin credit %d", st)
	}
	st, g := call(t, u, "POST", "/v1/admin/workspaces/"+ws+"/credits", "bx_admin_e2e", map[string]any{"amount_usd": 2, "reason": "promo", "expires_in_days": 7, "idempotency_key": "promo-1"})
	if st != 201 || g["type"] != "grant" || num(g["amount_credits"]) != 200 || g["expires_at"] == nil {
		t.Fatalf("grant %d %v", st, g)
	}
	if st, g2 := call(t, u, "POST", "/v1/admin/workspaces/"+ws+"/credits", "bx_admin_e2e", map[string]any{"amount_usd": 2, "reason": "promo", "idempotency_key": "promo-1"}); st != 201 || g2["id"] != g["id"] {
		t.Fatalf("grant retry not idempotent %d %v", st, g2)
	}

	// ---- service box: grace approval, then sleep ----
	st, svc := call(t, u, "POST", "/v1/boxes", tok, map[string]any{"template": "base", "lifecycle": "service", "spec": map[string]any{"cpu": 1, "ram_mb": 256, "disk_gb": 5}})
	if st != 201 {
		t.Fatalf("service %d %v", st, svc)
	}
	svcID := svc["id"].(string)
	_, b = call(t, u, "GET", "/v1/billing", tok, nil)
	drain := -num(b["balance_credits"])/100 - 0.01
	if st, a := call(t, u, "POST", "/v1/admin/workspaces/"+ws+"/credits", "bx_admin_e2e", map[string]any{"amount_usd": drain, "reason": "drain for test"}); st != 201 || a["type"] != "adjust" {
		t.Fatalf("adjust %d %v", st, a)
	}
	waitUntil(t, "billing_grace approval", 5*time.Second, func() bool {
		_, l := call(t, u, "GET", "/v1/approvals?status=pending", tok, nil)
		for _, a := range items(t, l) {
			if a["type"] == "billing_grace" && a["box_id"] == svcID {
				return true
			}
		}
		return false
	})
	if bx, _ := e.m.Store.GetBox(e.ctx, svcID); bx.Status != model.StatusRunning {
		t.Fatalf("service slept before the grace period: %s", bx.Status)
	}
	waitStatus(t, e.m, svcID, model.StatusSleeping, 10*time.Second)

	// ---- auto top-up refills below the threshold ----
	st, b = call(t, u, "PUT", "/v1/billing/auto-topup", tok, map[string]any{"enabled": true, "threshold_usd": 1, "amount_usd": 5})
	if st != 200 || b["auto_topup"].(map[string]any)["enabled"] != true || num(b["auto_topup"].(map[string]any)["amount_credits"]) != 500 {
		t.Fatalf("auto-topup %d %v", st, b)
	}
	if st, v := call(t, u, "PUT", "/v1/billing/auto-topup", tok, map[string]any{"enabled": true, "threshold_usd": 1, "amount_usd": 2}); st != 400 {
		t.Fatalf("auto-topup below $5 %d %v", st, v)
	}
	waitUntil(t, "auto top-up", 5*time.Second, func() bool {
		_, l := call(t, u, "GET", "/v1/billing/transactions?type=topup", tok, nil)
		for _, x := range items(t, l) {
			if x["note"] == "auto top-up" {
				return true
			}
		}
		return false
	})
	_, b = call(t, u, "GET", "/v1/billing", tok, nil)
	if num(b["balance_credits"]) <= 0 || b["payment_required"] != false {
		t.Fatalf("after auto top-up %v", b)
	}
	// the top-up closed the open grace approval
	_, l := call(t, u, "GET", "/v1/approvals?status=pending", tok, nil)
	for _, a := range items(t, l) {
		if a["type"] == "billing_grace" {
			t.Fatalf("grace approval still pending after top-up: %v", a)
		}
	}

	// ---- rate limit per workspace × endpoint group (429 + Retry-After) ----
	if st, _ := call(t, u, "PUT", "/v1/admin/quotas", "bx_admin_e2e", map[string]any{"rate_limit_per_minute": 4}); st != 200 {
		t.Fatal("set rate limit")
	}
	limited := false
	for i := 0; i < 8 && !limited; i++ {
		who := tok
		if i%2 == 1 {
			who = ro // another credential of the same workspace shares the bucket
		}
		req, _ := http.NewRequest("GET", u+"/v1/boxes", nil)
		req.Header.Set("Authorization", "Bearer "+who)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode == 429 {
			limited = true
			if resp.Header.Get("Retry-After") == "" {
				t.Fatal("429 without Retry-After")
			}
			if i > 5 {
				t.Fatalf("limit hit only after %d requests (bucket not shared by the workspace)", i)
			}
		}
	}
	if !limited {
		t.Fatal("read group never limited")
	}
	// another endpoint group has its own bucket
	if st, _ := call(t, u, "GET", "/v1/billing", tok, nil); st != 200 {
		t.Fatalf("billing group limited by the read group: %d", st)
	}
	// the platform admin is not limited
	for i := 0; i < 6; i++ {
		if st, _ := call(t, u, "GET", "/v1/boxes", "bx_admin_e2e", nil); st != 200 {
			t.Fatalf("admin limited %d", st)
		}
	}
	call(t, u, "PUT", "/v1/admin/quotas", "bx_admin_e2e", map[string]any{"rate_limit_per_minute": 600})
}

// Billing off (default): self-host behaviour, no wallet, webhook 404.
func TestV210BillingOff(t *testing.T) {
	e := setupWith(t, func(c *manager.Config) { c.SignupMode = manager.SignupOpen }, 1)
	u := e.srv.URL
	st, b := call(t, u, "GET", "/v1/billing", "bx_admin_e2e", nil)
	if st != 200 || b["enabled"] != false || len(b["packs"].([]any)) != 5 {
		t.Fatalf("billing off %d %v", st, b)
	}
	if st, v := call(t, u, "POST", "/v1/billing/checkout", "bx_admin_e2e", map[string]any{"pack": "5"}); st != 400 || errCode(v) != "INVALID" {
		t.Fatalf("checkout off %d %v", st, v)
	}
	d := billing.NewFake("").OrderPaid("o", "ws_default", "c", 500, "purchase", map[string]any{})
	if st, _ := postWebhook(t, u, d); st != 404 {
		t.Fatalf("webhook off %d", st)
	}
	if wl, _ := e.m.Store.ListWallets(e.ctx); len(wl) != 0 {
		t.Fatalf("wallets created with billing off: %d", len(wl))
	}
	// notify does not offer the billing event while billing is off
	if st, n := call(t, u, "GET", "/v1/notify", "bx_admin_e2e", nil); st != 200 || strings.Contains(fmt.Sprint(n["events_available"]), "billing") {
		t.Fatalf("notify events %v", n["events_available"])
	}
}

func storeLedger(ws string) store.LedgerFilter { return store.LedgerFilter{WorkspaceID: ws, Limit: 5} }
