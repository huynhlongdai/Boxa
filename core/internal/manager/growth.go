package manager

// v2.4 growth (M17): campaigns + channels on invite codes, UTM / referral
// attribution at sign-up and waitlist join, personal referral codes with a
// credit reward on the referee's first completed top-up, waitlist status by
// token, the admin funnel and campaign table, bulk and emailed invites.

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"boxmes/core/internal/model"
	"boxmes/core/internal/secret"
	"boxmes/core/internal/store"
)

// GrowthConfig is the M17 configuration (env BOXMES_REFERRAL_*).
type GrowthConfig struct {
	ReferralsOff  bool    // BOXMES_REFERRALS=off: no rewards (codes and attribution still work)
	ReferrerUSD   float64 // BOXMES_REFERRAL_REFERRER_USD (default 5): credit to the referrer
	RefereeUSD    float64 // BOXMES_REFERRAL_REFEREE_USD (default 0): credit to the referee
	CreditDays    int     // BOXMES_REFERRAL_CREDIT_DAYS (default: BOXMES_BILLING_FREE_CREDIT_DAYS, like promo credit)
	MaxRewards    int     // BOXMES_REFERRAL_MAX_REWARDS (default 20): granted rewards per referrer
	Admits        bool    // BOXMES_REFERRAL_ADMITS=on: a referral code stands in for an invite code in invite mode
	creditDaysSet bool
	refereeSet    bool
	referrerSet   bool
}

// GrowthFromEnv reads the M17 settings.
func GrowthFromEnv() GrowthConfig {
	c := GrowthConfig{ReferralsOff: strings.EqualFold(strings.TrimSpace(os.Getenv("BOXMES_REFERRALS")), "off"), Admits: envOn("BOXMES_REFERRAL_ADMITS")}
	if v, err := strconv.ParseFloat(strings.TrimSpace(os.Getenv("BOXMES_REFERRAL_REFERRER_USD")), 64); err == nil && v >= 0 {
		c.ReferrerUSD, c.referrerSet = v, true
	}
	if v, err := strconv.ParseFloat(strings.TrimSpace(os.Getenv("BOXMES_REFERRAL_REFEREE_USD")), 64); err == nil && v >= 0 {
		c.RefereeUSD, c.refereeSet = v, true
	}
	if v, err := strconv.Atoi(strings.TrimSpace(os.Getenv("BOXMES_REFERRAL_CREDIT_DAYS"))); err == nil && v >= 0 {
		c.CreditDays, c.creditDaysSet = v, true
	}
	if v, err := strconv.Atoi(strings.TrimSpace(os.Getenv("BOXMES_REFERRAL_MAX_REWARDS"))); err == nil && v > 0 {
		c.MaxRewards = v
	}
	return c
}

// SetAmounts sets the reward amounts explicitly (tests, embedding).
func (c *GrowthConfig) SetAmounts(referrer, referee float64) {
	c.ReferrerUSD, c.RefereeUSD, c.referrerSet, c.refereeSet = referrer, referee, true, true
}

func (c *GrowthConfig) defaults(freeCreditDays int) {
	if !c.referrerSet && c.ReferrerUSD == 0 {
		c.ReferrerUSD = 5
	}
	if !c.creditDaysSet && c.CreditDays == 0 {
		c.CreditDays = freeCreditDays
	}
	if c.MaxRewards <= 0 {
		c.MaxRewards = 20
	}
}

// ---- codes, slugs, attribution input ----

func newReferralCode() string {
	r := secret.RandHex(6)
	var b strings.Builder
	b.WriteString("R")
	for i := 0; i < 6; i++ {
		var v int
		fmt.Sscanf(r[i*2:i*2+2], "%02x", &v)
		b.WriteByte(inviteAlphabet[v%len(inviteAlphabet)])
	}
	return b.String()
}

// freshRefCode picks a referral / share code no user or waitlist entry has.
func (m *Manager) freshRefCode(ctx context.Context) string {
	for i := 0; i < 8; i++ {
		c := newReferralCode()
		if !m.Store.RefCodeExists(ctx, c) {
			return c
		}
	}
	return newReferralCode() + newReferralCode()[1:3]
}

// growthSlug normalises a campaign / channel / UTM value: lower case,
// letters, digits, - _ . only, at most 60 characters.
func growthSlug(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	for _, c := range s {
		switch {
		case c >= 'a' && c <= 'z', c >= '0' && c <= '9', c == '-', c == '_', c == '.':
			b.WriteRune(c)
		case c == ' ' || c == '/' || c == '+':
			b.WriteByte('-')
		}
		if b.Len() >= 60 {
			break
		}
	}
	return b.String()
}

func validSlug(field, s string) (string, error) {
	v := growthSlug(s)
	if strings.TrimSpace(s) != "" && v == "" {
		return "", model.E(model.ErrInvalid, "%s may only use letters, digits, - _ .", field)
	}
	return v, nil
}

