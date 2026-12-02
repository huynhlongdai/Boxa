package billing

// Polar (https://polar.sh, merchant of record) — the primary payment
// provider. Written against the public API version 2026-10
// (https://polar.sh/docs/api-reference/2026-10/introduction), pinned with
// the Polar-Version header:
//
//   - POST /v1/checkouts/          hosted checkout (credit pack or plan
//     product; checkout metadata is copied onto the order, so the webhook
//     knows the workspace and the credits)
//   - POST /v1/customer-sessions/  customer portal link
//   - POST /v1/orders/ + POST /v1/orders/{id}/finalize   off-session charge
//     of the saved payment method (auto top-up; needs the organization
//     feature flag off_session_charges_enabled)
//   - POST|GET /v1/orders/{id}/invoice   invoice PDF URL
//   - webhooks: Standard Webhooks signing (webhook.go); events order.paid,
//     order.refunded, order.updated, subscription.*
//
// Customers are matched by external_customer_id = Boxmes workspace id.
// NOTE: written from the docs; no call has been made with a real token yet.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// PolarConfig is read from BOXMES_POLAR_*.
type PolarConfig struct {
	AccessToken   string            // BOXMES_POLAR_ACCESS_TOKEN (organization access token, polar_oat_…)
	WebhookSecret string            // BOXMES_POLAR_WEBHOOK_SECRET (whsec_…)
	Server        string            // BOXMES_POLAR_SERVER: sandbox (default) | production
	APIVersion    string            // BOXMES_POLAR_API_VERSION (default 2026-10)
	ProductTopup  string            // BOXMES_POLAR_PRODUCT_TOPUP: pay-what-you-want product used for any amount
	Products      map[string]string // pack_<usd> → BOXMES_POLAR_PRODUCT_PACK_<usd>, plan_<plan> → BOXMES_POLAR_PRODUCT_<PLAN>
	BaseURL       string            // tests
	HTTP          *http.Client      // tests
}

// PolarAPIVersion is the pinned Polar API version.
const PolarAPIVersion = "2026-10"

// Polar is the Polar provider.
type Polar struct{ c PolarConfig }

func NewPolar(c PolarConfig) *Polar {
	if c.Products == nil {
		c.Products = map[string]string{}
	}
	if c.APIVersion == "" {
		c.APIVersion = PolarAPIVersion
	}
	if c.BaseURL == "" {
		if strings.EqualFold(c.Server, "production") {
			c.BaseURL = "https://api.polar.sh"
		} else {
			c.BaseURL = "https://sandbox-api.polar.sh"
		}
	}
	if c.HTTP == nil {
		c.HTTP = &http.Client{Timeout: 30 * time.Second}
	}
	return &Polar{c: c}
}

func (p *Polar) Name() string { return "polar" }

func (p *Polar) Configured() error {
	var miss []string
	if p.c.AccessToken == "" {
		miss = append(miss, "BOXMES_POLAR_ACCESS_TOKEN")
	}
	if p.c.WebhookSecret == "" {
		miss = append(miss, "BOXMES_POLAR_WEBHOOK_SECRET")
	}
	if p.c.ProductTopup == "" && len(p.c.Products) == 0 {
		miss = append(miss, "BOXMES_POLAR_PRODUCT_TOPUP or BOXMES_POLAR_PRODUCT_PACK_<usd>")
	}
	if len(miss) > 0 {
		return fmt.Errorf("%w: set %s", ErrNotConfigured, strings.Join(miss, ", "))
	}
	return nil
}

// Server is "sandbox" or "production".
func (p *Polar) Server() string {
	if strings.Contains(p.c.BaseURL, "sandbox") {
		return "sandbox"
	}
	return "production"
}

// APIError is a non-2xx Polar response.
type APIError struct {
	Status int
	Body   string
}

func (e *APIError) Error() string { return fmt.Sprintf("polar HTTP %d: %s", e.Status, e.Body) }

func (p *Polar) do(ctx context.Context, method, path string, in, out any) error {
	if p.c.AccessToken == "" {
		return fmt.Errorf("%w: BOXMES_POLAR_ACCESS_TOKEN is empty", ErrNotConfigured)
	}
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return err
		}
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(p.c.BaseURL, "/")+path, body)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+p.c.AccessToken)
	req.Header.Set("Polar-Version", p.c.APIVersion)
	req.Header.Set("Accept", "application/json")
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := p.c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		msg := strings.TrimSpace(string(b))
		if len(msg) > 300 {
			msg = msg[:300]
		}
		return &APIError{Status: resp.StatusCode, Body: msg}
	}
	if out != nil && len(b) > 0 {
		return json.Unmarshal(b, out)
	}
	return nil
}

type polarCheckout struct {
	ID        string    `json:"id"`
	URL       string    `json:"url"`
	Status    string    `json:"status"`
	ExpiresAt time.Time `json:"expires_at"`
}

