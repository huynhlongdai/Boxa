package manager

// v2.2 customer webhooks (M19, spec v1.0 §4).
//
// Every event core records (EmitWS) in a workspace is mapped onto the public
// catalog (model.WebhookEventTypes); each enabled endpoint of that workspace
// subscribed to the type gets a delivery row (the queue and the history in
// one table). The first attempt starts at once; failures retry on
// Cfg.Webhooks.Schedule (≈24 h, ±10% jitter). A delivery that fails every
// attempt counts against the endpoint; Cfg.Webhooks.DisableAfter of those in
// a row (or one 410 Gone) disable the endpoint and mail the owner.
//
// Signature (Stripe-style, documented in README §27 and the API contract):
//
//	X-Boxmes-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
//
// During 24 h after a secret rotation the header carries a second v1= made
// with the previous secret.

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/rand"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"boxmes/core/internal/model"
	"boxmes/core/internal/secret"
	"boxmes/core/internal/store"
)

const webhookUA = "Boxmes-Webhooks/1.0"

// WebhookConfig tunes delivery (BOXMES_WEBHOOK_*).
type WebhookConfig struct {
	Disabled     bool            // BOXMES_WEBHOOKS=off: no deliveries (endpoints can still be managed)
	Interval     time.Duration   // retry worker tick (default 10s)
	Timeout      time.Duration   // per attempt (BOXMES_WEBHOOK_TIMEOUT, default 10s)
	Schedule     []time.Duration // waits before retry 1..n (BOXMES_WEBHOOK_RETRY_SCHEDULE)
	DisableAfter int             // deliveries failed for good in a row before auto-disable (default 10)
	Retention    time.Duration   // delivery log kept this long (BOXMES_WEBHOOK_RETENTION_DAYS, default 30)
	AllowPrivate bool            // BOXMES_WEBHOOK_ALLOW_PRIVATE=1: allow loopback / private targets (self-host, tests)
	AllowHTTP    bool            // BOXMES_WEBHOOK_ALLOW_HTTP=1: allow http:// URLs
	Concurrency  int             // parallel attempts (default 16)
}

// DefaultWebhookSchedule ≈ 23.7 h of retries after the first attempt.
var DefaultWebhookSchedule = []time.Duration{30 * time.Second, 2 * time.Minute, 10 * time.Minute, 30 * time.Minute,
	time.Hour, 2 * time.Hour, 4 * time.Hour, 8 * time.Hour, 8 * time.Hour}

// WebhooksFromEnv reads BOXMES_WEBHOOK*.
func WebhooksFromEnv() WebhookConfig {
	c := WebhookConfig{Disabled: envOff("BOXMES_WEBHOOKS"), AllowPrivate: envOn("BOXMES_WEBHOOK_ALLOW_PRIVATE"), AllowHTTP: envOn("BOXMES_WEBHOOK_ALLOW_HTTP")}
	if d, err := time.ParseDuration(strings.TrimSpace(os.Getenv("BOXMES_WEBHOOK_TIMEOUT"))); err == nil && d > 0 {
		c.Timeout = d
	}
	if raw := strings.TrimSpace(os.Getenv("BOXMES_WEBHOOK_RETRY_SCHEDULE")); raw != "" {
		for _, x := range strings.Split(raw, ",") {
			if d, err := time.ParseDuration(strings.TrimSpace(x)); err == nil && d > 0 {
				c.Schedule = append(c.Schedule, d)
			}
		}
	}
	if v, err := strconv.Atoi(strings.TrimSpace(os.Getenv("BOXMES_WEBHOOK_DISABLE_AFTER"))); err == nil && v > 0 {
		c.DisableAfter = v
	}
	if v, err := strconv.Atoi(strings.TrimSpace(os.Getenv("BOXMES_WEBHOOK_RETENTION_DAYS"))); err == nil && v > 0 {
		c.Retention = time.Duration(v) * 24 * time.Hour
	}
	return c
}

func envOff(k string) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(k))) {
	case "0", "off", "false", "no":
		return true
	}
	return false
}