func ipHash(ip string) string {
	if ip == "" {
		return ""
	}
	return secret.Hash("boxmes-ip:" + ip)[:24]
}

// cleanRef normalises a referral code from a link (?ref=).
func cleanRef(s string) string {
	s = strings.ToUpper(strings.TrimSpace(s))
	if len(s) > 40 {
		return ""
	}
	for _, c := range s {
		if !(c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return ""
		}
	}
	return s
}

// Attribution is the UTM + referral part of sign-up and waitlist inputs.
type Attribution struct {
	Ref         string `json:"ref,omitempty"` // referral code from ?ref=
	UTMSource   string `json:"utm_source,omitempty"`
	UTMMedium   string `json:"utm_medium,omitempty"`
	UTMCampaign string `json:"utm_campaign,omitempty"`
}

func (a Attribution) clean() Attribution {
	return Attribution{Ref: cleanRef(a.Ref), UTMSource: growthSlug(a.UTMSource), UTMMedium: growthSlug(a.UTMMedium), UTMCampaign: growthSlug(a.UTMCampaign)}
}

// ---- links ----

func (m *Manager) referralLink(code string) string {
	return m.dashboardURL("/signup", url.Values{"ref": {code}})
}

func (m *Manager) waitlistLink(code string) string {
	return m.dashboardURL("/waitlist", url.Values{"ref": {code}})
}

func maskEmail(e string) string {
	at := strings.LastIndex(e, "@")
	if at < 1 {
		return "***"
	}
	local, dom := e[:at], e[at+1:]
	if len(local) <= 2 {
		return local[:1] + "***@" + dom
	}
	return local[:2] + "***@" + dom
}

// ---- waitlist ----

// WaitlistStatus is the public view of one waitlist entry.
type WaitlistStatus struct {
	OK        bool       `json:"ok"`
	Email     string     `json:"email"`
	Position  int        `json:"position,omitempty"`
	Total     int        `json:"total,omitempty"`
	Token     string     `json:"token,omitempty"` // only in the join answer
	RefCode   string     `json:"ref_code,omitempty"`
	ShareURL  string     `json:"share_url,omitempty"`
	Referrals int        `json:"referrals"`
	Invited   bool       `json:"invited"`
	JoinedAt  *time.Time `json:"joined_at,omitempty"`
}

func (m *Manager) waitlistStatus(ctx context.Context, email string) (*WaitlistStatus, error) {
	list, err := m.Store.ListWaitlist(ctx)
	if err != nil {
		return nil, err
	}
	uses, _ := m.Store.CountRefCodeUses(ctx)
	for i, e := range list {
		if e.Email != email {
			continue
		}
		t := e.CreatedAt
		st := &WaitlistStatus{OK: true, Email: maskEmail(email), Position: i + 1, Total: len(list), RefCode: e.RefCode,
			Referrals: uses[e.RefCode], Invited: e.InvitedAt != nil, JoinedAt: &t}
		if e.RefCode != "" {
			st.ShareURL = m.waitlistLink(e.RefCode)
		}
		return st, nil
	}
	return nil, model.ErrNoRows
}

// WaitlistMe answers GET /v1/waitlist/me?token= (the link from the join
// answer and the confirmation mail).
func (m *Manager) WaitlistMe(ctx context.Context, token string) (*WaitlistStatus, error) {
	token = strings.TrimSpace(token)
	e, err := m.Store.GetWaitlistByToken(ctx, secret.Hash(token))
	if token == "" || err != nil {
		return nil, model.EH(model.ErrNotFound, "Join the waitlist again (POST /v1/waitlist) to get a new status link; an account that already signed up is no longer on the list.", "waitlist entry not found")
	}
	return m.waitlistStatus(ctx, e.Email)
}

// ---- referrals ----

// ReferralView is GET /v1/referrals/me.
type ReferralView struct {
	Code          string          `json:"code"`
	Link          string          `json:"link"`
	WaitlistLink  string          `json:"waitlist_link"`
	SignedUp      int             `json:"signed_up"`
	Paid          int             `json:"paid"`
	Rewarded      int             `json:"rewarded"`
	EarnedCredits int64           `json:"earned_credits"`
	EarnedUSD     float64         `json:"earned_usd"`
	ReferrerUSD   float64         `json:"referrer_usd"`
	RefereeUSD    float64         `json:"referee_usd"`
	CreditDays    int             `json:"credit_days"`
	MaxRewards    int             `json:"max_rewards"`
	Enabled       bool            `json:"enabled"` // rewards are paid (billing on, referrals not off)
	Referred      []*ReferredUser `json:"referred"`
}

