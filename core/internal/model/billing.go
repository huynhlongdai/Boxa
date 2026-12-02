package model

import "time"

// v2.1 billing (spec v1.0 §4 M15/M16): a prepaid credit wallet per
// workspace. 1 credit = $0.01. Usage from the ledger is priced at the sale
// price table and debited every ledger tick; top-ups come from the payment
// provider (Polar, merchant of record) through signed webhooks.

const (
	// ErrPaymentRequired (PAYMENT_REQUIRED, HTTP 402): the workspace wallet is
	// empty; new boxes are refused until it is topped up.
	ErrPaymentRequired = "PAYMENT_REQUIRED"

	CreditsPerUSD = 100

	// Credit transaction types.
	TxTopup  = "topup"  // paid top-up (pack, auto top-up, plan credits)
	TxUsage  = "usage"  // metered usage (negative)
	TxGrant  = "grant"  // free credit (signup, promo, admin); may expire
	TxRefund = "refund" // provider refund of a top-up (negative)
	TxAdjust = "adjust" // manual correction by a platform admin (±)
	TxExpire = "expire" // unused rest of an expired grant (negative)
)

// TxTypes lists the credit transaction types.
var TxTypes = []string{TxTopup, TxUsage, TxGrant, TxRefund, TxAdjust, TxExpire}

// AutoTopup is the auto top-up setting of a wallet.
type AutoTopup struct {
	Enabled          bool  `json:"enabled"`
	ThresholdCredits int64 `json:"threshold_credits"` // top up when the balance falls below this
	AmountCredits    int64 `json:"amount_credits"`    // how much to buy
}

// WalletState is bookkeeping of the balance alerts and enforcement.
type WalletState struct {
	Low                bool       `json:"low,omitempty"` // below the low-balance threshold (notified once per crossing)
	LowNotifiedAt      *time.Time `json:"low_notified_at,omitempty"`
	EmptySince         *time.Time `json:"empty_since,omitempty"` // balance ≤ 0 since
	AutoTopupPendingAt *time.Time `json:"auto_topup_pending_at,omitempty"`
	AutoTopupError     string     `json:"auto_topup_error,omitempty"`
}

// Wallet is one workspace's credit balance.
type Wallet struct {
	WorkspaceID          string      `json:"workspace_id"`
	BalanceCredits       int64       `json:"balance_credits"`
	LifetimeTopupCredits int64       `json:"lifetime_topup_credits"` // paid top-ups minus refunds (tier unlocks)
	LastCreditCredits    int64       `json:"last_credit_credits"`    // size of the last top-up or grant (20% threshold base)
	CarryMicro           int64       `json:"-"`                      // metered usage below one credit (millionths of a credit)
	MeteredThrough       time.Time   `json:"metered_through"`        // ledger rows up to here are debited
	AutoTopup            AutoTopup   `json:"auto_topup"`
	LowThresholdCredits  int64       `json:"low_threshold_credits,omitempty"` // 0 = BOXMES_BILLING_LOW_PCT of the last credit
	State                WalletState `json:"state"`
	CreatedAt            time.Time   `json:"created_at"`
	UpdatedAt            time.Time   `json:"updated_at"`
}

// CreditTx is one row of a wallet's history.
type CreditTx struct {
	ID               string     `json:"id"`
	WorkspaceID      string     `json:"workspace_id"`
	TS               time.Time  `json:"ts"`
	Type             string     `json:"type"`
	AmountCredits    int64      `json:"amount_credits"` // signed
	BalanceAfter     int64      `json:"balance_after"`
	RemainingCredits int64      `json:"remaining_credits,omitempty"` // grants: not yet used
	ExpiresAt        *time.Time `json:"expires_at,omitempty"`        // grants
	Ref              string     `json:"ref,omitempty"`               // provider order / refund id
	IdempotencyKey   string     `json:"-"`
	Note             string     `json:"note,omitempty"`
	Actor            string     `json:"actor,omitempty"`
}

// Invoice is an order of the payment provider (Polar issues the invoices).
type Invoice struct {
	ID          string    `json:"id"`
	WorkspaceID string    `json:"workspace_id"`
	Provider    string    `json:"provider"`
	ProviderRef string    `json:"provider_ref"` // order id
	Number      string    `json:"number,omitempty"`
	Description string    `json:"description,omitempty"`
	AmountCents int64     `json:"amount_cents"` // total incl. tax
	Currency    string    `json:"currency"`
	Status      string    `json:"status"` // paid | refunded | partially_refunded | …
	URL         string    `json:"url,omitempty"`
	CreatedAt   time.Time `json:"created_at"`
}

// BillingCustomer links a workspace to its customer at a payment provider.
type BillingCustomer struct {
	WorkspaceID string    `json:"workspace_id"`
	Provider    string    `json:"provider"`
	CustomerID  string    `json:"customer_id"`
	CreatedAt   time.Time `json:"created_at"`
}

// CreditsToUSD converts credits to dollars.
func CreditsToUSD(c int64) float64 { return float64(c) / CreditsPerUSD }

// USDToCredits converts dollars to whole credits (rounded).
func USDToCredits(usd float64) int64 {
	if usd < 0 {
		return -USDToCredits(-usd)
	}
	return int64(usd*CreditsPerUSD + 0.5)
}
