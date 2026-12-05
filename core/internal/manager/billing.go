package manager

// v2.1 billing (spec v1.0 §4 M15/M16): prepaid credit wallets.
//
//   - BOXMES_BILLING=on turns it on; off (default) keeps the self-host
//     behaviour exactly (no wallet, no metering, no PAYMENT_REQUIRED).
//   - Workspaces on the "unlimited" plan (ws_default, the operator's own)
//     are never billed.
//   - Every ledger tick prices the new ledger rows at the sale price table
//     (ledger.price_usd) and debits the wallet once per row (store
//     MeterUsage keeps a per-wallet cursor in the same transaction).
//   - Thresholds: low balance (BOXMES_BILLING_LOW_PCT of the last top-up, or
//     the wallet's own threshold) → notify once; balance ≤ 0 → session/task
//     boxes sleep, service boxes get a "billing_grace" approval and sleep
//     after BOXMES_BILLING_GRACE, new boxes and wakes get PAYMENT_REQUIRED.
//   - Top-ups arrive as signed provider webhooks (Polar order.paid),
//     de-duplicated by event id and credited once per order.
//   - Lifetime top-up ≥ BOXMES_BILLING_UNLOCK_USD unlocks public URLs and
//     open egress on top of the plan (spec §9 decision 2).

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"boxmes/core/internal/billing"
	"boxmes/core/internal/events"
	"boxmes/core/internal/i18n"
	"boxmes/core/internal/model"
	"boxmes/core/internal/store"
)

// BillingNotifyEvent is the operator notify kind for wallet alerts
// (offered only while billing is on).
const BillingNotifyEvent = "billing"

type billState struct {
	once sync.Once
	prov billing.Provider
	err  error
}

func (m *Manager) billingOn() bool { return m.Cfg.Billing.Enabled }

// notifyEvents are the notify kinds offered on this instance.
func (m *Manager) notifyEvents() []string {
	out := NotifyEvents
	if m.billingOn() {
		out = append(append([]string{}, out...), BillingNotifyEvent)
	}
	if m.trustOn() {
		out = append(append([]string{}, out...), AbuseNotifyEvent)
	}
	return out
}

// BillingProvider returns the payment provider (built once).
func (m *Manager) BillingProvider() (billing.Provider, error) {
	m.bill.once.Do(func() {
		if m.Cfg.BillingProvider != nil {
			m.bill.prov = m.Cfg.BillingProvider
			return
		}
		m.bill.prov, m.bill.err = billing.New(m.Cfg.Billing)
	})
	return m.bill.prov, m.bill.err
}

// billable: billing on and the workspace is not on the unlimited plan.
func (m *Manager) billable(ctx context.Context, ws string) bool {
	if !m.billingOn() || ws == "" {
		return false
	}
	w, err := m.Store.GetWorkspace(ctx, ws)
	if err != nil {
		return false
	}
	return m.planOf(w) != model.PlanUnlimited
}

// wallet returns the workspace wallet, creating it (with the one-time free
// grant) on first use.
func (m *Manager) wallet(ctx context.Context, ws string) (*model.Wallet, error) {
	now := time.Now().UTC()
	w, created, err := m.Store.EnsureWallet(ctx, ws, now)
	if err != nil {
		return nil, err
	}
	if created && m.Cfg.Billing.FreeCreditUSD > 0 {
		t := &model.CreditTx{WorkspaceID: ws, Type: model.TxGrant, AmountCredits: model.USDToCredits(m.Cfg.Billing.FreeCreditUSD),
			IdempotencyKey: "signup:" + ws, Note: "free credit (one time)", Actor: "billing"}
		if d := m.Cfg.Billing.FreeCreditDays; d > 0 {
			exp := now.Add(time.Duration(d) * 24 * time.Hour)
			t.ExpiresAt = &exp
		}
		if _, _, err := m.Store.ApplyCredit(ctx, t); err != nil {
			return nil, err
		}
		m.EmitWS(ctx, ws, "billing", "", "", "billing.granted", fmt.Sprintf("free credit $%.2f", m.Cfg.Billing.FreeCreditUSD), nil, nil)
		return m.Store.GetWallet(ctx, ws)
	}
	return w, nil
}

func (m *Manager) unlockCredits() int64 { return model.USDToCredits(m.Cfg.Billing.UnlockUSD) }

// applyTierUnlock opens public URLs and egress once a workspace topped up
// BOXMES_BILLING_UNLOCK_USD in total (before the workspace overrides).
func (m *Manager) applyTierUnlock(ctx context.Context, w *model.Workspace, q model.Quota) model.Quota {
	if !m.billingOn() || w == nil || q.Plan == model.PlanUnlimited || (q.PublicURL && q.Egress == model.EgressOpen) {
		return q
	}
	if wl, err := m.Store.GetWallet(ctx, w.ID); err == nil && wl.LifetimeTopupCredits >= m.unlockCredits() {
		q.PublicURL, q.Egress = true, model.EgressOpen
	}
	return q
}

func (m *Manager) lowThreshold(w *model.Wallet) int64 {
	if w.LowThresholdCredits > 0 {
		return w.LowThresholdCredits
	}
	return int64(float64(w.LastCreditCredits) * m.Cfg.Billing.LowPct / 100)
}

func usd(c int64) string { return fmt.Sprintf("$%.2f", model.CreditsToUSD(c)) }

func (m *Manager) billingURL() string { return m.upgradeURL() }

// paymentErr is PAYMENT_REQUIRED for an empty wallet.
func (m *Manager) paymentErr(w *model.Wallet) *model.APIError {
	e := model.EH(model.ErrPaymentRequired, "Top up credit (POST /v1/billing/checkout) or turn on auto top-up, then retry.",
		"workspace credit balance is %s; top up to continue", usd(w.BalanceCredits))
	e.Details = map[string]any{"balance_credits": w.BalanceCredits, "balance_usd": model.CreditsToUSD(w.BalanceCredits), "billing_url": m.billingURL(), "packs": billing.DefaultPacks}
	e.Next = []string{"GET /v1/billing", "POST /v1/billing/checkout"}
	return e
}

