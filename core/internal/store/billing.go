package store

// v2.1 billing (M15): wallets, credit transactions, payment-provider
// customers, invoices and webhook de-duplication. Every balance change runs
// in one database transaction that also inserts the credit transaction row;
// its idempotency key is UNIQUE, so replaying the same change (a webhook
// retry, a ledger tick re-run after a crash) never moves money twice.

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"boxmes/core/internal/model"
	"boxmes/core/internal/secret"
)

// Billing is the persistence of v2.1 billing.
type Billing interface {
	// EnsureWallet creates the wallet of ws (metered from now) when missing.
	EnsureWallet(ctx context.Context, ws string, now time.Time) (w *model.Wallet, created bool, err error)
	GetWallet(ctx context.Context, ws string) (*model.Wallet, error)
	ListWallets(ctx context.Context) ([]*model.Wallet, error)
	// PutWalletDoc saves the settings and alert state (never the balance).
	PutWalletDoc(ctx context.Context, w *model.Wallet) error
	// ApplyCredit moves AmountCredits in or out of the wallet and records t.
	// A known IdempotencyKey returns the stored row with dup = true.
	ApplyCredit(ctx context.Context, t *model.CreditTx) (out *model.CreditTx, dup bool, err error)
	// MeterUsage debits the sale price of ws's ledger rows in
	// (metered_through, upto]; nil tx when less than one credit accrued.
	MeterUsage(ctx context.Context, ws string, upto time.Time) (*model.CreditTx, error)
	// ExpireGrants writes an expire row for every grant past expires_at
	// that still has unused credits.
	ExpireGrants(ctx context.Context, now time.Time) ([]*model.CreditTx, error)
	ListCreditTx(ctx context.Context, f CreditTxFilter) ([]*model.CreditTx, error)
	SumCreditTx(ctx context.Context, ws, typ string, from time.Time) (int64, error)

	PutBillingCustomer(ctx context.Context, c *model.BillingCustomer) error
	GetBillingCustomer(ctx context.Context, ws, provider string) (*model.BillingCustomer, error)
	FindBillingCustomer(ctx context.Context, provider, customerID string) (*model.BillingCustomer, error)

	PutInvoice(ctx context.Context, inv *model.Invoice) error
	ListInvoices(ctx context.Context, ws string, limit int) ([]*model.Invoice, error)

	// BeginWebhookEvent records a provider event; seen = it was recorded
	// before, with that status (received | processed | failed | ignored).
	BeginWebhookEvent(ctx context.Context, provider, eventID, typ string) (seen bool, status string, err error)
	FinishWebhookEvent(ctx context.Context, provider, eventID, status, errMsg string) error
}

// CreditTxFilter narrows ListCreditTx.
type CreditTxFilter struct {
	WorkspaceID string
	Type        string
	From, To    time.Time
	Limit       int
}

type walletDoc struct {
	AutoTopup           model.AutoTopup   `json:"auto_topup"`
	LowThresholdCredits int64             `json:"low_threshold_credits,omitempty"`
	State               model.WalletState `json:"state"`
}

const walletCols = "workspace_id, balance_credits, lifetime_topup_credits, last_credit_credits, carry_micro, metered_through, created_at, updated_at, doc"

func scanWallet(sc interface{ Scan(...any) error }) (*model.Wallet, error) {
	var w model.Wallet
	var through, created, updated, doc string
	if err := sc.Scan(&w.WorkspaceID, &w.BalanceCredits, &w.LifetimeTopupCredits, &w.LastCreditCredits, &w.CarryMicro, &through, &created, &updated, &doc); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, model.ErrNoRows
		}
		return nil, err
	}
	w.MeteredThrough, _ = time.Parse(TimeFormat, through)
	w.CreatedAt, _ = time.Parse(TimeFormat, created)
	w.UpdatedAt, _ = time.Parse(TimeFormat, updated)
	var d walletDoc
	_ = json.Unmarshal([]byte(doc), &d)
	w.AutoTopup, w.LowThresholdCredits, w.State = d.AutoTopup, d.LowThresholdCredits, d.State
	return &w, nil
}

