package e2e

import (
	"context"
	"encoding/json"
	"os/exec"
	"strings"
	"testing"
	"time"

	"boxmes/core/internal/manager"
	"boxmes/core/internal/model"
	"boxmes/core/internal/sandbox"
	"boxmes/core/internal/selector"
	"boxmes/core/internal/store"
)

// v2.4: requirements.provider pins the sandbox provider the user picked in
// the guided Create box flow. Several sandbox providers share the region id
// "global", so before this the web's "create with this option" could land on
// another provider than the one shown.
func TestV24ProviderPin(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("bash required")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	dir := t.TempDir()
	cheap := &fakeSandbox{id: "cheapsbx", tier: "T3", price: 0.000001, dir: dir, ctx: ctx}
	dear := &fakeSandbox{id: "dearsbx", tier: "T3", price: 0.000009, dir: dir, ctx: ctx}
	broken := &fakeSandbox{id: "brokensbx", tier: "T3", price: 0.0000005, fail: true, dir: dir, ctx: ctx}
	reg := sandbox.DefaultRegistry(nil)
	reg.Add(sandbox.AsProvider(cheap), sandbox.AsProvider(dear), sandbox.AsProvider(broken))
	e := setupReg(t, reg, func(c *manager.Config) {
		c.AutoSandbox = true
		c.ProviderChain = []string{"brokensbx", "cheapsbx", "dearsbx"}
		c.HealthInterval = time.Hour
		c.SandboxEmptyAfter = 300 * time.Millisecond
	}, 0)
	ag, _ := e.agentClient("pin-agent", 0)
	for _, id := range []string{"cheapsbx", "dearsbx", "brokensbx"} {
		e.must(e.admin, "PUT", "/providers/"+id+"/token", map[string]any{"token": "good"}, nil)
	}
	reqs := func(p string) map[string]any {
		r := map[string]any{"cpu": 1, "ram_mb": 1024, "disk_gb": 5, "isolation": "sandbox", "region": "global"}
		if p != "" {
			r["provider"] = p
		}
		return r
	}

	// recommend: only the pinned provider is ranked; the others are explained
	var rec manager.RecommendResult
	e.must(ag, "POST", "/recommend", map[string]any{"template": "base", "lifecycle": "task", "requirements": reqs("dearsbx")}, &rec)
	if rec.Pick == nil || rec.Pick.Provider != "dearsbx" || rec.Requirements.Provider != "dearsbx" {
		t.Fatalf("pick %+v req %+v", rec.Pick, rec.Requirements)
	}
	for _, o := range rec.Options {
		if o.Provider != "dearsbx" {
			t.Fatalf("option from another provider: %+v", o)
		}
	}
	sawWhy := false
	for _, r := range rec.Rejected {
		sawWhy = sawWhy || r.Provider == "cheapsbx" && strings.Contains(r.Reason, "provider cheapsbx")
	}
	if !sawWhy {
		t.Fatalf("rejected %+v", rec.Rejected)
	}

	// the create response's preview estimate follows the pin too
	var pre model.Box
	st0, raw0, _ := ag.Do(e.ctx, "POST", "/boxes?wait=false", map[string]any{"template": "base", "slug": "pin-pre", "lifecycle": "task", "requirements": reqs("dearsbx")})
	json.Unmarshal(raw0, &pre)
	if st0 >= 300 || pre.Estimate == nil || pre.Estimate.Kind != "sandbox" || rec.Pick == nil || pre.Estimate.CostPerHour != rec.Pick.CostPerHour {
		t.Fatalf("preview estimate %d %+v (pick %+v)", st0, pre.Estimate, rec.Pick)
	}
	gp := waitStatus(t, e.m, pre.ID, model.StatusRunning, 20*time.Second)
	e.must(ag, "DELETE", "/boxes/"+pre.ID, nil, nil)
	waitHostStatus(t, e, gp.HostID, "deleted")

	// create: same region id "global" as the cheaper provider, still placed on the pinned one
	st, raw, err := ag.Do(e.ctx, "POST", "/boxes", map[string]any{"template": "base", "slug": "pin-dear", "lifecycle": "task", "requirements": reqs("dearsbx")})
	if err != nil || st >= 300 {
		t.Fatalf("create %d %s %v", st, raw, err)
	}
	var b model.Box
	json.Unmarshal(raw, &b)
	got := waitStatus(t, e.m, b.ID, model.StatusRunning, 20*time.Second)
	if got.Provider != "dearsbx" || got.Requirements == nil || got.Requirements.Provider != "dearsbx" {
		t.Fatalf("placed on %s (req %+v)", got.Provider, got.Requirements)
	}
	e.must(ag, "DELETE", "/boxes/"+b.ID, nil, nil)
	waitHostStatus(t, e, got.HostID, "deleted")

	// without a pin the cheapest healthy one wins (brokensbx fails → fails over)
	st, raw, _ = ag.Do(e.ctx, "POST", "/boxes", map[string]any{"template": "base", "slug": "pin-auto", "lifecycle": "task", "requirements": reqs("")})
	if st >= 300 {
		t.Fatalf("create auto %d %s", st, raw)
	}
	json.Unmarshal(raw, &b)
	got = waitStatus(t, e.m, b.ID, model.StatusRunning, 20*time.Second)
	if got.Provider != "cheapsbx" {
		t.Fatalf("auto placed on %s", got.Provider)
	}
	e.must(ag, "DELETE", "/boxes/"+b.ID, nil, nil)
	waitHostStatus(t, e, got.HostID, "deleted")

	// a pinned provider that fails never falls back to another provider
	st, raw, _ = ag.Do(e.ctx, "POST", "/boxes", map[string]any{"template": "base", "slug": "pin-broken", "lifecycle": "task", "requirements": reqs("brokensbx")})
	if st >= 300 {
		t.Fatalf("create broken %d %s", st, raw)
	}
	json.Unmarshal(raw, &b)
	got = waitStatus(t, e.m, b.ID, model.StatusFailed, 20*time.Second)
	if got.Provider == "cheapsbx" || got.Provider == "dearsbx" || !strings.Contains(got.Error, "brokensbx") {
		t.Fatalf("pinned failure: provider %q error %q", got.Provider, got.Error)
	}
	// v2.4 fix: failed sandbox creates leave no "down" host rows behind
	var hl model.List[model.Host]
	e.must(e.admin, "GET", "/hosts", nil, &hl)
	for _, h := range hl.Items {
		if h.Provider == "brokensbx" {
			t.Fatalf("failed create left host %s (%s) in the list", h.ID, h.Status)
		}
	}
	// v2.4: GET /hosts/{id} answers (a destroyed host as status=deleted)
	var one model.Host
	e.must(e.admin, "GET", "/hosts/"+gp.HostID, nil, &one)
	if one.ID != gp.HostID || one.Status != "deleted" {
		t.Fatalf("GET /hosts/{id}: %+v", one)
	}
	if st, _, _ := ag.Do(e.ctx, "GET", "/hosts/"+gp.HostID, nil); st != 401 && st != 403 {
		t.Fatalf("agent key read a host: %d", st)
	}
	if st, _, _ := e.admin.Do(e.ctx, "GET", "/hosts/host_nope", nil); st != 404 {
		t.Fatalf("missing host: %d", st)
	}
	if c, _ := cheap.counts(); c != 1 {
		t.Fatalf("cheapsbx created %d sandboxes, want 1 (the unpinned box only)", c)
	}
	if _, ok := selector.GetProfile("general"); !ok {
		t.Fatal("profile")
	}
}