// checkPayment refuses new boxes and wakes of a billable workspace whose
// wallet is empty.
func (m *Manager) checkPayment(ctx context.Context, ws string) error {
	if !m.billable(ctx, ws) {
		return nil
	}
	w, err := m.wallet(ctx, ws)
	if err != nil {
		return err
	}
	if w.BalanceCredits <= 0 {
		return m.paymentErr(w)
	}
	return nil
}

// salePrice is the price of one ledger row (spec §5 price table).
func (m *Manager) salePrice(b *model.Box, hours, cost float64) float64 {
	return model.Round6(m.Cfg.Billing.Prices.Price(b.Billing, b.Spec.CPU, b.Spec.RAMMB, hours, cost))
}

// ---- views ----

// AutoTopupView is the auto top-up setting in dollars.
type AutoTopupView struct {
	Enabled          bool       `json:"enabled"`
	ThresholdUSD     float64    `json:"threshold_usd"`
	AmountUSD        float64    `json:"amount_usd"`
	ThresholdCredits int64      `json:"threshold_credits"`
	AmountCredits    int64      `json:"amount_credits"`
	PendingSince     *time.Time `json:"pending_since,omitempty"`
	LastError        string     `json:"last_error,omitempty"`
}

// TierView is the top-up tier of a workspace (M16 "bậc theo nạp tiền").
type TierView struct {
	UnlockAtUSD float64 `json:"unlock_at_usd"`
	ToppedUpUSD float64 `json:"topped_up_usd"`
	Unlocked    bool    `json:"unlocked"`
	PublicURL   bool    `json:"public_url"`
	Egress      string  `json:"egress"`
}

// BillingView is GET /v1/billing.
type BillingView struct {
	Enabled           bool                `json:"enabled"`
	Billable          bool                `json:"billable"` // false on the unlimited plan
	Provider          string              `json:"provider,omitempty"`
	ProviderReady     bool                `json:"provider_ready"`
	ProviderNote      string              `json:"provider_note,omitempty"`
	WorkspaceID       string              `json:"workspace_id"`
	Plan              string              `json:"plan"`
	BalanceCredits    int64               `json:"balance_credits"`
	BalanceUSD        float64             `json:"balance_usd"`
	FreeCreditCredits int64               `json:"free_credit_credits"` // unused grants (spent first)
	NextGrantExpiry   *time.Time          `json:"next_grant_expiry,omitempty"`
	LifetimeTopupUSD  float64             `json:"lifetime_topup_usd"`
	LowBalanceCredits int64               `json:"low_balance_threshold_credits"`
	LowBalance        bool                `json:"low_balance"`
	PaymentRequired   bool                `json:"payment_required"`
	EmptySince        *time.Time          `json:"empty_since,omitempty"`
	GraceUntil        *time.Time          `json:"service_grace_until,omitempty"`
	BurnUSDPerDay     float64             `json:"burn_usd_per_day"`      // usage of the last 24 h
	RunwayDays        *float64            `json:"runway_days,omitempty"` // balance / burn
	AutoTopup         AutoTopupView       `json:"auto_topup"`
	Tier              TierView            `json:"tier"`
	Packs             []billing.Pack      `json:"packs"`
	Plans             []billing.PlanPrice `json:"plans"`
	Prices            billing.Prices      `json:"prices"`
	MeteredThrough    *time.Time          `json:"metered_through,omitempty"`
}

func (m *Manager) billingWS(p *Principal, perm string) (string, error) {
	if err := p.Can(perm); err != nil {
		return "", err
	}
	return p.TargetWS()
}

func billingOffErr() *model.APIError {
	return model.EH(model.ErrInvalid, "Set BOXMES_BILLING=on (and a payment provider) to sell credit on this instance.", "billing is disabled on this instance")
}

func notBillableErr() *model.APIError {
	return model.EH(model.ErrInvalid, "Workspaces on the unlimited plan are never billed.", "this workspace is not billed")
}

// Billing is GET /v1/billing.
func (m *Manager) Billing(ctx context.Context, p *Principal) (*BillingView, error) {
	ws, err := m.billingWS(p, PermView)
	if err != nil {
		return nil, err
	}
	return m.billingView(ctx, ws)
}

