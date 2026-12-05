// Package manager is Boxmes core's business logic: box lifecycle (M3),
// scheduler (M4), provider orchestration (M5), reaper (M11), budget/ledger
// (M12), price feed (M13), secrets (M10), templates (M14), audit (M15).
package manager

import (
	"boxmes/core/internal/i18n"
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"boxmes/core/internal/billing"
	"boxmes/core/internal/boxyaml"
	"boxmes/core/internal/events"
	"boxmes/core/internal/hostlink"
	"boxmes/core/internal/model"
	"boxmes/core/internal/objstore"
	"boxmes/core/internal/pricefeed"
	"boxmes/core/internal/proto"
	"boxmes/core/internal/provhealth"
	"boxmes/core/internal/provider"
	"boxmes/core/internal/secret"
	"boxmes/core/internal/store"
)

const Version = "0.1.0"

// Config is read from env by cmd/boxmes-core.
type Config struct {
	PublicURL     string // external base URL of core, e.g. https://core-1-2-3-4.sslip.io
	DisableTunnel bool   // BOXMES_DISABLE_TUNNEL: no in-box quick-tunnel fallback for public URLs
	// AssumePublicURL (BOXMES_INGRESS_ASSUME_PUBLIC) tries the ingress fallback
	// even when PublicURL looks private (e.g. sandboxes reach it over a VPN).
	AssumePublicURL bool
	// v1.7 gateway: BOXMES_WAKE_HOLD (default 10 s, settings.wake.hold_s wins)
	// and BOXMES_GATEWAY_DOMAIN (host-based gateway URLs <key>-<port>.<domain>,
	// needs wildcard DNS + TLS pointing at core).
	WakeHold      time.Duration
	GatewayDomain string
	// v1.8: BOXMES_PROVIDER_PREVIEW = auto | private | public (see
	// model.GatewaySettings); "" = settings.gateway.provider_preview.
	ProviderPreview string
	// PublicURLProbe checks a fresh tunnel URL from core (nil = real HTTP GET; tests stub it).
	PublicURLProbe     func(ctx context.Context, url string) bool
	BaseDomain         string // overrides settings.base_domain when set
	BootstrapToken     string // shared token letting a boxd self-register (install.sh / dev)
	AutoBurst          bool   // allow scheduler to rent hourly hosts automatically
	LocalPriceMonth    float64
	LedgerInterval     time.Duration
	ReaperInterval     time.Duration
	PriceFeedInterval  time.Duration
	PriceFeedURL       string
	PriceFeedAllowlist []string
	DisablePriceFeed   bool
	BoxdDownloadURL    string // base URL for boxd binaries used in cloud-init
	SetupCostUSD       float64
	OrphanAfter        time.Duration
	BurstEmptyAfter    time.Duration
	HostDownAfter      time.Duration
	CreateWait         time.Duration
	URLKey             string           // HMAC key for box URL tokens (defaults to a random per-process key)
	ProviderChain      []string         // burst fallback order (default hetzner, vultr, digitalocean, contabo, netcup, then the sandbox chain)
	AutoSandbox        bool             // v1.4: box_up may create sandboxes without approval (BOXMES_AUTO_SANDBOX)
	SandboxMode        string           // v1.4: auto | dial (T2) | shim (T3) default for sandbox providers
	SandboxEmptyAfter  time.Duration    // v1.4: destroy an empty sandbox host after this (default 1 min)
	SnapshotDir        string           // T3 sandbox snapshots (gateway tarballs); default $BOXMES_DATA_DIR/snapshots
	ObjectStore        *objstore.Config // snapshot storage from env (nil = settings/local)
	TelegramAPI        string           // override https://api.telegram.org (tests)
	// v1.3
	HealthInterval    time.Duration // provider health probes (default 60s)
	CatalogStaleAfter time.Duration // offers older than this are flagged stale (default 24h)
	WarmInterval      time.Duration // warm pool refill loop (default 10s)
	Placement         string        // binpack (default) | spread
	ClientLocation    string        // default agent location for latency estimates (region id, ISO country, lat,lon)
	Mesh              MeshConfig    // optional headscale mesh
	HostCacheIP       string        // BOXD_CACHE_HOST written into new hosts' cloud-init (deploy/caches.sh on each host)
	// v1.10 access
	DashboardURL      string        // BOXMES_DASHBOARD_URL: origin allowed to open terminal / tcp / ssh WebSockets
	AccessOrigins     []string      // BOXMES_ACCESS_ORIGINS: more allowed origins (comma separated)
	TerminalDetachTTL time.Duration // BOXMES_TERMINAL_DETACH_TTL: keep a detached terminal this long (default 10m)
	TerminalBuffer    int           // BOXMES_TERMINAL_BUFFER: replay ring per session in bytes (default 256 KiB)
	SSHAddr           string        // BOXMES_SSH_ADDR: direct SSH listener, e.g. :2222 ("" = only SSH over WebSocket)
	SSHPublic         string        // BOXMES_SSH_PUBLIC: host:port users dial for the direct listener (default from SSHAddr)
	// v1.11 access P1
	SFTPMode       string        // BOXMES_SFTP: auto (box sftp-server, else core) | core | box
	BrowserIdle    time.Duration // BOXMES_BROWSER_IDLE: stop the on-demand browser after this long without CDP clients (default 10m)
	DesktopIdle    time.Duration // BOXMES_DESKTOP_IDLE: stop the on-demand desktop after this long without viewers (default 15m)
	AllowMetadata  bool          // BOXMES_EGRESS_ALLOW_METADATA=1: do not block cloud metadata addresses in box egress
	BrowserInstall string        // BOXMES_BROWSER_INSTALL: auto (default) | off — install Chromium in the box when none is found
	BrowserPort    int           // in-box CDP port (default 9222; tests)
	VNCPort        int           // in-box RFB port (default 5900; tests)
	// v2 tenancy
	SignupMode string        // BOXMES_SIGNUP_MODE: invite (default) | open | closed
	SessionTTL time.Duration // BOXMES_SESSION_TTL: dashboard session lifetime (default 720h)
	Mailer     Mailer        // tests; nil = SMTP from settings.notify
	// v2.0
	DefaultPlan string // BOXMES_DEFAULT_PLAN: plan of new workspaces (free | pro | team | unlimited; default free)
	// v2.1 billing (BOXMES_BILLING=on; off keeps the self-host behaviour)
	Billing         billing.Config
	BillingProvider billing.Provider // overrides the provider built from Billing (tests)
	// v2.2 trust & safety (BOXMES_TRUST=on; off keeps the self-host behaviour)
	Trust TrustConfig
	// v2.2 customer webhooks + transactional email (M19), audit retention (M20)
	Webhooks WebhookConfig
	Mail     MailConfig
	// v2.4 in-app feedback widget (BOXMES_FEEDBACK): "" / admin = platform
	// admins only (default), all = every signed-in user, off = disabled.
	Feedback string
	// v2.4 growth (M17): referral rewards (BOXMES_REFERRAL_*)
	Growth GrowthConfig

	// VerifyResendCooldown between verification emails per user (0 = 60 s, <0 = none; tests).
	VerifyResendCooldown time.Duration
}

