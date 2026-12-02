// Package billing holds the v2.1 payment-provider side of Boxmes billing
// (spec v1.0 §4 M15): the PaymentProvider interface, its Polar
// implementation (merchant of record, primary), a Paddle placeholder
// (planned fallback) and a fake provider that completes checkouts locally
// for tests and development. Wallet accounting lives in manager + store.
package billing

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Provider is a payment provider.
type Provider interface {
	Name() string
	// Configured reports what is missing for live use (nil = ready).
	Configured() error
	// CreateCheckout starts a hosted checkout for a credit pack (or any
	// one-time amount).
	CreateCheckout(ctx context.Context, in CheckoutRequest) (*Checkout, error)
	// CreateSubscription starts a hosted checkout for a monthly plan.
	CreateSubscription(ctx context.Context, in CheckoutRequest) (*Checkout, error)
	// Portal opens the provider's customer portal (payment methods,
	// receipts, subscription).
	Portal(ctx context.Context, in PortalRequest) (*PortalSession, error)
	// VerifyAndParseWebhook checks the signature of a webhook delivery and
	// returns the normalized event. ErrBadSignature when it does not verify.
	VerifyAndParseWebhook(h http.Header, body []byte, now time.Time) (*Event, error)
}

// Charger is implemented by providers that can charge a saved payment
// method off-session (auto top-up). A successful charge is credited by its
// order.paid webhook (or, for the fake provider, by the returned event).
type Charger interface {
	ChargeSaved(ctx context.Context, in ChargeRequest) (*Charge, error)
}

// InvoiceURLer is implemented by providers that host invoice PDFs.
type InvoiceURLer interface {
	InvoiceURL(ctx context.Context, orderID string) (string, error)
}

// Errors.
var (
	ErrBadSignature  = errors.New("webhook signature does not verify")
	ErrNotConfigured = errors.New("payment provider not configured")
	ErrNotSupported  = errors.New("not supported by this payment provider")
)

// Checkout kinds (also written into the provider metadata).
const (
	KindPack      = "pack"
	KindPlan      = "plan"
	KindAutoTopup = "auto_topup"
)

// CheckoutRequest is a pack or plan purchase for one workspace.
type CheckoutRequest struct {
	WorkspaceID string
	Email       string
	CustomerID  string // known provider customer id ("" = by external id = workspace id)
	Kind        string // pack | plan
	Pack        string // pack id ("20" = $20)
	Plan        string // pro | team
	AmountCents int64  // what the customer pays (packs)
	Credits     int64  // credits granted when paid
	SuccessURL  string
	ReturnURL   string
	Locale      string
}

// Checkout is a hosted checkout session.
type Checkout struct {
	ID        string    `json:"id"`
	URL       string    `json:"url"`
	Status    string    `json:"status"` // open | succeeded (fake) | …
	ExpiresAt time.Time `json:"expires_at,omitempty"`
	// Completed (fake provider only): the signed order.paid delivery the
	// provider would send; core processes it like a real webhook.
	Completed *Delivery `json:"-"`
}

// PortalRequest opens the customer portal.
type PortalRequest struct {
	WorkspaceID string
	CustomerID  string
	ReturnURL   string
}

// PortalSession is a customer-portal link.
type PortalSession struct {
	URL       string    `json:"url"`
	ExpiresAt time.Time `json:"expires_at,omitempty"`
}

// ChargeRequest is an off-session charge (auto top-up).
type ChargeRequest struct {
	WorkspaceID string
	CustomerID  string
	AmountCents int64
	Credits     int64
	Key         string // idempotency / reference
}

// Charge is the result of an off-session charge.
type Charge struct {
	ID        string    `json:"id"`
	Status    string    `json:"status"`
	Completed *Delivery `json:"-"` // fake provider: the order.paid delivery
}

// Delivery is a raw webhook delivery (headers + body).
type Delivery struct {
	Header http.Header
	Body   []byte
}

// Event is a normalized provider webhook event.
type Event struct {
	ID           string
	Type         string // order.paid, order.refunded, order.updated, subscription.*, …
	Order        *Order
	Subscription *Subscription
}

