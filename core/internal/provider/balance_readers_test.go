package provider

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"boxmes/core/internal/model"
)

func TestVultrReadBalance(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v2/account" || r.Method != "GET" {
			t.Errorf("request %s %s", r.Method, r.URL)
		}
		switch r.Header.Get("Authorization") {
		case "Bearer credit":
			w.Write([]byte(`{"account":{"name":"x","email":"a@b.c","acls":["billing"],"balance":-100.55,"pending_charges":60.25,"last_payment_amount":-1.25}}`))
		case "Bearer owes":
			w.Write([]byte(`{"account":{"balance":12.5,"pending_charges":3}}`))
		case "Bearer empty":
			w.Write([]byte(`{"account":{}}`))
		default:
			w.WriteHeader(401)
			w.Write([]byte(`{"error":"Invalid API token.","status":401}`))
		}
	}))
	defer srv.Close()
	v := NewVultr(srv.Client())
	v.BaseURL = srv.URL + "/v2"
	var _ BalanceReader = v
	b, err := v.ReadBalance(context.Background(), "credit")
	if err != nil || b.Currency != "USD" || !b.Postpaid || *b.Balance != 100.55 || *b.PendingCharges != 60.25 || *b.MonthToDate != 60.25 {
		t.Fatalf("credit: %+v %v", b, err)
	}
	b, err = v.ReadBalance(context.Background(), "owes")
	if err != nil || *b.Balance != 0 || *b.PendingCharges != 3 {
		t.Fatalf("owes: %+v %v", b, err)
	}
	if _, err := v.ReadBalance(context.Background(), "empty"); err == nil {
		t.Fatal("empty answer should fail")
	}
	_, err = v.ReadBalance(context.Background(), "bad")
	if ae, ok := err.(*model.APIError); !ok || ae.Code != model.ErrUnauthorized {
		t.Fatalf("bad key: %v", err)
	}
}

func TestDigitalOceanReadBalance(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v2/customers/my/balance" || r.Method != "GET" {
			t.Errorf("request %s %s", r.Method, r.URL)
		}
		switch r.Header.Get("Authorization") {
		case "Bearer owes":
			w.Write([]byte(`{"account_balance":"12.23","generated_at":"2019-07-09T15:01:12Z","month_to_date_balance":"23.44","month_to_date_usage":"11.21"}`))
		case "Bearer credit":
			w.Write([]byte(`{"account_balance":"-200.00","month_to_date_balance":"-188.79","month_to_date_usage":"11.21"}`))
		case "Bearer nombtd":
			w.Write([]byte(`{"account_balance":"-50","month_to_date_usage":"20"}`))
		case "Bearer junk":
			w.Write([]byte(`{"account_balance":"abc"}`))
		case "Bearer scope":
			w.WriteHeader(403)
			w.Write([]byte(`{"id":"forbidden","message":"You are not authorized to perform this operation"}`))
		default:
			w.WriteHeader(401)
			w.Write([]byte(`{"id":"unauthorized","message":"Unable to authenticate you."}`))
		}
	}))
	defer srv.Close()
	d := NewDigitalOcean(srv.Client())
	d.BaseURL = srv.URL + "/v2"
	var _ BalanceReader = d
	b, err := d.ReadBalance(context.Background(), "owes")
	if err != nil || !b.Postpaid || *b.Balance != 0 || *b.PendingCharges != 23.44 || *b.MonthToDate != 11.21 {
		t.Fatalf("owes: %+v %v", b, err)
	}
	b, err = d.ReadBalance(context.Background(), "credit")
	if err != nil || *b.Balance != 188.79 || b.PendingCharges != nil {
		t.Fatalf("credit: %+v %v", b, err)
	}
	b, err = d.ReadBalance(context.Background(), "nombtd")
	if err != nil || *b.Balance != 30 {
		t.Fatalf("nombtd: %+v %v", b, err)
	}
	if _, err := d.ReadBalance(context.Background(), "junk"); err == nil {
		t.Fatal("junk should fail")
	}
	for _, k := range []string{"scope", "bad"} {
		_, err = d.ReadBalance(context.Background(), k)
		if ae, ok := err.(*model.APIError); !ok || ae.Code != model.ErrUnauthorized {
			t.Fatalf("%s: %v", k, err)
		}
	}
}
