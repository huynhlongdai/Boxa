package e2e

// Review 1 (2026-12-05, external tester): email verification.
//   - with mail: the verification email carries a /verify-email?token= link
//     AND a 6-digit code; POST /v1/auth/verify-email/code {code} verifies the
//     signed-in user; resend has a 60 s cooldown; 5 wrong codes burn the code.
//   - without mail: auth/config says email_verification=false, resend is a
//     403 email_not_configured, and an unverified owner can still create boxes.

import (
	"context"
	"regexp"
	"strings"
	"testing"
	"time"

	"boxmes/core/internal/billing"
	"boxmes/core/internal/manager"
	"boxmes/core/internal/model"
	"boxmes/core/internal/selector"
)

var mailCodeRe = regexp.MustCompile(`: ([0-9]{6})\n`)

func (mb *mailbox) code(t *testing.T, to string) string {
	t.Helper()
	mb.mu.Lock()
	defer mb.mu.Unlock()
	for i := len(mb.msgs) - 1; i >= 0; i-- {
		m := mb.msgs[i]
		if m.to == to && strings.Contains(m.subject, "Confirm") {
			if g := mailCodeRe.FindStringSubmatch(m.body); g != nil {
				return g[1]
			}
			t.Fatalf("verify mail without code: %q", m.body)
		}
	}
	t.Fatalf("no verify mail to %s", to)
	return ""
}

func wrongCode(c string) string {
	if c == "000000" {
		return "111111"
	}
	return "000000"
}

func TestReview1VerifyCode(t *testing.T) {
	mb := &mailbox{}
	e := setupWith(t, func(c *manager.Config) {
		c.Mailer = mb.send
		c.SignupMode = manager.SignupOpen
		c.DashboardURL = "https://dash.example"
	}, 0)
	u := e.srv.URL

	st, cfg := call(t, u, "GET", "/v1/auth/config", "", nil)
	if st != 200 || cfg["email_verification"] != true || cfg["email_configured"] != true || cfg["verify_code"] != true || cfg["resend_cooldown_s"] != float64(60) {
		t.Fatalf("config %d %v", st, cfg)
	}
	call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "root@example.com", "password": "rootrootroot"})
	st, a := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "ann@example.com", "password": "password123"})
	if st != 201 {
		t.Fatalf("signup %d %v", st, a)
	}
	tok := a["token"].(string)

	// the mail has both the link into the app and the code
	mb.mu.Lock()
	body := mb.msgs[len(mb.msgs)-1].body
	mb.mu.Unlock()
	if !strings.Contains(body, "https://dash.example/verify-email?token=") {
		t.Fatalf("verify mail lacks the dashboard link: %q", body)
	}
	code := mb.code(t, "ann@example.com")

	// code needs a session; junk and wrong codes are 400
	if st, _ := call(t, u, "POST", "/v1/auth/verify-email/code", "", map[string]any{"code": code}); st != 401 {
		t.Fatalf("code without session %d", st)
	}
	if st, v := call(t, u, "POST", "/v1/auth/verify-email/code", tok, map[string]any{"code": "12"}); st != 400 || errCode(v) != "INVALID" {
		t.Fatalf("short code %d %v", st, v)
	}
	if st, _ := call(t, u, "POST", "/v1/auth/verify-email/code", tok, map[string]any{"code": wrongCode(code)}); st != 400 {
		t.Fatalf("wrong code %d", st)
	}
	// resend inside the cooldown → 429 with retry_after_s
	st, v := call(t, u, "POST", "/v1/auth/verify-email/resend", tok, nil)
	if st != 429 || errCode(v) != "RATE_LIMITED" || v["error"].(map[string]any)["retry_after_s"] == nil {
		t.Fatalf("resend cooldown %d %v", st, v)
	}
	// right code (spaces tolerated) verifies; link token is burned with it
	st, v = call(t, u, "POST", "/v1/auth/verify-email/code", tok, map[string]any{"code": code[:3] + " " + code[3:]})
	if st != 200 || v["email"] != "ann@example.com" {
		t.Fatalf("code verify %d %v", st, v)
	}
	if _, me := call(t, u, "GET", "/v1/auth/me", tok, nil); me["user"].(map[string]any)["email_verified"] != true {
		t.Fatalf("me after code %v", me)
	}
	if st, _ := call(t, u, "POST", "/v1/auth/verify-email", "", map[string]any{"token": mb.token(t, "ann@example.com", "Confirm")}); st != 400 {
		t.Fatalf("link after code verify %d", st)
	}
	// idempotent once verified
	if st, _ := call(t, u, "POST", "/v1/auth/verify-email/code", tok, map[string]any{"code": "000000"}); st != 200 {
		t.Fatalf("code when verified %d", st)
	}

	// five wrong codes burn the code
	_, b := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "ben@example.com", "password": "password123"})
	btok := b["token"].(string)
	bcode := mb.code(t, "ben@example.com")
	for i := 0; i < 5; i++ {
		call(t, u, "POST", "/v1/auth/verify-email/code", btok, map[string]any{"code": wrongCode(bcode)})
	}
	if st, _ := call(t, u, "POST", "/v1/auth/verify-email/code", btok, map[string]any{"code": bcode}); st != 400 {
		t.Fatalf("code after 5 failures %d", st)
	}
	// the link still works
	if st, _ := call(t, u, "POST", "/v1/auth/verify-email", "", map[string]any{"token": mb.token(t, "ben@example.com", "Confirm")}); st != 200 {
		t.Fatalf("link after burnt code %d", st)
	}
}