// ReferredUser is one account that signed up with the caller's code.
type ReferredUser struct {
	Email    string    `json:"email"` // masked
	JoinedAt time.Time `json:"joined_at"`
	Verified bool      `json:"verified"`
	Paid     bool      `json:"paid"`
	Reward   string    `json:"reward,omitempty"` // granted | rejected | capped | "" (not decided yet)
	Credits  int64     `json:"credits,omitempty"`
}

// ensureReferralCode returns the user's code, creating one on first use.
func (m *Manager) ensureReferralCode(ctx context.Context, userID string) (string, error) {
	if c, err := m.Store.GetReferralCode(ctx, userID); err == nil && c != "" {
		return c, nil
	}
	for i := 0; i < 5; i++ {
		c, err := m.Store.PutReferralCode(ctx, userID, m.freshRefCode(ctx), time.Now().UTC())
		if err != nil {
			return "", err
		}
		if c != "" {
			return c, nil
		}
	}
	return "", fmt.Errorf("could not allocate a referral code")
}

func (m *Manager) rewardsOn() bool { return m.billingOn() && !m.Cfg.Growth.ReferralsOff }

// ReferralsMe is GET /v1/referrals/me for a signed-in user.
func (m *Manager) ReferralsMe(ctx context.Context, p *Principal) (*ReferralView, error) {
	if err := requireUser(p); err != nil {
		return nil, err
	}
	code, err := m.ensureReferralCode(ctx, p.UserID)
	if err != nil {
		return nil, err
	}
	g := m.Cfg.Growth
	v := &ReferralView{Code: code, Link: m.referralLink(code), WaitlistLink: m.waitlistLink(code),
		ReferrerUSD: g.ReferrerUSD, RefereeUSD: g.RefereeUSD, CreditDays: g.CreditDays, MaxRewards: g.MaxRewards,
		Enabled: m.rewardsOn(), Referred: []*ReferredUser{}}
	rewards, _ := m.Store.ListReferralRewards(ctx, p.UserID)
	byReferee := map[string]*model.ReferralReward{}
	for _, r := range rewards {
		byReferee[r.RefereeUserID] = r
		if r.Status == model.RewardGranted {
			v.Rewarded++
			v.EarnedCredits += r.ReferrerCredits
		}
	}
	v.EarnedUSD = model.CreditsToUSD(v.EarnedCredits)
	attrs, _ := m.Store.ListAttributions(ctx)
	paid := m.paidUsers(ctx)
	for _, a := range attrs {
		if a.ReferredBy != p.UserID {
			continue
		}
		u, err := m.Store.GetUser(ctx, a.UserID)
		if err != nil {
			continue
		}
		ru := &ReferredUser{Email: maskEmail(u.Email), JoinedAt: u.CreatedAt, Verified: u.EmailVerified, Paid: paid[u.ID]}
		if r := byReferee[u.ID]; r != nil {
			ru.Reward, ru.Credits = r.Status, r.ReferrerCredits
		}
		v.SignedUp++
		if ru.Paid {
			v.Paid++
		}
		v.Referred = append(v.Referred, ru)
	}
	sort.Slice(v.Referred, func(i, j int) bool { return v.Referred[i].JoinedAt.After(v.Referred[j].JoinedAt) })
	return v, nil
}

// paidUsers: owners of a workspace with a completed paid top-up.
func (m *Manager) paidUsers(ctx context.Context) map[string]bool {
	out := map[string]bool{}
	wallets, err := m.Store.ListWallets(ctx)
	if err != nil {
		return out
	}
	paidWS := map[string]bool{}
	for _, w := range wallets {
		if w.LifetimeTopupCredits > 0 {
			paidWS[w.WorkspaceID] = true
		}
	}
	if len(paidWS) == 0 {
		return out
	}
	wss, _ := m.Store.ListWorkspaces(ctx)
	for _, w := range wss {
		if paidWS[w.ID] && w.OwnerUserID != "" {
			out[w.OwnerUserID] = true
		}
	}
	return out
}

// ownedWorkspace is the user's oldest owned workspace (where a referrer's
// reward lands).
func (m *Manager) ownedWorkspace(ctx context.Context, userID string) *model.Workspace {
	wss, err := m.Store.ListUserWorkspaces(ctx, userID)
	if err != nil {
		return nil
	}
	var best *model.Workspace
	for _, w := range wss {
		if w.OwnerUserID == userID && w.Status != "suspended" && (best == nil || w.CreatedAt.Before(best.CreatedAt)) {
			best = w
		}
	}
	return best
}

