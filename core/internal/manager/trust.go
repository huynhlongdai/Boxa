package manager

// v2.2 trust & safety (M18 P0). Off unless BOXMES_TRUST=on, so a self-hosted
// instance keeps its behaviour. With it on:
//
//   - sign-up refuses disposable email domains and more than
//     BOXMES_TRUST_SIGNUPS_PER_IP accounts per IP per day;
//   - a workspace whose owner has not verified the email address cannot
//     create boxes (EMAIL_UNVERIFIED);
//   - outbound TCP port 25 is dropped on every box (BOXMES_EGRESS_BLOCK_PORTS);
//   - a detector flags boxes that hold full CPU for BOXMES_TRUST_CPU_MINUTES
//     (crypto-mining suspect): in an untrusted workspace (no top-up reaching
//     the unlock tier) the box sleeps and the workspace is suspended; in a
//     trusted one an abuse report is opened for review only;
//   - platform admins get a kill switch (suspend / unsuspend a workspace,
//     sleeping its boxes) and an abuse report queue fed by the detector and by
//     the public abuse form (POST /v1/abuse/reports).
//
// The free-tier limits of the spec (≤1 vCPU / 2 GB, TTL ≤ 2 h, egress
// allowlist, no public URL until a $10 top-up) already come from the Free
// plan quota (v2.0) and the top-up tier (v2.1).

import (
	"bufio"
	"context"
	_ "embed"
	"fmt"
	"net/url"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"boxmes/core/internal/i18n"
	"boxmes/core/internal/model"
	"boxmes/core/internal/secret"
	"boxmes/core/internal/store"
)

// TrustConfig is the M18 configuration (env BOXMES_TRUST_*).
type TrustConfig struct {
	Enabled         bool          // BOXMES_TRUST=on
	RequireVerified bool          // BOXMES_TRUST_REQUIRE_VERIFIED (default on with trust)
	BlockDisposable bool          // BOXMES_TRUST_BLOCK_DISPOSABLE (default on with trust)
	ExtraDisposable []string      // BOXMES_TRUST_DISPOSABLE_DOMAINS: more blocked domains (comma separated)
	AllowDomains    []string      // BOXMES_TRUST_ALLOW_DOMAINS: never treated as disposable
	SignupsPerIP    int           // BOXMES_TRUST_SIGNUPS_PER_IP per SignupWindow (default 3; 0 = no limit)
	SignupWindow    time.Duration // default 24h
	ReportsPerIP    int           // public abuse reports per IP per hour (default 10)
	CPUPct          float64       // BOXMES_TRUST_CPU_PCT: % of the box's vCPUs counted as "full" (default 90)
	CPUFor          time.Duration // BOXMES_TRUST_CPU_MINUTES: how long full CPU must last (default 30 min)
	AutoSuspend     bool          // BOXMES_TRUST_AUTO_SUSPEND (default on): suspend untrusted workspaces on a detection
	BlockPorts      []int         // BOXMES_EGRESS_BLOCK_PORTS (default 25 with trust; "none" = no block)
	blockPortsSet   bool
}

// TrustFromEnv reads the M18 settings.
func TrustFromEnv() TrustConfig {
	c := TrustConfig{Enabled: envOn("BOXMES_TRUST")}
	c.RequireVerified = envBoolDef("BOXMES_TRUST_REQUIRE_VERIFIED", true)
	c.BlockDisposable = envBoolDef("BOXMES_TRUST_BLOCK_DISPOSABLE", true)
	c.AutoSuspend = envBoolDef("BOXMES_TRUST_AUTO_SUSPEND", true)
	c.ExtraDisposable = splitList(os.Getenv("BOXMES_TRUST_DISPOSABLE_DOMAINS"))
	c.AllowDomains = splitList(os.Getenv("BOXMES_TRUST_ALLOW_DOMAINS"))
	c.SignupsPerIP = -1
	if v, err := strconv.Atoi(strings.TrimSpace(os.Getenv("BOXMES_TRUST_SIGNUPS_PER_IP"))); err == nil {
		c.SignupsPerIP = v
	}
	if v, err := strconv.ParseFloat(strings.TrimSpace(os.Getenv("BOXMES_TRUST_CPU_PCT")), 64); err == nil {
		c.CPUPct = v
	}
	if v, err := strconv.ParseFloat(strings.TrimSpace(os.Getenv("BOXMES_TRUST_CPU_MINUTES")), 64); err == nil && v > 0 {
		c.CPUFor = time.Duration(v * float64(time.Minute))
	}
	if raw, ok := os.LookupEnv("BOXMES_EGRESS_BLOCK_PORTS"); ok {
		c.blockPortsSet = true
		c.BlockPorts = parsePorts(raw)
	}
	return c
}