func TestReview1NoMailNoVerification(t *testing.T) {
	e := setupWith(t, func(c *manager.Config) {
		c.SignupMode = manager.SignupOpen
		c.Trust = manager.TrustConfig{Enabled: true, RequireVerified: true}
	}, 1)
	u := e.srv.URL
	st, cfg := call(t, u, "GET", "/v1/auth/config", "", nil)
	if st != 200 || cfg["email_verification"] != false || cfg["email_configured"] != false {
		t.Fatalf("config %d %v", st, cfg)
	}
	call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "root@example.com", "password": "rootrootroot"})
	_, a := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "cat@example.com", "password": "password123"})
	tok := a["token"].(string)
	st, v := call(t, u, "POST", "/v1/auth/verify-email/resend", tok, nil)
	if st != 403 || v["error"].(map[string]any)["details"].(map[string]any)["reason"] != "email_not_configured" {
		t.Fatalf("resend without mail %d %v", st, v)
	}
	spec := map[string]any{"template": "base", "spec": map[string]any{"cpu": 1, "ram_mb": 256, "disk_gb": 5}}
	st, v = call(t, u, "POST", "/v1/boxes", tok, spec)
	if st != 201 || errCode(v) == model.ErrEmailUnverified {
		t.Fatalf("unverified owner without mail should create boxes: %d %v", st, v)
	}
}

// M15: the $5 free credit is granted at sign-up itself (wallet exists before
// anything reads /v1/billing), exactly once.
func TestReview1FreeCreditAtSignup(t *testing.T) {
	e := setupWith(t, func(c *manager.Config) {
		c.SignupMode = manager.SignupOpen
		c.Billing = billing.Config{Enabled: true, Provider: "fake", FreeCreditUSD: 5}
	}, 0)
	u := e.srv.URL
	call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "root@example.com", "password": "rootrootroot"})
	st, v := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "dan@example.com", "password": "password123"})
	if st != 201 {
		t.Fatalf("signup %d %v", st, v)
	}
	tok, ws := v["token"].(string), v["workspace"].(map[string]any)["id"].(string)
	wl, err := e.m.Store.GetWallet(context.Background(), ws)
	if err != nil || wl.BalanceCredits != model.USDToCredits(5) {
		t.Fatalf("wallet right after signup: %v %+v", err, wl)
	}
	st, b := call(t, u, "GET", "/v1/billing", tok, nil)
	if st != 200 || b["balance_usd"] != float64(5) || num(b["free_credit_credits"]) != float64(model.USDToCredits(5)) {
		t.Fatalf("billing %d %v", st, b)
	}
	// reading again does not grant twice
	if _, b := call(t, u, "GET", "/v1/billing", tok, nil); b["balance_usd"] != float64(5) {
		t.Fatalf("second read %v", b)
	}
}

// Review 1: on a pool host the box gets the requested container limits, not
// the host's size; the confirm step reads box_* and the box records the same.
func TestReview1PoolBoxSize(t *testing.T) {
	e := setupWith(t, nil, 1)
	ag, _ := e.agentClient("size-agent", 0)
	req := map[string]any{"cpu": 1, "ram_mb": 1024, "disk_gb": 3, "isolation": "container", "lifetime": "ephemeral", "duration_hours": 1}
	var rec manager.RecommendResult
	e.must(ag, "POST", "/recommend", map[string]any{"template": "base", "lifecycle": "task", "requirements": req}, &rec)
	if rec.Pick == nil || rec.Pick.Kind != selector.KindPool {
		t.Fatalf("pick %+v", rec.Pick)
	}
	if rec.Pick.BoxCPU != 1 || rec.Pick.BoxRAMMB != 1024 || rec.Pick.BoxDiskGB != 3 {
		t.Fatalf("pool pick box size %+v", rec.Pick.Option)
	}
	for _, o := range rec.Options {
		if o.BoxRAMMB == 0 || o.BoxCPU == 0 {
			t.Fatalf("option without box size %+v", o.Option)
		}
	}
	var b model.Box
	e.must(ag, "POST", "/boxes", map[string]any{"template": "base", "lifecycle": "task", "requirements": req}, &b)
	got := waitStatus(t, e.m, b.ID, model.StatusRunning, 20*time.Second)
	if got.Spec.CPU != rec.Pick.BoxCPU || got.Spec.RAMMB != rec.Pick.BoxRAMMB {
		t.Fatalf("box spec %+v vs pick box size %v/%v", got.Spec, rec.Pick.BoxCPU, rec.Pick.BoxRAMMB)
	}
}