// referralOnTopup runs after a paid top-up is credited to ws: when the
// workspace owner signed up with someone's referral code and this is the
// first top-up, the referral reward is decided once (granted, rejected by
// the anti-abuse checks, or capped).
func (m *Manager) referralOnTopup(ctx context.Context, ws string) {
	if !m.rewardsOn() {
		return
	}
	w, err := m.Store.GetWorkspace(ctx, ws)
	if err != nil || w.OwnerUserID == "" {
		return
	}
	referee, err := m.Store.GetUser(ctx, w.OwnerUserID)
	if err != nil || referee.ReferredBy == "" {
		return
	}
	referrer, err := m.Store.GetUser(ctx, referee.ReferredBy)
	if err != nil {
		return
	}
	g := m.Cfg.Growth
	r := &model.ReferralReward{ID: secret.ID("rrw"), ReferrerUserID: referrer.ID, RefereeUserID: referee.ID,
		RefereeWorkspaceID: ws, Status: model.RewardGranted, CreatedAt: time.Now().UTC()}
	ra, _ := m.Store.GetAttribution(ctx, referrer.ID)
	ea, _ := m.Store.GetAttribution(ctx, referee.ID)
	rws := m.ownedWorkspace(ctx, referrer.ID)
	switch {
	case referrer.ID == referee.ID || store.CanonEmail(referrer.Email) == store.CanonEmail(referee.Email):
		r.Status, r.Reason = model.RewardRejected, "self_referral"
	case rws != nil && rws.ID == ws:
		r.Status, r.Reason = model.RewardRejected, "self_referral"
	case ra != nil && ea != nil && ra.IPHash != "" && ra.IPHash == ea.IPHash:
		r.Status, r.Reason = model.RewardRejected, "same_ip"
	case m.IsDisposableEmail(referee.Email) || m.IsDisposableEmail(referrer.Email):
		r.Status, r.Reason = model.RewardRejected, "disposable_email"
	case rws == nil:
		r.Status, r.Reason = model.RewardRejected, "no_referrer_workspace"
	}
	if r.Status == model.RewardGranted {
		if n, _ := m.Store.CountReferralRewards(ctx, referrer.ID, model.RewardGranted); n >= g.MaxRewards {
			r.Status, r.Reason = model.RewardCapped, fmt.Sprintf("cap %d reached", g.MaxRewards)
		}
	}
	if r.Status == model.RewardGranted {
		r.ReferrerWorkspaceID = rws.ID
		r.ReferrerCredits = model.USDToCredits(g.ReferrerUSD)
		r.RefereeCredits = model.USDToCredits(g.RefereeUSD)
	}
	ok, err := m.Store.InsertReferralReward(ctx, r)
	if err != nil || !ok {
		return // decided before (one decision per referee)
	}
	if r.Status != model.RewardGranted {
		m.EmitData(ctx, "billing", "", "", "referral.rejected", "referral reward for "+referee.Email+" not granted: "+r.Reason, nil,
			map[string]any{"referrer_user_id": referrer.ID, "referee_user_id": referee.ID, "reason": r.Reason, "status": r.Status})
		return
	}
	var exp *time.Time
	if g.CreditDays > 0 {
		e := time.Now().UTC().Add(time.Duration(g.CreditDays) * 24 * time.Hour)
		exp = &e
	}
	grant := func(target string, credits int64, note string) {
		if credits <= 0 || !m.billable(ctx, target) {
			return
		}
		if _, err := m.wallet(ctx, target); err != nil {
			return
		}
		t := &model.CreditTx{WorkspaceID: target, Type: model.TxGrant, AmountCredits: credits, ExpiresAt: exp,
			IdempotencyKey: "referral:" + target + ":" + referee.ID, Note: note, Actor: "referral", Ref: r.ID}
		if _, dup, err := m.Store.ApplyCredit(ctx, t); err == nil && !dup {
			m.EmitWS(ctx, target, "referral", "", "", "billing.granted", fmt.Sprintf("%s %s", note, usd(credits)), nil,
				map[string]any{"amount_credits": credits, "reason": "referral"})
			m.afterCredit(ctx, target)
		}
	}
	grant(rws.ID, r.ReferrerCredits, "referral reward ("+maskEmail(referee.Email)+")")
	grant(ws, r.RefereeCredits, "referral welcome credit")
	m.EmitData(ctx, "billing", "", "", "referral.rewarded", "referral reward for "+referrer.Email+" (referee "+referee.Email+")", nil,
		map[string]any{"referrer_user_id": referrer.ID, "referee_user_id": referee.ID, "referrer_credits": r.ReferrerCredits, "referee_credits": r.RefereeCredits})
}

// ---- admin: invites in bulk, emailed invites ----

// BulkInviteInput is POST /v1/admin/invites/bulk.
type BulkInviteInput struct {
	Count          int    `json:"count"` // 1..1000
	Campaign       string `json:"campaign"`
	Channel        string `json:"channel"`
	MaxUses        int    `json:"max_uses"`         // per code, default 1
	ExpiresInHours int    `json:"expires_in_hours"` // 0 = never
	Note           string `json:"note"`
}

// BulkInviteResult lists the new codes.
type BulkInviteResult struct {
	Count int                 `json:"count"`
	Codes []*model.InviteCode `json:"codes"`
}