func (m *Manager) billingView(ctx context.Context, ws string) (*BillingView, error) {
	q, wsp := m.WorkspaceQuota(ctx, ws)
	v := &BillingView{Enabled: m.billingOn(), WorkspaceID: ws, Plan: q.Plan, Packs: billing.DefaultPacks, Prices: m.Cfg.Billing.Prices,
		Tier: TierView{UnlockAtUSD: m.Cfg.Billing.UnlockUSD, PublicURL: q.PublicURL, Egress: q.Egress}}
	for _, id := range []string{"pro", "team"} {
		v.Plans = append(v.Plans, billing.PlanPrices[id])
	}
	if !v.Enabled {
		return v, nil
	}
	if prov, err := m.BillingProvider(); err != nil {
		v.ProviderNote = err.Error()
	} else {
		v.Provider = prov.Name()
		if err := prov.Configured(); err != nil {
			v.ProviderNote = err.Error()
		} else {
			v.ProviderReady = true
		}
	}
	v.Billable = wsp != nil && m.planOf(wsp) != model.PlanUnlimited
	if !v.Billable {
		return v, nil
	}
	w, err := m.wallet(ctx, ws)
	if err != nil {
		return nil, err
	}
	v.BalanceCredits, v.BalanceUSD = w.BalanceCredits, model.CreditsToUSD(w.BalanceCredits)
	v.LifetimeTopupUSD = model.CreditsToUSD(w.LifetimeTopupCredits)
	v.LowBalanceCredits = m.lowThreshold(w)
	v.LowBalance = w.BalanceCredits > 0 && w.BalanceCredits < v.LowBalanceCredits
	v.PaymentRequired = w.BalanceCredits <= 0
	v.EmptySince = w.State.EmptySince
	if w.State.EmptySince != nil {
		g := w.State.EmptySince.Add(m.Cfg.Billing.Grace)
		v.GraceUntil = &g
	}
	mt := w.MeteredThrough
	v.MeteredThrough = &mt
	v.AutoTopup = AutoTopupView{Enabled: w.AutoTopup.Enabled, ThresholdCredits: w.AutoTopup.ThresholdCredits, AmountCredits: w.AutoTopup.AmountCredits,
		ThresholdUSD: model.CreditsToUSD(w.AutoTopup.ThresholdCredits), AmountUSD: model.CreditsToUSD(w.AutoTopup.AmountCredits),
		PendingSince: w.State.AutoTopupPendingAt, LastError: w.State.AutoTopupError}
	v.Tier.ToppedUpUSD = v.LifetimeTopupUSD
	v.Tier.Unlocked = w.LifetimeTopupCredits >= m.unlockCredits()
	if grants, err := m.Store.ListCreditTx(ctx, store.CreditTxFilter{WorkspaceID: ws, Type: model.TxGrant, Limit: 1000}); err == nil {
		for _, g := range grants {
			v.FreeCreditCredits += g.RemainingCredits
			if g.RemainingCredits > 0 && g.ExpiresAt != nil && (v.NextGrantExpiry == nil || g.ExpiresAt.Before(*v.NextGrantExpiry)) {
				e := *g.ExpiresAt
				v.NextGrantExpiry = &e
			}
		}
	}
	if used, err := m.Store.SumCreditTx(ctx, ws, model.TxUsage, time.Now().Add(-24*time.Hour)); err == nil {
		v.BurnUSDPerDay = model.CreditsToUSD(-used)
		if v.BurnUSDPerDay > 0 && v.BalanceUSD > 0 {
			r := model.Round4(v.BalanceUSD / v.BurnUSDPerDay)
			v.RunwayDays = &r
		}
	}
	return v, nil
}

// ---- checkout ----

// CheckoutInput is POST /v1/billing/checkout: a credit pack or a plan.
type CheckoutInput struct {
	Pack       string `json:"pack,omitempty"` // "5" | "20" | "50" | "100" | "500" (USD)
	Plan       string `json:"plan,omitempty"` // pro | team
	SuccessURL string `json:"success_url,omitempty"`
	ReturnURL  string `json:"return_url,omitempty"`
}

// CheckoutView is the checkout answer.
type CheckoutView struct {
	Provider   string       `json:"provider"`
	CheckoutID string       `json:"checkout_id"`
	URL        string       `json:"url"`
	Status     string       `json:"status"` // open | succeeded (fake provider: already credited)
	ExpiresAt  *time.Time   `json:"expires_at,omitempty"`
	Kind       string       `json:"kind"`
	Pack       string       `json:"pack,omitempty"`
	Plan       string       `json:"plan,omitempty"`
	Credits    int64        `json:"credits"`
	AmountUSD  float64      `json:"amount_usd"`
	Billing    *BillingView `json:"billing,omitempty"` // fake provider: the wallet after the credit
}

func (m *Manager) readyProvider() (billing.Provider, error) {
	if !m.billingOn() {
		return nil, billingOffErr()
	}
	prov, err := m.BillingProvider()
	if err == nil {
		err = prov.Configured()
	}
	if err != nil {
		return nil, model.EH(model.ErrInvalid, "Configure the payment provider (see core/README.md §25).", "payment provider unavailable: %v", err)
	}
	return prov, nil
}

func (m *Manager) customerEmail(ctx context.Context, p *Principal, ws string) string {
	if p.User != nil && p.User.Email != "" {
		return p.User.Email
	}
	if w, err := m.Store.GetWorkspace(ctx, ws); err == nil && w.OwnerUserID != "" {
		if u, err := m.Store.GetUser(ctx, w.OwnerUserID); err == nil {
			return u.Email
		}
	}
	return ""
}

// Checkout starts a hosted checkout (POST /v1/billing/checkout).
func (m *Manager) Checkout(ctx context.Context, p *Principal, in CheckoutInput) (*CheckoutView, error) {
	ws, err := m.billingWS(p, PermBillingWrite)
	if err != nil {
		return nil, err
	}
	prov, err := m.readyProvider()
	if err != nil {
		return nil, err
	}
	if !m.billable(ctx, ws) {
		return nil, notBillableErr()
	}
	if _, err := m.wallet(ctx, ws); err != nil {
		return nil, err
	}
	req := billing.CheckoutRequest{WorkspaceID: ws, Email: m.customerEmail(ctx, p, ws), SuccessURL: in.SuccessURL, ReturnURL: in.ReturnURL}
	if req.SuccessURL == "" {
		req.SuccessURL = m.billingURL() + "?checkout=success"
	}
	if req.ReturnURL == "" {
		req.ReturnURL = m.billingURL()
	}
	if c, err := m.Store.GetBillingCustomer(ctx, ws, prov.Name()); err == nil {
		req.CustomerID = c.CustomerID
	}
	var ck *billing.Checkout
	switch {
	case in.Pack != "" && in.Plan != "":
		return nil, model.E(model.ErrInvalid, "pass either pack or plan, not both")
	case in.Pack != "":
		pk, ok := billing.FindPack(in.Pack)
		if !ok {
			return nil, model.EH(model.ErrInvalid, "Use one of 5, 20, 50, 100, 500 (USD).", "unknown credit pack %q", in.Pack)
		}
		req.Kind, req.Pack, req.Credits, req.AmountCents = billing.KindPack, pk.ID, pk.Credits, pk.Credits
		ck, err = prov.CreateCheckout(ctx, req)
	case in.Plan != "":
		pp, ok := billing.PlanPrices[strings.ToLower(in.Plan)]
		if !ok {
			return nil, model.EH(model.ErrInvalid, "Use pro or team.", "unknown plan %q", in.Plan)
		}
		req.Kind, req.Plan, req.Credits, req.AmountCents = billing.KindPlan, pp.Plan, pp.CreditsEach, model.USDToCredits(pp.USDMonth)
		ck, err = prov.CreateSubscription(ctx, req)
	default:
		return nil, model.EH(model.ErrInvalid, "Example: {\"pack\":\"20\"} or {\"plan\":\"pro\"}.", "pack or plan is required")
	}
	if err != nil {
		return nil, model.EH(model.ErrProviderFailed, "Retry in a minute; if it persists check the payment provider configuration.", "checkout failed: %v", err)
	}
	v := &CheckoutView{Provider: prov.Name(), CheckoutID: ck.ID, URL: ck.URL, Status: ck.Status, Kind: req.Kind, Pack: req.Pack, Plan: req.Plan,
		Credits: req.Credits, AmountUSD: model.CreditsToUSD(req.AmountCents)}
	if !ck.ExpiresAt.IsZero() {
		e := ck.ExpiresAt
		v.ExpiresAt = &e
	}
	m.EmitWS(ctx, ws, p.Actor(), "", "", "billing.checkout", fmt.Sprintf("%s checkout %s (%s)", prov.Name(), ck.ID, req.Kind), nil, nil)
	if ck.Completed != nil { // fake provider: the payment already "happened"
		if _, err := m.BillingWebhook(ctx, prov.Name(), ck.Completed.Header, ck.Completed.Body); err != nil {
			return nil, err
		}
		v.Billing, _ = m.billingView(ctx, ws)
	}
	return v, nil
}

