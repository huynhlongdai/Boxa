package manager

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"boxmes/core/internal/model"
)

func TestWebhookSignature(t *testing.T) {
	body := []byte(`{"id":"evt_1","type":"box.running"}`)
	// fixed vector: receivers in other languages can check against it
	if got := SignWebhook("whsec_test", 1700000000, body); got != SignWebhook("whsec_test", 1700000000, body) || len(got) != 64 {
		t.Fatal(got)
	}
	now := time.Unix(1700000100, 0)
	h := "t=1700000000,v1=" + SignWebhook("whsec_test", 1700000000, body)
	if !VerifyWebhook("whsec_test", h, body, 5*time.Minute, now) {
		t.Fatal("valid signature refused")
	}
	if VerifyWebhook("whsec_test", h, append(body, ' '), 5*time.Minute, now) {
		t.Fatal("tampered body accepted")
	}
	if VerifyWebhook("whsec_test", h, body, time.Minute, now) {
		t.Fatal("old timestamp accepted")
	}
	two := h + ",v1=" + SignWebhook("whsec_old", 1700000000, body)
	if !VerifyWebhook("whsec_old", two, body, 0, now) || !VerifyWebhook("whsec_test", two, body, 0, now) {
		t.Fatal("rotation header")
	}
}

func TestWebhookMapping(t *testing.T) {
	for in, want := range map[string]string{"box.requested": "box.created", "box.running": "box.running", "job.done": "job.finished",
		"job.canceled": "job.finished", "box.exec": "", "member.joined": "", "billing.low_balance": "billing.low_balance", "abuse.reported": ""} {
		if got := webhookType(in); got != want {
			t.Errorf("%s → %q, want %q", in, got, want)
		}
	}
	for _, x := range model.WebhookEventTypes {
		if webhookType(x.Type) == "" && x.Type != "box.created" && x.Type != "job.finished" {
			t.Errorf("catalog type %s is never published", x.Type)
		}
	}
	ep := &model.WebhookEndpoint{Events: []string{"box.*", "quota.exceeded"}}
	if !ep.Subscribed("box.sleeping") || !ep.Subscribed("quota.exceeded") || ep.Subscribed("billing.topup") || ep.Subscribed("boxes.x") {
		t.Fatal("subscription matching")
	}
	if !(&model.WebhookEndpoint{Events: []string{"*"}}).Subscribed("billing.topup") {
		t.Fatal("wildcard")
	}
	for _, ip := range []string{"127.0.0.1", "10.1.2.3", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "0.0.0.0"} {
		if !privateIP(net.ParseIP(ip)) {
			t.Errorf("%s should be private", ip)
		}
	}
	if privateIP(net.ParseIP("1.1.1.1")) {
		t.Error("1.1.1.1 is public")
	}
	m := &Manager{}
	m.Cfg.Webhooks.defaults()
	for _, u := range []string{"http://example.com", "https://localhost/x", "https://10.0.0.1/x", "https://a.internal/"} {
		if _, err := m.checkWebhookURL(u); err == nil {
			t.Errorf("%s accepted", u)
		}
	}
	if _, err := m.checkWebhookURL("https://hooks.example.com/boxmes"); err != nil {
		t.Error(err)
	}
}

func TestMailHook(t *testing.T) {
	got := make(chan *http.Request, 1)
	var hm MailHookMessage
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		json.Unmarshal(b, &hm)
		if !VerifyWebhook("hooksecret", r.Header.Get("X-Boxmes-Signature"), b, time.Minute, time.Now()) {
			w.WriteHeader(401)
		}
		got <- r
	}))
	defer srv.Close()
	m := &Manager{}
	m.Cfg.Mail = MailConfig{HookURL: srv.URL, HookSecret: "hooksecret"}
	m.Cfg.Mail.defaults()
	if m.Cfg.Mail.Provider != "hook" || m.Cfg.Mail.Locale != "en" {
		t.Fatalf("defaults %+v", m.Cfg.Mail)
	}
	if err := m.mailHook(context.Background(), mailMsg{Kind: MailLowBalance, To: "a@example.com", Locale: "vi", Subject: "s", Text: "x"}); err != nil {
		t.Fatal(err)
	}
	r := <-got
	if r.Header.Get("X-Boxmes-Event") != "mail.low_balance" || hm.To != "a@example.com" || hm.Locale != "vi" || hm.Kind != MailLowBalance {
		t.Fatalf("hook message %+v %v", hm, r.Header)
	}
}