// Order is a provider order (one-time purchase or subscription cycle).
type Order struct {
	ID                 string
	Status             string // paid | refunded | partially_refunded | pending | …
	Paid               bool
	BillingReason      string // purchase | subscription_create | subscription_cycle | …
	NetAmount          int64  // cents, after discounts, before tax
	TotalAmount        int64  // cents incl. tax
	RefundedAmount     int64  // cents (cumulative, excl. tax)
	Currency           string
	CustomerID         string
	ExternalCustomerID string
	CustomerEmail      string
	SubscriptionID     string
	ProductID          string
	InvoiceNumber      string
	Description        string
	Metadata           map[string]string
	CreatedAt          time.Time
}

// Subscription is a provider subscription.
type Subscription struct {
	ID                 string
	Status             string // active | canceled | past_due | …
	CustomerID         string
	ExternalCustomerID string
	ProductID          string
	Metadata           map[string]string
}

// ---- configuration ----

// Pack is a credit pack (spec §5: 5/20/50/100/500 USD).
type Pack struct {
	ID      string  `json:"id"`
	USD     float64 `json:"usd"`
	Credits int64   `json:"credits"`
}

// DefaultPacks are the credit packs.
var DefaultPacks = []Pack{{"5", 5, 500}, {"20", 20, 2000}, {"50", 50, 5000}, {"100", 100, 10000}, {"500", 500, 50000}}

// PlanPrice is the monthly price and included credit of a paid plan.
type PlanPrice struct {
	Plan        string  `json:"plan"`
	USDMonth    float64 `json:"usd_month"`
	CreditsUSD  float64 `json:"included_credit_usd"`
	CreditsEach int64   `json:"included_credits"`
}

// PlanPrices are the paid plans (spec §5).
var PlanPrices = map[string]PlanPrice{
	"pro":  {Plan: "pro", USDMonth: 20, CreditsUSD: 20, CreditsEach: 2000},
	"team": {Plan: "team", USDMonth: 99, CreditsUSD: 100, CreditsEach: 10000},
}

// FindPack resolves a pack id ("20", "pack_20", "$20", "20usd").
func FindPack(id string) (Pack, bool) {
	id = strings.ToLower(strings.TrimSpace(id))
	id = strings.TrimPrefix(strings.TrimPrefix(id, "pack_"), "$")
	id = strings.TrimSuffix(strings.TrimSuffix(id, "usd"), "_")
	for _, p := range DefaultPacks {
		if p.ID == id {
			return p, true
		}
	}
	return Pack{}, false
}

// Prices is the sale price table (spec §5).
type Prices struct {
	VCPUHourUSD  float64 `json:"vcpu_hour_usd"`   // pool boxes
	GBHourUSD    float64 `json:"gb_ram_hour_usd"` // pool boxes
	Markup       float64 `json:"markup"`          // burst VPS and sandbox boxes: cost × markup
	MinMarkupUSD float64 `json:"-"`
}

// DefaultPrices: pool $0.006/vCPU-h + $0.003/GB-h; sandbox/burst cost × 1.15.
var DefaultPrices = Prices{VCPUHourUSD: 0.006, GBHourUSD: 0.003, Markup: 1.15}

// Price returns the sale price of usage that cost costUSD over hours for a
// box of cpu vCPU / ramMB on a billing class (pool | burst | sandbox).
func (p Prices) Price(billing string, cpu float64, ramMB int, hours, costUSD float64) float64 {
	if billing == "pool" || billing == "" {
		v := (cpu*p.VCPUHourUSD + float64(ramMB)/1024*p.GBHourUSD) * hours
		if v > 0 {
			return v
		}
	}
	return costUSD * p.Markup
}

// Config is the billing configuration of core.
type Config struct {
	Enabled        bool          // BOXMES_BILLING=on (default off: self-host behaviour)
	Provider       string        // BOXMES_BILLING_PROVIDER: polar (default) | paddle | fake
	FreeCreditUSD  float64       // BOXMES_BILLING_FREE_CREDIT_USD (default 5): one-time grant per workspace
	FreeCreditDays int           // BOXMES_BILLING_FREE_CREDIT_DAYS (default 0 = never expires)
	Grace          time.Duration // BOXMES_BILLING_GRACE (default 24h): service boxes keep running this long at 0
	LowPct         float64       // BOXMES_BILLING_LOW_PCT (default 20): low-balance alert at % of the last top-up
	UnlockUSD      float64       // BOXMES_BILLING_UNLOCK_USD (default 10): lifetime top-up that unlocks public URLs + open egress
	Prices         Prices        // BOXMES_PRICE_VCPU_HOUR, BOXMES_PRICE_GB_HOUR, BOXMES_PRICE_MARKUP
	Polar          PolarConfig
}

