package billing

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

var testSecret = "whsec_" + base64.StdEncoding.EncodeToString([]byte("unit-test-secret-0123456789"))

func TestStandardWebhookSignature(t *testing.T) {
	now := time.Now()
	body := []byte(`{"type":"order.paid","data":{"id":"o1"}}`)
	h := SignStandardWebhook(testSecret, "evt_1", now, body)
	if id, err := VerifyStandardWebhook(testSecret, h, body, now); err != nil || id != "evt_1" {
		t.Fatalf("valid: %v %s", err, id)
	}
	// tampered body
	if _, err := VerifyStandardWebhook(testSecret, h, []byte(`{"type":"order.paid","data":{"id":"o2"}}`), now); !errors.Is(err, ErrBadSignature) {
		t.Fatalf("tampered: %v", err)
	}
	// wrong secret
	other := "whsec_" + base64.StdEncoding.EncodeToString([]byte("another"))
	if _, err := VerifyStandardWebhook(other, h, body, now); !errors.Is(err, ErrBadSignature) {
		t.Fatalf("wrong secret: %v", err)
	}
	// timestamp outside ±5 min (replay of an old delivery)
	if _, err := VerifyStandardWebhook(testSecret, h, body, now.Add(6*time.Minute)); !errors.Is(err, ErrBadSignature) {
		t.Fatalf("stale: %v", err)
	}
	// missing headers
	if _, err := VerifyStandardWebhook(testSecret, http.Header{}, body, now); !errors.Is(err, ErrBadSignature) {
		t.Fatalf("no headers: %v", err)
	}
	// no secret configured
	if _, err := VerifyStandardWebhook("", h, body, now); !errors.Is(err, ErrBadSignature) {
		t.Fatalf("no secret: %v", err)
	}
	// several signatures (rotation): one valid among them is enough
	h2 := h.Clone()
	h2.Set("webhook-signature", "v1,AAAA v1a,bad "+h.Get("webhook-signature"))
	if _, err := VerifyStandardWebhook(testSecret, h2, body, now); err != nil {
		t.Fatalf("multi: %v", err)
	}
	// legacy Polar secrets: HMAC key = UTF-8 bytes of the whole whsec_ string
	legacy := "whsec_not-base64-legacy!"
	ts := strconv.FormatInt(now.Unix(), 10)
	h3 := http.Header{}
	h3.Set("webhook-id", "evt_2")
	h3.Set("webhook-timestamp", ts)
	h3.Set("webhook-signature", "v1,"+sign([]byte(legacy), "evt_2", ts, body))
	if _, err := VerifyStandardWebhook(legacy, h3, body, now); err != nil {
		t.Fatalf("legacy key: %v", err)
	}
	// and a base64-looking legacy secret signed with its raw bytes still verifies
	h4 := http.Header{}
	h4.Set("webhook-id", "evt_3")
	h4.Set("webhook-timestamp", ts)
	h4.Set("webhook-signature", "v1,"+sign([]byte(testSecret), "evt_3", ts, body))
	if _, err := VerifyStandardWebhook(testSecret, h4, body, now); err != nil {
		t.Fatalf("raw-bytes key: %v", err)
	}
}

// Standard Webhooks reference vector (standard-webhooks spec test suite).
func TestStandardWebhookReferenceVector(t *testing.T) {
	secret := "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"
	id, ts := "msg_p5jXN8AQM9LWM0D4loKWxJek", "1614265330"
	body := []byte(`{"test": 2432232314}`)
	want := "g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE="
	key := webhookKeys(secret)[0]
	if got := sign(key, id, ts, body); got != want {
		t.Fatalf("reference signature: got %s want %s", got, want)
	}
	h := http.Header{}
	h.Set("webhook-id", id)
	h.Set("webhook-timestamp", ts)
	h.Set("webhook-signature", "v1,"+want)
	if _, err := VerifyStandardWebhook(secret, h, body, time.Unix(1614265330, 0)); err != nil {
		t.Fatal(err)
	}
}