func (m *Manager) BulkInvites(ctx context.Context, p *Principal, in BulkInviteInput) (*BulkInviteResult, error) {
	if err := requirePlatformAdmin(p); err != nil {
		return nil, err
	}
	if in.Count < 1 || in.Count > 1000 {
		return nil, model.E(model.ErrInvalid, "count must be 1..1000")
	}
	out := &BulkInviteResult{Codes: []*model.InviteCode{}}
	for i := 0; i < in.Count; i++ {
		c, err := m.CreateInvite(ctx, p, InviteInput{MaxUses: in.MaxUses, ExpiresInHours: in.ExpiresInHours, Note: in.Note, Campaign: in.Campaign, Channel: in.Channel})
		if err != nil {
			if i == 0 {
				return nil, err
			}
			break
		}
		out.Codes = append(out.Codes, c)
	}
	out.Count = len(out.Codes)
	return out, nil
}

// EmailInvitesInput is POST /v1/admin/invites/email: one single-use code
// per address.
type EmailInvitesInput struct {
	Emails         []string `json:"emails"`
	Text           string   `json:"text"` // or a pasted list: commas, spaces, new lines
	Campaign       string   `json:"campaign"`
	Channel        string   `json:"channel"`
	ExpiresInHours int      `json:"expires_in_hours"` // default 14 days
	Note           string   `json:"note"`
}

// EmailInviteResult is one address of an emailed batch.
type EmailInviteResult struct {
	Email    string `json:"email"`
	Code     string `json:"code,omitempty"`
	InviteID string `json:"invite_id,omitempty"`
	Link     string `json:"link,omitempty"`
	Sent     bool   `json:"sent"`
	Error    string `json:"error,omitempty"`
}

// EmailInvitesResult: when no mail transport is configured the codes are
// still created and returned with email_not_configured=true (hand them out
// another way).
type EmailInvitesResult struct {
	EmailConfigured    bool                 `json:"email_configured"`
	EmailNotConfigured bool                 `json:"email_not_configured"`
	Created            int                  `json:"created"`
	Sent               int                  `json:"sent"`
	Results            []*EmailInviteResult `json:"results"`
}

// splitEmails reads addresses from a pasted list.
func splitEmails(list []string, text string) []string {
	seen := map[string]bool{}
	out := []string{}
	add := func(s string) {
		s = strings.Trim(strings.TrimSpace(s), "<>\"'")
		if s == "" {
			return
		}
		k := strings.ToLower(s)
		if !seen[k] {
			seen[k] = true
			out = append(out, s)
		}
	}
	for _, e := range list {
		add(e)
	}
	for _, f := range strings.FieldsFunc(text, func(r rune) bool { return r == ',' || r == ';' || r == '\n' || r == '\r' || r == '\t' || r == ' ' }) {
		add(f)
	}
	return out
}

func (m *Manager) EmailInvites(ctx context.Context, p *Principal, in EmailInvitesInput) (*EmailInvitesResult, error) {
	if err := requirePlatformAdmin(p); err != nil {
		return nil, err
	}
	emails := splitEmails(in.Emails, in.Text)
	if len(emails) == 0 {
		return nil, model.E(model.ErrInvalid, "give at least one email address")
	}
	if len(emails) > 500 {
		return nil, model.E(model.ErrInvalid, "at most 500 addresses per batch")
	}
	if in.ExpiresInHours == 0 {
		in.ExpiresInHours = 14 * 24
	}
	mailOK := m.mailConfigured(ctx)
	out := &EmailInvitesResult{EmailConfigured: mailOK, EmailNotConfigured: !mailOK, Results: []*EmailInviteResult{}}
	for _, raw := range emails {
		res := &EmailInviteResult{Email: raw}
		out.Results = append(out.Results, res)
		e, err := cleanEmail(raw)
		if err != nil {
			res.Error = err.Error()
			continue
		}
		res.Email = e
		note := in.Note
		if note == "" {
			note = "email " + e
		}
		c, err := m.CreateInvite(ctx, p, InviteInput{MaxUses: 1, ExpiresInHours: in.ExpiresInHours, Note: note, Campaign: in.Campaign, Channel: in.Channel})
		if err != nil {
			res.Error = err.Error()
			continue
		}
		out.Created++
		res.Code, res.InviteID, res.Link = c.Code, c.ID, m.dashboardURL("/signup", url.Values{"invite": {c.Code}})
		if mailOK {
			m.mailInvite(ctx, e, c)
			res.Sent = true
			out.Sent++
		}
	}
	return out, nil
}

// ---- admin: waitlist ----