// ---- auto top-up / thresholds ----

// AutoTopupInput is PUT /v1/billing/auto-topup.
type AutoTopupInput struct {
	Enabled       bool     `json:"enabled"`
	ThresholdUSD  float64  `json:"threshold_usd"`
	AmountUSD     float64  `json:"amount_usd"`
	LowBalanceUSD *float64 `json:"low_balance_usd,omitempty"` // notify below (0 = BOXMES_BILLING_LOW_PCT of the last top-up)
}

// PutAutoTopup saves the auto top-up and low-balance settings.
func (m *Manager) PutAutoTopup(ctx context.Context, p *Principal, in AutoTopupInput) (*BillingView, error) {
	ws, err := m.billingWS(p, PermBillingWrite)
	if err != nil {
		return nil, err
	}
	if !m.billingOn() {
		return nil, billingOffErr()
	}
	if !m.billable(ctx, ws) {
		return nil, notBillableErr()
	}
	if in.ThresholdUSD < 0 || in.AmountUSD < 0 || (in.LowBalanceUSD != nil && *in.LowBalanceUSD < 0) {
		return nil, model.E(model.ErrInvalid, "amounts must not be negative")
	}
	if in.Enabled && in.AmountUSD < billing.DefaultPacks[0].USD {
		return nil, model.EH(model.ErrInvalid, "The smallest top-up is $5.", "amount_usd must be at least %.0f", billing.DefaultPacks[0].USD)
	}
	if in.Enabled && in.AmountUSD > 1000 {
		return nil, model.E(model.ErrInvalid, "amount_usd must be at most %.0f", 1000.0)
	}
	w, err := m.wallet(ctx, ws)
	if err != nil {
		return nil, err
	}
	w.AutoTopup = model.AutoTopup{Enabled: in.Enabled, ThresholdCredits: model.USDToCredits(in.ThresholdUSD), AmountCredits: model.USDToCredits(in.AmountUSD)}
	if in.LowBalanceUSD != nil {
		w.LowThresholdCredits = model.USDToCredits(*in.LowBalanceUSD)
	}
	w.State.AutoTopupError, w.State.AutoTopupPendingAt = "", nil
	if err := m.Store.PutWalletDoc(ctx, w); err != nil {
		return nil, err
	}
	m.EmitWS(ctx, ws, p.Actor(), "", "", "billing.auto_topup", fmt.Sprintf("auto top-up enabled=%v below %s buy %s", in.Enabled, usd(w.AutoTopup.ThresholdCredits), usd(w.AutoTopup.AmountCredits)), nil, nil)
	return m.billingView(ctx, ws)
}

// autoTopup charges the saved payment method once (retried after 1 h).
func (m *Manager) autoTopup(ctx context.Context, w *model.Wallet) {
	now := time.Now().UTC()
	if w.State.AutoTopupPendingAt != nil && now.Sub(*w.State.AutoTopupPendingAt) < time.Hour {
		return
	}
	w.State.AutoTopupPendingAt, w.State.AutoTopupError = &now, ""
	prov, err := m.BillingProvider()
	var ch *billing.Charge
	if err == nil {
		c, ok := prov.(billing.Charger)
		if !ok {
			err = billing.ErrNotSupported
		} else {
			cust := ""
			if bc, e := m.Store.GetBillingCustomer(ctx, w.WorkspaceID, prov.Name()); e == nil {
				cust = bc.CustomerID
			}
			ch, err = c.ChargeSaved(ctx, billing.ChargeRequest{WorkspaceID: w.WorkspaceID, CustomerID: cust, AmountCents: w.AutoTopup.AmountCredits,
				Credits: w.AutoTopup.AmountCredits, Key: "auto:" + w.WorkspaceID + ":" + now.Format(time.RFC3339)})
		}
	}
	if err != nil {
		w.State.AutoTopupError = err.Error()
		m.Store.PutWalletDoc(ctx, w)
		m.EmitWS(ctx, w.WorkspaceID, "billing", "", "", "billing.auto_topup_failed", err.Error(), nil,
			map[string]any{"amount_credits": w.AutoTopup.AmountCredits, "error": err.Error()})
		if wsp, e := m.Store.GetWorkspace(ctx, w.WorkspaceID); e == nil { // v2.2 (M19) transactional email
			m.mailWorkspaceOwner(ctx, wsp, MailPaymentFailed, []any{wsp.Name}, usd(w.AutoTopup.AmountCredits), err.Error(), m.billingURL())
		}
		return
	}
	m.Store.PutWalletDoc(ctx, w)
	m.EmitWS(ctx, w.WorkspaceID, "billing", "", "", "billing.auto_topup_started", fmt.Sprintf("charge %s for %s", ch.ID, usd(w.AutoTopup.AmountCredits)), nil, nil)
	if ch.Completed != nil {
		if _, err := m.BillingWebhook(ctx, prov.Name(), ch.Completed.Header, ch.Completed.Body); err != nil {
			log.Printf("billing: auto top-up credit for %s: %v", w.WorkspaceID, err)
		}
	}
}