func (c *Config) defaults() {
	c.Billing.Defaults()
	c.Growth.defaults(c.Billing.FreeCreditDays)
	c.Trust.defaults()
	c.Webhooks.defaults()
	c.Mail.defaults()
	if c.SandboxEmptyAfter == 0 {
		c.SandboxEmptyAfter = time.Minute
	}
	if c.LedgerInterval == 0 {
		c.LedgerInterval = time.Minute
	}
	if c.ReaperInterval == 0 {
		c.ReaperInterval = 30 * time.Second
	}
	if c.PriceFeedInterval == 0 {
		c.PriceFeedInterval = 6 * time.Hour
	}
	if c.OrphanAfter == 0 {
		c.OrphanAfter = 24 * time.Hour
	}
	if c.BurstEmptyAfter == 0 {
		c.BurstEmptyAfter = 10 * time.Minute
	}
	if c.HostDownAfter == 0 {
		c.HostDownAfter = 2 * time.Minute
	}
	if c.CreateWait == 0 {
		c.CreateWait = 120 * time.Second
	}
	if c.HealthInterval == 0 {
		c.HealthInterval = time.Minute
	}
	if c.CatalogStaleAfter == 0 {
		c.CatalogStaleAfter = 24 * time.Hour
	}
	if c.WarmInterval == 0 {
		c.WarmInterval = 10 * time.Second
	}
	if c.Placement == "" {
		c.Placement = "binpack"
	}
	c.PublicURL = strings.TrimRight(c.PublicURL, "/")
	if c.URLKey == "" {
		c.URLKey = secret.RandHex(16)
	}
}

