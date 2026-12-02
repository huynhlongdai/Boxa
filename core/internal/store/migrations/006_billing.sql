-- v2.1 billing (M15/M16): prepaid credit wallets (1 credit = $0.01), their
-- transaction history, payment-provider customers and invoices, webhook
-- de-duplication, and the sale price of every ledger row.
CREATE TABLE IF NOT EXISTS wallets (
  workspace_id TEXT PRIMARY KEY,
  balance_credits BIGINT NOT NULL DEFAULT 0,
  lifetime_topup_credits BIGINT NOT NULL DEFAULT 0,
  last_credit_credits BIGINT NOT NULL DEFAULT 0,
  carry_micro BIGINT NOT NULL DEFAULT 0,
  metered_through TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  doc TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS credit_transactions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  type TEXT NOT NULL,
  amount_credits BIGINT NOT NULL,
  balance_after BIGINT NOT NULL,
  remaining_credits BIGINT NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL DEFAULT '',
  ref TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT NOT NULL UNIQUE,
  note TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS credit_tx_ws ON credit_transactions(workspace_id, ts);
CREATE INDEX IF NOT EXISTS credit_tx_grants ON credit_transactions(type, remaining_credits);
CREATE TABLE IF NOT EXISTS billing_customers (
  workspace_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, provider)
);
CREATE INDEX IF NOT EXISTS billing_customers_ref ON billing_customers(provider, customer_id);
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_ref TEXT NOT NULL,
  created_at TEXT NOT NULL,
  doc TEXT NOT NULL,
  UNIQUE(provider, provider_ref)
);
CREATE INDEX IF NOT EXISTS invoices_ws ON invoices(workspace_id, created_at);
CREATE TABLE IF NOT EXISTS webhook_events (
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT NOT NULL DEFAULT '',
  received_at TEXT NOT NULL,
  PRIMARY KEY (provider, event_id)
);
ALTER TABLE ledger ADD COLUMN price_usd DOUBLE PRECISION