// WaitlistAdminView adds position + referral counts to each entry; sort is
// joined (default, oldest first) or referrals (most first).
func (m *Manager) waitlistAdmin(ctx context.Context, sortBy string) ([]*model.WaitlistEntry, error) {
	list, err := m.Store.ListWaitlist(ctx)
	if err != nil {
		return nil, err
	}
	uses, _ := m.Store.CountRefCodeUses(ctx)
	for i, e := range list {
		e.Position = i + 1
		e.Referrals = uses[e.RefCode]
	}
	if sortBy == "referrals" {
		sort.SliceStable(list, func(i, j int) bool { return list[i].Referrals > list[j].Referrals })
	}
	return list, nil
}

// ---- admin: funnel + campaigns ----

// GrowthFilter narrows the funnel: campaign / channel ("none" = no value),
// sign-ups and codes created in [From, To).
type GrowthFilter struct {
	Campaign, Channel string
	From, To          time.Time
}

// FunnelStage is one step of the funnel.
type FunnelStage struct {
	Key      string `json:"key"` // issued | signed_up | verified | first_box | retained_7d | paid
	Count    int    `json:"count"`
	Eligible int    `json:"eligible,omitempty"` // retained_7d: sign-ups at least 7 days old
}

// Funnel is GET /v1/admin/growth/funnel.
type Funnel struct {
	Campaign       string        `json:"campaign,omitempty"`
	Channel        string        `json:"channel,omitempty"`
	From           *time.Time    `json:"from,omitempty"`
	To             *time.Time    `json:"to,omitempty"`
	Codes          int           `json:"codes"`    // invite codes issued
	Seats          int           `json:"seats"`    // sum of their max_uses (= the "issued" stage)
	Redeemed       int           `json:"redeemed"` // uses of those codes
	WaitlistJoined int           `json:"waitlist_joined"`
	Referred       int           `json:"referred"` // sign-ups credited to a referrer
	Stages         []FunnelStage `json:"stages"`
}

// CampaignRow is one campaign × channel of GET /v1/admin/growth/campaigns.
type CampaignRow struct {
	Campaign       string     `json:"campaign"`
	Channel        string     `json:"channel"`
	Codes          int        `json:"codes"`
	Seats          int        `json:"seats"`
	Redeemed       int        `json:"redeemed"`
	WaitlistJoined int        `json:"waitlist_joined"`
	SignedUp       int        `json:"signed_up"`
	Verified       int        `json:"verified"`
	FirstBox       int        `json:"first_box"`
	Retained7d     int        `json:"retained_7d"`
	Eligible7d     int        `json:"eligible_7d"`
	Paid           int        `json:"paid"`
	LastSignupAt   *time.Time `json:"last_signup_at,omitempty"`
	CreatedAt      *time.Time `json:"created_at,omitempty"` // first code of the campaign
}

// growthUser is one account with its funnel flags.
type growthUser struct {
	u                                     *model.User
	campaign, channel, inviteID, referrer string
	verified, firstBox, eligible, retain  bool
	paid, waitlist                        bool
}

func (m *Manager) growthUsers(ctx context.Context, now time.Time) ([]*growthUser, error) {
	users, err := m.Store.ListUsers(ctx)
	if err != nil {
		return nil, err
	}
	attrs, _ := m.Store.ListAttributions(ctx)
	byUser := map[string]*model.SignupAttribution{}
	for _, a := range attrs {
		byUser[a.UserID] = a
	}
	wss, _ := m.Store.ListWorkspaces(ctx)
	owned := map[string][]string{}
	for _, w := range wss {
		if w.OwnerUserID != "" {
			owned[w.OwnerUserID] = append(owned[w.OwnerUserID], w.ID)
		}
	}
	firstBox, _ := m.Store.FirstBoxByWorkspace(ctx)
	activity, _ := m.Store.LastActivityByWorkspace(ctx)
	sessions, _ := m.Store.LastSessionByUser(ctx)
	paid := m.paidUsers(ctx)
	out := []*growthUser{}
	for _, u := range users {
		if u.PlatformAdmin {
			continue // the operator is not a growth number
		}
		g := &growthUser{u: u, verified: u.EmailVerified, paid: paid[u.ID], referrer: u.ReferredBy}
		if a := byUser[u.ID]; a != nil {
			g.campaign, g.channel, g.inviteID, g.waitlist = a.Campaign, a.Channel, a.InviteCodeID, a.WaitlistJoinedAt != nil
		}
		mark := u.CreatedAt.Add(7 * 24 * time.Hour)
		g.eligible = !now.Before(mark)
		last := sessions[u.ID]
		for _, ws := range owned[u.ID] {
			if _, ok := firstBox[ws]; ok {
				g.firstBox = true
			}
			if t := activity[ws]; t.After(last) {
				last = t
			}
		}
		g.retain = g.eligible && !last.Before(mark)
		out = append(out, g)
	}
	return out, nil
}

func matchSlug(want, have string) bool {
	switch want {
	case "":
		return true
	case "none", "-":
		return have == ""
	}
	return want == have
}