func meta(in CheckoutRequest) map[string]any {
	m := map[string]any{"workspace_id": in.WorkspaceID, "kind": in.Kind}
	if in.Pack != "" {
		m["pack"] = in.Pack
	}
	if in.Plan != "" {
		m["plan"] = in.Plan
	}
	if in.Credits > 0 {
		m["credits"] = in.Credits
	}
	return m
}

func (p *Polar) checkout(ctx context.Context, product string, amount int64, in CheckoutRequest) (*Checkout, error) {
	body := map[string]any{
		"products":             []string{product},
		"metadata":             meta(in),
		"allow_discount_codes": true,
	}
	if in.CustomerID != "" {
		body["customer_id"] = in.CustomerID
	} else {
		body["external_customer_id"] = in.WorkspaceID
		if in.Email != "" {
			body["customer_email"] = in.Email
		}
	}
	if amount > 0 {
		body["amount"] = amount
	}
	if in.SuccessURL != "" {
		body["success_url"] = in.SuccessURL
	}
	if in.ReturnURL != "" {
		body["return_url"] = in.ReturnURL
	}
	if in.Locale != "" {
		body["locale"] = in.Locale
	}
	var out polarCheckout
	if err := p.do(ctx, "POST", "/v1/checkouts/", body, &out); err != nil {
		return nil, err
	}
	return &Checkout{ID: out.ID, URL: out.URL, Status: out.Status, ExpiresAt: out.ExpiresAt}, nil
}

func (p *Polar) CreateCheckout(ctx context.Context, in CheckoutRequest) (*Checkout, error) {
	if pid := p.c.Products["pack_"+in.Pack]; pid != "" && in.Pack != "" {
		return p.checkout(ctx, pid, 0, in)
	}
	if p.c.ProductTopup == "" {
		return nil, fmt.Errorf("%w: no Polar product for pack %q (set BOXMES_POLAR_PRODUCT_PACK_%s or BOXMES_POLAR_PRODUCT_TOPUP)", ErrNotConfigured, in.Pack, in.Pack)
	}
	return p.checkout(ctx, p.c.ProductTopup, in.AmountCents, in)
}

func (p *Polar) CreateSubscription(ctx context.Context, in CheckoutRequest) (*Checkout, error) {
	pid := p.c.Products["plan_"+in.Plan]
	if pid == "" {
		return nil, fmt.Errorf("%w: no Polar product for plan %q (set BOXMES_POLAR_PRODUCT_%s)", ErrNotConfigured, in.Plan, strings.ToUpper(in.Plan))
	}
	return p.checkout(ctx, pid, 0, in)
}

func (p *Polar) Portal(ctx context.Context, in PortalRequest) (*PortalSession, error) {
	body := map[string]any{}
	if in.CustomerID != "" {
		body["customer_id"] = in.CustomerID
	} else {
		body["external_customer_id"] = in.WorkspaceID
	}
	if in.ReturnURL != "" {
		body["return_url"] = in.ReturnURL
	}
	var out struct {
		URL       string    `json:"customer_portal_url"`
		ExpiresAt time.Time `json:"expires_at"`
	}
	if err := p.do(ctx, "POST", "/v1/customer-sessions/", body, &out); err != nil {
		return nil, err
	}
	return &PortalSession{URL: out.URL, ExpiresAt: out.ExpiresAt}, nil
}

// ChargeSaved creates a draft order and finalizes it (off-session charge).
func (p *Polar) ChargeSaved(ctx context.Context, in ChargeRequest) (*Charge, error) {
	if in.CustomerID == "" {
		return nil, fmt.Errorf("%w: no Polar customer yet (the first top-up must go through a checkout)", ErrNotSupported)
	}
	product := p.c.ProductTopup
	amount := in.AmountCents
	if product == "" {
		for _, pk := range DefaultPacks {
			if pk.Credits == in.Credits && p.c.Products["pack_"+pk.ID] != "" {
				product, amount = p.c.Products["pack_"+pk.ID], 0
			}
		}
	}
	if product == "" {
		return nil, fmt.Errorf("%w: auto top-up needs BOXMES_POLAR_PRODUCT_TOPUP or a pack product of that size", ErrNotConfigured)
	}
	body := map[string]any{"customer_id": in.CustomerID, "product_id": product,
		"metadata":    map[string]any{"workspace_id": in.WorkspaceID, "kind": KindAutoTopup, "credits": in.Credits, "key": in.Key},
		"description": fmt.Sprintf("Boxmes credit top-up (%d credits)", in.Credits)}
	if amount > 0 {
		body["amount"] = amount
	}
	var order struct {
		ID     string `json:"id"`
		Status string `json:"status"`
	}
	if err := p.do(ctx, "POST", "/v1/orders/", body, &order); err != nil {
		return nil, err
	}
	if err := p.do(ctx, "POST", "/v1/orders/"+order.ID+"/finalize", nil, &order); err != nil {
		return &Charge{ID: order.ID, Status: "failed"}, err
	}
	return &Charge{ID: order.ID, Status: order.Status}, nil
}

