package e2e

// v2.4 growth (M17): invite codes with campaign / channel, bulk and emailed
// invites (also without a mail transport), waitlist join with UTM + ref and
// GET /v1/waitlist/me, personal referral codes and GET /v1/referrals/me,
// the referral reward on the referee's first completed top-up (granted once,
// rejected for the same sign-up IP), the waitlist share code carried over to
// the account, the funnel, the campaign table and the referral leaderboard.

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"boxmes/core/internal/billing"
	"boxmes/core/internal/manager"
)

// callIP is call() from a given client IP (X-Forwarded-For; no trusted
// proxies are configured in tests, so the first entry is the client).
func callIP(t *testing.T, base, method, path, token, ip string, body any) (int, map[string]any) {
	t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = strings.NewReader(string(b))
	}
	req, _ := http.NewRequest(method, base+path, rd)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Forwarded-For", ip)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	out := map[string]any{}
	raw, _ := io.ReadAll(resp.Body)
	json.Unmarshal(raw, &out)
	return resp.StatusCode, out
}

func walletCredits(t *testing.T, u, tok string) float64 {
	t.Helper()
	st, b := call(t, u, "GET", "/v1/billing", tok, nil)
	if st != 200 {
		t.Fatalf("billing %d %v", st, b)
	}
	return num(b["balance_credits"])
}