// SysJob tracks a background loop for /admin/jobs and /health.
type SysJob struct {
	Name       string     `json:"name"`
	IntervalS  float64    `json:"interval_s"`
	LastRunAt  *time.Time `json:"last_run_at"`
	LastStatus string     `json:"last_status"`
	LastError  string     `json:"last_error"`
	DurationMS int64      `json:"duration_ms"`
	Runs       int        `json:"runs"`
}

type Manager struct {
	Store     store.Store
	Hub       *hostlink.Hub
	Providers *provider.Registry
	Crypt     *secret.Box
	Broker    *events.Broker
	Feed      *pricefeed.Fetcher
	Cfg       Config

	mu            sync.Mutex
	sysjobs       map[string]*SysJob
	lastTick      time.Time
	lastRetention time.Time
	rate          map[string]*bucket
	boxLocks      sync.Map     // box id → *sync.Mutex
	ing           ingressState // public-URL fallback: in-box ingress agents
	startedAt     time.Time
	ctx           context.Context
	objHTTP       *http.Client // object storage client (tests inject the fake's client)
	jobCancel     sync.Map     // job id → context.CancelFunc (A2A tasks/cancel)
	notif         notifier
	// v1.3
	Health  *provhealth.Tracker
	catMu   sync.Mutex
	catalog *Catalog
	catVer  int
	warm    warmState
	usage   usageState
	obsMu   sync.Mutex
	lastObs map[string]*proto.ObserveResult
	etaMu   sync.Mutex
	etas    map[string][]float64 // "<host>|<template>" → recent cold create seconds

	// email verification (review1): last send + wrong-code count per user
	verifyMu    sync.Mutex
	verifySent  map[string]time.Time
	verifyFails map[string]int
	// v1.7
	app   appState
	gw    gatewayState
	names nameState   // v1.9 readable gateway names
	acc   accessState // v1.10 tickets, live sessions, terminals, ssh
	accts acctState   // v2.2 provider accounts
	sbx   sbxState    // M29-S sandbox account slots (in-flight creates, create rate)
	bill  billState   // v2.1 payment provider
	wh    whState     // v2.2 customer webhooks (M19)
}

// SetObjectStoreHTTP overrides the HTTP client used for object storage (tests).
func (m *Manager) SetObjectStoreHTTP(c *http.Client) { m.objHTTP = c }

func New(st store.Store, reg *provider.Registry, crypt *secret.Box, cfg Config) *Manager {
	cfg.defaults()
	m := &Manager{
		Store: st, Providers: reg, Crypt: crypt, Broker: events.NewBroker(), Cfg: cfg,
		sysjobs: map[string]*SysJob{}, rate: map[string]*bucket{}, startedAt: time.Now(),
		Feed:    &pricefeed.Fetcher{BaseURL: cfg.PriceFeedURL, Allowlist: cfg.PriceFeedAllowlist},
		ctx:     context.Background(),
		Health:  provhealth.New(24*time.Hour, provhealth.BreakerConfig{}),
		lastObs: map[string]*proto.ObserveResult{}, etas: map[string][]float64{},
	}
	m.Hub = hostlink.NewHub(m)
	return m
}