// InvoiceURL asks Polar to generate the invoice (idempotent) and returns its URL.
func (p *Polar) InvoiceURL(ctx context.Context, orderID string) (string, error) {
	var out struct {
		URL string `json:"url"`
	}
	if err := p.do(ctx, "GET", "/v1/orders/"+orderID+"/invoice", nil, &out); err == nil && out.URL != "" {
		return out.URL, nil
	}
	if err := p.do(ctx, "POST", "/v1/orders/"+orderID+"/invoice", nil, nil); err != nil {
		if ae, ok := err.(*APIError); !ok || ae.Status != 409 { // 409: already generated
			return "", err
		}
	}
	if err := p.do(ctx, "GET", "/v1/orders/"+orderID+"/invoice", nil, &out); err != nil {
		return "", err
	}
	return out.URL, nil
}

func (p *Polar) VerifyAndParseWebhook(h http.Header, body []byte, now time.Time) (*Event, error) {
	id, err := VerifyStandardWebhook(p.c.WebhookSecret, h, body, now)
	if err != nil {
		return nil, err
	}
	return ParsePolarEvent(id, body)
}

// ---- Polar payloads ----

type polarCustomer struct {
	ID         string `json:"id"`
	ExternalID string `json:"external_id"`
	Email      string `json:"email"`
}

type polarOrder struct {
	ID             string         `json:"id"`
	Status         string         `json:"status"`
	Paid           bool           `json:"paid"`
	BillingReason  string         `json:"billing_reason"`
	NetAmount      int64          `json:"net_amount"`
	TotalAmount    int64          `json:"total_amount"`
	RefundedAmount int64          `json:"refunded_amount"`
	Currency       string         `json:"currency"`
	CustomerID     string         `json:"customer_id"`
	Customer       polarCustomer  `json:"customer"`
	SubscriptionID string         `json:"subscription_id"`
	ProductID      string         `json:"product_id"`
	InvoiceNumber  string         `json:"invoice_number"`
	Description    string         `json:"description"`
	Metadata       map[string]any `json:"metadata"`
	CreatedAt      time.Time      `json:"created_at"`
}

type polarSubscription struct {
	ID         string         `json:"id"`
	Status     string         `json:"status"`
	CustomerID string         `json:"customer_id"`
	Customer   polarCustomer  `json:"customer"`
	ProductID  string         `json:"product_id"`
	Metadata   map[string]any `json:"metadata"`
}

func strMeta(m map[string]any) map[string]string {
	out := map[string]string{}
	for k, v := range m {
		switch x := v.(type) {
		case string:
			out[k] = x
		case float64:
			out[k] = strings.TrimSuffix(strings.TrimRight(fmt.Sprintf("%f", x), "0"), ".")
		case nil:
		default:
			out[k] = fmt.Sprint(x)
		}
	}
	return out
}

// ParsePolarEvent turns a Polar webhook body into an Event.
func ParsePolarEvent(id string, body []byte) (*Event, error) {
	var env struct {
		Type string          `json:"type"`
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(body, &env); err != nil || env.Type == "" {
		return nil, fmt.Errorf("not a Polar webhook payload")
	}
	ev := &Event{ID: id, Type: env.Type}
	switch {
	case strings.HasPrefix(env.Type, "order."):
		var o polarOrder
		if err := json.Unmarshal(env.Data, &o); err != nil {
			return nil, fmt.Errorf("bad order payload: %v", err)
		}
		cust := o.CustomerID
		if cust == "" {
			cust = o.Customer.ID
		}
		ev.Order = &Order{ID: o.ID, Status: o.Status, Paid: o.Paid, BillingReason: o.BillingReason, NetAmount: o.NetAmount, TotalAmount: o.TotalAmount,
			RefundedAmount: o.RefundedAmount, Currency: strings.ToLower(o.Currency), CustomerID: cust, ExternalCustomerID: o.Customer.ExternalID,
			CustomerEmail: o.Customer.Email, SubscriptionID: o.SubscriptionID, ProductID: o.ProductID, InvoiceNumber: o.InvoiceNumber,
			Description: o.Description, Metadata: strMeta(o.Metadata), CreatedAt: o.CreatedAt}
	case strings.HasPrefix(env.Type, "subscription."):
		var s polarSubscription
		if err := json.Unmarshal(env.Data, &s); err != nil {
			return nil, fmt.Errorf("bad subscription payload: %v", err)
		}
		cust := s.CustomerID
		if cust == "" {
			cust = s.Customer.ID
		}
		ev.Subscription = &Subscription{ID: s.ID, Status: s.Status, CustomerID: cust, ExternalCustomerID: s.Customer.ExternalID, ProductID: s.ProductID, Metadata: strMeta(s.Metadata)}
	}
	return ev, nil
}
