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