// Init seeds providers/templates, recovers interrupted state, bootstraps the admin key.
// It returns a freshly generated admin key (to print once) or "".
func (m *Manager) Init(ctx context.Context, envAdminKey string) (string, error) {
	for _, p := range m.Providers.All() {
		if _, err := m.Store.GetProvider(ctx, p.ID()); errors.Is(err, model.ErrNoRows) {
			mp := &model.Provider{ID: p.ID(), Name: p.Name(), Tier: p.Tier(), Implemented: p.Implemented(), Connected: p.ID() == "local"}
			if err := m.Store.PutProvider(ctx, mp); err != nil {
				return "", err
			}
		}
	}
	for _, b := range boxyaml.Builtins {
		if _, err := m.Store.GetTemplate(ctx, b.Name); errors.Is(err, model.ErrNoRows) {
			m.Store.PutTemplate(ctx, &model.Template{Name: b.Name, Description: b.Description, YAML: b.YAML, CreatedAt: time.Now().UTC(), Builtin: true})
		}
	}
	// Jobs interrupted by a restart cannot resume.
	jobs, _ := m.Store.ListJobs(ctx, "", 500)
	for _, j := range jobs {
		if j.Status == "queued" || j.Status == "running" {
			now := time.Now().UTC()
			j.Status, j.FinishedAt = "failed", &now
			m.Store.PutJob(ctx, j)
		}
	}
	// Boxes stuck mid-transition get re-driven.
	boxes, _ := m.Store.ListBoxes(ctx, store.BoxFilter{Statuses: []string{model.StatusRequested, model.StatusPlacing, model.StatusProvisioning, model.StatusSnapshotting}})
	for _, b := range boxes {
		if b.Status == model.StatusSnapshotting {
			b.Status = model.StatusRunning
			m.Store.PutBox(ctx, b)
			continue
		}
		b.Status = model.StatusRequested
		m.Store.PutBox(ctx, b)
		go m.provision(b.ID)
	}
	hosts, _ := m.Store.ListHosts(ctx)
	for _, h := range hosts {
		if h.Connected {
			h.Connected = false
			m.Store.PutHost(ctx, h)
		}
	}
	m.initV13(ctx)
	m.initV14(ctx)
	m.migrateAccounts(ctx) // v2.2: legacy tokens → default accounts, hosts → account_id
	m.backfillNames(ctx)   // v1.9: boxes created before readable names
	return m.bootstrapAdmin(ctx, envAdminKey)
}

// Start launches the background loops.
func (m *Manager) Start(ctx context.Context) {
	m.ctx = ctx
	go m.loop(ctx, "reaper", m.Cfg.ReaperInterval, m.reap)
	go m.loop(ctx, "ledger", m.Cfg.LedgerInterval, m.ledgerTick)
	go m.loop(ctx, "notify", time.Minute, m.notifyTick)
	go m.loop(ctx, "provider_health", m.Cfg.HealthInterval, m.healthTick)
	go m.loop(ctx, "warm_pool", m.Cfg.WarmInterval, m.warmTick)
	go m.loop(ctx, "provider_accounts", time.Minute, m.accountsTick)   // v2.2
	go m.loop(ctx, "webhooks", m.Cfg.Webhooks.Interval, m.webhookTick) // v2.2 (M19) retries
	go m.loop(ctx, "audit_retention", time.Hour, m.AuditRetentionTick) // v2.2 (M20)
	if !m.Cfg.DisablePriceFeed {
		go m.loop(ctx, "price_feed", m.Cfg.PriceFeedInterval, m.refreshPrices)
	} else {
		m.mu.Lock()
		m.sysjobs["price_feed"] = &SysJob{Name: "price_feed", LastStatus: "disabled"}
		m.mu.Unlock()
	}
}

