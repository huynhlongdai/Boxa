-- v2.4 growth (M17): campaigns/channels on invite codes, attribution
-- (UTM, invite code, referral) captured at sign-up and waitlist join,
-- personal referral codes, referral rewards. ADD COLUMN keeps every existing
-- row (defaults are empty strings), so live data survives the upgrade.
ALTER TABLE invite_codes ADD COLUMN campaign TEXT NOT NULL DEFAULT '';
ALTER TABLE invite_codes ADD COLUMN channel TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS invite_codes_campaign ON invite_codes(campaign, channel);
ALTER TABLE waitlist ADD COLUMN token_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN ref_code TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN referred_code TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN utm_source TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN utm_medium TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN utm_campaign TEXT NOT NULL DEFAULT '';
ALTER TABLE waitlist ADD COLUMN invited_at TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS waitlist_token ON waitlist(token_hash);
CREATE INDEX IF NOT EXISTS waitlist_ref ON waitlist(ref_code);
CREATE INDEX IF NOT EXISTS waitlist_referred ON waitlist(referred_code);
ALTER TABLE users ADD COLUMN referred_by TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS users_referred_by ON users(referred_by);
CREATE TABLE IF NOT EXISTS referral_codes (
  code TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS signup_attribution (
  user_id TEXT PRIMARY KEY,
  invite_code_id TEXT NOT NULL DEFAULT '',
  campaign TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT '',
  utm_source TEXT NOT NULL DEFAULT '',
  utm_medium TEXT NOT NULL DEFAULT '',
  utm_campaign TEXT NOT NULL DEFAULT '',
  ref_code TEXT NOT NULL DEFAULT '',
  referred_by TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  waitlist_joined_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS signup_attr_campaign ON signup_attribution(campaign, channel);
CREATE INDEX IF NOT EXISTS signup_attr_referred ON signup_attribution(referred_by);
CREATE INDEX IF NOT EXISTS signup_attr_ref ON signup_attribution(ref_code);
CREATE TABLE IF NOT EXISTS referral_rewards (
  id TEXT PRIMARY KEY,
  referrer_user_id TEXT NOT NULL,
  referee_user_id TEXT NOT NULL UNIQUE,
  referrer_workspace_id TEXT NOT NULL DEFAULT '',
  referee_workspace_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  referrer_credits INTEGER NOT NULL DEFAULT 0,
  referee_credits INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS referral_rewards_referrer ON referral_rewards(referrer_user_id, status)