// v2.4 fix (live 2026-12-04): a placeholder env key (E2B_API_KEY=…) failed
// validation at every core restart, flipped the provider to
// Connected=false and hid the healthy accounts the owner had added in the
// dashboard: boxes pinned to E2B/Novita/Prized got NO_CAPACITY and the
// sandbox list showed them as not connected.
func TestV24BadEnvTokenKeepsHealthyAccounts(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("bash required")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	dir := t.TempDir()
	sb := &fakeSandbox{id: "envsbx", tier: "T3", price: 0.000002, dir: dir, ctx: ctx}
	reg := sandbox.DefaultRegistry(nil)
	reg.Add(sandbox.AsProvider(sb))
	e := setupReg(t, reg, func(c *manager.Config) {
		c.AutoSandbox = true
		c.ProviderChain = []string{"envsbx"}
		c.HealthInterval = time.Hour
		c.SandboxEmptyAfter = 300 * time.Millisecond
	}, 0)
	ag, _ := e.agentClient("env-agent", 0)
	// the owner adds a working key in the dashboard
	e.must(e.admin, "POST", "/admin/providers/envsbx/accounts", map[string]any{"label": "owner", "token": "good"}, nil)
	// …and core restarts with a placeholder env key that the provider refuses
	ids := e.m.ConfigureProvidersFromEnv(e.ctx, func(k string) string {
		if k == "ENVSBX_KEY" {
			return "placeholder"
		}
		return ""
	})
	if len(ids) == 0 {
		t.Fatal("env key not picked up")
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		mp, _ := e.m.Store.GetProvider(e.ctx, "envsbx")
		if mp != nil && !mp.Connected && mp.Error != nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("env token was not refused: %+v", mp)
		}
		time.Sleep(20 * time.Millisecond)
	}
	var sp model.List[manager.SandboxProviderView]
	e.must(ag, "GET", "/sandbox/providers", nil, &sp)
	for _, p := range sp.Items {
		if p.ID == "envsbx" && (!p.Connected || !p.Usable) {
			t.Fatalf("healthy account hidden by the bad env token: %+v", p)
		}
	}
	st, raw, _ := ag.Do(e.ctx, "POST", "/boxes", map[string]any{"template": "base", "slug": "env-ok", "lifecycle": "task",
		"requirements": map[string]any{"cpu": 1, "ram_mb": 1024, "disk_gb": 5, "isolation": "sandbox", "provider": "envsbx"}})
	if st >= 300 {
		t.Fatalf("create %d %s", st, raw)
	}
	var b model.Box
	json.Unmarshal(raw, &b)
	got := waitStatus(t, e.m, b.ID, model.StatusRunning, 20*time.Second)
	if got.Provider != "envsbx" {
		t.Fatalf("placed on %q", got.Provider)
	}
	e.must(ag, "DELETE", "/boxes/"+b.ID, nil, nil)
	waitHostStatus(t, e, got.HostID, "deleted")
}