func inRange(t time.Time, f GrowthFilter) bool {
	return (f.From.IsZero() || !t.Before(f.From)) && (f.To.IsZero() || t.Before(f.To))
}

func optTime(t time.Time) *time.Time {
	if t.IsZero() {
		return nil
	}
	return &t
}

func (m *Manager) GrowthFunnel(ctx context.Context, p *Principal, f GrowthFilter) (*Funnel, error) {
	if err := requirePlatformAdmin(p); err != nil {
		return nil, err
	}
	f.Campaign, f.Channel = growthSlugOrNone(f.Campaign), growthSlugOrNone(f.Channel)
	now := time.Now().UTC()
	out := &Funnel{Campaign: f.Campaign, Channel: f.Channel, From: optTime(f.From), To: optTime(f.To)}
	codes, err := m.Store.ListInviteCodes(ctx)
	if err != nil {
		return nil, err
	}
	for _, c := range codes {
		if matchSlug(f.Campaign, c.Campaign) && matchSlug(f.Channel, c.Channel) && inRange(c.CreatedAt, f) {
			out.Codes++
			out.Seats += c.MaxUses
			out.Redeemed += c.Uses
		}
	}
	wl, _ := m.Store.ListWaitlist(ctx)
	for _, e := range wl {
		camp, ch := wlSlugs(e)
		if matchSlug(f.Campaign, camp) && matchSlug(f.Channel, ch) && inRange(e.CreatedAt, f) {
			out.WaitlistJoined++
		}
	}
	gus, err := m.growthUsers(ctx, now)
	if err != nil {
		return nil, err
	}
	var su, ve, fb, re, el, pa int
	for _, g := range gus {
		if !matchSlug(f.Campaign, g.campaign) || !matchSlug(f.Channel, g.channel) || !inRange(g.u.CreatedAt, f) {
			continue
		}
		su++
		if g.waitlist {
			out.WaitlistJoined++
		}
		if g.referrer != "" {
			out.Referred++
		}
		if g.verified {
			ve++
		}
		if g.firstBox {
			fb++
		}
		if g.eligible {
			el++
		}
		if g.retain {
			re++
		}
		if g.paid {
			pa++
		}
	}
	out.Stages = []FunnelStage{{Key: "issued", Count: out.Seats}, {Key: "signed_up", Count: su}, {Key: "verified", Count: ve},
		{Key: "first_box", Count: fb}, {Key: "retained_7d", Count: re, Eligible: el}, {Key: "paid", Count: pa}}
	return out, nil
}

func growthSlugOrNone(s string) string {
	if t := strings.ToLower(strings.TrimSpace(s)); t == "none" || t == "-" {
		return "none"
	}
	return growthSlug(s)
}

// wlSlugs is the campaign / channel a waitlist entry is counted under.
func wlSlugs(e *model.WaitlistEntry) (string, string) {
	ch := e.UTMSource
	if ch == "" && e.ReferredCode != "" {
		ch = "referral"
	}
	return e.UTMCampaign, ch
}

func (m *Manager) GrowthCampaigns(ctx context.Context, p *Principal, f GrowthFilter) ([]*CampaignRow, error) {
	if err := requirePlatformAdmin(p); err != nil {
		return nil, err
	}
	rows := map[string]*CampaignRow{}
	row := func(camp, ch string) *CampaignRow {
		k := camp + "\x00" + ch
		r := rows[k]
		if r == nil {
			r = &CampaignRow{Campaign: camp, Channel: ch}
			rows[k] = r
		}
		return r
	}
	codes, err := m.Store.ListInviteCodes(ctx)
	if err != nil {
		return nil, err
	}
	for _, c := range codes {
		if !inRange(c.CreatedAt, f) {
			continue
		}
		r := row(c.Campaign, c.Channel)
		r.Codes++
		r.Seats += c.MaxUses
		r.Redeemed += c.Uses
		if r.CreatedAt == nil || c.CreatedAt.Before(*r.CreatedAt) {
			t := c.CreatedAt
			r.CreatedAt = &t
		}
	}
	wl, _ := m.Store.ListWaitlist(ctx)
	for _, e := range wl {
		if inRange(e.CreatedAt, f) {
			camp, ch := wlSlugs(e)
			row(camp, ch).WaitlistJoined++
		}
	}
	gus, err := m.growthUsers(ctx, time.Now().UTC())
	if err != nil {
		return nil, err
	}
	for _, g := range gus {
		if !inRange(g.u.CreatedAt, f) {
			continue
		}
		r := row(g.campaign, g.channel)
		r.SignedUp++
		if g.waitlist {
			r.WaitlistJoined++
		}
		if g.verified {
			r.Verified++
		}
		if g.firstBox {
			r.FirstBox++
		}
		if g.eligible {
			r.Eligible7d++
		}
		if g.retain {
			r.Retained7d++
		}
		if g.paid {
			r.Paid++
		}
		if t := g.u.CreatedAt; r.LastSignupAt == nil || t.After(*r.LastSignupAt) {
			r.LastSignupAt = &t
		}
	}
	out := make([]*CampaignRow, 0, len(rows))
	for _, r := range rows {
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].SignedUp != out[j].SignedUp {
			return out[i].SignedUp > out[j].SignedUp
		}
		if out[i].Campaign != out[j].Campaign {
			return out[i].Campaign < out[j].Campaign
		}
		return out[i].Channel < out[j].Channel
	})
	return out, nil
}