func (c *WebhookConfig) defaults() {
	if c.Interval <= 0 {
		c.Interval = 10 * time.Second
	}
	if c.Timeout <= 0 {
		c.Timeout = 10 * time.Second
	}
	if len(c.Schedule) == 0 {
		c.Schedule = DefaultWebhookSchedule
	}
	if c.DisableAfter <= 0 {
		c.DisableAfter = 10
	}
	if c.Retention <= 0 {
		c.Retention = 30 * 24 * time.Hour
	}
	if c.Concurrency <= 0 {
		c.Concurrency = 16
	}
}

// SignWebhook is the v1 signature: hex HMAC-SHA256(secret, "<ts>.<body>").
func SignWebhook(secret string, ts int64, body []byte) string {
	h := hmac.New(sha256.New, []byte(secret))
	fmt.Fprintf(h, "%d.", ts)
	h.Write(body)
	return hex.EncodeToString(h.Sum(nil))
}

// VerifyWebhook checks a X-Boxmes-Signature header against secret and body
// with a tolerance on the timestamp (receivers: SDK helpers do the same).
func VerifyWebhook(secret, header string, body []byte, tolerance time.Duration, now time.Time) bool {
	var ts int64
	var sigs []string
	for _, part := range strings.Split(header, ",") {
		k, v, ok := strings.Cut(strings.TrimSpace(part), "=")
		if !ok {
			continue
		}
		switch k {
		case "t":
			ts, _ = strconv.ParseInt(v, 10, 64)
		case "v1":
			sigs = append(sigs, v)
		}
	}
	if ts == 0 || len(sigs) == 0 {
		return false
	}
	if tolerance > 0 {
		d := now.Sub(time.Unix(ts, 0))
		if d < -tolerance || d > tolerance {
			return false
		}
	}
	want := SignWebhook(secret, ts, body)
	for _, s := range sigs {
		if hmac.Equal([]byte(s), []byte(want)) {
			return true
		}
	}
	return false
}

// ---- event mapping ----

// webhookType maps a recorded event type onto the public catalog ("" = not published).
func webhookType(t string) string {
	switch t {
	case "box.requested":
		return "box.created"
	case "box.running", "box.sleeping", "box.terminated", "box.failed":
		return t
	case "job.done", "job.failed", "job.canceled":
		return "job.finished"
	case "budget.threshold", "approval.created",
		"billing.low_balance", "billing.payment_required", "billing.restored", "billing.topup", "billing.auto_topup_failed",
		"quota.exceeded", "abuse.detected", "workspace.suspended", "workspace.unsuspended":
		return t
	}
	return ""
}

// WebhookPayload is the JSON body of every delivery.
type WebhookPayload struct {
	ID          string         `json:"id"`   // event id (evt_…): the same on retries and redeliveries — dedupe on it
	Type        string         `json:"type"` // catalog type
	CreatedAt   time.Time      `json:"created_at"`
	WorkspaceID string         `json:"workspace_id"`
	Data        map[string]any `json:"data"`
}

func (m *Manager) webhookPayload(ctx context.Context, e *model.Event, typ string) WebhookPayload {
	d := map[string]any{}
	for k, v := range e.Data {
		d[k] = v
	}
	d["source_type"], d["actor"], d["message"] = e.Type, e.Actor, e.Message
	if e.BoxID != nil {
		d["box_id"] = *e.BoxID
		if b, err := m.Store.GetBox(ctx, *e.BoxID); err == nil {
			d["box"] = map[string]any{"id": b.ID, "slug": b.Slug, "name": b.Name, "status": b.Status, "lifecycle": b.Lifecycle,
				"template": b.Template, "provider": b.Provider, "region": b.Region, "agent_id": b.AgentID, "url": b.URL,
				"spent_usd": model.Round4(b.SpentUSD), "created_at": b.CreatedAt}
		}
	}
	if e.AgentID != nil {
		d["agent_id"] = *e.AgentID
	}
	if e.CostUSD != nil {
		d["cost_usd"] = *e.CostUSD
	}
	if typ == "job.finished" {
		d["status"] = strings.TrimPrefix(e.Type, "job.")
	}
	return WebhookPayload{ID: e.ID, Type: typ, CreatedAt: e.TS, WorkspaceID: e.WorkspaceID, Data: d}
}