// billingTick runs after every ledger tick: expires grants, meters usage
// and applies the thresholds of every billable workspace.
func (m *Manager) billingTick(ctx context.Context, now time.Time) {
	if !m.billingOn() {
		return
	}
	if exp, err := m.Store.ExpireGrants(ctx, now); err == nil {
		for _, t := range exp {
			m.EmitWS(ctx, t.WorkspaceID, "billing", "", "", "billing.grant_expired", fmt.Sprintf("%s of free credit expired", usd(-t.AmountCredits)), nil, nil)
		}
	} else {
		log.Printf("billing: expire grants: %v", err)
	}
	wss, err := m.Store.ListWorkspaces(ctx)
	if err != nil {
		log.Printf("billing: list workspaces: %v", err)
		return
	}
	for _, wsp := range wss {
		if m.planOf(wsp) == model.PlanUnlimited {
			continue
		}
		if _, err := m.wallet(ctx, wsp.ID); err != nil {
			log.Printf("billing: wallet %s: %v", wsp.ID, err)
			continue
		}
		if _, err := m.Store.MeterUsage(ctx, wsp.ID, now); err != nil {
			log.Printf("billing: meter %s: %v", wsp.ID, err)
			continue
		}
		w, err := m.Store.GetWallet(ctx, wsp.ID)
		if err != nil {
			continue
		}
		m.walletThresholds(ctx, wsp, w, now)
	}
}

func (m *Manager) walletThresholds(ctx context.Context, wsp *model.Workspace, w *model.Wallet, now time.Time) {
	ws := wsp.ID
	changed := false
	low := m.lowThreshold(w)
	switch {
	case w.BalanceCredits > 0 && w.BalanceCredits < low && !w.State.Low:
		w.State.Low, w.State.LowNotifiedAt, changed = true, &now, true
		m.EmitWS(ctx, ws, "billing", "", "", "billing.low_balance", fmt.Sprintf("credit balance %s is below %s", usd(w.BalanceCredits), usd(low)), nil, nil)
		m.notifyBilling(ctx, wsp, "billing.low_title", "billing.low_body", usd(w.BalanceCredits), usd(low))
	case (w.BalanceCredits >= low || w.BalanceCredits <= 0) && w.State.Low:
		w.State.Low, changed = false, true
	}
	if changed {
		m.Store.PutWalletDoc(ctx, w)
	}
	if w.AutoTopup.Enabled && w.AutoTopup.AmountCredits > 0 && w.BalanceCredits < w.AutoTopup.ThresholdCredits {
		m.autoTopup(ctx, w)
		if fresh, err := m.Store.GetWallet(ctx, ws); err == nil {
			w = fresh
		}
	}
	if w.BalanceCredits <= 0 {
		if w.State.EmptySince == nil {
			w.State.EmptySince = &now
			m.Store.PutWalletDoc(ctx, w)
			m.EmitWS(ctx, ws, "billing", "", "", "billing.payment_required", fmt.Sprintf("credit balance %s: boxes are stopped until a top-up", usd(w.BalanceCredits)), nil, nil)
			m.notifyBilling(ctx, wsp, "billing.empty_title", "billing.empty_body", usd(w.BalanceCredits), m.Cfg.Billing.Grace.String())
		}
		m.enforceEmptyWallet(ctx, ws, *w.State.EmptySince, now)
	} else if w.State.EmptySince != nil {
		w.State.EmptySince = nil
		m.Store.PutWalletDoc(ctx, w)
		m.EmitWS(ctx, ws, "billing", "", "", "billing.restored", fmt.Sprintf("credit balance %s", usd(w.BalanceCredits)), nil, nil)
		m.closeGraceApprovals(ctx, ws)
	}
	m.Broker.Publish(events.Msg{Type: "billing.balance", WorkspaceID: ws, Data: map[string]any{"workspace_id": ws, "balance_credits": w.BalanceCredits, "balance_usd": model.CreditsToUSD(w.BalanceCredits)}})
}

// enforceEmptyWallet: session → sleep; task → snapshot + sleep; service →
// approval now, sleep after the grace period.
func (m *Manager) enforceEmptyWallet(ctx context.Context, ws string, since, now time.Time) {
	boxes, _ := m.Store.ListBoxes(ctx, store.BoxFilter{WorkspaceID: ws, Status: model.StatusRunning})
	why := "workspace credit used up"
	for _, b := range boxes {
		switch b.Lifecycle {
		case model.LifecycleService:
			deadline := since.Add(m.Cfg.Billing.Grace)
			if now.Before(deadline) {
				m.createApproval(ctx, "billing_grace", "billing_grace:"+b.ID+":"+strconv.FormatInt(since.Unix(), 10),
					"Hết credit: service "+b.Slug+" sẽ ngủ lúc "+deadline.UTC().Format("2006-01-02 15:04 UTC"),
					"Workspace hết credit. Box service "+b.Slug+" ("+b.ID+") được chạy tiếp tới hết ân hạn "+m.Cfg.Billing.Grace.String()+". Nạp credit để giữ box chạy; duyệt = cho box ngủ ngay.", nil, b.ID, b.AgentID)
				continue
			}
			m.sleepBox(ctx, b, "billing", why)
		case model.LifecycleTask:
			m.snapshotBox(ctx, b, "billing")
			m.sleepBox(ctx, b, "billing", why)
		default:
			m.sleepBox(ctx, b, "billing", why)
		}
	}
}

// closeGraceApprovals ends pending billing_grace approvals after a top-up.
func (m *Manager) closeGraceApprovals(ctx context.Context, ws string) {
	aps, _ := m.Store.ListApprovalsIn(ctx, ws, "pending")
	for _, a := range aps {
		if a.Type == "billing_grace" {
			a.Status = "expired"
			m.Store.PutApproval(ctx, a)
		}
	}
}