func (s *SQL) forUpdate() string {
	if s.dialect == "postgres" {
		return " FOR UPDATE"
	}
	return ""
}

func (s *SQL) EnsureWallet(ctx context.Context, ws string, now time.Time) (*model.Wallet, bool, error) {
	doc, _ := json.Marshal(walletDoc{})
	res, err := s.db.ExecContext(ctx, s.rebind("INSERT INTO wallets("+walletCols+") VALUES(?,0,0,0,0,?,?,?,?) ON CONFLICT(workspace_id) DO NOTHING"),
		ws, FmtTime(now), FmtTime(now), FmtTime(now), string(doc))
	if err != nil {
		return nil, false, err
	}
	n, _ := res.RowsAffected()
	w, err := s.GetWallet(ctx, ws)
	return w, n > 0, err
}

func (s *SQL) GetWallet(ctx context.Context, ws string) (*model.Wallet, error) {
	return scanWallet(s.db.QueryRowContext(ctx, s.rebind("SELECT "+walletCols+" FROM wallets WHERE workspace_id=?"), ws))
}

func (s *SQL) ListWallets(ctx context.Context) ([]*model.Wallet, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT "+walletCols+" FROM wallets ORDER BY workspace_id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*model.Wallet{}
	for rows.Next() {
		w, err := scanWallet(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

func (s *SQL) PutWalletDoc(ctx context.Context, w *model.Wallet) error {
	doc, _ := json.Marshal(walletDoc{AutoTopup: w.AutoTopup, LowThresholdCredits: w.LowThresholdCredits, State: w.State})
	return s.exec(ctx, "UPDATE wallets SET doc=?, updated_at=? WHERE workspace_id=?", string(doc), FmtTime(time.Now()), w.WorkspaceID)
}

const txCols = "id, workspace_id, ts, type, amount_credits, balance_after, remaining_credits, expires_at, ref, idempotency_key, note, actor"

func scanTx(sc interface{ Scan(...any) error }) (*model.CreditTx, error) {
	var t model.CreditTx
	var ts, exp string
	if err := sc.Scan(&t.ID, &t.WorkspaceID, &ts, &t.Type, &t.AmountCredits, &t.BalanceAfter, &t.RemainingCredits, &exp, &t.Ref, &t.IdempotencyKey, &t.Note, &t.Actor); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, model.ErrNoRows
		}
		return nil, err
	}
	t.TS, _ = time.Parse(TimeFormat, ts)
	if exp != "" {
		e, _ := time.Parse(TimeFormat, exp)
		t.ExpiresAt = &e
	}
	return &t, nil
}

func (s *SQL) txByKey(ctx context.Context, q querier, key string) (*model.CreditTx, error) {
	return scanTx(q.QueryRowContext(ctx, s.rebind("SELECT "+txCols+" FROM credit_transactions WHERE idempotency_key=?"), key))
}

func (s *SQL) ApplyCredit(ctx context.Context, t *model.CreditTx) (*model.CreditTx, bool, error) {
	if t.IdempotencyKey == "" {
		return nil, false, fmt.Errorf("credit transaction without idempotency key")
	}
	if prev, err := s.txByKey(ctx, s.db, t.IdempotencyKey); err == nil {
		return prev, true, nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, false, err
	}
	out, dup, err := s.applyCreditQ(ctx, tx, t)
	if err != nil {
		tx.Rollback()
		if isUnique(err) { // a concurrent writer recorded the same key first
			if prev, e2 := s.txByKey(ctx, s.db, t.IdempotencyKey); e2 == nil {
				return prev, true, nil
			}
		}
		return nil, false, err
	}
	if dup {
		tx.Rollback()
		return out, true, nil
	}
	return out, false, tx.Commit()
}

// applyCreditQ is ApplyCredit inside a transaction.
func (s *SQL) applyCreditQ(ctx context.Context, q querier, t *model.CreditTx) (*model.CreditTx, bool, error) {
	if prev, err := s.txByKey(ctx, q, t.IdempotencyKey); err == nil {
		return prev, true, nil
	}
	w, err := scanWallet(q.QueryRowContext(ctx, s.rebind("SELECT "+walletCols+" FROM wallets WHERE workspace_id=?"+s.forUpdate()), t.WorkspaceID))
	if err != nil {
		return nil, false, fmt.Errorf("wallet %s: %w", t.WorkspaceID, err)
	}
	if t.ID == "" {
		t.ID = secret.ID("ctr")
	}
	if t.TS.IsZero() {
		t.TS = time.Now().UTC()
	}
	bal := w.BalanceCredits + t.AmountCredits
	life, last := w.LifetimeTopupCredits, w.LastCreditCredits
	switch t.Type {
	case model.TxTopup:
		life += t.AmountCredits
	case model.TxRefund:
		life += t.AmountCredits
		if life < 0 {
			life = 0
		}
	}
	if (t.Type == model.TxTopup || t.Type == model.TxGrant) && t.AmountCredits > 0 {
		last = t.AmountCredits
	}
	if t.Type == model.TxGrant && t.AmountCredits > 0 {
		t.RemainingCredits = t.AmountCredits
	}
	// usage and negative adjustments use free credit first, soonest expiry first
	if t.AmountCredits < 0 && (t.Type == model.TxUsage || t.Type == model.TxAdjust) {
		if err := s.consumeGrantsQ(ctx, q, t.WorkspaceID, -t.AmountCredits); err != nil {
			return nil, false, err
		}
	}
	if _, err := q.ExecContext(ctx, s.rebind("UPDATE wallets SET balance_credits=?, lifetime_topup_credits=?, last_credit_credits=?, updated_at=? WHERE workspace_id=?"),
		bal, life, last, FmtTime(time.Now()), t.WorkspaceID); err != nil {
		return nil, false, err
	}
	t.BalanceAfter = bal
	exp := ""
	if t.ExpiresAt != nil {
		exp = FmtTime(*t.ExpiresAt)
	}
	if _, err := q.ExecContext(ctx, s.rebind("INSERT INTO credit_transactions("+txCols+") VALUES(?,?,?,?,?,?,?,?,?,?,?,?)"),
		t.ID, t.WorkspaceID, FmtTime(t.TS), t.Type, t.AmountCredits, t.BalanceAfter, t.RemainingCredits, exp, t.Ref, t.IdempotencyKey, t.Note, t.Actor); err != nil {
		return nil, false, err
	}
	return t, false, nil
}

func (s *SQL) consumeGrantsQ(ctx context.Context, q querier, ws string, amount int64) error {
	rows, err := q.QueryContext(ctx, s.rebind("SELECT id, remaining_credits, expires_at FROM credit_transactions WHERE workspace_id=? AND type=? AND remaining_credits>0 ORDER BY CASE WHEN expires_at='' THEN 1 ELSE 0 END, expires_at, ts"), ws, model.TxGrant)
	if err != nil {
		return err
	}
	type grant struct {
		id  string
		rem int64
	}
	var gs []grant
	for rows.Next() {
		var g grant
		var exp string
		if err := rows.Scan(&g.id, &g.rem, &exp); err != nil {
			rows.Close()
			return err
		}
		gs = append(gs, g)
	}
	rows.Close()
	for _, g := range gs {
		if amount <= 0 {
			break
		}
		use := g.rem
		if use > amount {
			use = amount
		}
		if _, err := q.ExecContext(ctx, s.rebind("UPDATE credit_transactions SET remaining_credits=? WHERE id=?"), g.rem-use, g.id); err != nil {
			return err
		}
		amount -= use
	}
	return nil
}

func (s *SQL) MeterUsage(ctx context.Context, ws string, upto time.Time) (*model.CreditTx, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	w, err := scanWallet(tx.QueryRowContext(ctx, s.rebind("SELECT "+walletCols+" FROM wallets WHERE workspace_id=?"+s.forUpdate()), ws))
	if err != nil {
		return nil, err
	}
	if !upto.After(w.MeteredThrough) {
		return nil, nil
	}
	var sum sql.NullFloat64
	if err := tx.QueryRowContext(ctx, s.rebind("SELECT SUM(price_usd) FROM ledger WHERE workspace_id=? AND ts>? AND ts<=?"),
		ws, FmtTime(w.MeteredThrough), FmtTime(upto)).Scan(&sum); err != nil {
		return nil, err
	}
	micro := w.CarryMicro + int64(math.Round(sum.Float64*model.CreditsPerUSD*1e6))
	credits, carry := micro/1_000_000, micro%1_000_000
	var out *model.CreditTx
	if credits > 0 {
		t := &model.CreditTx{WorkspaceID: ws, TS: upto.UTC(), Type: model.TxUsage, AmountCredits: -credits, Actor: "billing",
			IdempotencyKey: "usage:" + ws + ":" + FmtTime(w.MeteredThrough) + ">" + FmtTime(upto),
			Note:           fmt.Sprintf("usage %s → %s", w.MeteredThrough.UTC().Format(time.RFC3339), upto.UTC().Format(time.RFC3339))}
		if out, _, err = s.applyCreditQ(ctx, tx, t); err != nil {
			return nil, err
		}
	}
	if _, err := tx.ExecContext(ctx, s.rebind("UPDATE wallets SET metered_through=?, carry_micro=? WHERE workspace_id=?"), FmtTime(upto), carry, ws); err != nil {
		return nil, err
	}
	return out, tx.Commit()
}

func (s *SQL) ExpireGrants(ctx context.Context, now time.Time) ([]*model.CreditTx, error) {
	rows, err := s.db.QueryContext(ctx, s.rebind("SELECT "+txCols+" FROM credit_transactions WHERE type=? AND remaining_credits>0 AND expires_at<>'' AND expires_at<=?"), model.TxGrant, FmtTime(now))
	if err != nil {
		return nil, err
	}
	var due []*model.CreditTx
	for rows.Next() {
		t, err := scanTx(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		due = append(due, t)
	}
	rows.Close()
	var out []*model.CreditTx
	for _, g := range due {
		tx, err := s.db.BeginTx(ctx, nil)
		if err != nil {
			return out, err
		}
		var rem int64
		if err := tx.QueryRowContext(ctx, s.rebind("SELECT remaining_credits FROM credit_transactions WHERE id=?"+s.forUpdate()), g.ID).Scan(&rem); err != nil || rem <= 0 {
			tx.Rollback()
			continue
		}
		e := &model.CreditTx{WorkspaceID: g.WorkspaceID, TS: now.UTC(), Type: model.TxExpire, AmountCredits: -rem, Ref: g.ID, Actor: "billing",
			IdempotencyKey: "expire:" + g.ID, Note: "unused free credit expired"}
		t, dup, err := s.applyCreditQ(ctx, tx, e)
		if err == nil {
			_, err = tx.ExecContext(ctx, s.rebind("UPDATE credit_transactions SET remaining_credits=0 WHERE id=?"), g.ID)
		}
		if err != nil {
			tx.Rollback()
			return out, err
		}
		if err := tx.Commit(); err != nil {
			return out, err
		}
		if !dup {
			out = append(out, t)
		}
	}
	return out, nil
}

func (s *SQL) ListCreditTx(ctx context.Context, f CreditTxFilter) ([]*model.CreditTx, error) {
	conds, args := []string{"workspace_id=?"}, []any{f.WorkspaceID}
	if f.Type != "" {
		conds, args = append(conds, "type=?"), append(args, f.Type)
	}
	if !f.From.IsZero() {
		conds, args = append(conds, "ts>=?"), append(args, FmtTime(f.From))
	}
	if !f.To.IsZero() {
		conds, args = append(conds, "ts<?"), append(args, FmtTime(f.To))
	}
	limit := f.Limit
	if limit <= 0 || limit > 1000 {
		limit = 100
	}
	q := fmt.Sprintf("SELECT %s FROM credit_transactions WHERE %s ORDER BY ts DESC, id DESC LIMIT %d", txCols, strings.Join(conds, " AND "), limit)
	rows, err := s.db.QueryContext(ctx, s.rebind(q), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*model.CreditTx{}
	for rows.Next() {
		t, err := scanTx(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (s *SQL) SumCreditTx(ctx context.Context, ws, typ string, from time.Time) (int64, error) {
	var v sql.NullInt64
	err := s.db.QueryRowContext(ctx, s.rebind("SELECT SUM(amount_credits) FROM credit_transactions WHERE workspace_id=? AND type=? AND ts>=?"), ws, typ, FmtTime(from)).Scan(&v)
	return v.Int64, err
}

// ---- customers ----

func (s *SQL) PutBillingCustomer(ctx context.Context, c *model.BillingCustomer) error {
	if c.CreatedAt.IsZero() {
		c.CreatedAt = time.Now().UTC()
	}
	return s.exec(ctx, "INSERT INTO billing_customers(workspace_id, provider, customer_id, created_at) VALUES(?,?,?,?) ON CONFLICT(workspace_id, provider) DO UPDATE SET customer_id=excluded.customer_id",
		c.WorkspaceID, c.Provider, c.CustomerID, FmtTime(c.CreatedAt))
}

func (s *SQL) scanCustomer(row *sql.Row) (*model.BillingCustomer, error) {
	var c model.BillingCustomer
	var ts string
	if err := row.Scan(&c.WorkspaceID, &c.Provider, &c.CustomerID, &ts); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, model.ErrNoRows
		}
		return nil, err
	}
	c.CreatedAt, _ = time.Parse(TimeFormat, ts)
	return &c, nil
}

func (s *SQL) GetBillingCustomer(ctx context.Context, ws, provider string) (*model.BillingCustomer, error) {
	return s.scanCustomer(s.db.QueryRowContext(ctx, s.rebind("SELECT workspace_id, provider, customer_id, created_at FROM billing_customers WHERE workspace_id=? AND provider=?"), ws, provider))
}

func (s *SQL) FindBillingCustomer(ctx context.Context, provider, customerID string) (*model.BillingCustomer, error) {
	return s.scanCustomer(s.db.QueryRowContext(ctx, s.rebind("SELECT workspace_id, provider, customer_id, created_at FROM billing_customers WHERE provider=? AND customer_id=?"), provider, customerID))
}

// ---- invoices ----

func (s *SQL) PutInvoice(ctx context.Context, inv *model.Invoice) error {
	if inv.ID == "" {
		inv.ID = "inv_" + inv.Provider + "_" + inv.ProviderRef
	}
	if inv.CreatedAt.IsZero() {
		inv.CreatedAt = time.Now().UTC()
	}
	return s.putDoc(ctx, "invoices", inv.ID, inv.CreatedAt, map[string]any{"workspace_id": inv.WorkspaceID, "provider": inv.Provider, "provider_ref": inv.ProviderRef}, inv)
}

func (s *SQL) ListInvoices(ctx context.Context, ws string, limit int) ([]*model.Invoice, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	rows, err := s.db.QueryContext(ctx, s.rebind(fmt.Sprintf("SELECT doc FROM invoices WHERE workspace_id=? ORDER BY created_at DESC LIMIT %d", limit)), ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*model.Invoice{}
	for rows.Next() {
		var doc string
		if err := rows.Scan(&doc); err != nil {
			return nil, err
		}
		var inv model.Invoice
		if json.Unmarshal([]byte(doc), &inv) == nil {
			out = append(out, &inv)
		}
	}
	return out, rows.Err()
}

// ---- webhook events ----

func (s *SQL) BeginWebhookEvent(ctx context.Context, provider, eventID, typ string) (bool, string, error) {
	res, err := s.db.ExecContext(ctx, s.rebind("INSERT INTO webhook_events(provider, event_id, type, status, received_at) VALUES(?,?,?,?,?) ON CONFLICT(provider, event_id) DO NOTHING"),
		provider, eventID, typ, "received", FmtTime(time.Now()))
	if err != nil {
		return false, "", err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		return false, "received", nil
	}
	var st string
	err = s.db.QueryRowContext(ctx, s.rebind("SELECT status FROM webhook_events WHERE provider=? AND event_id=?"), provider, eventID).Scan(&st)
	return true, st, err
}

func (s *SQL) FinishWebhookEvent(ctx context.Context, provider, eventID, status, errMsg string) error {
	if len(errMsg) > 500 {
		errMsg = errMsg[:500]
	}
	return s.exec(ctx, "UPDATE webhook_events SET status=?, error=? WHERE provider=? AND event_id=?", status, errMsg, provider, eventID)
}