func TestV240Growth(t *testing.T) {
	mb := &mailbox{}
	e := setupWith(t, func(c *manager.Config) {
		c.Mailer = mb.send
		c.SignupMode = manager.SignupInvite
		c.Billing = billing.Config{Enabled: true, Provider: "fake", FreeCreditUSD: 1}
	}, 0)
	u, admin := e.srv.URL, "bx_admin_e2e"

	if st, h := call(t, u, "GET", "/v1/health", "", nil); st != 200 || h["schema"] != "010_growth.sql" {
		t.Fatalf("health %d %v", st, h)
	}
	if st, v := callIP(t, u, "POST", "/v1/auth/signup", "", "10.9.9.9", map[string]any{"email": "root@example.com", "password": "rootrootroot"}); st != 201 {
		t.Fatalf("root %d %v", st, v)
	}

	// ---- invite codes with campaign + channel; bulk; emailed ----
	st, inv := call(t, u, "POST", "/v1/admin/invites", admin, map[string]any{"campaign": "Launch Week", "channel": "X", "max_uses": 5})
	if st != 201 || inv["campaign"] != "launch-week" || inv["channel"] != "x" {
		t.Fatalf("invite %d %v", st, inv)
	}
	codeX := inv["code"].(string)
	if st, v := call(t, u, "POST", "/v1/admin/invites", admin, map[string]any{"campaign": "!!!"}); st != 400 || errCode(v) != "INVALID" {
		t.Fatalf("bad campaign %d %v", st, v)
	}
	st, bulk := call(t, u, "POST", "/v1/admin/invites/bulk", admin, map[string]any{"count": 3, "campaign": "launch-week", "channel": "discord", "expires_in_hours": 48})
	if st != 201 || num(bulk["count"]) != 3 {
		t.Fatalf("bulk %d %v", st, bulk)
	}
	bulkCodes := bulk["codes"].([]any)
	codeD := bulkCodes[0].(map[string]any)["code"].(string)
	if c := bulkCodes[1].(map[string]any); c["channel"] != "discord" || c["expires_at"] == nil {
		t.Fatalf("bulk code %v", c)
	}
	if st, v := call(t, u, "POST", "/v1/admin/invites/bulk", admin, map[string]any{"count": 0}); st != 400 {
		t.Fatalf("bulk 0 %d %v", st, v)
	}
	st, em := call(t, u, "POST", "/v1/admin/invites/email", admin, map[string]any{"text": "ann@example.com, ben@example.com\nnot-an-email\nann@example.com", "campaign": "partners"})
	if st != 200 || em["email_configured"] != true || em["email_not_configured"] != false || num(em["created"]) != 2 || num(em["sent"]) != 2 {
		t.Fatalf("email invites %d %v", st, em)
	}
	if rs := em["results"].([]any); len(rs) != 3 || rs[2].(map[string]any)["error"] == nil || !strings.Contains(fmt.Sprint(rs[0].(map[string]any)["link"]), "/signup?invite=") {
		t.Fatalf("email results %v", rs)
	}
	waitUntil(t, "invite mail", 3*time.Second, func() bool {
		mb.mu.Lock()
		defer mb.mu.Unlock()
		for _, m := range mb.msgs {
			if m.to == "ben@example.com" && strings.Contains(m.body, "invite=") {
				return true
			}
		}
		return false
	})

	// ---- waitlist: UTM, status token, share code, referrals ----
	st, w1 := call(t, u, "POST", "/v1/waitlist", "", map[string]any{"email": "wendy@example.com", "utm_source": "Twitter", "utm_campaign": "Launch-Week"})
	if st != 201 || num(w1["position"]) != 1 || w1["token"] == nil || w1["ref_code"] == nil || !strings.Contains(fmt.Sprint(w1["share_url"]), "/waitlist?ref=") {
		t.Fatalf("waitlist join %d %v", st, w1)
	}
	wTok, wRef := w1["token"].(string), w1["ref_code"].(string)
	st, w2 := call(t, u, "POST", "/v1/waitlist", "", map[string]any{"email": "walt@example.com", "ref": strings.ToLower(wRef)})
	if st != 201 || num(w2["position"]) != 2 || num(w2["total"]) != 2 {
		t.Fatalf("waitlist 2 %d %v", st, w2)
	}
	st, me := call(t, u, "GET", "/v1/waitlist/me?token="+wTok, "", nil)
	if st != 200 || num(me["position"]) != 1 || num(me["referrals"]) != 1 || me["email"] != "we***@example.com" || me["token"] != nil {
		t.Fatalf("waitlist me %d %v", st, me)
	}
	if st, v := call(t, u, "GET", "/v1/waitlist/me?token=wlt_nope", "", nil); st != 404 || errCode(v) != "NOT_FOUND" {
		t.Fatalf("bad token %d %v", st, v)
	}
	st, wl := call(t, u, "GET", "/v1/admin/waitlist?sort=referrals", admin, nil)
	if l := items(t, wl); st != 200 || len(l) != 2 || l[0]["email"] != "wendy@example.com" || num(l[0]["referrals"]) != 1 || num(l[1]["position"]) != 2 {
		t.Fatalf("admin waitlist %d %v", st, wl)
	}

	// ---- sign-ups: invite code (campaign), referral codes ----
	st, a := callIP(t, u, "POST", "/v1/auth/signup", "", "10.0.0.1", map[string]any{"email": "alice@example.com", "password": "password123", "invite_code": strings.ToLower(codeX), "utm_source": "x", "utm_medium": "social"})
	if st != 201 {
		t.Fatalf("alice %d %v", st, a)
	}
	aliceTok := a["token"].(string)
	st, ar := call(t, u, "GET", "/v1/referrals/me", aliceTok, nil)
	if st != 200 || ar["code"] == nil || !strings.Contains(fmt.Sprint(ar["link"]), "/signup?ref=") || num(ar["referrer_usd"]) != 5 || ar["enabled"] != true || num(ar["max_rewards"]) != 20 {
		t.Fatalf("alice referrals %d %v", st, ar)
	}
	aliceCode := ar["code"].(string)
	if st, v := call(t, u, "GET", "/v1/referrals/me", admin, nil); st != 401 {
		t.Fatalf("referrals with admin key %d %v", st, v)
	}
	// a referral code alone does not replace an invite code (BOXMES_REFERRAL_ADMITS off)
	if st, v := callIP(t, u, "POST", "/v1/auth/signup", "", "10.0.0.5", map[string]any{"email": "eve@example.com", "password": "password123", "ref": aliceCode}); st != 403 || errCode(v) != "POLICY_DENIED" {
		t.Fatalf("ref without code %d %v", st, v)
	}
	st, b := callIP(t, u, "POST", "/v1/auth/signup", "", "10.0.0.2", map[string]any{"email": "bob@example.com", "password": "password123", "invite_code": codeD, "ref": aliceCode})
	if st != 201 {
		t.Fatalf("bob %d %v", st, b)
	}
	bobTok := b["token"].(string)
	st, c := callIP(t, u, "POST", "/v1/auth/signup", "", "10.0.0.1", map[string]any{"email": "carol@example.com", "password": "password123", "invite_code": codeX, "ref": aliceCode})
	if st != 201 {
		t.Fatalf("carol %d %v", st, c)
	}
	carolTok := c["token"].(string)

	// ---- reward on the referee's first top-up; once; same IP rejected ----
	before := walletCredits(t, u, aliceTok)
	if st, ck := call(t, u, "POST", "/v1/billing/checkout", bobTok, map[string]any{"pack": "5"}); st != 201 || ck["status"] != "succeeded" {
		t.Fatalf("bob checkout %d %v", st, ck)
	}
	if got := walletCredits(t, u, aliceTok); got != before+500 {
		t.Fatalf("alice after bob topup %v (before %v)", got, before)
	}
	if st, ck := call(t, u, "POST", "/v1/billing/checkout", bobTok, map[string]any{"pack": "5"}); st != 201 || ck["status"] != "succeeded" {
		t.Fatalf("bob checkout 2 %d %v", st, ck)
	}
	if st, ck := call(t, u, "POST", "/v1/billing/checkout", carolTok, map[string]any{"pack": "5"}); st != 201 || ck["status"] != "succeeded" {
		t.Fatalf("carol checkout %d %v", st, ck)
	}
	if got := walletCredits(t, u, aliceTok); got != before+500 {
		t.Fatalf("alice rewarded twice or for same IP: %v (before %v)", got, before)
	}
	_, ar = call(t, u, "GET", "/v1/referrals/me", aliceTok, nil)
	if num(ar["signed_up"]) != 2 || num(ar["paid"]) != 2 || num(ar["rewarded"]) != 1 || num(ar["earned_usd"]) != 5 {
		t.Fatalf("alice referrals after %v", ar)
	}
	rewards := map[string]string{}
	for _, x := range ar["referred"].([]any) {
		r := x.(map[string]any)
		rewards[fmt.Sprint(r["email"])] = fmt.Sprint(r["reward"])
	}
	if rewards["bo***@example.com"] != "granted" || rewards["ca***@example.com"] != "rejected" {
		t.Fatalf("rewards %v", rewards)
	}

	// ---- waitlist → invited (top 1 by referrals) → share code carried over ----
	st, wi := call(t, u, "POST", "/v1/admin/waitlist/invite", admin, map[string]any{"count": 1, "sort": "referrals"})
	l := items(t, wi)
	if st != 200 || len(l) != 1 || l[0]["email"] != "wendy@example.com" || l[0]["sent"] != true {
		t.Fatalf("waitlist invite %d %v", st, wi)
	}
	_, wl = call(t, u, "GET", "/v1/admin/waitlist", admin, nil)
	if x := items(t, wl); x[0]["invited_at"] == nil {
		t.Fatalf("invited_at %v", x)
	}
	st, wd := callIP(t, u, "POST", "/v1/auth/signup", "", "10.0.0.3", map[string]any{"email": "wendy@example.com", "password": "password123", "invite_code": l[0]["code"]})
	if st != 201 {
		t.Fatalf("wendy %d %v", st, wd)
	}
	if _, wr := call(t, u, "GET", "/v1/referrals/me", wd["token"].(string), nil); wr["code"] != wRef {
		t.Fatalf("wendy code %v want %s", wr, wRef)
	}
	// walt (referred on the waitlist) signs up later: credited to wendy
	_, wi = call(t, u, "POST", "/v1/admin/waitlist/invite", admin, map[string]any{"emails": []string{"walt@example.com"}})
	st, wa := callIP(t, u, "POST", "/v1/auth/signup", "", "10.0.0.4", map[string]any{"email": "walt@example.com", "password": "password123", "invite_code": items(t, wi)[0]["code"]})
	if st != 201 {
		t.Fatalf("walt %d %v", st, wa)
	}
	if _, wr := call(t, u, "GET", "/v1/referrals/me", wd["token"].(string), nil); num(wr["signed_up"]) != 1 {
		t.Fatalf("wendy referred %v", wr)
	}

	// ---- funnel, campaigns, leaderboard, invite stats ----
	st, f := call(t, u, "GET", "/v1/admin/growth/funnel?campaign=launch-week", admin, nil)
	if st != 200 {
		t.Fatalf("funnel %d %v", st, f)
	}
	stages := map[string]float64{}
	for _, x := range f["stages"].([]any) {
		s := x.(map[string]any)
		stages[s["key"].(string)] = num(s["count"])
	}
	// launch-week: codeX (5 seats) + 3 bulk codes; alice, carol (x), bob (discord)
	if num(f["codes"]) != 4 || stages["issued"] != 8 || stages["signed_up"] != 3 || stages["paid"] != 2 || stages["verified"] != 0 || num(f["redeemed"]) != 3 {
		t.Fatalf("funnel launch-week %v", f)
	}
	if st, f := call(t, u, "GET", "/v1/admin/growth/funnel?campaign=launch-week&channel=discord", admin, nil); st != 200 || num(f["codes"]) != 3 || num(f["referred"]) != 1 {
		t.Fatalf("funnel discord %d %v", st, f)
	}
	if st, f := call(t, u, "GET", "/v1/admin/growth/funnel?from=2000-01-01&to=2000-01-02", admin, nil); st != 200 || num(f["codes"]) != 0 {
		t.Fatalf("funnel range %d %v", st, f)
	}
	if st, v := call(t, u, "GET", "/v1/admin/growth/funnel?from=yesterday", admin, nil); st != 400 {
		t.Fatalf("bad date %d %v", st, v)
	}
	st, cs := call(t, u, "GET", "/v1/admin/growth/campaigns", admin, nil)
	found := false
	for _, r := range items(t, cs) {
		if r["campaign"] == "launch-week" && r["channel"] == "x" {
			found = num(r["signed_up"]) == 2 && num(r["seats"]) == 5 && num(r["paid"]) == 1 // carol
		}
	}
	if st != 200 || !found {
		t.Fatalf("campaigns %d %v", st, cs)
	}
	st, lb := call(t, u, "GET", "/v1/admin/growth/referrals", admin, nil)
	if x := items(t, lb); st != 200 || len(x) < 2 || x[0]["email"] != "alice@example.com" || num(x[0]["signed_up"]) != 2 || num(x[0]["rewarded"]) != 1 || num(x[0]["rejected"]) != 1 {
		t.Fatalf("leaderboard %d %v", st, lb)
	}
	_, il := call(t, u, "GET", "/v1/admin/invites", admin, nil)
	for _, x := range items(t, il) {
		if x["code"] == codeX {
			if s := x["stats"].(map[string]any); num(s["signed_up"]) != 2 || num(s["paid"]) != 1 {
				t.Fatalf("invite stats %v", x)
			}
		}
	}
	// non-admins cannot read growth data
	if st, _ := call(t, u, "GET", "/v1/admin/growth/funnel", aliceTok, nil); st != 401 && st != 403 {
		t.Fatalf("alice funnel %d", st)
	}
}

// Without a mail transport, emailed invites still create and return codes.
func TestV240GrowthNoMail(t *testing.T) {
	e := setupWith(t, func(c *manager.Config) { c.SignupMode = manager.SignupInvite }, 0)
	st, em := call(t, e.srv.URL, "POST", "/v1/admin/invites/email", "bx_admin_e2e", map[string]any{"emails": []string{"x@example.com"}, "channel": "newsletter"})
	if st != 200 || em["email_not_configured"] != true || num(em["created"]) != 1 || num(em["sent"]) != 0 {
		t.Fatalf("no mail %d %v", st, em)
	}
	r := em["results"].([]any)[0].(map[string]any)
	if r["code"] == nil || r["sent"] != false {
		t.Fatalf("result %v", r)
	}
	// the waitlist join works without mail too (token still returned)
	if st, w := call(t, e.srv.URL, "POST", "/v1/waitlist", "", map[string]any{"email": "q@example.com"}); st != 201 || w["token"] == nil {
		t.Fatalf("join %d %v", st, w)
	}
}