// notifyBilling mails the workspace owner and, when subscribed, the operator.
func (m *Manager) notifyBilling(ctx context.Context, wsp *model.Workspace, titleKey, bodyKey string, args ...any) {
	s := m.Settings(ctx)
	loc := s.Locale
	title := i18n.T(loc, titleKey, wsp.Name)
	body := i18n.T(loc, bodyKey, args...) + "\n\n" + m.billingURL()
	kind := MailLowBalance // v2.2 (M19): the owner gets the transactional mail in their language
	if titleKey == "billing.empty_title" {
		kind = MailPaymentRequired
	}
	m.mailWorkspaceOwner(ctx, wsp, kind, []any{wsp.Name}, append(append([]any{}, args...), m.billingURL())...)
	if contains(s.Notify.Events, BillingNotifyEvent) {
		go func() {
			dctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
			defer cancel()
			m.deliver(dctx, BillingNotifyEvent, title, body, "all", false)
		}()
	}
}

// ---- history, invoices, portal ----

// Transactions is GET /v1/billing/transactions.
func (m *Manager) Transactions(ctx context.Context, p *Principal, f store.CreditTxFilter) ([]*model.CreditTx, error) {
	ws, err := m.billingWS(p, PermView)
	if err != nil {
		return nil, err
	}
	if f.Type != "" && !contains(model.TxTypes, f.Type) {
		return nil, model.E(model.ErrInvalid, "type must be one of %s", strings.Join(model.TxTypes, ", "))
	}
	f.WorkspaceID = ws
	return m.Store.ListCreditTx(ctx, f)
}

// Invoices is GET /v1/billing/invoices (provider invoice URLs resolved
// lazily and cached).
func (m *Manager) Invoices(ctx context.Context, p *Principal) ([]*model.Invoice, error) {
	ws, err := m.billingWS(p, PermView)
	if err != nil {
		return nil, err
	}
	list, err := m.Store.ListInvoices(ctx, ws, 100)
	if err != nil {
		return nil, err
	}
	prov, perr := m.BillingProvider()
	if perr != nil || !m.billingOn() {
		return list, nil
	}
	if u, ok := prov.(billing.InvoiceURLer); ok {
		cctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		n := 0
		for _, inv := range list {
			if inv.URL != "" || inv.Provider != prov.Name() || n >= 10 {
				continue
			}
			n++
			if url, err := u.InvoiceURL(cctx, inv.ProviderRef); err == nil && url != "" {
				inv.URL = url
				m.Store.PutInvoice(ctx, inv)
			}
		}
	}
	return list, nil
}

// PortalInput is POST /v1/billing/portal.
type PortalInput struct {
	ReturnURL string `json:"return_url,omitempty"`
}

// Portal opens the payment provider's customer portal.
func (m *Manager) Portal(ctx context.Context, p *Principal, in PortalInput) (*billing.PortalSession, error) {
	ws, err := m.billingWS(p, PermBillingWrite)
	if err != nil {
		return nil, err
	}
	prov, err := m.readyProvider()
	if err != nil {
		return nil, err
	}
	req := billing.PortalRequest{WorkspaceID: ws, ReturnURL: in.ReturnURL}
	if req.ReturnURL == "" {
		req.ReturnURL = m.billingURL()
	}
	c, err := m.Store.GetBillingCustomer(ctx, ws, prov.Name())
	if err != nil {
		return nil, model.EH(model.ErrNotFound, "Buy a credit pack first (POST /v1/billing/checkout).", "no %s customer for this workspace yet", prov.Name())
	}
	req.CustomerID = c.CustomerID
	s, err := prov.Portal(ctx, req)
	if err != nil {
		return nil, model.EH(model.ErrProviderFailed, "Retry in a minute.", "customer portal failed: %v", err)
	}
	return s, nil
}

// ---- admin credits ----

// AdminCreditInput is POST /v1/admin/workspaces/{id}/credits.
type AdminCreditInput struct {
	AmountUSD     float64 `json:"amount_usd"`     // > 0 grant, < 0 deduction
	Reason        string  `json:"reason"`         //
	Type          string  `json:"type,omitempty"` // grant (default for > 0) | adjust | topup (offline payment, counts for the tier)
	ExpiresInDays int     `json:"expires_in_days,omitempty"`
	Key           string  `json:"idempotency_key,omitempty"`
}

// AdminCredit grants or deducts credit (platform admin).
func (m *Manager) AdminCredit(ctx context.Context, p *Principal, ws string, in AdminCreditInput) (*model.CreditTx, error) {
	if err := p.Require(model.ScopeAdmin); err != nil {
		return nil, err
	}
	if !m.billingOn() {
		return nil, billingOffErr()
	}
	if _, err := m.Store.GetWorkspace(ctx, ws); err != nil {
		return nil, notFound("workspace", ws)
	}
	amt := model.USDToCredits(in.AmountUSD)
	if amt == 0 {
		return nil, model.E(model.ErrInvalid, "amount_usd must not be zero")
	}
	if strings.TrimSpace(in.Reason) == "" {
		return nil, model.E(model.ErrInvalid, "reason is required")
	}
	typ := in.Type
	switch {
	case typ == "" && amt > 0:
		typ = model.TxGrant
	case typ == "":
		typ = model.TxAdjust
	case typ != model.TxGrant && typ != model.TxAdjust && typ != model.TxTopup:
		return nil, model.E(model.ErrInvalid, "type must be grant, adjust or topup")
	}
	if (typ == model.TxGrant || typ == model.TxTopup) && amt < 0 {
		return nil, model.E(model.ErrInvalid, "a %s must be positive; use type adjust to deduct", typ)
	}
	if _, err := m.wallet(ctx, ws); err != nil {
		return nil, err
	}
	key := in.Key
	if key == "" {
		key = "admin:" + ws + ":" + strconv.FormatInt(time.Now().UnixNano(), 10)
	} else {
		key = "admin:" + ws + ":" + key
	}
	t := &model.CreditTx{WorkspaceID: ws, Type: typ, AmountCredits: amt, IdempotencyKey: key, Note: in.Reason, Actor: p.Actor()}
	if typ == model.TxGrant && in.ExpiresInDays > 0 {
		e := time.Now().UTC().Add(time.Duration(in.ExpiresInDays) * 24 * time.Hour)
		t.ExpiresAt = &e
	}
	out, _, err := m.Store.ApplyCredit(ctx, t)
	if err != nil {
		return nil, err
	}
	m.EmitWS(ctx, ws, p.Actor(), "", "", "billing.admin_credit", fmt.Sprintf("%s %s: %s", typ, usd(amt), in.Reason), nil, nil)
	m.afterCredit(ctx, ws)
	if typ == model.TxTopup { // v2.4 (M17): an offline payment counts as the first top-up too
		m.referralOnTopup(ctx, ws)
	}
	return out, nil
}