// inviteStats adds per-code funnel numbers to the admin invite list.
func (m *Manager) inviteStats(ctx context.Context) map[string]*InviteStats {
	out := map[string]*InviteStats{}
	gus, err := m.growthUsers(ctx, time.Now().UTC())
	if err != nil {
		return out
	}
	for _, g := range gus {
		if g.inviteID == "" {
			continue
		}
		s := out[g.inviteID]
		if s == nil {
			s = &InviteStats{}
			out[g.inviteID] = s
		}
		s.SignedUp++
		if g.verified {
			s.Verified++
		}
		if g.firstBox {
			s.FirstBox++
		}
		if g.paid {
			s.Paid++
		}
	}
	return out
}

// InviteStats is the funnel of the sign-ups made with one invite code.
type InviteStats struct {
	SignedUp int `json:"signed_up"`
	Verified int `json:"verified"`
	FirstBox int `json:"first_box"`
	Paid     int `json:"paid"`
}

// ReferrerRow is one line of the admin referral leaderboard.
type ReferrerRow struct {
	UserID        string  `json:"user_id"`
	Email         string  `json:"email"`
	Code          string  `json:"code,omitempty"`
	SignedUp      int     `json:"signed_up"`
	WaitlistJoins int     `json:"waitlist_joins"`
	Paid          int     `json:"paid"`
	Rewarded      int     `json:"rewarded"`
	Rejected      int     `json:"rejected"`
	EarnedCredits int64   `json:"earned_credits"`
	EarnedUSD     float64 `json:"earned_usd"`
}

// GrowthReferrals is GET /v1/admin/growth/referrals: referrers by sign-ups.
func (m *Manager) GrowthReferrals(ctx context.Context, p *Principal, limit int) ([]*ReferrerRow, error) {
	if err := requirePlatformAdmin(p); err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 500 {
		limit = 50
	}
	attrs, err := m.Store.ListAttributions(ctx)
	if err != nil {
		return nil, err
	}
	rows := map[string]*ReferrerRow{}
	paid := m.paidUsers(ctx)
	get := func(uid string) *ReferrerRow {
		r := rows[uid]
		if r == nil {
			r = &ReferrerRow{UserID: uid}
			rows[uid] = r
		}
		return r
	}
	for _, a := range attrs {
		if a.ReferredBy == "" {
			continue
		}
		r := get(a.ReferredBy)
		r.SignedUp++
		if paid[a.UserID] {
			r.Paid++
		}
	}
	rewards, _ := m.Store.ListReferralRewards(ctx, "")
	for _, x := range rewards {
		r := get(x.ReferrerUserID)
		switch x.Status {
		case model.RewardGranted:
			r.Rewarded++
			r.EarnedCredits += x.ReferrerCredits
		default:
			r.Rejected++
		}
	}
	wl, _ := m.Store.ListWaitlist(ctx)
	waitByCode := map[string]int{}
	for _, e := range wl {
		if e.ReferredCode != "" {
			waitByCode[e.ReferredCode]++
		}
	}
	out := []*ReferrerRow{}
	for uid, r := range rows {
		u, err := m.Store.GetUser(ctx, uid)
		if err != nil {
			continue
		}
		r.Email = u.Email
		r.Code, _ = m.Store.GetReferralCode(ctx, uid)
		r.WaitlistJoins = waitByCode[r.Code]
		r.EarnedUSD = model.CreditsToUSD(r.EarnedCredits)
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].SignedUp != out[j].SignedUp {
			return out[i].SignedUp > out[j].SignedUp
		}
		return out[i].Email < out[j].Email
	})
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

// ParseGrowthTime reads a from / to query value: YYYY-MM-DD (UTC day; a
// "to" day is inclusive) or RFC 3339.
func ParseGrowthTime(s string, end bool) (time.Time, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return time.Time{}, nil
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.UTC(), nil
	}
	t, err := time.Parse("2006-01-02", s)
	if err != nil {
		return time.Time{}, model.E(model.ErrInvalid, "dates must be YYYY-MM-DD or RFC 3339, got %q", s)
	}
	if end {
		t = t.Add(24 * time.Hour)
	}
	return t, nil
}