func (m *Manager) loop(ctx context.Context, name string, every time.Duration, fn func(context.Context) error) {
	m.mu.Lock()
	m.sysjobs[name] = &SysJob{Name: name, IntervalS: every.Seconds(), LastStatus: "pending"}
	m.mu.Unlock()
	run := func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("%s panic: %v", name, r)
			}
		}()
		start := time.Now()
		rctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
		err := fn(rctx)
		cancel()
		m.mu.Lock()
		j := m.sysjobs[name]
		now := time.Now().UTC()
		j.LastRunAt, j.DurationMS, j.Runs = &now, time.Since(start).Milliseconds(), j.Runs+1
		if err != nil {
			j.LastStatus, j.LastError = "error", err.Error()
			log.Printf("%s: %v", name, err)
		} else {
			j.LastStatus, j.LastError = "ok", ""
		}
		m.mu.Unlock()
	}
	if name == "price_feed" {
		time.Sleep(2 * time.Second) // let the server come up first
	}
	run()
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			run()
		}
	}
}

// SysJobs returns a snapshot of background job state.
func (m *Manager) SysJobs() []SysJob {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []SysJob
	for _, n := range []string{"reaper", "ledger", "price_feed", "notify", "provider_health", "warm_pool", "provider_accounts"} {
		if j, ok := m.sysjobs[n]; ok {
			out = append(out, *j)
		}
	}
	return out
}

func (m *Manager) sysJob(name string) *SysJob {
	m.mu.Lock()
	defer m.mu.Unlock()
	if j, ok := m.sysjobs[name]; ok {
		c := *j
		return &c
	}
	return nil
}

func (m *Manager) boxLock(id string) *sync.Mutex {
	l, _ := m.boxLocks.LoadOrStore(id, &sync.Mutex{})
	return l.(*sync.Mutex)
}

// ---- events / audit ----

// Emit records an audit event and publishes it on the stream.
func (m *Manager) Emit(ctx context.Context, actor, boxID, agentID, typ, msg string, cost *float64) {
	m.EmitData(ctx, actor, boxID, agentID, typ, msg, cost, nil)
}

// EmitData is Emit with structured details (Event.data).
// The event's workspace is the box's, else the agent's, else the calling
// workspace principal's ("" = platform-wide, e.g. user.signed_up).
func (m *Manager) EmitData(ctx context.Context, actor, boxID, agentID, typ, msg string, cost *float64, data map[string]any) {
	m.EmitWS(ctx, m.eventWorkspace(ctx, boxID, agentID), actor, boxID, agentID, typ, msg, cost, data)
}

func (m *Manager) eventWorkspace(ctx context.Context, boxID, agentID string) string {
	if boxID != "" {
		if b, err := m.Store.GetBox(ctx, boxID); err == nil && b.WorkspaceID != "" {
			return b.WorkspaceID
		}
	}
	if agentID != "" {
		if a, err := m.Store.GetAgent(ctx, agentID); err == nil && a.WorkspaceID != "" {
			return a.WorkspaceID
		}
	}
	if p := principalFrom(ctx); p != nil && !p.Platform {
		return p.WorkspaceID
	}
	return ""
}

// EmitWS records an event in an explicit workspace.
func (m *Manager) EmitWS(ctx context.Context, ws, actor, boxID, agentID, typ, msg string, cost *float64, data map[string]any) {
	e := &model.Event{ID: secret.ID("evt"), TS: time.Now().UTC(), Actor: actor, Type: typ, Message: msg, CostUSD: cost, Data: data, WorkspaceID: ws}
	if boxID != "" {
		e.BoxID = &boxID
	}
	if agentID != "" {
		e.AgentID = &agentID
	}
	e.IP = ClientIPFrom(ctx) // v2.2 audit (M20): "" for core's own actions
	if err := m.Store.AddEvent(ctx, e); err != nil {
		log.Printf("event: %v", err)
	}
	m.Broker.Publish(events.Msg{Type: "event.created", Data: e, AgentID: agentID, WorkspaceID: ws})
	m.webhookFanout(e) // v2.2 (M19) customer webhooks
}

func (m *Manager) publishBox(b *model.Box) {
	m.Broker.Publish(events.Msg{Type: "box.updated", Data: b, AgentID: b.AgentID, WorkspaceID: b.WorkspaceID})
}