// SetBlockPorts sets the blocked ports explicitly (tests, embedding).
func (c *TrustConfig) SetBlockPorts(p []int) { c.BlockPorts, c.blockPortsSet = p, true }

func (c *TrustConfig) defaults() {
	if c.SignupsPerIP < 0 || (c.SignupsPerIP == 0 && !c.Enabled) {
		c.SignupsPerIP = 3
	}
	if c.SignupWindow <= 0 {
		c.SignupWindow = 24 * time.Hour
	}
	if c.ReportsPerIP <= 0 {
		c.ReportsPerIP = 10
	}
	if c.CPUPct <= 0 {
		c.CPUPct = 90
	}
	if c.CPUFor <= 0 {
		c.CPUFor = 30 * time.Minute
	}
	if !c.blockPortsSet && c.Enabled {
		c.BlockPorts = []int{25}
	}
}

func envOn(k string) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(k))) {
	case "1", "on", "true", "yes":
		return true
	}
	return false
}

func envBoolDef(k string, def bool) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(k))) {
	case "1", "on", "true", "yes":
		return true
	case "0", "off", "false", "no":
		return false
	}
	return def
}

func splitList(s string) []string {
	var out []string
	for _, p := range strings.Split(s, ",") {
		if p = strings.ToLower(strings.TrimSpace(p)); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func parsePorts(s string) []int {
	var out []int
	for _, p := range splitList(s) {
		if n, err := strconv.Atoi(p); err == nil && n > 0 && n < 65536 {
			out = append(out, n)
		}
	}
	sort.Ints(out)
	return out
}

func (m *Manager) trustOn() bool { return m.Cfg.Trust.Enabled }

// blockPorts are the outbound TCP ports dropped on every box.
func (m *Manager) blockPorts() []int { return m.Cfg.Trust.BlockPorts }

// ---- disposable email domains ----

//go:embed trust_disposable.txt
var disposableList string

var disposableSet = func() map[string]bool {
	out := map[string]bool{}
	sc := bufio.NewScanner(strings.NewReader(disposableList))
	for sc.Scan() {
		l := strings.ToLower(strings.TrimSpace(sc.Text()))
		if l != "" && !strings.HasPrefix(l, "#") {
			out[l] = true
		}
	}
	return out
}()

// IsDisposableEmail reports whether the address belongs to a known
// throw-away mail service (the domain or one of its parents).
func (m *Manager) IsDisposableEmail(email string) bool {
	at := strings.LastIndex(email, "@")
	if at < 0 {
		return false
	}
	dom := strings.ToLower(strings.TrimSpace(email[at+1:]))
	for _, a := range m.Cfg.Trust.AllowDomains {
		if dom == a || strings.HasSuffix(dom, "."+a) {
			return false
		}
	}
	for d := dom; d != ""; {
		if disposableSet[d] {
			return true
		}
		for _, x := range m.Cfg.Trust.ExtraDisposable {
			if d == x {
				return true
			}
		}
		i := strings.Index(d, ".")
		if i < 0 {
			break
		}
		d = d[i+1:]
	}
	return false
}

// ---- per-IP counters (in memory, per manager) ----

type ipCounter struct {
	mu sync.Mutex
	m  map[string][]time.Time
}

func (c *ipCounter) count(key string, window time.Duration, now time.Time, add bool) int {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.m == nil {
		c.m = map[string][]time.Time{}
	}
	keep := c.m[key][:0]
	for _, t := range c.m[key] {
		if now.Sub(t) < window {
			keep = append(keep, t)
		}
	}
	if add {
		keep = append(keep, now)
	}
	if len(keep) == 0 {
		delete(c.m, key)
	} else {
		c.m[key] = keep
	}
	return len(keep)
}

var trustCounters = struct {
	sync.Mutex
	m map[*Manager]*[2]ipCounter // [0] sign-ups, [1] abuse reports
}{m: map[*Manager]*[2]ipCounter{}}

func (m *Manager) trustCounter(i int) *ipCounter {
	trustCounters.Lock()
	defer trustCounters.Unlock()
	c := trustCounters.m[m]
	if c == nil {
		c = &[2]ipCounter{}
		trustCounters.m[m] = c
	}
	return &c[i]
}

// checkSignup runs before an account is created.
func (m *Manager) checkSignup(email string, ci ClientInfo) error {
	if !m.trustOn() {
		return nil
	}
	if m.Cfg.Trust.BlockDisposable && m.IsDisposableEmail(email) {
		e := model.EH(model.ErrInvalid, "Use a permanent email address (work or personal).", "disposable email addresses are not accepted")
		e.Details = map[string]any{"reason": "disposable_email"}
		return e
	}
	if n := m.Cfg.Trust.SignupsPerIP; n > 0 && ci.IP != "" {
		if m.trustCounter(0).count(ci.IP, m.Cfg.Trust.SignupWindow, time.Now(), false) >= n {
			e := model.EH(model.ErrRateLimited, "Try again tomorrow, or ask the operator for an invite.", "too many sign-ups from this network")
			e.Details = map[string]any{"reason": "signup_ip_limit", "limit": n}
			return e.WithRetry(int(m.Cfg.Trust.SignupWindow / time.Second))
		}
	}
	return nil
}

// signupDone counts a successful sign-up against the caller's IP.
func (m *Manager) signupDone(ci ClientInfo) {
	if m.trustOn() && ci.IP != "" {
		m.trustCounter(0).count(ci.IP, m.Cfg.Trust.SignupWindow, time.Now(), true)
	}
}

// checkVerified refuses new boxes while the workspace owner's email is not
// verified.
func (m *Manager) checkVerified(ctx context.Context, w *model.Workspace) error {
	// No mail transport → the user cannot receive the link, so never block.
	if !m.trustOn() || !m.Cfg.Trust.RequireVerified || !m.mailConfigured(ctx) || w == nil || w.ID == model.DefaultWorkspaceID || w.OwnerUserID == "" {
		return nil
	}
	u, err := m.Store.GetUser(ctx, w.OwnerUserID)
	if err != nil || u.EmailVerified || u.PlatformAdmin {
		return nil
	}
	e := model.EH(model.ErrEmailUnverified, "Open the link in the verification email (resend: POST /v1/auth/verify-email/resend), then retry.",
		"verify the workspace owner's email address before creating boxes")
	e.Details = map[string]any{"reason": "email_unverified", "email": u.Email}
	e.Next = []string{"POST /v1/auth/verify-email/resend", "POST /v1/auth/verify-email {token}", "POST /v1/auth/verify-email/code {code}"}
	return e
}

// trustedWS: a workspace the detector does not act on by itself — the
// operator's own, unlimited, or one that reached the top-up unlock tier
// (billing on) / a paid plan (billing off).
func (m *Manager) trustedWS(ctx context.Context, w *model.Workspace) bool {
	if w == nil || w.ID == model.DefaultWorkspaceID {
		return true
	}
	plan := m.planOf(w)
	if plan == model.PlanUnlimited {
		return true
	}
	if m.billingOn() {
		wl, err := m.Store.GetWallet(ctx, w.ID)
		return err == nil && wl.LifetimeTopupCredits >= m.unlockCredits()
	}
	return plan != model.PlanFree
}

// ---- detector ----

// TrustScan looks for boxes holding full CPU for CPUFor (crypto-mining
// suspects). It runs every ledger tick; tests call it directly.
func (m *Manager) TrustScan(ctx context.Context, now time.Time) {
	if !m.trustOn() {
		return
	}
	win := m.Cfg.Trust.CPUFor
	type hit struct {
		id            string
		minCPU, avg   float64
		samples       int
		first, latest time.Time
	}
	var hits []hit
	m.usage.mu.Lock()
	for id, l := range m.usage.m {
		var h hit
		var sum float64
		for _, s := range l {
			if now.Sub(s.TS) > win {
				continue
			}
			if h.samples == 0 {
				h.first, h.minCPU = s.TS, s.CPU
			}
			h.latest = s.TS
			sum += s.CPU
			if s.CPU < h.minCPU {
				h.minCPU = s.CPU
			}
			h.samples++
		}
		if h.samples >= 3 && h.latest.Sub(h.first) >= win*9/10 {
			h.id, h.avg = id, sum/float64(h.samples)
			hits = append(hits, h)
		}
	}
	m.usage.mu.Unlock()
	for _, h := range hits {
		b, err := m.Store.GetBox(ctx, h.id)
		if err != nil || b.Status != model.StatusRunning || b.WorkspaceID == "" || b.WorkspaceID == model.DefaultWorkspaceID {
			continue
		}
		cpus := b.Spec.CPU
		if cpus <= 0 {
			cpus = 1
		}
		limit := m.Cfg.Trust.CPUPct * cpus
		if h.minCPU < limit*0.8 || h.avg < limit { // tolerate short dips, not idle periods
			continue
		}
		key := model.AbuseMining + ":" + b.ID
		if _, err := m.Store.OpenAbuseReport(ctx, key); err == nil {
			continue
		}
		w, _ := m.Store.GetWorkspace(ctx, b.WorkspaceID)
		r := &model.AbuseReport{ID: secret.ID("abr"), WorkspaceID: b.WorkspaceID, BoxID: b.ID, BoxSlug: b.Slug, Kind: model.AbuseMining,
			Source: model.AbuseSourceDetector, Status: model.AbuseOpen, DedupeKey: key, CreatedAt: now.UTC(),
			Summary: fmt.Sprintf("box %s held %.0f%% CPU (%.1f vCPU) for %s", b.Slug, h.avg, cpus, h.latest.Sub(h.first).Round(time.Minute)),
			Evidence: map[string]any{"cpu_avg_pct": model.Round6(h.avg), "cpu_min_pct": model.Round6(h.minCPU), "vcpu": cpus, "samples": h.samples,
				"window_s": int(h.latest.Sub(h.first).Seconds()), "threshold_pct": m.Cfg.Trust.CPUPct}}
		if !m.trustedWS(ctx, w) {
			why := "abuse detector: sustained full CPU (" + r.ID + ")"
			if _, err := m.sleepBox(ctx, b, "trust", why); err == nil {
				r.AutoActions = append(r.AutoActions, "box_slept")
			}
			if m.Cfg.Trust.AutoSuspend && w != nil && w.Status != "suspended" {
				if _, err := m.suspendWS(ctx, w, "trust", "abuse detector: "+r.Summary, false); err == nil {
					r.AutoActions = append(r.AutoActions, "workspace_suspended")
				}
			}
		}
		if err := m.Store.PutAbuseReport(ctx, r); err != nil {
			continue
		}
		m.EmitWS(ctx, b.WorkspaceID, "trust", b.ID, b.AgentID, "abuse.detected", r.Summary, nil, map[string]any{"report_id": r.ID, "kind": r.Kind, "auto_actions": r.AutoActions})
		m.notifyAbuse(ctx, r)
	}
}

// AbuseNotifyEvent is the operator notify kind for abuse reports (offered
// with BOXMES_TRUST=on).
const AbuseNotifyEvent = "abuse"

func (m *Manager) notifyAbuse(ctx context.Context, r *model.AbuseReport) {
	s := m.Settings(ctx)
	if !contains(s.Notify.Events, AbuseNotifyEvent) {
		return
	}
	title := "[Boxmes] abuse report " + r.Kind + " (" + r.Source + ")"
	body := r.Summary
	if len(r.AutoActions) > 0 {
		body += "\nauto: " + strings.Join(r.AutoActions, ", ")
	}
	body += "\n" + strings.TrimSuffix(m.upgradeURL(), "/settings/billing") + "/admin/abuse"
	go func() {
		dctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()
		m.deliver(dctx, AbuseNotifyEvent, title, body, "all", false)
	}()
}

// ---- kill switch ----

// SuspendInput is POST /v1/admin/workspaces/{id}/suspend.
type SuspendInput struct {
	Reason     string `json:"reason"`
	KeepBoxes  bool   `json:"keep_boxes,omitempty"`   // do not sleep running boxes
	ReportID   string `json:"report_id,omitempty"`    // mark this abuse report actioned
	NotifyUser *bool  `json:"notify_owner,omitempty"` // mail the owner (default true)
}

// SuspendResult is the kill-switch outcome.
type SuspendResult struct {
	Workspace  *model.Workspace `json:"workspace"`
	BoxesSlept []string         `json:"boxes_slept"`
}

// SuspendWorkspace is the platform admin kill switch: the workspace is
// suspended (API writes refused, new boxes refused) and its running boxes
// sleep.
func (m *Manager) SuspendWorkspace(ctx context.Context, p *Principal, id string, in SuspendInput) (*SuspendResult, error) {
	if err := p.Require(model.ScopeAdmin); err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.Reason) == "" {
		return nil, model.E(model.ErrInvalid, "reason is required")
	}
	w, err := m.Store.GetWorkspace(ctx, id)
	if err != nil {
		return nil, notFound("workspace", id)
	}
	if w.ID == model.DefaultWorkspaceID {
		return nil, model.E(model.ErrInvalid, "the default workspace cannot be suspended")
	}
	res, err := m.suspendWS(ctx, w, p.Actor(), strings.TrimSpace(in.Reason), in.KeepBoxes)
	if err != nil {
		return nil, err
	}
	if in.ReportID != "" {
		if r, err := m.Store.GetAbuseReport(ctx, in.ReportID); err == nil && r.Status == model.AbuseOpen {
			m.closeReport(ctx, r, p.Actor(), "suspend_workspace", in.Reason)
		}
	}
	if in.NotifyUser == nil || *in.NotifyUser {
		m.mailOwner(ctx, w, "trust.suspended_title", "trust.suspended_body", w.Name, in.Reason)
	}
	return res, nil
}

func (m *Manager) suspendWS(ctx context.Context, w *model.Workspace, actor, reason string, keepBoxes bool) (*SuspendResult, error) {
	now := time.Now().UTC()
	w.Status, w.SuspendedReason, w.SuspendedAt, w.SuspendedBy = "suspended", reason, &now, actor
	if err := m.Store.PutWorkspace(ctx, w); err != nil {
		return nil, err
	}
	res := &SuspendResult{Workspace: w, BoxesSlept: []string{}}
	if !keepBoxes {
		boxes, _ := m.Store.ListBoxes(ctx, store.BoxFilter{WorkspaceID: w.ID, Status: model.StatusRunning})
		for _, b := range boxes {
			if _, err := m.sleepBox(ctx, b, actor, "workspace suspended: "+reason); err == nil {
				res.BoxesSlept = append(res.BoxesSlept, b.ID)
			}
		}
	}
	m.EmitWS(ctx, w.ID, actor, "", "", "workspace.suspended", reason, nil, map[string]any{"boxes_slept": res.BoxesSlept})
	return res, nil
}

// UnsuspendInput is POST /v1/admin/workspaces/{id}/unsuspend.
type UnsuspendInput struct {
	Note string `json:"note,omitempty"`
}

// UnsuspendWorkspace lifts the kill switch (boxes stay asleep until woken).
func (m *Manager) UnsuspendWorkspace(ctx context.Context, p *Principal, id string, in UnsuspendInput) (*model.Workspace, error) {
	if err := p.Require(model.ScopeAdmin); err != nil {
		return nil, err
	}
	w, err := m.Store.GetWorkspace(ctx, id)
	if err != nil {
		return nil, notFound("workspace", id)
	}
	w.Status, w.SuspendedReason, w.SuspendedAt, w.SuspendedBy = "active", "", nil, ""
	if err := m.Store.PutWorkspace(ctx, w); err != nil {
		return nil, err
	}
	m.EmitWS(ctx, w.ID, p.Actor(), "", "", "workspace.unsuspended", in.Note, nil, nil)
	return w, nil
}

func (m *Manager) mailOwner(ctx context.Context, w *model.Workspace, titleKey, bodyKey string, args ...any) {
	if w == nil || w.OwnerUserID == "" {
		return
	}
	u, err := m.Store.GetUser(ctx, w.OwnerUserID)
	if err != nil || u.Email == "" {
		return
	}
	loc := m.mailLocale(ctx, u) // v2.2 (M19): the owner's language
	m.sendMsg(ctx, mailMsg{Kind: MailWorkspaceSuspend, To: u.Email, Locale: loc, Subject: i18n.T(loc, titleKey, w.Name), Text: i18n.T(loc, bodyKey, args...)})
}

// ---- abuse reports ----

// AbuseReportInput is POST /v1/abuse/reports (public form, abuse@).
type AbuseReportInput struct {
	Kind   string `json:"kind"`
	URL    string `json:"url,omitempty"`
	BoxID  string `json:"box_id,omitempty"`
	Email  string `json:"email,omitempty"`
	Detail string `json:"detail"`
}

// AbuseReceipt is the public answer (it never says whether a box matched).
type AbuseReceipt struct {
	ID     string `json:"id"`
	Status string `json:"status"` // received
}

// SubmitAbuseReport records a report from anyone (no auth, rate limited per IP).
func (m *Manager) SubmitAbuseReport(ctx context.Context, in AbuseReportInput, ci ClientInfo) (*AbuseReceipt, error) {
	kind := strings.ToLower(strings.TrimSpace(in.Kind))
	if kind == "" {
		kind = model.AbuseOther
	}
	if !model.ValidAbuseKind(kind) {
		return nil, model.E(model.ErrInvalid, "kind must be one of %s", strings.Join(model.AbuseKinds, ", "))
	}
	detail := strings.TrimSpace(in.Detail)
	if detail == "" && strings.TrimSpace(in.URL) == "" {
		return nil, model.E(model.ErrInvalid, "describe the problem in detail or give the url")
	}
	if ci.IP != "" {
		c := m.trustCounter(1)
		if c.count(ci.IP, time.Hour, time.Now(), false) >= m.Cfg.Trust.ReportsPerIP {
			return nil, model.E(model.ErrRateLimited, "too many abuse reports from this network").WithRetry(3600)
		}
		c.count(ci.IP, time.Hour, time.Now(), true)
	}
	r := &model.AbuseReport{ID: secret.ID("abr"), Kind: kind, Source: model.AbuseSourcePublic, Status: model.AbuseOpen,
		Detail: clip(detail, 4000), URL: clip(strings.TrimSpace(in.URL), 1000), Reporter: clip(strings.TrimSpace(in.Email), 200)}
	if ci.IP != "" {
		r.ReporterIP = "sha256:" + secret.Hash(ci.IP)[:12]
	}
	var b *model.Box
	if id := strings.TrimSpace(in.BoxID); id != "" {
		b, _ = m.Store.GetBox(ctx, id)
	}
	if b == nil && r.URL != "" {
		b = m.boxForURL(ctx, r.URL)
	}
	if b != nil {
		r.BoxID, r.BoxSlug, r.WorkspaceID = b.ID, b.Slug, b.WorkspaceID
	}
	r.Summary = kind + " report"
	if r.URL != "" {
		r.Summary += " for " + r.URL
	}
	if err := m.Store.PutAbuseReport(ctx, r); err != nil {
		return nil, err
	}
	m.EmitData(ctx, "abuse", r.BoxID, "", "abuse.reported", r.Summary, nil, map[string]any{"report_id": r.ID, "kind": kind, "workspace_id": r.WorkspaceID})
	m.notifyAbuse(ctx, r)
	return &AbuseReceipt{ID: r.ID, Status: "received"}, nil
}

// boxForURL maps a gateway URL (https://<label>.<gateway domain>/…) to its box.
func (m *Manager) boxForURL(ctx context.Context, raw string) *model.Box {
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" {
		return nil
	}
	kind, label := m.GatewayHost(ctx, u.Hostname())
	if kind != "box" {
		return nil
	}
	b, _, err := m.BoxForHostLabel(ctx, label)
	if err != nil {
		return nil
	}
	return b
}