// v2.4 fix (live 2026-12-04, Daytona): "Region eu is not available to the
// organization" came back as 403, was read as a rejected key (account
// marked auth_failed) and the whole provider was dropped, so a box pinned
// to Daytona failed although region "us" works. Now only that region is
// skipped and the account stays active.
func TestV24RegionUnavailableIsNotAuth(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("bash required")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	dir := t.TempDir()
	sb := &fakeSandbox{id: "regsbx", tier: "T3", price: 0.000002, dir: dir, ctx: ctx, regions: []string{"aa-bad", "zz-ok"}, badRegion: "aa-bad"}
	reg := sandbox.DefaultRegistry(nil)
	reg.Add(sandbox.AsProvider(sb))
	e := setupReg(t, reg, func(c *manager.Config) {
		c.AutoSandbox = true
		c.ProviderChain = []string{"regsbx"}
		c.HealthInterval = time.Hour
		c.SandboxEmptyAfter = 300 * time.Millisecond
	}, 0)
	ag, _ := e.agentClient("reg-agent", 0)
	e.must(e.admin, "PUT", "/providers/regsbx/token", map[string]any{"token": "good"}, nil)
	// both regions cost the same: make the bad one win the ranking so the create hits it first
	st, raw, _ := ag.Do(e.ctx, "POST", "/boxes", map[string]any{"template": "base", "slug": "reg-ok", "lifecycle": "task",
		"requirements": map[string]any{"cpu": 1, "ram_mb": 1024, "disk_gb": 5, "isolation": "sandbox", "provider": "regsbx", "location": "aa-bad"}})
	if st >= 300 {
		t.Fatalf("create %d %s", st, raw)
	}
	var b model.Box
	json.Unmarshal(raw, &b)
	got := waitStatus(t, e.m, b.ID, model.StatusRunning, 20*time.Second)
	if got.Provider != "regsbx" || got.Region != "zz-ok" {
		t.Fatalf("placed on %s/%s, want regsbx/zz-ok", got.Provider, got.Region)
	}
	evs, _ := e.m.Store.ListEvents(e.ctx, store.EventFilter{BoxID: b.ID, Limit: 50})
	hit := false
	for _, ev := range evs {
		hit = hit || ev.Type == "box.burst_failed" && strings.Contains(ev.Message, "region not available")
	}
	if !hit {
		t.Fatal("the create never tried the closed region first (test setup)")
	}
	var accts model.List[manager.AccountView]
	e.must(e.admin, "GET", "/admin/providers/regsbx/accounts", nil, &accts)
	for _, a := range accts.Items {
		if a.Status == model.AccountAuthFailed {
			t.Fatalf("a region refusal marked the account auth_failed: %+v", a.ProviderAccount)
		}
	}
	e.must(ag, "DELETE", "/boxes/"+b.ID, nil, nil)
	waitHostStatus(t, e, got.HostID, "deleted")
}