// ---- settings / quotas ----

func (m *Manager) Settings(ctx context.Context) model.Settings {
	s := model.DefaultSettings()
	_ = m.Store.GetKV(ctx, "settings", &s)
	if m.Cfg.BaseDomain != "" && (s.BaseDomain == "" || s.BaseDomain == "sslip.io") {
		s.BaseDomain = m.Cfg.BaseDomain
	}
	return s
}

func (m *Manager) PutSettings(ctx context.Context, s model.Settings) (model.Settings, error) {
	if s.Reaper.IdleMinutes < 1 {
		s.Reaper.IdleMinutes = 5
	}
	if s.Reaper.KeepSnapshots < 1 {
		s.Reaper.KeepSnapshots = 4
	}
	if s.Reaper.DefaultTTLSeconds < 60 {
		s.Reaper.DefaultTTLSeconds = 3600
	}
	s.Gateway.Domain = normDomain(s.Gateway.Domain)
	if d := s.Gateway.Domain; d != "" && !validDomain(d) {
		return s, model.EH(model.ErrInvalid, "Use a bare domain such as example.com (box URLs become <name>.example.com).", "gateway.domain %q is not a valid domain", d)
	}
	switch s.Gateway.ProviderPreview = strings.ToLower(strings.TrimSpace(s.Gateway.ProviderPreview)); s.Gateway.ProviderPreview {
	case "", "auto", "private", "public":
	default:
		return s, model.E(model.ErrInvalid, "gateway.provider_preview must be auto, private or public")
	}
	if s.BudgetMonthUSD < 0 {
		return s, model.E(model.ErrInvalid, "budget_month_usd must be >= 0")
	}
	if s.Notify.DailyReportHour < 0 || s.Notify.DailyReportHour > 23 {
		return s, model.E(model.ErrInvalid, "notify.daily_report_hour must be 0..23")
	}
	if s.Notify.Events == nil {
		s.Notify.Events = []string{}
	}
	// Older clients send notify without smtp/timezone: keep the stored ones.
	if prev := m.Settings(ctx).Notify; s.Notify.SMTP.Host == "" && s.Notify.SMTP.From == "" && s.Notify.Timezone == "" {
		s.Notify.SMTP, s.Notify.Timezone = prev.SMTP, prev.Timezone
	}
	if s.Locale == "" {
		s.Locale = "vi"
	}
	if !i18n.Supported(s.Locale) {
		return s, model.E(model.ErrInvalid, "locale must be one of vi, en, zh, ja")
	}
	if err := m.Store.PutKV(ctx, "settings", s); err != nil {
		return s, err
	}
	m.Emit(ctx, "admin", "", "", "settings.updated", "settings changed", nil)
	return s, nil
}

func (m *Manager) Quotas(ctx context.Context) model.Quotas {
	q := model.DefaultQuotas()
	_ = m.Store.GetKV(ctx, "quotas", &q)
	return q
}

func (m *Manager) PutQuotas(ctx context.Context, q model.Quotas) (model.Quotas, error) {
	if q.MaxBoxesPerAgent < 1 || q.MaxCPUPerBox <= 0 || q.MaxRAMMBPerBox < 128 || q.MaxDiskGBPerBox < 1 || q.RateLimitPerMinute < 1 {
		return q, model.E(model.ErrInvalid, "all quota values must be positive")
	}
	err := m.Store.PutKV(ctx, "quotas", q)
	return q, err
}

// ---- helpers ----

func notFound(what, id string) error { return model.E(model.ErrNotFound, "%s %q not found", what, id) }

func dayStart(t time.Time) time.Time {
	t = t.UTC()
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)
}

func monthStart(t time.Time) time.Time {
	t = t.UTC()
	return time.Date(t.Year(), t.Month(), 1, 0, 0, 0, 0, time.UTC)
}

func ptr[T any](v T) *T { return &v }

func trunc(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}

func fmtUSD(v float64) string { return fmt.Sprintf("$%.4f", v) }