// afterCredit re-applies the thresholds right away (so a top-up lifts
// PAYMENT_REQUIRED without waiting for the next tick).
func (m *Manager) afterCredit(ctx context.Context, ws string) {
	wsp, err := m.Store.GetWorkspace(ctx, ws)
	if err != nil {
		return
	}
	if w, err := m.Store.GetWallet(ctx, ws); err == nil {
		m.walletThresholds(ctx, wsp, w, time.Now().UTC())
	}
}

// ---- webhooks ----

// WebhookResult is the answer to a provider webhook delivery.
type WebhookResult struct {
	OK        bool   `json:"ok"`
	Duplicate bool   `json:"duplicate,omitempty"`
	Event     string `json:"event,omitempty"`
	Status    string `json:"status,omitempty"` // processed | ignored
}

// BillingWebhook verifies, de-duplicates and applies one provider webhook
// delivery. provider is the route's provider name (polar); the fake
// provider answers for polar so it can stand in for it.
func (m *Manager) BillingWebhook(ctx context.Context, provider string, h http.Header, body []byte) (*WebhookResult, error) {
	if !m.billingOn() {
		return nil, model.E(model.ErrNotFound, "billing is disabled on this instance")
	}
	prov, err := m.BillingProvider()
	if err != nil {
		return nil, model.E(model.ErrNotFound, "billing is disabled on this instance")
	}
	if prov.Name() != provider && !(prov.Name() == "fake" && provider == "polar") {
		return nil, model.E(model.ErrNotFound, "payment provider %q is not active on this instance", provider)
	}
	ev, err := prov.VerifyAndParseWebhook(h, body, time.Now())
	if err != nil {
		if errors.Is(err, billing.ErrBadSignature) {
			return nil, model.EH(model.ErrPolicyDenied, "Check BOXMES_POLAR_WEBHOOK_SECRET against the endpoint secret in the provider dashboard.", "webhook signature does not verify")
		}
		return nil, model.E(model.ErrInvalid, "bad webhook payload: %v", err)
	}
	seen, status, err := m.Store.BeginWebhookEvent(ctx, prov.Name(), ev.ID, ev.Type)
	if err != nil {
		return nil, err
	}
	if seen && (status == "processed" || status == "ignored") {
		return &WebhookResult{OK: true, Duplicate: true, Event: ev.Type, Status: status}, nil
	}
	st, perr := m.applyBillingEvent(ctx, prov, ev)
	if perr != nil {
		m.Store.FinishWebhookEvent(ctx, prov.Name(), ev.ID, "failed", perr.Error())
		log.Printf("billing webhook %s %s: %v", ev.Type, ev.ID, perr)
		return nil, perr
	}
	m.Store.FinishWebhookEvent(ctx, prov.Name(), ev.ID, st, "")
	return &WebhookResult{OK: true, Event: ev.Type, Status: st}, nil
}

// eventWS finds the workspace of a provider event.
func (m *Manager) eventWS(ctx context.Context, prov string, md map[string]string, external, customer string) string {
	for _, ws := range []string{md["workspace_id"], external} {
		if ws != "" {
			if _, err := m.Store.GetWorkspace(ctx, ws); err == nil {
				return ws
			}
		}
	}
	if customer != "" {
		if c, err := m.Store.FindBillingCustomer(ctx, prov, customer); err == nil {
			return c.WorkspaceID
		}
	}
	return ""
}

func (m *Manager) applyBillingEvent(ctx context.Context, prov billing.Provider, ev *billing.Event) (string, error) {
	switch {
	case ev.Order != nil:
		return m.applyOrder(ctx, prov.Name(), ev)
	case ev.Subscription != nil:
		return m.applySubscription(ctx, prov.Name(), ev)
	}
	return "ignored", nil
}

func orderCredits(o *billing.Order) int64 {
	md := o.Metadata
	if plan := md["plan"]; plan != "" && strings.HasPrefix(o.BillingReason, "subscription") {
		if pp, ok := billing.PlanPrices[plan]; ok {
			return pp.CreditsEach
		}
	}
	if o.Currency == "usd" && o.NetAmount > 0 {
		return o.NetAmount // 1 credit = 1 US cent paid (after discounts, before tax)
	}
	if n, err := strconv.ParseInt(md["credits"], 10, 64); err == nil && n > 0 {
		return n
	}
	return 0
}