// webhookFanout queues deliveries for e (called by EmitWS).
func (m *Manager) webhookFanout(e *model.Event) {
	if m.Cfg.Webhooks.Disabled || e.WorkspaceID == "" {
		return
	}
	typ := webhookType(e.Type)
	if typ == "" {
		return
	}
	ctx := context.Background()
	eps, err := m.Store.ListWebhookEndpoints(ctx, e.WorkspaceID, true)
	if err != nil || len(eps) == 0 {
		return
	}
	var body []byte
	for _, ep := range eps {
		if !ep.Subscribed(typ) {
			continue
		}
		if body == nil {
			body, _ = json.Marshal(m.webhookPayload(ctx, e, typ))
		}
		now := time.Now().UTC()
		d := &model.WebhookDelivery{ID: secret.ID("whd"), EndpointID: ep.ID, WorkspaceID: ep.WorkspaceID, EventID: e.ID, EventType: typ,
			Payload: body, Status: model.DeliveryPending, Attempts: []model.WebhookAttempt{}, NextAttemptAt: &now, CreatedAt: now, UpdatedAt: now}
		if err := m.Store.PutWebhookDelivery(ctx, d); err != nil {
			log.Printf("webhook %s: queue %s: %v", ep.ID, e.ID, err)
			continue
		}
		go m.attemptDelivery(d.ID, true)
	}
}

// ---- worker ----

var (
	whInflight sync.Map // delivery id → struct{}
	whEpLocks  sync.Map // endpoint id → *sync.Mutex
)

// whState is the per-manager delivery client and concurrency limit.
type whState struct {
	once   sync.Once
	sem    chan struct{}
	client *http.Client
	// quotaThrottle: ws|quota → time of the last quota.exceeded event
	quotaThrottle sync.Map
}

