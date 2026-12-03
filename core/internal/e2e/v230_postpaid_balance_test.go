package e2e

// v2.3 (M29 phase B): postpaid balance readers (Vultr, DigitalOcean). A
// reading tracks pending charges / month to date but never turns a card
// account's 0 credit into "no money left" (which would block placement);
// an admin who sets billing_model=prepaid gets the credit as the balance.

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"boxmes/core/internal/provider"
)

func TestV230PostpaidBalance(t *testing.T) {
	t.Setenv("BOXMES_ACCOUNT_POLL_BALANCE", "15m")
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v2/account" {
			w.WriteHeader(404)
			w.Write([]byte(`{"error":"not found","status":404}`))
			return
		}
		switch strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ") {
		case "vu-card": // no credit, owes this month's usage
			w.Write([]byte(`{"account":{"email":"a@b.c","acls":[],"balance":0,"pending_charges":42.5}}`))
		case "vu-credit": // $250 credit left
			w.Write([]byte(`{"account":{"email":"a@b.c","acls":[],"balance":-250,"pending_charges":10}}`))
		default:
			w.WriteHeader(401)
			w.Write([]byte(`{"error":"Invalid API token.","status":401}`))
		}
	}))
	defer api.Close()
	vu := provider.NewVultr(api.Client())
	vu.BaseURL = api.URL + "/v2"
	reg := provider.NewRegistry(&provider.Local{}, vu)
	e := setupReg(t, reg, nil, 0)
	u, adm, ctx := e.srv.URL, "bx_admin_e2e", e.ctx
	do := func(method, path string, body any, want int) map[string]any {
		t.Helper()
		st, v := call(t, u, method, path, adm, body)
		if st != want {
			t.Fatalf("%s %s: %d (want %d) %v", method, path, st, want, v)
		}
		return v
	}
	card := do("POST", "/v1/admin/providers/vultr/accounts", map[string]any{"label": "VU card", "token": "vu-card"}, 201)
	credit := do("POST", "/v1/admin/providers/vultr/accounts", map[string]any{"label": "VU credit", "token": "vu-credit", "billing_model": "prepaid", "priority": 2}, 201)
	idCard, idCredit := card["id"].(string), credit["id"].(string)
	e.m.AccountsTickNow(ctx)

	gc := do("GET", "/v1/admin/providers/vultr/accounts/"+idCard, nil, 200)
	if gc["billing_model"] != "postpaid" || gc["balance"] != nil || gc["pending_charges"].(float64) != 42.5 || gc["month_to_date"].(float64) != 42.5 ||
		gc["balance_source"] != "api" || gc["balance_stale"] != false || gc["status"] != "active" {
		t.Fatalf("card account after poll %v", gc)
	}
	gp := do("GET", "/v1/admin/providers/vultr/accounts/"+idCredit, nil, 200)
	if gp["billing_model"] != "prepaid" || gp["balance"].(float64) != 250 || gp["pending_charges"].(float64) != 10 || gp["balance_source"] != "api" {
		t.Fatalf("prepaid credit account after poll %v", gp)
	}

	// a manual balance on a postpaid account keeps its source and value
	do("PATCH", "/v1/admin/providers/vultr/accounts/"+idCard, map[string]any{"balance": 77}, 200)
	do("POST", "/v1/admin/providers/vultr/accounts/"+idCard+"/reset", nil, 200)
	e.m.AccountsTickNow(ctx)
	gc = do("GET", "/v1/admin/providers/vultr/accounts/"+idCard, nil, 200)
	if gc["balance"].(float64) != 77 || gc["balance_source"] != "manual" {
		t.Fatalf("manual balance overwritten %v", gc)
	}
}