func (m *Manager) applyOrder(ctx context.Context, prov string, ev *billing.Event) (string, error) {
	o := ev.Order
	ws := m.eventWS(ctx, prov, o.Metadata, o.ExternalCustomerID, o.CustomerID)
	if ws == "" {
		return "ignored", nil
	}
	if _, err := m.wallet(ctx, ws); err != nil {
		return "", err
	}
	if o.CustomerID != "" {
		m.Store.PutBillingCustomer(ctx, &model.BillingCustomer{WorkspaceID: ws, Provider: prov, CustomerID: o.CustomerID})
	}
	inv := &model.Invoice{WorkspaceID: ws, Provider: prov, ProviderRef: o.ID, Number: o.InvoiceNumber, Description: o.Description,
		AmountCents: o.TotalAmount, Currency: o.Currency, Status: o.Status, CreatedAt: o.CreatedAt}
	if inv.CreatedAt.IsZero() {
		inv.CreatedAt = time.Now().UTC()
	}
	if old, err := m.Store.ListInvoices(ctx, ws, 500); err == nil {
		for _, x := range old {
			if x.Provider == prov && x.ProviderRef == o.ID {
				inv.URL = x.URL
				if inv.Number == "" {
					inv.Number = x.Number
				}
			}
		}
	}
	status := "ignored"
	switch ev.Type {
	case "order.paid":
		credits := orderCredits(o)
		if credits <= 0 {
			break
		}
		kind := o.Metadata["kind"]
		note := "credit pack"
		switch {
		case kind == billing.KindAutoTopup:
			note = "auto top-up"
		case strings.HasPrefix(o.BillingReason, "subscription"):
			note = "plan " + o.Metadata["plan"] + " monthly credit"
		case o.Metadata["pack"] != "":
			note = "credit pack $" + o.Metadata["pack"]
		}
		t := &model.CreditTx{WorkspaceID: ws, Type: model.TxTopup, AmountCredits: credits, Ref: o.ID, IdempotencyKey: "order:" + prov + ":" + o.ID, Note: note, Actor: prov}
		_, dup, err := m.Store.ApplyCredit(ctx, t)
		if err != nil {
			return "", err
		}
		if !dup {
			bal := int64(0)
			if w, e := m.Store.GetWallet(ctx, ws); e == nil {
				bal = w.BalanceCredits
			}
			m.EmitWS(ctx, ws, prov, "", "", "billing.topup", fmt.Sprintf("%s +%s (order %s)", note, usd(credits), o.ID), nil,
				map[string]any{"amount_credits": credits, "amount_usd": model.CreditsToUSD(credits), "balance_credits": bal, "order_id": o.ID, "note": note})
			if wsp, e := m.Store.GetWorkspace(ctx, ws); e == nil { // v2.2 (M19) receipt
				m.mailWorkspaceOwner(ctx, wsp, MailPaymentReceived, []any{wsp.Name}, usd(credits), wsp.Name, note, usd(bal), m.billingURL())
			}
			m.referralOnTopup(ctx, ws) // v2.4 (M17): decided once, on the first paid top-up
		}
		if plan := o.Metadata["plan"]; plan != "" && strings.HasPrefix(o.BillingReason, "subscription") {
			m.setPlanFromBilling(ctx, ws, plan)
		}
		if kind == billing.KindAutoTopup {
			if w, err := m.Store.GetWallet(ctx, ws); err == nil {
				w.State.AutoTopupPendingAt, w.State.AutoTopupError = nil, ""
				m.Store.PutWalletDoc(ctx, w)
			}
		}
		status = "processed"
	case "order.refunded", "order.updated":
		if o.RefundedAmount > 0 {
			prev := int64(0)
			if txs, err := m.Store.ListCreditTx(ctx, store.CreditTxFilter{WorkspaceID: ws, Type: model.TxRefund, Limit: 1000}); err == nil {
				for _, t := range txs {
					if t.Ref == o.ID {
						prev += -t.AmountCredits
					}
				}
			}
			if d := o.RefundedAmount - prev; d > 0 {
				t := &model.CreditTx{WorkspaceID: ws, Type: model.TxRefund, AmountCredits: -d, Ref: o.ID,
					IdempotencyKey: "refund:" + prov + ":" + o.ID + ":" + strconv.FormatInt(o.RefundedAmount, 10), Note: "refund", Actor: prov}
				if _, dup, err := m.Store.ApplyCredit(ctx, t); err != nil {
					return "", err
				} else if !dup {
					m.EmitWS(ctx, ws, prov, "", "", "billing.refund", fmt.Sprintf("refund -%s (order %s)", usd(d), o.ID), nil, nil)
				}
			}
			status = "processed"
		}
	}
	if o.Paid || o.Status == "paid" || o.Status == "refunded" || o.Status == "partially_refunded" {
		if err := m.Store.PutInvoice(ctx, inv); err != nil {
			return "", err
		}
		if status == "ignored" {
			status = "processed"
		}
	}
	m.afterCredit(ctx, ws)
	return status, nil
}

func (m *Manager) setPlanFromBilling(ctx context.Context, ws, plan string) {
	if _, ok := model.Plans[plan]; !ok {
		return
	}
	w, err := m.Store.GetWorkspace(ctx, ws)
	if err != nil || w.Plan == plan || m.planOf(w) == model.PlanUnlimited {
		return
	}
	old := m.planOf(w)
	w.Plan = plan
	if err := m.Store.PutWorkspace(ctx, w); err == nil {
		m.EmitWS(ctx, ws, "billing", "", "", "workspace.plan", fmt.Sprintf("plan %s → %s (subscription)", old, plan), nil, nil)
	}
}

func (m *Manager) applySubscription(ctx context.Context, prov string, ev *billing.Event) (string, error) {
	s := ev.Subscription
	ws := m.eventWS(ctx, prov, s.Metadata, s.ExternalCustomerID, s.CustomerID)
	if ws == "" {
		return "ignored", nil
	}
	plan := s.Metadata["plan"]
	switch ev.Type {
	case "subscription.active", "subscription.created", "subscription.uncanceled":
		if plan != "" && (s.Status == "active" || s.Status == "trialing") {
			m.setPlanFromBilling(ctx, ws, plan)
			return "processed", nil
		}
	case "subscription.revoked":
		w, err := m.Store.GetWorkspace(ctx, ws)
		if err == nil && w.Plan != "" && w.Plan == plan {
			w.Plan = m.defaultPlan()
			if err := m.Store.PutWorkspace(ctx, w); err == nil {
				m.EmitWS(ctx, ws, "billing", "", "", "workspace.plan", fmt.Sprintf("plan %s → %s (subscription ended)", plan, w.Plan), nil, nil)
			}
			return "processed", nil
		}
	}
	return "ignored", nil
}
