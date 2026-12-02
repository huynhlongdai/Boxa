package e2e

// v2.2 trust & safety (M18 P0): disposable email refused, sign-ups per IP,
// verified email before the first box, the CPU detector sleeping the box and
// suspending an untrusted workspace, the public abuse form, the abuse queue
// and the admin kill switch.

import (
	"testing"
	"time"

	"boxmes/core/internal/manager"
	"boxmes/core/internal/model"
)

func TestV220Trust(t *testing.T) {
	mb := &mailbox{}
	e := setupWith(t, func(c *manager.Config) {
		c.Mailer = mb.send
		c.SignupMode = manager.SignupOpen
		c.Trust = manager.TrustConfig{Enabled: true, RequireVerified: true, BlockDisposable: true, AutoSuspend: true,
			SignupsPerIP: 3, CPUPct: 90, CPUFor: 2 * time.Second}
	}, 1)
	u := e.srv.URL
	const admin = "bx_admin_e2e"
	if got := e.m.Cfg.Trust.BlockPorts; len(got) != 1 || got[0] != 25 {
		t.Fatalf("default blocked ports %v", got)
	}
	if st, _ := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "root@example.com", "password": "rootrootroot"}); st != 201 {
		t.Fatal("root signup")
	}

	// ---- disposable domains (and their subdomains) are refused, not counted ----
	for _, em := range []string{"x@mailinator.com", "y@inbox.yopmail.com"} {
		st, v := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": em, "password": "password123"})
		if st != 400 || errCode(v) != "INVALID" || v["error"].(map[string]any)["details"].(map[string]any)["reason"] != "disposable_email" {
			t.Fatalf("disposable %s: %d %v", em, st, v)
		}
	}

	st, v := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "alice@example.com", "password": "password123", "workspace": "Alice Co"})
	if st != 201 {
		t.Fatalf("alice signup %d %v", st, v)
	}
	tok, ws := v["token"].(string), v["workspace"].(map[string]any)["id"].(string)
	spec := map[string]any{"template": "base", "spec": map[string]any{"cpu": 1, "ram_mb": 256, "disk_gb": 5}}

	// ---- unverified owner: no boxes ----
	st, v = call(t, u, "POST", "/v1/boxes", tok, spec)
	if st != 403 || errCode(v) != model.ErrEmailUnverified {
		t.Fatalf("unverified create %d %v", st, v)
	}
	if st, _ := call(t, u, "POST", "/v1/auth/verify-email", "", map[string]any{"token": mb.token(t, "alice@example.com", "Confirm")}); st != 200 {
		t.Fatal("verify")
	}
	st, box := call(t, u, "POST", "/v1/boxes", tok, spec)
	if st != 201 {
		t.Fatalf("verified create %d %v", st, box)
	}
	boxID := box["id"].(string)
	waitStatus(t, e.m, boxID, model.StatusRunning, 20*time.Second)

	// ---- sign-ups per IP: root + alice + bob, the 4th is refused ----
	if st, _ := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "bob@example.com", "password": "password123"}); st != 201 {
		t.Fatal("bob signup")
	}
	st, v = call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "carol@example.com", "password": "password123"})
	if st != 429 || errCode(v) != "RATE_LIMITED" {
		t.Fatalf("4th signup %d %v", st, v)
	}

	// ---- detector: sustained full CPU in an untrusted (free) workspace ----
	now := time.Now()
	for i := 4; i >= 0; i-- {
		e.m.RecordBoxUsage(boxID, 99, 100, now.Add(-time.Duration(i)*600*time.Millisecond))
	}
	e.m.TrustScan(e.ctx, now)
	waitStatus(t, e.m, boxID, model.StatusSleeping, 10*time.Second)
	if w, _ := e.m.Store.GetWorkspace(e.ctx, ws); w.Status != "suspended" || w.SuspendedReason == "" || w.SuspendedBy != "trust" {
		t.Fatalf("workspace after detection %+v", w)
	}
	_, l := call(t, u, "GET", "/v1/admin/abuse/reports?status=open", admin, nil)
	reps := items(t, l)
	if len(reps) != 1 || reps[0]["kind"] != "mining" || reps[0]["source"] != "detector" || reps[0]["workspace_id"] != ws || len(reps[0]["auto_actions"].([]any)) != 2 {
		t.Fatalf("reports %v", l)
	}
	mining := reps[0]["id"].(string)
	// the same box is not reported twice while the report is open
	e.m.TrustScan(e.ctx, now)
	if _, l = call(t, u, "GET", "/v1/admin/abuse/reports", admin, nil); len(items(t, l)) != 1 {
		t.Fatalf("duplicate report %v", l)
	}
	// suspended: no new boxes
	if st, v = call(t, u, "POST", "/v1/boxes", tok, spec); st != 403 || errCode(v) != "POLICY_DENIED" {
		t.Fatalf("create while suspended %d %v", st, v)
	}
	// members cannot see the queue
	if st, _ := call(t, u, "GET", "/v1/admin/abuse/reports", tok, nil); st != 401 && st != 403 {
		t.Fatalf("member reads queue %d", st)
	}

	// ---- admin reviews: lift the suspension, close the report ----
	if st, v = call(t, u, "POST", "/v1/admin/workspaces/"+ws+"/unsuspend", admin, map[string]any{"note": "false positive (build)"}); st != 200 || v["status"] != "active" {
		t.Fatalf("unsuspend %d %v", st, v)
	}
	if st, v = call(t, u, "POST", "/v1/admin/abuse/reports/"+mining+"/resolve", admin, map[string]any{"action": "noted", "note": "build job"}); st != 200 || v["status"] != "actioned" {
		t.Fatalf("resolve %d %v", st, v)
	}
	if st, _ := call(t, u, "POST", "/v1/admin/abuse/reports/"+mining+"/resolve", admin, map[string]any{"action": "dismiss"}); st != 400 {
		t.Fatalf("resolve twice %d", st)
	}
	st, box = call(t, u, "POST", "/v1/boxes", tok, spec)
	if st != 201 {
		t.Fatalf("create after unsuspend %d %v", st, box)
	}
	box2 := box["id"].(string)
	waitStatus(t, e.m, box2, model.StatusRunning, 20*time.Second)

	// ---- public abuse form → queue → suspend_workspace ----
	if st, v = call(t, u, "POST", "/v1/abuse/reports", "", map[string]any{"kind": "nope", "detail": "x"}); st != 400 {
		t.Fatalf("bad kind %d %v", st, v)
	}
	st, v = call(t, u, "POST", "/v1/abuse/reports", "", map[string]any{"kind": "phishing", "box_id": box2, "email": "victim@example.org", "detail": "fake bank login page"})
	if st != 202 || v["status"] != "received" || v["workspace_id"] != nil {
		t.Fatalf("public report %d %v", st, v)
	}
	pub := v["id"].(string)
	if st, v = call(t, u, "GET", "/v1/admin/abuse/reports/"+pub, admin, nil); st != 200 || v["workspace_id"] != ws || v["source"] != "public" || v["reporter_ip_hash"] == nil {
		t.Fatalf("public report detail %d %v", st, v)
	}
	if st, v = call(t, u, "POST", "/v1/admin/abuse/reports/"+pub+"/resolve", admin, map[string]any{"action": "suspend_workspace", "note": "confirmed phishing"}); st != 200 || v["resolution"] != "suspend_workspace" {
		t.Fatalf("resolve suspend %d %v", st, v)
	}
	waitStatus(t, e.m, box2, model.StatusSleeping, 10*time.Second)
	if w, _ := e.m.Store.GetWorkspace(e.ctx, ws); w.Status != "suspended" {
		t.Fatalf("not suspended %+v", w)
	}

	// ---- kill switch input checks ----
	if st, _ := call(t, u, "POST", "/v1/admin/workspaces/"+ws+"/suspend", admin, map[string]any{}); st != 400 {
		t.Fatalf("suspend without reason %d", st)
	}
	if st, _ := call(t, u, "POST", "/v1/admin/workspaces/"+model.DefaultWorkspaceID+"/suspend", admin, map[string]any{"reason": "x"}); st != 400 {
		t.Fatalf("suspend default %d", st)
	}
	if st, v = call(t, u, "POST", "/v1/admin/workspaces/"+ws+"/suspend", admin, map[string]any{"reason": "again"}); st != 200 || v["workspace"].(map[string]any)["suspended_reason"] != "again" {
		t.Fatalf("suspend %d %v", st, v)
	}
	if !mb.has("alice@example.com", "Alice Co") {
		t.Fatal("owner not mailed about the suspension")
	}
}

// Trust off (the default): nothing above applies.
func TestV220TrustOff(t *testing.T) {
	e := setupWith(t, func(c *manager.Config) { c.SignupMode = manager.SignupOpen }, 1)
	u := e.srv.URL
	if len(e.m.Cfg.Trust.BlockPorts) != 0 {
		t.Fatalf("ports blocked with trust off: %v", e.m.Cfg.Trust.BlockPorts)
	}
	call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "root@example.com", "password": "rootrootroot"})
	st, v := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "z@mailinator.com", "password": "password123"})
	if st != 201 {
		t.Fatalf("signup with trust off %d %v", st, v)
	}
	if st, v = call(t, u, "POST", "/v1/boxes", v["token"].(string), map[string]any{"template": "base", "spec": map[string]any{"cpu": 1, "ram_mb": 256, "disk_gb": 5}}); st != 201 {
		t.Fatalf("unverified create with trust off %d %v", st, v)
	}
}
