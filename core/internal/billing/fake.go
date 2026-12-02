package billing

// Fake is a local stand-in for Polar (BOXMES_BILLING_PROVIDER=fake): a
// checkout or an auto top-up "succeeds" at once and comes back as a signed,
// Polar-shaped order.paid delivery that core processes through the same
// webhook path as a real one. Its webhooks verify with
// BOXMES_POLAR_WEBHOOK_SECRET (or FakeWebhookSecret), so tests can also post
// Polar-format deliveries to POST /v1/billing/webhooks/polar.

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"sync/atomic"
	"time"
)

// FakeWebhookSecret is the fake provider's secret when none is configured.
var FakeWebhookSecret = "whsec_" + base64.StdEncoding.EncodeToString([]byte("boxmes-fake-polar-webhook-secret"))

type Fake struct {
	Secret string
	seq    atomic.Int64
}

func NewFake(secret string) *Fake {
	if secret == "" {
		secret = FakeWebhookSecret
	}
	return &Fake{Secret: secret}
}

func (f *Fake) Name() string      { return "fake" }
func (f *Fake) Configured() error { return nil }

func (f *Fake) next(prefix string) string {
	return fmt.Sprintf("%s_fake_%d_%d", prefix, time.Now().UnixNano(), f.seq.Add(1))
}

// OrderPaid builds a signed Polar-shaped order.paid delivery.
func (f *Fake) OrderPaid(orderID, ws, customerID string, netCents int64, reason string, md map[string]any) *Delivery {
	body, _ := json.Marshal(map[string]any{
		"type": "order.paid", "timestamp": time.Now().UTC(), "api_version": PolarAPIVersion,
		"data": map[string]any{
			"id": orderID, "status": "paid", "paid": true, "billing_reason": reason,
			"net_amount": netCents, "total_amount": netCents, "refunded_amount": 0, "currency": "usd",
			"customer_id": customerID, "customer": map[string]any{"id": customerID, "external_id": ws},
			"invoice_number": "FAKE-" + orderID, "description": "Boxmes credit", "metadata": md,
			"created_at": time.Now().UTC(),
		},
	})
	return &Delivery{Header: SignStandardWebhook(f.Secret, f.next("evt"), time.Now(), body), Body: body}
}

func (f *Fake) complete(in CheckoutRequest, amount int64) (*Checkout, error) {
	id := f.next("chk")
	md := map[string]any{"workspace_id": in.WorkspaceID, "kind": in.Kind}
	if in.Pack != "" {
		md["pack"] = in.Pack
	}
	if in.Plan != "" {
		md["plan"] = in.Plan
	}
	md["credits"] = in.Credits
	reason := "purchase"
	if in.Kind == KindPlan {
		reason = "subscription_create"
	}
	cust := "cus_fake_" + in.WorkspaceID
	d := f.OrderPaid(f.next("ord"), in.WorkspaceID, cust, amount, reason, md)
	url := in.SuccessURL
	if url == "" {
		url = "about:blank"
	}
	return &Checkout{ID: id, URL: url + "?checkout_id=" + id, Status: "succeeded", Completed: d}, nil
}

func (f *Fake) CreateCheckout(_ context.Context, in CheckoutRequest) (*Checkout, error) {
	return f.complete(in, in.AmountCents)
}

func (f *Fake) CreateSubscription(_ context.Context, in CheckoutRequest) (*Checkout, error) {
	return f.complete(in, in.AmountCents)
}

func (f *Fake) Portal(_ context.Context, in PortalRequest) (*PortalSession, error) {
	return &PortalSession{URL: "about:blank#fake-portal-" + in.WorkspaceID, ExpiresAt: time.Now().Add(time.Hour).UTC()}, nil
}

func (f *Fake) ChargeSaved(_ context.Context, in ChargeRequest) (*Charge, error) {
	id := f.next("ord")
	cust := in.CustomerID
	if cust == "" {
		cust = "cus_fake_" + in.WorkspaceID
	}
	d := f.OrderPaid(id, in.WorkspaceID, cust, in.AmountCents, "purchase",
		map[string]any{"workspace_id": in.WorkspaceID, "kind": KindAutoTopup, "credits": in.Credits, "key": in.Key})
	return &Charge{ID: id, Status: "paid", Completed: d}, nil
}

func (f *Fake) InvoiceURL(_ context.Context, orderID string) (string, error) {
	return "about:blank#fake-invoice-" + orderID, nil
}

func (f *Fake) VerifyAndParseWebhook(h http.Header, body []byte, now time.Time) (*Event, error) {
	id, err := VerifyStandardWebhook(f.Secret, h, body, now)
	if err != nil {
		return nil, err
	}
	return ParsePolarEvent(id, body)
}