// ListAbuseReports is GET /v1/admin/abuse/reports.
func (m *Manager) ListAbuseReports(ctx context.Context, p *Principal, f store.AbuseFilter) ([]*model.AbuseReport, error) {
	if err := p.Require(model.ScopeAdmin); err != nil {
		return nil, err
	}
	return m.Store.ListAbuseReports(ctx, f)
}

// GetAbuseReport is GET /v1/admin/abuse/reports/{id}.
func (m *Manager) GetAbuseReport(ctx context.Context, p *Principal, id string) (*model.AbuseReport, error) {
	if err := p.Require(model.ScopeAdmin); err != nil {
		return nil, err
	}
	r, err := m.Store.GetAbuseReport(ctx, id)
	if err != nil {
		return nil, notFound("abuse report", id)
	}
	return r, nil
}

// ResolveAbuseInput is POST /v1/admin/abuse/reports/{id}/resolve.
type ResolveAbuseInput struct {
	// Action: dismiss | noted (actioned, nothing more) | sleep_box |
	// suspend_workspace | terminate_box.
	Action string `json:"action"`
	Note   string `json:"note,omitempty"`
}

// ResolveAbuseReport closes a report, optionally acting on its box or workspace.
func (m *Manager) ResolveAbuseReport(ctx context.Context, p *Principal, id string, in ResolveAbuseInput) (*model.AbuseReport, error) {
	r, err := m.GetAbuseReport(ctx, p, id)
	if err != nil {
		return nil, err
	}
	if r.Status != model.AbuseOpen {
		return nil, model.E(model.ErrInvalid, "abuse report %s is already %s", r.ID, r.Status)
	}
	act := strings.ToLower(strings.TrimSpace(in.Action))
	switch act {
	case "dismiss", "noted":
	case "sleep_box", "terminate_box":
		if r.BoxID == "" {
			return nil, model.E(model.ErrInvalid, "this report is not linked to a box")
		}
		b, err := m.Store.GetBox(ctx, r.BoxID)
		if err != nil {
			return nil, notFound("box", r.BoxID)
		}
		if act == "sleep_box" {
			if b.Status == model.StatusRunning {
				if _, err := m.sleepBox(ctx, b, p.Actor(), "abuse report "+r.ID); err != nil {
					return nil, err
				}
			}
		} else if _, err := m.Terminate(ctx, p, b.ID); err != nil {
			return nil, err
		}
	case "suspend_workspace":
		if r.WorkspaceID == "" {
			return nil, model.E(model.ErrInvalid, "this report is not linked to a workspace")
		}
		reason := "abuse report " + r.ID
		if n := strings.TrimSpace(in.Note); n != "" {
			reason += ": " + n
		}
		if _, err := m.SuspendWorkspace(ctx, p, r.WorkspaceID, SuspendInput{Reason: reason}); err != nil {
			return nil, err
		}
	default:
		return nil, model.E(model.ErrInvalid, "action must be dismiss, noted, sleep_box, terminate_box or suspend_workspace")
	}
	return m.closeReport(ctx, r, p.Actor(), act, in.Note), nil
}

func (m *Manager) closeReport(ctx context.Context, r *model.AbuseReport, actor, action, note string) *model.AbuseReport {
	now := time.Now().UTC()
	r.Status = model.AbuseActioned
	if action == "dismiss" {
		r.Status = model.AbuseDismissed
	}
	r.ResolvedAt, r.ResolvedBy, r.Resolution, r.Note = &now, actor, action, clip(strings.TrimSpace(note), 2000)
	m.Store.PutAbuseReport(ctx, r)
	m.EmitData(ctx, actor, r.BoxID, "", "abuse.resolved", r.ID+" "+action, nil, map[string]any{"report_id": r.ID, "action": action, "workspace_id": r.WorkspaceID})
	return r
}