func (m *Manager) whInit() {
	m.wh.once.Do(func() {
		m.wh.sem = make(chan struct{}, m.Cfg.Webhooks.Concurrency)
		allow := m.Cfg.Webhooks.AllowPrivate
		dialer := &net.Dialer{Timeout: 5 * time.Second, Control: func(network, address string, _ syscall.RawConn) error {
			if allow {
				return nil
			}
			host, _, _ := net.SplitHostPort(address)
			if ip := net.ParseIP(host); ip == nil || privateIP(ip) {
				return errPrivateTarget
			}
			return nil
		}}
		tr := &http.Transport{DialContext: dialer.DialContext, TLSHandshakeTimeout: 5 * time.Second, MaxIdleConnsPerHost: 4, IdleConnTimeout: 60 * time.Second}
		m.wh.client = &http.Client{Transport: tr, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	})
}

func (m *Manager) whSlot() chan struct{} {
	m.whInit()
	return m.wh.sem
}

func epLock(id string) *sync.Mutex {
	l, _ := whEpLocks.LoadOrStore(id, &sync.Mutex{})
	return l.(*sync.Mutex)
}

// webhookTick retries due deliveries and prunes the delivery log.
func (m *Manager) webhookTick(ctx context.Context) error {
	if m.Cfg.Webhooks.Disabled {
		return nil
	}
	due, err := m.Store.DueWebhookDeliveries(ctx, time.Now().UTC(), 100)
	if err != nil {
		return err
	}
	for _, d := range due {
		go m.attemptDelivery(d.ID, true)
	}
	if _, err := m.Store.PruneWebhookDeliveries(ctx, time.Now().Add(-m.Cfg.Webhooks.Retention)); err != nil {
		return err
	}
	return nil
}

// attemptDelivery makes one HTTP attempt of a queued delivery. retry=false
// is a one-shot (test send, manual redelivery): no further attempts and no
// failure counted against the endpoint.
func (m *Manager) attemptDelivery(id string, retry bool) *model.WebhookDelivery {
	if _, busy := whInflight.LoadOrStore(id, struct{}{}); busy {
		return nil
	}
	defer whInflight.Delete(id)
	sem := m.whSlot()
	sem <- struct{}{}
	defer func() { <-sem }()

	ctx := context.Background()
	d, err := m.Store.GetWebhookDelivery(ctx, id)
	if err != nil || (d.Status != model.DeliveryPending && d.Status != model.DeliveryRetrying) {
		return d
	}
	ep, err := m.Store.GetWebhookEndpoint(ctx, d.EndpointID)
	now := time.Now().UTC()
	if err != nil || (!ep.Enabled && !d.Test && d.RedeliveryOf == "") {
		reason := "endpoint deleted"
		if err == nil {
			reason = "endpoint disabled"
		}
		d.Attempts = append(d.Attempts, model.WebhookAttempt{At: now, Error: reason})
		d.Status, d.NextAttemptAt, d.UpdatedAt = model.DeliveryFailed, nil, now
		m.Store.PutWebhookDelivery(ctx, d)
		return d
	}
	at := m.sendWebhook(ctx, ep, d)
	d.Attempts = append(d.Attempts, at)
	d.UpdatedAt = time.Now().UTC()
	ok := at.Error == "" && at.StatusCode/100 == 2
	gone := at.StatusCode == http.StatusGone
	switch {
	case ok:
		d.Status, d.NextAttemptAt = model.DeliverySucceeded, nil
	case retry && !gone && len(d.Attempts) <= len(m.Cfg.Webhooks.Schedule):
		wait := m.Cfg.Webhooks.Schedule[len(d.Attempts)-1]
		wait += time.Duration((rand.Float64()*0.2 - 0.1) * float64(wait)) // ±10% jitter
		next := d.UpdatedAt.Add(wait)
		d.Status, d.NextAttemptAt = model.DeliveryRetrying, &next
	default:
		d.Status, d.NextAttemptAt = model.DeliveryFailed, nil
	}
	if err := m.Store.PutWebhookDelivery(ctx, d); err != nil {
		log.Printf("webhook delivery %s: %v", d.ID, err)
	}
	m.recordEndpointResult(ctx, ep.ID, d, ok, gone, retry)
	return d
}

// recordEndpointResult updates the endpoint's health and disables it when it
// keeps failing (or answered 410 Gone).
func (m *Manager) recordEndpointResult(ctx context.Context, epID string, d *model.WebhookDelivery, ok, gone, counted bool) {
	l := epLock(epID)
	l.Lock()
	defer l.Unlock()
	ep, err := m.Store.GetWebhookEndpoint(ctx, epID)
	if err != nil {
		return
	}
	now := time.Now().UTC()
	ep.LastDeliveryAt = &now
	if ok {
		ep.LastStatus, ep.LastSuccessAt, ep.ConsecutiveFailures = model.DeliverySucceeded, &now, 0
		m.Store.PutWebhookEndpoint(ctx, ep)
		return
	}
	ep.LastStatus = model.DeliveryFailed
	final := d.Status == model.DeliveryFailed
	if counted && final {
		ep.ConsecutiveFailures++
	}
	disable := ep.Enabled && counted && (gone || (final && ep.ConsecutiveFailures >= m.Cfg.Webhooks.DisableAfter))
	if disable {
		ep.Enabled, ep.DisabledReason, ep.UpdatedAt = false, "auto_disabled", now
	}
	m.Store.PutWebhookEndpoint(ctx, ep)
	if disable {
		last := ""
		if n := len(d.Attempts); n > 0 {
			last = d.Attempts[n-1].Error
			if last == "" {
				last = fmt.Sprintf("HTTP %d", d.Attempts[n-1].StatusCode)
			}
		}
		m.EmitWS(ctx, ep.WorkspaceID, "webhooks", "", "", "webhook.disabled", fmt.Sprintf("endpoint %s disabled after %d failed deliveries: %s", ep.URL, ep.ConsecutiveFailures, last), nil,
			map[string]any{"endpoint_id": ep.ID, "url": ep.URL, "consecutive_failures": ep.ConsecutiveFailures, "last_error": last})
		if w, err := m.Store.GetWorkspace(ctx, ep.WorkspaceID); err == nil {
			m.mailWorkspaceOwner(ctx, w, MailWebhookDisabled, []any{w.Name}, ep.URL, ep.ConsecutiveFailures, last, m.dashboardURL("/settings/webhooks", nil))
		}
	}
}

// sendWebhook POSTs the payload once.
func (m *Manager) sendWebhook(ctx context.Context, ep *model.WebhookEndpoint, d *model.WebhookDelivery) model.WebhookAttempt {
	start := time.Now()
	at := model.WebhookAttempt{At: start.UTC()}
	sec, err := m.Crypt.Open(ep.SecretEnc)
	if err != nil {
		at.Error = "signing secret unreadable"
		return at
	}
	ts := start.Unix()
	sig := fmt.Sprintf("t=%d,v1=%s", ts, SignWebhook(sec, ts, d.Payload))
	if ep.PrevSecretEnc != "" && ep.PrevSecretUntil != nil && start.Before(*ep.PrevSecretUntil) {
		if prev, err := m.Crypt.Open(ep.PrevSecretEnc); err == nil {
			sig += ",v1=" + SignWebhook(prev, ts, d.Payload)
		}
	}
	cctx, cancel := context.WithTimeout(ctx, m.Cfg.Webhooks.Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(cctx, http.MethodPost, ep.URL, bytes.NewReader(d.Payload))
	if err != nil {
		at.Error = err.Error()
		return at
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", webhookUA)
	req.Header.Set("X-Boxmes-Event", d.EventType)
	req.Header.Set("X-Boxmes-Event-Id", d.EventID)
	req.Header.Set("X-Boxmes-Delivery", d.ID)
	req.Header.Set("X-Boxmes-Timestamp", strconv.FormatInt(ts, 10))
	req.Header.Set("X-Boxmes-Signature", sig)
	res, err := m.webhookClient().Do(req)
	at.DurationMS = time.Since(start).Milliseconds()
	if err != nil {
		at.Error = trunc(err.Error(), 300)
		return at
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 1024))
	at.StatusCode, at.ResponseBody = res.StatusCode, string(b)
	if res.StatusCode/100 != 2 {
		at.Error = fmt.Sprintf("HTTP %d", res.StatusCode)
	}
	return at
}

var errPrivateTarget = errors.New("webhook target resolves to a private, loopback or link-local address")

// webhookClient never follows redirects and (unless AllowPrivate) refuses to
// connect to private addresses, checked on the resolved IP at dial time.
func (m *Manager) webhookClient() *http.Client {
	m.whInit()
	return m.wh.client
}

func privateIP(ip net.IP) bool {
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() ||
		ip.IsMulticast() || ip.IsInterfaceLocalMulticast() || (ip.To4() != nil && ip.To4()[0] == 100 && ip.To4()[1]&0xc0 == 64) // 100.64/10 CGNAT
}

// ---- API ----

// WebhookInput is POST /v1/webhooks and (all fields optional) PATCH /v1/webhooks/{id}.
type WebhookInput struct {
	URL         *string   `json:"url,omitempty"`
	Description *string   `json:"description,omitempty"`
	Events      *[]string `json:"events,omitempty"` // catalog types, "<group>.*" or "*"
	Enabled     *bool     `json:"enabled,omitempty"`
}

// WebhookCreated carries the signing secret, shown once (create, rotate).
type WebhookCreated struct {
	*model.WebhookEndpoint
	Secret string `json:"secret"`
}

// WebhookTestInput is POST /v1/webhooks/{id}/test.
type WebhookTestInput struct {
	Event string `json:"event,omitempty"` // catalog type to imitate (default webhook.test)
}

func (m *Manager) checkWebhookURL(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	bad := func(why string) error {
		return model.EH(model.ErrInvalid, "Use an https:// URL that is reachable from the internet.", "webhook url %q is not valid: %s", raw, why)
	}
	if raw == "" || len(raw) > 2048 {
		return "", bad("empty or longer than 2048 characters")
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return "", bad("not an absolute URL")
	}
	if u.Scheme != "https" && !(u.Scheme == "http" && m.Cfg.Webhooks.AllowHTTP) {
		return "", bad("the scheme must be https")
	}
	if u.User != nil {
		return "", bad("credentials in the URL are not allowed")
	}
	if !m.Cfg.Webhooks.AllowPrivate {
		h := strings.ToLower(u.Hostname())
		if h == "localhost" || strings.HasSuffix(h, ".localhost") || strings.HasSuffix(h, ".internal") || strings.HasSuffix(h, ".local") {
			return "", bad("private host names are not allowed")
		}
		if ip := net.ParseIP(h); ip != nil && privateIP(ip) {
			return "", bad("private addresses are not allowed")
		}
	}
	return u.String(), nil
}

func checkWebhookEvents(l []string) ([]string, error) {
	if len(l) == 0 {
		return nil, model.EH(model.ErrInvalid, "See GET /v1/webhooks/event-types.", "pick at least one webhook event type")
	}
	out, seen := []string{}, map[string]bool{}
	for _, e := range l {
		e = strings.TrimSpace(e)
		if !model.IsWebhookEventType(e) {
			return nil, model.EH(model.ErrInvalid, "See GET /v1/webhooks/event-types.", "unknown webhook event type %q", e)
		}
		if !seen[e] {
			seen[e] = true
			out = append(out, e)
		}
	}
	return out, nil
}

func newWebhookSecret() string { return "whsec_" + secret.RandHex(24) }

func secretPreview(s string) string { return "whsec_…" + s[len(s)-4:] }

func (m *Manager) webhookWS(p *Principal) (string, error) {
	if err := p.Can(PermWebhooks); err != nil {
		return "", err
	}
	return p.TargetWS()
}

// getWebhook loads an endpoint of the caller's workspace (others: NOT_FOUND).
func (m *Manager) getWebhook(ctx context.Context, p *Principal, id string) (*model.WebhookEndpoint, error) {
	ws, err := m.webhookWS(p)
	if err != nil {
		return nil, err
	}
	ep, err := m.Store.GetWebhookEndpoint(ctx, id)
	if err != nil || ep.WorkspaceID != ws {
		return nil, notFound("webhook", id)
	}
	return ep, nil
}

// WebhookEventCatalog is GET /v1/webhooks/event-types.
func (m *Manager) WebhookEventCatalog() []model.WebhookEventType { return model.WebhookEventTypes }

func (m *Manager) ListWebhooks(ctx context.Context, p *Principal) ([]*model.WebhookEndpoint, error) {
	ws, err := m.webhookWS(p)
	if err != nil {
		return nil, err
	}
	return m.Store.ListWebhookEndpoints(ctx, ws, false)
}

func (m *Manager) GetWebhook(ctx context.Context, p *Principal, id string) (*model.WebhookEndpoint, error) {
	return m.getWebhook(ctx, p, id)
}

func (m *Manager) CreateWebhook(ctx context.Context, p *Principal, in WebhookInput) (*WebhookCreated, error) {
	ws, err := m.webhookWS(p)
	if err != nil {
		return nil, err
	}
	if in.URL == nil {
		return nil, model.EH(model.ErrInvalid, "Use an https:// URL that is reachable from the internet.", "webhook url %q is not valid: %s", "", "missing")
	}
	u, err := m.checkWebhookURL(*in.URL)
	if err != nil {
		return nil, err
	}
	var evs []string
	if in.Events != nil {
		evs = *in.Events
	}
	if evs, err = checkWebhookEvents(evs); err != nil {
		return nil, err
	}
	desc := ""
	if in.Description != nil {
		desc = clip(strings.TrimSpace(*in.Description), 200)
	}
	if err := m.quotaCount(ctx, ws, "max_webhooks"); err != nil {
		return nil, err
	}
	sec := newWebhookSecret()
	enc, err := m.Crypt.Seal(sec)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	ep := &model.WebhookEndpoint{ID: secret.ID("whk"), WorkspaceID: ws, URL: u, Description: desc, Events: evs, Enabled: true,
		SecretEnc: enc, SecretPreview: secretPreview(sec), CreatedBy: p.Actor(), CreatedAt: now, UpdatedAt: now}
	if in.Enabled != nil && !*in.Enabled {
		ep.Enabled, ep.DisabledReason = false, "paused"
	}
	if err := m.Store.PutWebhookEndpoint(ctx, ep); err != nil {
		return nil, err
	}
	m.EmitWS(ctx, ws, p.Actor(), "", "", "webhook.created", "webhook "+ep.ID+" → "+u, nil, map[string]any{"endpoint_id": ep.ID, "url": u, "events": evs})
	return &WebhookCreated{WebhookEndpoint: ep, Secret: sec}, nil
}

func (m *Manager) PatchWebhook(ctx context.Context, p *Principal, id string, in WebhookInput) (*model.WebhookEndpoint, error) {
	ep, err := m.getWebhook(ctx, p, id)
	if err != nil {
		return nil, err
	}
	l := epLock(ep.ID)
	l.Lock()
	defer l.Unlock()
	ep, _ = m.Store.GetWebhookEndpoint(ctx, id)
	changed := []string{}
	if in.URL != nil {
		u, err := m.checkWebhookURL(*in.URL)
		if err != nil {
			return nil, err
		}
		ep.URL = u
		changed = append(changed, "url")
	}
	if in.Events != nil {
		evs, err := checkWebhookEvents(*in.Events)
		if err != nil {
			return nil, err
		}
		ep.Events = evs
		changed = append(changed, "events")
	}
	if in.Description != nil {
		ep.Description = clip(strings.TrimSpace(*in.Description), 200)
		changed = append(changed, "description")
	}
	if in.Enabled != nil {
		ep.Enabled = *in.Enabled
		if ep.Enabled {
			ep.DisabledReason, ep.ConsecutiveFailures = "", 0
		} else {
			ep.DisabledReason = "paused"
		}
		changed = append(changed, "enabled")
	}
	ep.UpdatedAt = time.Now().UTC()
	if err := m.Store.PutWebhookEndpoint(ctx, ep); err != nil {
		return nil, err
	}
	m.EmitWS(ctx, ep.WorkspaceID, p.Actor(), "", "", "webhook.updated", "webhook "+ep.ID+": "+strings.Join(changed, ", "), nil,
		map[string]any{"endpoint_id": ep.ID, "changed": changed, "enabled": ep.Enabled})
	return ep, nil
}

func (m *Manager) DeleteWebhook(ctx context.Context, p *Principal, id string) error {
	ep, err := m.getWebhook(ctx, p, id)
	if err != nil {
		return err
	}
	if err := m.Store.DeleteWebhookEndpoint(ctx, id); err != nil {
		return err
	}
	m.EmitWS(ctx, ep.WorkspaceID, p.Actor(), "", "", "webhook.deleted", "webhook "+ep.ID+" → "+ep.URL+" deleted", nil, map[string]any{"endpoint_id": ep.ID, "url": ep.URL})
	return nil
}

// RotateWebhookSecret issues a new secret; the old one keeps signing (as a
// second v1=) for 24 h so receivers can switch without dropping events.
func (m *Manager) RotateWebhookSecret(ctx context.Context, p *Principal, id string) (*WebhookCreated, error) {
	ep, err := m.getWebhook(ctx, p, id)
	if err != nil {
		return nil, err
	}
	l := epLock(ep.ID)
	l.Lock()
	defer l.Unlock()
	ep, _ = m.Store.GetWebhookEndpoint(ctx, id)
	sec := newWebhookSecret()
	enc, err := m.Crypt.Seal(sec)
	if err != nil {
		return nil, err
	}
	until := time.Now().UTC().Add(24 * time.Hour)
	ep.PrevSecretEnc, ep.PrevSecretUntil = ep.SecretEnc, &until
	ep.SecretEnc, ep.SecretPreview, ep.UpdatedAt = enc, secretPreview(sec), time.Now().UTC()
	if err := m.Store.PutWebhookEndpoint(ctx, ep); err != nil {
		return nil, err
	}
	m.EmitWS(ctx, ep.WorkspaceID, p.Actor(), "", "", "webhook.secret_rotated", "webhook "+ep.ID+" secret rotated", nil, map[string]any{"endpoint_id": ep.ID})
	return &WebhookCreated{WebhookEndpoint: ep, Secret: sec}, nil
}

// TestWebhook sends one signed sample event now and returns the delivery
// (one attempt, no retries; works on a paused endpoint too).
func (m *Manager) TestWebhook(ctx context.Context, p *Principal, id string, in WebhookTestInput) (*model.WebhookDelivery, error) {
	ep, err := m.getWebhook(ctx, p, id)
	if err != nil {
		return nil, err
	}
	typ := strings.TrimSpace(in.Event)
	if typ == "" {
		typ = model.WebhookTestEvent
	} else if typ != model.WebhookTestEvent {
		if _, err := checkWebhookEvents([]string{typ}); err != nil || strings.Contains(typ, "*") {
			return nil, model.EH(model.ErrInvalid, "See GET /v1/webhooks/event-types.", "unknown webhook event type %q", typ)
		}
	}
	now := time.Now().UTC()
	body, _ := json.Marshal(WebhookPayload{ID: secret.ID("evt"), Type: typ, CreatedAt: now, WorkspaceID: ep.WorkspaceID,
		Data: map[string]any{"test": true, "message": "Test delivery from Boxmes (" + p.Actor() + ")", "endpoint_id": ep.ID}})
	var pl WebhookPayload
	json.Unmarshal(body, &pl)
	d := &model.WebhookDelivery{ID: secret.ID("whd"), EndpointID: ep.ID, WorkspaceID: ep.WorkspaceID, EventID: pl.ID, EventType: typ,
		Payload: body, Status: model.DeliveryPending, Attempts: []model.WebhookAttempt{}, Test: true, CreatedAt: now, UpdatedAt: now}
	if err := m.Store.PutWebhookDelivery(ctx, d); err != nil {
		return nil, err
	}
	if r := m.attemptDelivery(d.ID, false); r != nil {
		return r, nil
	}
	return m.Store.GetWebhookDelivery(ctx, d.ID)
}

// ListWebhookDeliveries is GET /v1/webhooks/{id}/deliveries.
func (m *Manager) ListWebhookDeliveries(ctx context.Context, p *Principal, id string, f store.DeliveryFilter) ([]*model.WebhookDelivery, error) {
	ep, err := m.getWebhook(ctx, p, id)
	if err != nil {
		return nil, err
	}
	f.WorkspaceID, f.EndpointID = ep.WorkspaceID, ep.ID
	return m.Store.ListWebhookDeliveries(ctx, f)
}

func (m *Manager) getDelivery(ctx context.Context, p *Principal, id string) (*model.WebhookDelivery, error) {
	ws, err := m.webhookWS(p)
	if err != nil {
		return nil, err
	}
	d, err := m.Store.GetWebhookDelivery(ctx, id)
	if err != nil || d.WorkspaceID != ws {
		return nil, notFound("webhook delivery", id)
	}
	return d, nil
}

func (m *Manager) GetWebhookDelivery(ctx context.Context, p *Principal, id string) (*model.WebhookDelivery, error) {
	return m.getDelivery(ctx, p, id)
}

// RedeliverWebhook sends a past delivery's payload again (same event id, new
// delivery id, one attempt now).
func (m *Manager) RedeliverWebhook(ctx context.Context, p *Principal, id string) (*model.WebhookDelivery, error) {
	old, err := m.getDelivery(ctx, p, id)
	if err != nil {
		return nil, err
	}
	if _, err := m.Store.GetWebhookEndpoint(ctx, old.EndpointID); err != nil {
		return nil, notFound("webhook", old.EndpointID)
	}
	now := time.Now().UTC()
	d := &model.WebhookDelivery{ID: secret.ID("whd"), EndpointID: old.EndpointID, WorkspaceID: old.WorkspaceID, EventID: old.EventID, EventType: old.EventType,
		Payload: old.Payload, Status: model.DeliveryPending, Attempts: []model.WebhookAttempt{}, Test: old.Test, RedeliveryOf: old.ID, CreatedAt: now, UpdatedAt: now}
	if err := m.Store.PutWebhookDelivery(ctx, d); err != nil {
		return nil, err
	}
	m.EmitWS(ctx, d.WorkspaceID, p.Actor(), "", "", "webhook.redelivered", "delivery "+old.ID+" sent again as "+d.ID, nil,
		map[string]any{"endpoint_id": d.EndpointID, "delivery_id": d.ID, "redelivery_of": old.ID, "event_id": d.EventID})
	if r := m.attemptDelivery(d.ID, false); r != nil {
		return r, nil
	}
	return m.Store.GetWebhookDelivery(ctx, d.ID)
}