func TestParsePolarEvent(t *testing.T) {
	body := `{"type":"order.paid","timestamp":"2026-12-01T10:00:00Z","api_version":"2026-10","data":{
	 "id":"ord_1","status":"paid","paid":true,"billing_reason":"purchase","net_amount":2000,"total_amount":2200,"refunded_amount":0,
	 "currency":"USD","customer_id":"cus_9","customer":{"id":"cus_9","external_id":"ws_x","email":"a@b.c"},
	 "metadata":{"workspace_id":"ws_x","kind":"pack","pack":"20","credits":2000},"invoice_number":"INV-1","created_at":"2026-12-01T10:00:00Z"}}`
	ev, err := ParsePolarEvent("evt", []byte(body))
	if err != nil || ev.Order == nil {
		t.Fatal(err)
	}
	o := ev.Order
	if o.ID != "ord_1" || !o.Paid || o.NetAmount != 2000 || o.Currency != "usd" || o.CustomerID != "cus_9" || o.ExternalCustomerID != "ws_x" ||
		o.Metadata["credits"] != "2000" || o.Metadata["pack"] != "20" || o.InvoiceNumber != "INV-1" {
		t.Fatalf("%+v", o)
	}
	ev, err = ParsePolarEvent("evt2", []byte(`{"type":"subscription.revoked","data":{"id":"sub_1","status":"canceled","customer":{"id":"c","external_id":"ws_y"},"product_id":"p","metadata":{"plan":"pro"}}}`))
	if err != nil || ev.Subscription == nil || ev.Subscription.ExternalCustomerID != "ws_y" || ev.Subscription.Metadata["plan"] != "pro" || ev.Subscription.CustomerID != "c" {
		t.Fatalf("%v %+v", err, ev)
	}
	if _, err := ParsePolarEvent("x", []byte(`not json`)); err == nil {
		t.Fatal("garbage parsed")
	}
}

func TestPolarClient(t *testing.T) {
	var got []map[string]any
	var paths []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer polar_oat_test" || r.Header.Get("Polar-Version") != PolarAPIVersion {
			w.WriteHeader(401)
			return
		}
		b, _ := io.ReadAll(r.Body)
		var m map[string]any
		json.Unmarshal(b, &m)
		got = append(got, m)
		paths = append(paths, r.Method+" "+r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.URL.Path == "/v1/checkouts/":
			w.WriteHeader(201)
			io.WriteString(w, `{"id":"chk_1","url":"https://sandbox.polar.sh/checkout/x","status":"open","expires_at":"2026-12-02T10:00:00Z"}`)
		case r.URL.Path == "/v1/customer-sessions/":
			w.WriteHeader(201)
			io.WriteString(w, `{"id":"s","token":"t","customer_portal_url":"https://sandbox.polar.sh/portal/x","expires_at":"2026-12-02T10:00:00Z"}`)
		case r.URL.Path == "/v1/orders/" && r.Method == "POST":
			w.WriteHeader(201)
			io.WriteString(w, `{"id":"ord_d","status":"draft"}`)
		case strings.HasSuffix(r.URL.Path, "/finalize"):
			io.WriteString(w, `{"id":"ord_d","status":"paid"}`)
		default:
			w.WriteHeader(404)
			io.WriteString(w, `{"detail":"nope"}`)
		}
	}))
	defer srv.Close()
	p := NewPolar(PolarConfig{AccessToken: "polar_oat_test", WebhookSecret: testSecret, BaseURL: srv.URL, ProductTopup: "prod_topup",
		Products: map[string]string{"pack_20": "prod_20", "plan_pro": "prod_pro"}})
	if err := p.Configured(); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	ck, err := p.CreateCheckout(ctx, CheckoutRequest{WorkspaceID: "ws_1", Email: "a@b.c", Kind: KindPack, Pack: "20", Credits: 2000, AmountCents: 2000, SuccessURL: "https://app/x"})
	if err != nil || ck.ID != "chk_1" || ck.URL == "" {
		t.Fatalf("%v %+v", err, ck)
	}
	b := got[0]
	if b["products"].([]any)[0] != "prod_20" || b["external_customer_id"] != "ws_1" || b["amount"] != nil || b["metadata"].(map[string]any)["workspace_id"] != "ws_1" {
		t.Fatalf("pack checkout body %v", b)
	}
	// a pack without its own product uses the pay-what-you-want product with amount
	if _, err := p.CreateCheckout(ctx, CheckoutRequest{WorkspaceID: "ws_1", CustomerID: "cus_1", Kind: KindPack, Pack: "50", Credits: 5000, AmountCents: 5000}); err != nil {
		t.Fatal(err)
	}
	if b := got[1]; b["products"].([]any)[0] != "prod_topup" || b["amount"].(float64) != 5000 || b["customer_id"] != "cus_1" || b["external_customer_id"] != nil {
		t.Fatalf("topup checkout body %v", b)
	}
	if _, err := p.CreateSubscription(ctx, CheckoutRequest{WorkspaceID: "ws_1", Kind: KindPlan, Plan: "team"}); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("team without product: %v", err)
	}
	if _, err := p.CreateSubscription(ctx, CheckoutRequest{WorkspaceID: "ws_1", Kind: KindPlan, Plan: "pro"}); err != nil {
		t.Fatal(err)
	}
	ps, err := p.Portal(ctx, PortalRequest{WorkspaceID: "ws_1", CustomerID: "cus_1"})
	if err != nil || !strings.Contains(ps.URL, "portal") {
		t.Fatalf("%v %+v", err, ps)
	}
	ch, err := p.ChargeSaved(ctx, ChargeRequest{WorkspaceID: "ws_1", CustomerID: "cus_1", AmountCents: 2000, Credits: 2000, Key: "k"})
	if err != nil || ch.Status != "paid" {
		t.Fatalf("%v %+v", err, ch)
	}
	if strings.Join(paths, ",") != "POST /v1/checkouts/,POST /v1/checkouts/,POST /v1/checkouts/,POST /v1/customer-sessions/,POST /v1/orders/,POST /v1/orders/ord_d/finalize" {
		t.Fatalf("paths %v", paths)
	}
	if _, err := p.ChargeSaved(ctx, ChargeRequest{WorkspaceID: "ws_1"}); !errors.Is(err, ErrNotSupported) {
		t.Fatalf("charge without customer: %v", err)
	}
	if _, err := p.InvoiceURL(ctx, "missing"); err == nil {
		t.Fatal("404 invoice should fail")
	}
	// webhook through the provider
	body := []byte(`{"type":"order.paid","data":{"id":"o","paid":true,"net_amount":500,"currency":"usd","metadata":{}}}`)
	if ev, err := p.VerifyAndParseWebhook(SignStandardWebhook(testSecret, "evt", time.Now(), body), body, time.Now()); err != nil || ev.Order.NetAmount != 500 {
		t.Fatalf("%v %+v", err, ev)
	}
	// unconfigured
	if err := NewPolar(PolarConfig{}).Configured(); !errors.Is(err, ErrNotConfigured) {
		t.Fatal("empty config passes")
	}
	if NewPolar(PolarConfig{}).Server() != "sandbox" || NewPolar(PolarConfig{Server: "production"}).Server() != "production" {
		t.Fatal("server")
	}
}

