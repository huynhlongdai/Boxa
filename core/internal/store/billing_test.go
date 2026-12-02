package store

import (
	"context"
	"testing"
	"time"

	"boxmes/core/internal/model"
)

func TestBilling_SQLite(t *testing.T) { runBilling(t, openSQLite(t)) }

func TestBilling_Postgres(t *testing.T) {
	runBilling(t, openPG(t, pgSchema(t, "test_x_billing"), true))
}

func runBilling(t *testing.T, s *SQL) {
	ctx := context.Background()
	t0 := time.Now().UTC().Add(-time.Hour).Truncate(time.Second)
	w, created, err := s.EnsureWallet(ctx, "ws_a", t0)
	if err != nil || !created || w.BalanceCredits != 0 || !w.MeteredThrough.Equal(t0) {
		t.Fatalf("ensure: %v %v %+v", err, created, w)
	}
	if _, created, _ := s.EnsureWallet(ctx, "ws_a", time.Now()); created {
		t.Fatal("second EnsureWallet created again")
	}

	// a grant that expires in 30 min and one that never expires
	exp := t0.Add(90 * time.Minute)
	g1, dup, err := s.ApplyCredit(ctx, &model.CreditTx{WorkspaceID: "ws_a", Type: model.TxGrant, AmountCredits: 300, ExpiresAt: &exp, IdempotencyKey: "signup:ws_a"})
	if err != nil || dup || g1.BalanceAfter != 300 || g1.RemainingCredits != 300 {
		t.Fatalf("grant: %v %v %+v", err, dup, g1)
	}
	if again, dup, err := s.ApplyCredit(ctx, &model.CreditTx{WorkspaceID: "ws_a", Type: model.TxGrant, AmountCredits: 300, IdempotencyKey: "signup:ws_a"}); err != nil || !dup || again.ID != g1.ID {
		t.Fatalf("idempotent grant: %v %v %+v", err, dup, again)
	}
	top, _, err := s.ApplyCredit(ctx, &model.CreditTx{WorkspaceID: "ws_a", Type: model.TxTopup, AmountCredits: 1000, Ref: "ord_1", IdempotencyKey: "order:polar:ord_1"})
	if err != nil || top.BalanceAfter != 1300 {
		t.Fatalf("topup: %v %+v", err, top)
	}
	w, _ = s.GetWallet(ctx, "ws_a")
	if w.LifetimeTopupCredits != 1000 || w.LastCreditCredits != 1000 {
		t.Fatalf("lifetime %+v", w)
	}

	// usage metering: two ledger rows priced $0.505 + $0.5 → 100 credits + 0.5 carried
	for i, p := range []float64{0.505, 0.5} {
		if err := s.AddLedger(ctx, &model.LedgerEntry{ID: "led_" + string(rune('a'+i)), TS: t0.Add(time.Duration(i+1) * time.Minute), AgentID: "ag", BoxID: "box", Provider: "local", Kind: "compute", Billing: "pool", AmountUSD: 0.01, PriceUSD: p, WorkspaceID: "ws_a"}); err != nil {
			t.Fatal(err)
		}
	}
	upto := t0.Add(5 * time.Minute)
	u, err := s.MeterUsage(ctx, "ws_a", upto)
	if err != nil || u == nil || u.AmountCredits != -100 || u.BalanceAfter != 1200 {
		t.Fatalf("meter: %v %+v", err, u)
	}
	// re-running the same window is a no-op (cursor moved in the same transaction)
	if u2, err := s.MeterUsage(ctx, "ws_a", upto); err != nil || u2 != nil {
		t.Fatalf("re-meter: %v %+v", err, u2)
	}
	w, _ = s.GetWallet(ctx, "ws_a")
	if w.BalanceCredits != 1200 || w.CarryMicro != 500_000 || !w.MeteredThrough.Equal(upto) {
		t.Fatalf("after meter %+v", w)
	}
	// usage spends the grant first
	grants, _ := s.ListCreditTx(ctx, CreditTxFilter{WorkspaceID: "ws_a", Type: model.TxGrant})
	if len(grants) != 1 || grants[0].RemainingCredits != 200 {
		t.Fatalf("grant remaining after usage: %+v", grants)
	}
	// a later row + the carried half credit
	s.AddLedger(ctx, &model.LedgerEntry{ID: "led_c", TS: upto.Add(time.Minute), AgentID: "ag", BoxID: "box", Provider: "local", Kind: "compute", Billing: "pool", PriceUSD: 0.005, WorkspaceID: "ws_a"})
	u, err = s.MeterUsage(ctx, "ws_a", upto.Add(2*time.Minute))
	if err != nil || u == nil || u.AmountCredits != -1 {
		t.Fatalf("carry: %v %+v", err, u)
	}

	// grant expiry: the unused 199 credits go, once
	ex, err := s.ExpireGrants(ctx, exp.Add(time.Second))
	if err != nil || len(ex) != 1 || ex[0].AmountCredits != -199 || ex[0].BalanceAfter != 1000 {
		t.Fatalf("expire: %v %+v", err, ex)
	}
	if ex2, err := s.ExpireGrants(ctx, exp.Add(time.Minute)); err != nil || len(ex2) != 0 {
		t.Fatalf("expire twice: %v %+v", err, ex2)
	}

	// refund lowers the lifetime top-up (never below 0)
	if r, _, err := s.ApplyCredit(ctx, &model.CreditTx{WorkspaceID: "ws_a", Type: model.TxRefund, AmountCredits: -400, IdempotencyKey: "refund:x"}); err != nil || r.BalanceAfter != 600 {
		t.Fatalf("refund %v %+v", err, r)
	}
	w, _ = s.GetWallet(ctx, "ws_a")
	if w.LifetimeTopupCredits != 600 {
		t.Fatalf("lifetime after refund %d", w.LifetimeTopupCredits)
	}
	// balance can go negative through usage
	if r, _, err := s.ApplyCredit(ctx, &model.CreditTx{WorkspaceID: "ws_a", Type: model.TxUsage, AmountCredits: -700, IdempotencyKey: "usage:x"}); err != nil || r.BalanceAfter != -100 {
		t.Fatalf("negative %v %+v", err, r)
	}
	all, _ := s.ListCreditTx(ctx, CreditTxFilter{WorkspaceID: "ws_a"})
	if len(all) != 7 || all[0].Type != model.TxExpire { // newest first (the expiry is stamped in the future here)
		t.Fatalf("history %d %+v", len(all), all[0])
	}
	if sum, _ := s.SumCreditTx(ctx, "ws_a", model.TxUsage, time.Time{}); sum != -801 {
		t.Fatalf("sum usage %d", sum)
	}

	// wallet doc keeps settings, not money
	w.AutoTopup = model.AutoTopup{Enabled: true, ThresholdCredits: 200, AmountCredits: 2000}
	w.State.Low = true
	w.BalanceCredits = 999999
	if err := s.PutWalletDoc(ctx, w); err != nil {
		t.Fatal(err)
	}
	w, _ = s.GetWallet(ctx, "ws_a")
	if !w.AutoTopup.Enabled || w.AutoTopup.AmountCredits != 2000 || !w.State.Low || w.BalanceCredits != -100 {
		t.Fatalf("doc %+v", w)
	}

	// customers, invoices, webhook events
	if err := s.PutBillingCustomer(ctx, &model.BillingCustomer{WorkspaceID: "ws_a", Provider: "polar", CustomerID: "cus_1"}); err != nil {
		t.Fatal(err)
	}
	if c, err := s.FindBillingCustomer(ctx, "polar", "cus_1"); err != nil || c.WorkspaceID != "ws_a" {
		t.Fatalf("customer %v %+v", err, c)
	}
	if _, err := s.GetBillingCustomer(ctx, "ws_b", "polar"); err != model.ErrNoRows {
		t.Fatalf("missing customer: %v", err)
	}
	s.PutInvoice(ctx, &model.Invoice{WorkspaceID: "ws_a", Provider: "polar", ProviderRef: "ord_1", AmountCents: 1000, Currency: "usd", Status: "paid"})
	s.PutInvoice(ctx, &model.Invoice{WorkspaceID: "ws_a", Provider: "polar", ProviderRef: "ord_1", AmountCents: 1000, Currency: "usd", Status: "refunded"})
	if inv, _ := s.ListInvoices(ctx, "ws_a", 0); len(inv) != 1 || inv[0].Status != "refunded" {
		t.Fatalf("invoices %+v", inv)
	}
	if seen, _, err := s.BeginWebhookEvent(ctx, "polar", "evt_1", "order.paid"); err != nil || seen {
		t.Fatalf("event first %v %v", err, seen)
	}
	s.FinishWebhookEvent(ctx, "polar", "evt_1", "processed", "")
	if seen, st, err := s.BeginWebhookEvent(ctx, "polar", "evt_1", "order.paid"); err != nil || !seen || st != "processed" {
		t.Fatalf("event replay %v %v %s", err, seen, st)
	}
}