// FromEnv reads the billing configuration.
func FromEnv() Config {
	c := Config{
		Enabled:  onOff(os.Getenv("BOXMES_BILLING")),
		Provider: strings.ToLower(strings.TrimSpace(os.Getenv("BOXMES_BILLING_PROVIDER"))),
		Polar: PolarConfig{
			AccessToken:   os.Getenv("BOXMES_POLAR_ACCESS_TOKEN"),
			WebhookSecret: os.Getenv("BOXMES_POLAR_WEBHOOK_SECRET"),
			Server:        os.Getenv("BOXMES_POLAR_SERVER"),
			APIVersion:    os.Getenv("BOXMES_POLAR_API_VERSION"),
			ProductTopup:  os.Getenv("BOXMES_POLAR_PRODUCT_TOPUP"),
			Products:      map[string]string{},
		},
	}
	c.FreeCreditUSD = envFloat("BOXMES_BILLING_FREE_CREDIT_USD", 5)
	c.FreeCreditDays = int(envFloat("BOXMES_BILLING_FREE_CREDIT_DAYS", 0))
	if d, err := time.ParseDuration(os.Getenv("BOXMES_BILLING_GRACE")); err == nil && d >= 0 {
		c.Grace = d
	}
	c.LowPct = envFloat("BOXMES_BILLING_LOW_PCT", 0)
	c.UnlockUSD = envFloat("BOXMES_BILLING_UNLOCK_USD", 0)
	c.Prices = Prices{VCPUHourUSD: envFloat("BOXMES_PRICE_VCPU_HOUR", 0), GBHourUSD: envFloat("BOXMES_PRICE_GB_HOUR", 0), Markup: envFloat("BOXMES_PRICE_MARKUP", 0)}
	for _, p := range DefaultPacks {
		if v := os.Getenv("BOXMES_POLAR_PRODUCT_PACK_" + p.ID); v != "" {
			c.Polar.Products["pack_"+p.ID] = v
		}
	}
	for plan := range PlanPrices {
		if v := os.Getenv("BOXMES_POLAR_PRODUCT_" + strings.ToUpper(plan)); v != "" {
			c.Polar.Products["plan_"+plan] = v
		}
	}
	return c
}

// Defaults fills unset values.
func (c *Config) Defaults() {
	if c.Provider == "" {
		c.Provider = "polar"
	}
	if c.Grace == 0 {
		c.Grace = 24 * time.Hour
	}
	if c.LowPct <= 0 {
		c.LowPct = 20
	}
	if c.UnlockUSD <= 0 {
		c.UnlockUSD = 10
	}
	if c.FreeCreditUSD < 0 {
		c.FreeCreditUSD = 0
	}
	if c.Prices.VCPUHourUSD <= 0 {
		c.Prices.VCPUHourUSD = DefaultPrices.VCPUHourUSD
	}
	if c.Prices.GBHourUSD <= 0 {
		c.Prices.GBHourUSD = DefaultPrices.GBHourUSD
	}
	if c.Prices.Markup <= 0 {
		c.Prices.Markup = DefaultPrices.Markup
	}
}

// New builds the configured provider.
func New(c Config) (Provider, error) {
	switch c.Provider {
	case "", "polar":
		return NewPolar(c.Polar), nil
	case "paddle":
		return Paddle{}, nil
	case "fake":
		return NewFake(c.Polar.WebhookSecret), nil
	}
	return nil, fmt.Errorf("unknown BOXMES_BILLING_PROVIDER %q (polar | paddle | fake)", c.Provider)
}

// ProductKeys lists the configured product keys (for status output).
func ProductKeys(m map[string]string) []string {
	out := []string{}
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func onOff(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "on", "true", "yes", "prepaid":
		return true
	}
	return false
}

func envFloat(k string, def float64) float64 {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		if f, err := strconv.ParseFloat(v, 64); err == nil {
			return f
		}
	}
	return def
}