func TestFakeAndPaddle(t *testing.T) {
	f := NewFake("")
	ck, err := f.CreateCheckout(context.Background(), CheckoutRequest{WorkspaceID: "ws_1", Kind: KindPack, Pack: "5", Credits: 500, AmountCents: 500})
	if err != nil || ck.Completed == nil || ck.Status != "succeeded" {
		t.Fatalf("%v %+v", err, ck)
	}
	ev, err := f.VerifyAndParseWebhook(ck.Completed.Header, ck.Completed.Body, time.Now())
	if err != nil || ev.Type != "order.paid" || ev.Order.NetAmount != 500 || ev.Order.Metadata["workspace_id"] != "ws_1" || ev.Order.Metadata["credits"] != "500" {
		t.Fatalf("%v %+v", err, ev)
	}
	var pd Provider = Paddle{}
	if _, err := pd.CreateCheckout(context.Background(), CheckoutRequest{}); !errors.Is(err, ErrNotConfigured) || !strings.Contains(err.Error(), "not implemented") {
		t.Fatalf("paddle: %v", err)
	}
	if _, err := New(Config{Provider: "stripe"}); err == nil {
		t.Fatal("unknown provider accepted")
	}
}

func TestPricesAndPacks(t *testing.T) {
	p := DefaultPrices
	// pool 2 vCPU / 4 GB for one hour = 2×0.006 + 4×0.003 = $0.024 (spec §5)
	if v := p.Price("pool", 2, 4096, 1, 0.0096); v < 0.02399 || v > 0.02401 {
		t.Fatalf("pool price %v", v)
	}
	if v := p.Price("sandbox", 2, 4096, 1, 0.166); v < 0.19089 || v > 0.19091 {
		t.Fatalf("sandbox price %v", v)
	}
	if v := p.Price("burst", 2, 4096, 1, 0.01); v < 0.01149 || v > 0.01151 {
		t.Fatalf("burst price %v", v)
	}
	for in, want := range map[string]string{"20": "20", "pack_100": "100", "$5": "5", "500usd": "500"} {
		if pk, ok := FindPack(in); !ok || pk.ID != want || pk.Credits != int64(pk.USD*100) {
			t.Fatalf("pack %s → %+v %v", in, pk, ok)
		}
	}
	if _, ok := FindPack("7"); ok {
		t.Fatal("7 is not a pack")
	}
	var c Config
	c.Defaults()
	if c.Provider != "polar" || c.Grace != 24*time.Hour || c.LowPct != 20 || c.UnlockUSD != 10 || c.Prices.Markup != 1.15 {
		t.Fatalf("defaults %+v", c)
	}
}
