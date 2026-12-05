/**
 * @boxmes/sdk — TypeScript client for Boxmes (cheap disposable Linux boxes for AI agents).
 * Zero dependencies: uses the global fetch (Node ≥ 18, Deno, Bun, browsers, edge runtimes).
 *
 *   import { Boxmes } from "@boxmes/sdk";
 *   const bx = new Boxmes();                // BOXMES_URL / BOXMES_API_KEY / BOXMES_LANG from env
 *   const box = await bx.createBox({ template: "python", lifecycle: "task", ttl_seconds: 600 });
 *   const r = await bx.exec(box.id, "python3 -c 'print(42)'");
 */

export type Lifecycle = "task" | "session" | "service";
export type BoxStatus = "requested" | "placing" | "provisioning" | "running" | "sleeping" | "snapshotting" | "terminated" | "failed";
export type Locale = "en" | "vi" | "zh" | "ja";
export type ToolFormat = "openai" | "anthropic" | "gemini" | "mcp";

export interface Spec { cpu?: number; ram_mb?: number; disk_gb?: number }

export interface Box {
  id: string; slug: string; agent_id: string; agent_name: string; status: BoxStatus; lifecycle: Lifecycle;
  template: string; spec: Required<Spec>; provider: string; region: string; host_id: string; url: string;
  ttl_seconds: number; idle_minutes: number; budget_usd: number; spent_usd: number; cost_per_hour: number;
  placement_reason: string; ports: number[]; secrets: string[]; created_at: string; last_active_at: string;
  forked_from?: string; locale?: string; error?: string; next?: string[];
  /** v1.3 */
  profile?: string; requirements?: Requirements; isolation?: string; estimate?: BoxEstimate; cloned_from?: string; name?: string;
  /** v1.7 */
  app?: AppSpec; wake_on_request?: boolean; port_access?: Record<string, PortAccess>;
  /** v1.9: readable gateway name (https://<subdomain>.<domain>/) and port labels (<subdomain>-<label>) */
  subdomain?: string; port_labels?: Record<string, string>;
  /** v2.0: owning workspace and where the box runs (absent until placed) */
  workspace_id?: string; location?: BoxLocation;
  /** v2.5: on-demand features the box can run (absent until placed); desktop unsupported → POST /desktop answers 422 DESKTOP_UNSUPPORTED */
  capabilities?: { desktop?: FeatureSupport };
}

/** v2.5: whether a box can run an on-demand feature. */
export interface FeatureSupport {
  supported: boolean;
  reason?: "preinstalled" | "installable" | "no_root" | "no_package_manager" | "install_off" | (string & {});
  source?: "provider" | "probe";
  /** only on GET /boxes/{id}/desktop and the error's details: providers of this deployment that can run a desktop */
  alternatives?: string[];
}

export interface ExecResult {
  exit_code: number; duration_ms: number; stdout_tail: string; stderr_tail: string; truncated: boolean;
  log_id: string | null; files_changed: string[]; tokens_saved: number; next?: string[];
}

export interface JobRef { job_id: string; next?: string[] }

export interface Job {
  id: string; box_id: string; command: string; status: "queued" | "running" | "done" | "failed";
  result: ExecResult | null; created_at: string; finished_at: string | null;
}

export interface BatchItem extends ExecResult { index: number; command: string }
export interface BatchResult {
  ok: boolean; results: BatchItem[]; completed: number; stopped_at: number | null; duration_ms: number;
  tokens_saved: number; next?: string[];
}

export interface QuoteOption {
  kind: "pool" | "burst"; provider: string; region: string; host_id?: string; sku?: string;
  cost_per_hour: number; expected_total_usd: number; requires_approval: boolean; label: string;
}
export interface Quote {
  available: boolean; provider: string; region: string; host_id?: string; billing: string; cost_per_hour: number;
  expected_hours: number; expected_total_usd: number; placement_reason: string; alternatives: QuoteOption[];
  spec: Required<Spec>; lifecycle: Lifecycle; template: string; within_budget: boolean;
  budget_error?: ApiErrorBody; next?: string[];
}

export interface Snapshot { id: string; box_id: string; size_mb: number; created_at: string; location: string }
export interface Template { name: string; description: string; yaml: string; uses: number; created_at: string; builtin?: boolean }
export interface AgentKind {
  id: string; name: string; category: "coding" | "framework" | "workflow" | "platform" | "custom";
  transports: string[]; doc_url: string | null; language: string;
}
export interface Snippet { kind: string; language: string; snippet: string; file?: string; notes: string[]; locale: string }
export interface BoxmesEvent {
  id: string; ts: string; actor: string; box_id: string | null; agent_id: string | null; type: string;
  message: string; cost_usd: number | null; data?: Record<string, unknown>;
}
export interface Agent { id: string; name: string; kind: string; budget_day_usd: number; budget_month_usd: number; locale?: string; [k: string]: unknown }
export interface ApiKey {
  id: string; agent_id: string | null; name: string; prefix: string; scopes: string[]; key?: string;
  /** v2.0 */
  workspace_id?: string; kind?: "platform" | "workspace" | "agent"; expires_at?: string | null; created_by?: string;
  created_at?: string; last_used_at?: string | null; revoked_at?: string | null;
}
/** v2.0 workspace key scopes */
export type KeyScope = "boxes:read" | "boxes:write" | "exec" | "secrets:read" | "secrets:write" | "billing:read" | "billing:write" | "webhooks:write" | "audit:read" | "admin" | (string & {});
export interface List<T> { items: T[]; next_cursor: string | null }

// ---- v2.2 infra: provider accounts ----
export type AccountStrategy = "priority" | "weighted" | "round_robin" | "least_used" | "drain_first";
export type AccountStatus = "active" | "cooling" | "rate_limited" | "quota_full" | "low_balance" | "out_of_credit" | "auth_failed" | "token_expiring" | "disabled" | "draining" | "archived";
export interface AccountLimit { limit: number; used: number; source?: "manual" | "learned" | "api"; at?: string }
export interface AccountStats {
  hosts_live: number; boxes_live: number; vcpu_live: number; spend_today: number; spend_month: number; spend_today_usd: number; spend_month_usd: number;
  burn_per_hour_usd: number; balance_effective?: number; balance_effective_usd?: number; runway_hours?: number; runway_days?: number;
  forecast_month_end: number; eligible: boolean; ineligible?: string; breaker: "closed" | "open" | "half_open"; has_credential: boolean;
  /** M29-S, sandbox providers only */
  sandboxes_running?: number; group_running?: number; in_flight?: number; creates_last_sec?: number; creates_last_min?: number;
  /** v2.3: the provider reports the balance (polled), else manual / estimated */
  balance_api?: boolean;
}
export interface ProviderAccount {
  id: string; provider: string; label: string; external_id?: string; owner_workspace_id?: string; tags: string[]; owner?: string; notes?: string; console_url?: string;
  is_default: boolean; credential_ref: string; credential_source: "api" | "env"; key_fingerprint?: string; billing_key_fingerprint?: string; scopes: string[];
  token_expires_at?: string; refresh_expires_at?: string; rotated_at?: string; rotate_every_days?: number;
  enabled: boolean; priority: number; weight: number; regions: string[]; pool?: string; drain: boolean; auto_drained: boolean;
  status: AccountStatus; status_reason?: string; status_since?: string; cooldown_until?: string; error_streak: number; last_error_class?: string; last_error?: string; last_ok_at?: string; last_check_at?: string;
  billing_model?: "prepaid" | "postpaid" | "contract" | "free_tier"; currency: string; fx_rate_usd?: number; balance?: number; balance_source?: "manual" | "api" | "estimated"; balance_at?: string;
  credit_total?: number; credit_remaining?: number; credit_expires_at?: string; pending_charges?: number; month_to_date?: number;
  spend_cap_day: number; spend_cap_month: number; min_balance: number; low_balance_warn: number;
  billing_cycle?: string; invoice_day?: number; next_invoice_at?: string; trial_ends_at?: string; contract_ends_at?: string;
  limits: Record<string, AccountLimit>; thresholds: Partial<Record<"runway_warn_days" | "runway_critical_days" | "limit_warn_pct" | "limit_critical_pct" | "expiry_warn_days" | "expiry_critical_days", number>>;
  created_at: string; created_by?: string; updated_at: string; updated_by?: string; stats?: AccountStats; warnings?: string[];
  /** M29-S (sandbox providers) */
  templates?: string[]; templates_missing?: string[]; templates_synced_at?: string; limit_group?: string; billing_group?: string; credit_at?: string;
  /** v2.3 balance reading (Runpod): provider-reported burn, last read attempt, stale = last read failed (last good balance kept) */
  spend_per_hour?: number; balance_polled_at?: string; balance_stale?: boolean; balance_error?: string; balance_error_at?: string;
}
/** POST / PATCH body (merge-patch; dates RFC 3339 or YYYY-MM-DD, "" clears; limits value 0 removes). */
export interface ProviderAccountInput {
  label?: string; billing_token?: string; skip_validate?: boolean; external_id?: string; tags?: string[]; owner?: string; notes?: string; console_url?: string; scopes?: string[];
  enabled?: boolean; priority?: number; weight?: number; regions?: string[]; pool?: string; drain?: boolean;
  billing_model?: string; currency?: string; fx_rate_usd?: number; balance?: number; clear_balance?: boolean; credit_total?: number; credit_remaining?: number;
  pending_charges?: number; month_to_date?: number; spend_cap_day?: number; spend_cap_month?: number; min_balance?: number; low_balance_warn?: number;
  billing_cycle?: string; invoice_day?: number; rotate_every_days?: number;
  token_expires_at?: string; refresh_expires_at?: string; credit_expires_at?: string; trial_ends_at?: string; contract_ends_at?: string; next_invoice_at?: string;
  limits?: Record<string, number>; thresholds?: ProviderAccount["thresholds"];
  /** M29-S: templates replaces the list; groups ≤ 64 chars, "" clears */
  templates?: string[]; clear_templates_missing?: boolean; limit_group?: string; billing_group?: string;
}
export type TemplateAvailability = "available" | "missing" | "not_listed" | "unknown";
export interface SandboxAccountRow {
  id: string; label: string; status: AccountStatus; eligible: boolean; ineligible?: string; limit_group?: string; billing_group?: string;
  running: number; group_running: number; in_flight: number; concurrent_limit?: number; concurrent_source?: "manual" | "learned" | "api"; concurrency_pct?: number;
  create_per_sec?: number; create_per_min?: number; creates_last_sec: number; creates_last_min: number; cooldown_until?: string;
  templates: Record<string, TemplateAvailability>; templates_synced_at?: string; scopes: string[]; scope_problems?: string[];
  balance_effective?: number; credit_expires_at?: string;
}
export interface SandboxAccountsView { provider: string; strategy: AccountStrategy; templates: string[]; accounts: SandboxAccountRow[] }
export interface TemplateSyncResult { templates: string[]; added: string[]; removed: string[]; account: ProviderAccount }
export interface AccountTestResult { ok: boolean; error?: string; error_class?: string; latency_ms: number; key_fingerprint?: string; duplicates?: string[]; account?: ProviderAccount; balance_read?: boolean; balance_error?: string }
/** v2.3: one balance snapshot (one per poll). Amounts in `currency` unless suffixed _usd. */
export interface BalancePoint {
  account_id: string; provider: string; ts: string; source: "api" | "manual" | "estimated" | "none"; currency: string;
  balance?: number; balance_effective?: number; balance_usd?: number; spend_per_hour?: number; spend_limit_per_hour?: number;
  burn_per_hour_usd: number; runway_days?: number; spend_today_usd: number; spend_month_usd: number; stale: boolean; error?: string;
}
export interface BalanceHistory {
  provider: string; account_id: string; label: string; currency: string; days: number; interval_s: number;
  source: "api" | "manual" | "estimated" | "none"; balance_api: boolean; stale: boolean; balance_error?: string; balance_at?: string; polled_at?: string;
  points: BalancePoint[]; runway_trend_per_day?: number; spent?: number; top_ups?: number;
}
export interface ProviderBalancePoint { ts: string; balance_usd?: number; burn_per_hour_usd: number; runway_days?: number; spend_today_usd: number; accounts: number; stale_accounts: number }
export interface ProviderBalanceHistory {
  provider: string; days: number; bucket_s: number; accounts: { id: string; label: string; source: string; stale: boolean }[];
  points: ProviderBalancePoint[]; runway_trend_per_day?: number;
}
export interface ProviderStrategy { provider: string; strategy: AccountStrategy | ""; effective_strategy: AccountStrategy; sticky_minutes: number; failover_across_accounts: boolean; strategies: AccountStrategy[] }
export interface InfraAlert {
  id: string; type: string; level: "info" | "warn" | "critical"; status: "open" | "acked" | "closed"; provider?: string; account_id?: string; host_id?: string;
  message: string; data?: { args?: unknown[] }; count: number; opened_at: string; updated_at: string; closed_at?: string; acked_at?: string; acked_by?: string; notified_at?: string; notified_level?: string;
}
export interface AdminProviderRow {
  id: string; name: string; tier: string; group: "vps" | "sandbox"; connected: boolean; implemented: boolean; health: string; strategy: AccountStrategy;
  accounts_total: number; accounts_healthy: number; accounts_degraded: number; hosts_live: number; boxes_live: number;
  balance_usd?: number; balance_by_currency?: Record<string, number>; spend_today_usd: number; spend_month_usd: number; forecast_month_usd: number;
  runway_days?: number; max_limit_pct: number; open_alerts: number;
  /** v2.4 table summary (additive). */
  accounts_broken?: number; accounts_disabled?: number; primary_account?: { id: string; label: string; status: string; priority: number };
  last_check_at?: string; next_expiry_at?: string; credit_usd?: number; sandboxes_running?: number; slots_used?: number; slots_limit?: number;
  slots_partial?: boolean; templates_known?: number; templates_missing?: number;
}
export interface InfraSummary {
  balance_usd: number; balance_by_currency: Record<string, number>; spend_today_usd: number; spend_month_usd: number; forecast_month_usd: number;
  shortest_runway?: { provider: string; account_id: string; label: string; days: number }; accounts_healthy: number; accounts_degraded: number; accounts_broken: number; open_alerts: number;
}
export interface FileRead { path: string; type: "file" | "dir"; content?: string; total_lines?: number; entries?: { name: string; type: string; size: number }[] }

export interface ApiErrorBody { code: string; message: string; hint: string; retry_after_s?: number; docs_url?: string; /** v2.0, e.g. QUOTA_EXCEEDED {quota, limit, used, plan, upgrade_url} */ details?: Record<string, unknown>; next?: string[] }

/** v1.3 declarative needs (POST /recommend, POST /boxes {requirements}). */
export interface Requirements {
  cpu?: number; ram_mb?: number; disk_gb?: number; gpu?: number; arch?: "any" | "amd64" | "arm64"; region?: string;
  location?: string; max_latency_ms?: number; max_price_hour?: number; lifetime?: "ephemeral" | "persistent";
  duration_hours?: number; isolation?: "any" | "container" | "vm" | "sandbox"; profile?: string;
  optimize?: "balanced" | "cost" | "speed" | "reliability" | "latency"; public_url?: boolean; untrusted?: boolean;
  /** v1.4: the workload forks/clones the box (keeps only fork-capable options). */
  fork?: boolean;
  /** v2.4: pin one provider id (e.g. "e2b"); no fallback to another provider. */
  provider?: string;
}

/** v1.4 sandbox API provider (GET /sandbox/providers). */
export interface SandboxCapabilities {
  background: boolean; pause: boolean; snapshot: boolean; fork: boolean; ports: boolean; pty: boolean; files: boolean; gpu: boolean;
  boot_ms: number; max_lifetime_s: number; max_cpu: number; max_ram_mb: number; isolation: "microvm" | "gvisor" | "container" | "vm" | string;
}
export interface SandboxInfo {
  id: string; name: string; tier: "T2" | "T3"; adapter: "native" | "yaml"; verification: "live-verified" | "docs-verified" | "sdk-source" | string;
  verified_note?: string; docs: string; website: string; initials: string; color: string; capabilities: SandboxCapabilities;
  pricing: { cpu_second: number; gb_second: number; disk_gb_second: number; flat_second: number; source: string; confidence: "docs" | "estimated" | string; note?: string };
  /** fixed_price sizes (Render plans) cost price_hour USD/h flat, prorated per second, instead of the per-second rates. */
  sizes: { sku: string; cpu: number; ram_mb: number; disk_gb: number; fixed_price?: boolean; price_hour?: number; note?: string }[]; regions: { id: string; name: string }[];
  templates: string[]; default_template: string; workdir: string;
  credentials: { name: string; label: string; secret: boolean; optional: boolean; default?: string; hint?: string }[];
  env_vars: string[]; notes?: string[] | null;
  /** No exec API (Render): always T2 dial-in; boxd is the service's start command and core needs BOXMES_PUBLIC_URL. */
  dial_only?: boolean;
  /** The provider may restart the instance with a fresh filesystem; boxd rejoins with the host's token. */
  ephemeral_restart?: boolean;
}
export interface SandboxProvider extends SandboxInfo {
  /** dial = T2 (boxd dials in from the sandbox), shim = T3 (exec-only shim at the gateway). */
  mode: "dial" | "shim"; connected: boolean; usable: boolean; blocked?: string; health: string; from_usd_h: number; chain_rank?: number;
}
export interface AdapterLintResult { ok: boolean; error?: string | null; info?: SandboxInfo | null }

export interface BoxEstimate {
  kind: "warm" | "pool" | "vm" | "burst" | "clone"; cost_per_hour: number; expected_hours: number; expected_total_usd: number;
  eta_seconds: number; actual_seconds?: number; score?: number; warm_hit: boolean;
}

export interface ScoredOption {
  kind: string; provider: string; region: string; host_id?: string; sku?: string; isolation: string; cost_per_hour: number;
  expected_total_usd: number; eta_seconds: number; latency_ms: number; rank: number; score: number;
  breakdown: Record<string, { score: number; weight: number; value: string }>; reasons: string[]; requires_approval: boolean;
  /** v1.4 */
  tier?: "T1" | "T2" | "T3"; fork?: boolean; pause?: boolean; ports?: boolean; gpu?: boolean; max_lifetime_h?: number;
  boot_ms?: number; verification?: string; strong_isolation?: boolean; min_billing_h?: number;
  /** v2.5: the machine (pool/warm = whole host) vs what the box itself gets (show these) */
  cpu?: number; ram_mb?: number; disk_gb?: number; box_cpu?: number; box_ram_mb?: number; box_disk_gb?: number;
}

export interface Recommendation {
  requirements: Requirements; profile: { id: string; name: string; template: string; lifecycle: Lifecycle };
  template: string; lifecycle: Lifecycle; expected_hours: number; options: ScoredOption[];
  rejected: { kind: string; provider?: string; region?: string; host_id?: string; reason: string }[];
  pick: ScoredOption | null; auto_pick: string; explain: string; box_up: Record<string, unknown>; next?: string[];
}

export interface EnsureResult {
  box: Box; action: "created" | "reused" | "woken" | "recreated"; created: boolean;
  resume?: { box: Box; woke: boolean; recent_execs: { ts: string; command: string; exit_code: unknown; log_id: unknown }[]; running_jobs: Job[]; files_changed: string[]; listening_ports: number[]; next: string[] };
}

export interface CreateBoxInput {
  template?: string; lifecycle?: Lifecycle; spec?: Spec; slug?: string; ttl_seconds?: number; idle_minutes?: number;
  budget_usd?: number; ports?: number[]; secrets?: string[]; setup?: string[]; region?: string; agent_id?: string;
  /** v1.3: workload profile (auto-picks template, size and placement) */
  profile?: string;
  /** v1.3: declarative needs; Boxmes scores options and auto-picks */
  requirements?: Requirements;
  /** v1.7: supervised app started with the box; wake on request (default true) */
  app?: AppSpec; wake_on_request?: boolean;
  /** v1.9: gateway name (default: name, else slug; a taken derived name gets a word suffix) */
  subdomain?: string;
  /** v2.1: public ports without URL token; needs `public_url` in the workspace quota (plan, or ≥ $10 topped up), else 403 QUOTA_EXCEEDED */
  public?: boolean;
  /** full box.yaml instead of the fields above */
  yaml?: string;
}

export type BatchCommand = string | { command: string; cwd?: string; timeout_s?: number };

export interface BoxmesOptions {
  apiKey?: string;
  baseUrl?: string;
  /** Accept-Language for localized error message/hint: vi | en | zh | ja */
  lang?: Locale | string;
  /** retries for retryable codes (NO_CAPACITY, PROVIDER_FAILED, RATE_LIMITED, INTERNAL); default 2 */
  maxRetries?: number;
  /** per-request timeout in ms (default 600000) */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

const RETRYABLE = new Set(["NO_CAPACITY", "PROVIDER_FAILED", "RATE_LIMITED", "INTERNAL"]);
const ROOT_PATHS = new Set(["/llms.txt", "/llms-full.txt", "/.well-known/mcp.json", "/.well-known/agent.json", "/mcp"]);

/** Error envelope from the API. `code` is stable; `message`/`hint` follow `lang`. */
export class BoxmesError extends Error {
  readonly status: number;
  readonly code: string;
  /** localized message without the code prefix */
  readonly apiMessage: string;
  readonly hint: string;
  readonly retryAfterS?: number;
  readonly docsUrl?: string;
  readonly body?: unknown;
  /** v2.0 machine-readable context, e.g. QUOTA_EXCEEDED `{quota, limit, used, plan, upgrade_url}` ({} when absent) */
  readonly details: Record<string, unknown>;
  constructor(status: number, e: Partial<ApiErrorBody>, body?: unknown) {
    super(`${e.code ?? status}: ${e.message ?? ""}${e.hint ? ` (hint: ${e.hint})` : ""}`);
    this.name = "BoxmesError";
    this.status = status;
    this.code = e.code ?? String(status);
    this.apiMessage = e.message ?? "";
    this.hint = e.hint ?? "";
    this.retryAfterS = e.retry_after_s;
    this.docsUrl = e.docs_url;
    this.body = body;
    this.details = e.details ?? {};
  }
  get retryable(): boolean { return RETRYABLE.has(this.code); }
}

/** v2.1: HTTP 402 `PAYMENT_REQUIRED` — the workspace's credit wallet is empty (box create / fork / clone / restore / wake).
 * `details`: `{balance_credits, balance_usd, billing_url, packs}`. Top up with `checkout()` or `setAutoTopup()`; never retried. */
export class PaymentRequired extends BoxmesError {
  constructor(status: number, e: Partial<ApiErrorBody>, body?: unknown) {
    super(status, e, body);
    this.name = "PaymentRequired";
  }
  get balanceUsd(): number | undefined { return typeof this.details.balance_usd === "number" ? this.details.balance_usd : undefined; }
  get billingUrl(): string | undefined { return typeof this.details.billing_url === "string" ? this.details.billing_url : undefined; }
}

/** v2.2: HTTP 403 `EMAIL_UNVERIFIED` — the workspace owner has not verified the email address yet, so new boxes
 * are refused (instances with `BOXMES_TRUST=on`). `details`: `{reason, email}`. Never retried. */
export class EmailUnverified extends BoxmesError {
  constructor(status: number, e: Partial<ApiErrorBody>, body?: unknown) {
    super(status, e, body);
    this.name = "EmailUnverified";
  }
}

/** HTTP 429 `RATE_LIMITED` (v2.1: one bucket per workspace × endpoint group). Retried up to `maxRetries` after
 * `retryAfter` seconds, thrown when retries run out. `details`: `{group, limit_per_minute, workspace_id}`. */
export class RateLimited extends BoxmesError {
  /** seconds (from `retry_after_s`, else the `Retry-After` header) */
  readonly retryAfter?: number;
  constructor(status: number, e: Partial<ApiErrorBody>, body?: unknown, retryAfterHeader?: number) {
    super(status, e, body);
    this.name = "RateLimited";
    this.retryAfter = e.retry_after_s ?? retryAfterHeader;
  }
}

/** v2.2 trust & safety (M18). */
export type AbuseKind = "mining" | "port_scan" | "smtp" | "phishing" | "malware" | "other";
export interface AbuseReport {
  id: string; workspace_id?: string; box_id?: string; box_slug?: string; kind: AbuseKind;
  source: "detector" | "public" | "admin"; status: "open" | "actioned" | "dismissed";
  summary: string; detail?: string; url?: string; reporter_email?: string; reporter_ip_hash?: string;
  evidence?: Record<string, unknown>; auto_actions?: string[]; created_at: string;
  resolved_at?: string; resolved_by?: string; resolution?: string; note?: string;
}

/** v2.4 growth (M17). */
export interface WaitlistStatus {
  ok: boolean; email: string; position?: number; total?: number; token?: string; ref_code?: string; share_url?: string;
  referrals: number; invited: boolean; joined_at?: string;
}
export interface ReferredUser { email: string; joined_at: string; verified: boolean; paid: boolean; reward?: "granted" | "rejected" | "capped"; credits?: number }
export interface ReferralView {
  code: string; link: string; waitlist_link: string; signed_up: number; paid: number; rewarded: number; earned_credits: number; earned_usd: number;
  referrer_usd: number; referee_usd: number; credit_days: number; max_rewards: number; enabled: boolean; referred: ReferredUser[];
}
export interface InviteCode {
  id: string; code: string; max_uses: number; uses: number; expires_at: string | null; note: string; created_by: string; created_at: string;
  campaign: string; channel: string; redemptions?: number; stats?: { signed_up: number; verified: number; first_box: number; paid: number };
}
export interface WaitlistEntry {
  id: string; email: string; note: string; created_at: string; ref_code?: string; referred_code?: string; utm_source?: string; utm_medium?: string;
  utm_campaign?: string; invited_at?: string; referrals: number; position?: number;
}
export interface GrowthFunnel {
  campaign?: string; channel?: string; from?: string; to?: string; codes: number; seats: number; redeemed: number; waitlist_joined: number; referred: number;
  stages: { key: "issued" | "signed_up" | "verified" | "first_box" | "retained_7d" | "paid"; count: number; eligible?: number }[];
}
export interface CampaignRow {
  campaign: string; channel: string; codes: number; seats: number; redeemed: number; waitlist_joined: number; signed_up: number; verified: number;
  first_box: number; retained_7d: number; eligible_7d: number; paid: number; last_signup_at?: string; created_at?: string;
}
export interface ReferrerRow { user_id: string; email: string; code?: string; signed_up: number; waitlist_joins: number; paid: number; rewarded: number; rejected: number; earned_credits: number; earned_usd: number }
export interface EmailInvitesResult {
  email_configured: boolean; email_not_configured: boolean; created: number; sent: number;
  results: { email: string; code?: string; invite_id?: string; link?: string; sent: boolean; error?: string }[];
}
export interface GrowthAttribution { ref?: string; utm_source?: string; utm_medium?: string; utm_campaign?: string }

/** v2.4 in-app feedback inbox (temporary developer tool). */
export type FeedbackKind = "bug" | "idea" | "request";
export type FeedbackStatus = "new" | "in_progress" | "done";
export interface Feedback {
  id: string; workspace_id?: string; user_id?: string; user_email?: string; kind: FeedbackKind; title: string; body?: string;
  context?: Record<string, unknown>; status: FeedbackStatus; note?: string;
  images: { n: number; mime: string; size: number; data?: string }[]; created_at: string; updated_at: string;
}

/** Builds the right error class for an API error envelope. */
export function apiError(status: number, e: Partial<ApiErrorBody>, body?: unknown, retryAfterHeader?: number): BoxmesError {
  if (e.code === "PAYMENT_REQUIRED" || status === 402) return new PaymentRequired(status, e, body);
  if (e.code === "RATE_LIMITED" || status === 429) return new RateLimited(status, e, body, retryAfterHeader);
  if (e.code === "EMAIL_UNVERIFIED") return new EmailUnverified(status, e, body);
  return new BoxmesError(status, e, body);
}

function env(name: string): string | undefined {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const v = p?.env?.[name];
  if (v || !name.startsWith("BOXMES_")) return v;
  // Compat: pre-rename BOXAZ_* (Boxaz → Boxmes), then BOXA_* (Boxa → Boxaz)
  // variables still work (deprecated). The newest legacy name wins.
  const suffix = name.slice("BOXMES_".length);
  for (const prefix of LEGACY_ENV_PREFIXES) {
    const legacy = prefix + suffix;
    const old = p?.env?.[legacy];
    if (!old) continue;
    if (!warnedLegacy.has(legacy)) {
      warnedLegacy.add(legacy);
      console.warn(`[boxmes] ${legacy} is deprecated; rename it to ${name}`);
    }
    return old;
  }
  return undefined;
}
const LEGACY_ENV_PREFIXES = ["BOXAZ_", "BOXA_"] as const;
const warnedLegacy = new Set<string>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const enc = encodeURIComponent;

type Query = Record<string, string | number | boolean | undefined | null>;

export class Boxmes {
  readonly baseUrl: string;
  apiKey: string;
  lang?: string;
  maxRetries: number;
  timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: BoxmesOptions = {}) {
    this.apiKey = opts.apiKey ?? env("BOXMES_API_KEY") ?? "";
    let url = (opts.baseUrl ?? env("BOXMES_URL") ?? "http://localhost:8080").replace(/\/+$/, "");
    if (url.endsWith("/v1")) url = url.slice(0, -3);
    this.baseUrl = url;
    this.lang = opts.lang ?? env("BOXMES_LANG") ?? undefined;
    this.maxRetries = opts.maxRetries ?? 2;
    this.timeoutMs = opts.timeoutMs ?? 600_000;
    const f = opts.fetch ?? globalThis.fetch;
    if (!f) throw new Error("@boxmes/sdk needs a global fetch (Node >= 18) or opts.fetch");
    this.fetchImpl = f.bind(globalThis);
  }

  // ---- plumbing ----
  url(path: string, query?: Query): string {
    let u = this.baseUrl + (ROOT_PATHS.has(path) ? path : "/v1" + path);
    if (query) {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) q.set(k, String(v));
      const s = q.toString();
      if (s) u += "?" + s;
    }
    return u;
  }

  headers(extra?: Record<string, string>): Record<string, string> {
    const h: Record<string, string> = { Accept: "application/json", ...extra };
    if (this.apiKey) h.Authorization = `Bearer ${this.apiKey}`;
    if (this.lang) h["Accept-Language"] = this.lang;
    return h;
  }

  async request<T = unknown>(method: string, path: string, opts: { body?: unknown; query?: Query; headers?: Record<string, string>; raw?: boolean } = {}): Promise<T> {
    const headers = this.headers(opts.headers);
    let body: string | undefined;
    if (opts.body !== undefined) {
      body = JSON.stringify(opts.body);
      headers["Content-Type"] = "application/json";
    }
    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
      let res: Response;
      try {
        res = await this.fetchImpl(this.url(path, opts.query), { method, headers, body, signal: ctrl.signal });
      } finally {
        clearTimeout(timer);
      }
      const text = await res.text();
      if (res.ok) {
        const ct = res.headers.get("content-type") ?? "";
        if (opts.raw || !ct.includes("json")) return text as unknown as T;
        return (text ? JSON.parse(text) : null) as T;
      }
      let env: Partial<ApiErrorBody> = {};
      let parsed: unknown;
      try { parsed = JSON.parse(text); env = (parsed as { error?: ApiErrorBody }).error ?? {}; } catch { env = { message: text.slice(0, 500) }; }
      const ra = Number(res.headers.get("retry-after"));
      const err = apiError(res.status, env, parsed, Number.isFinite(ra) && ra > 0 ? ra : undefined);
      if (!err.retryable || attempt >= this.maxRetries) throw err;
      const wait = err instanceof RateLimited ? err.retryAfter : err.retryAfterS;
      await sleep(Math.min((wait ?? 0.5 * 2 ** attempt) * 1000, 30_000));
    }
  }

  // ---- discovery (no auth) ----
  health() { return this.request<{ ok: boolean; version: string; components: Record<string, string> }>("GET", "/health"); }
  /** Tool schemas from the server (same source as the MCP server). */
  tools(format: ToolFormat = "openai") { return this.request<unknown>("GET", "/tools", { query: { format } }); }
  agentKinds() { return this.request<List<AgentKind>>("GET", "/agent-kinds"); }
  openapi() { return this.request<Record<string, unknown>>("GET", "/openapi.json"); }
  llmsTxt(full = false) { return this.request<string>("GET", full ? "/llms-full.txt" : "/llms.txt", { raw: true }); }
  errors() { return this.request<{ locale: string; items: unknown[] }>("GET", "/errors"); }

  // ---- boxes ----
  /** Dry-run placement + price; creates nothing. */
  quote(input: CreateBoxInput) { return this.request<Quote>("POST", "/quote", { body: input }); }
  createBox(input: CreateBoxInput = {}, opts: { idempotencyKey?: string; wait?: boolean } = {}) {
    return this.request<Box>("POST", "/boxes", {
      body: input, query: opts.wait === false ? { wait: false } : undefined,
      headers: opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : undefined,
    });
  }
  /** alias of createBox */
  up(input: CreateBoxInput = {}, opts: { idempotencyKey?: string; wait?: boolean } = {}) { return this.createBox(input, opts); }
  /** v2.0 filters: `region` (eu | us | apac | sandbox | local | other), `location` (site, e.g. hetzner-fsn), `workspace` (platform admin only). */
  listBoxes(filter: { status?: string; lifecycle?: string; agent?: string; provider?: string; all?: boolean; region?: LocationRegion | (string & {}); location?: string; workspace?: string } = {}) {
    return this.request<List<Box>>("GET", "/boxes", { query: filter });
  }
  /** v2.0: active boxes and today's cost per location (site) and region. */
  boxLocations() { return this.request<LocationsView>("GET", "/boxes/locations"); }
  getBox(id: string) { return this.request<Box>("GET", `/boxes/${enc(id)}`); }
  deleteBox(id: string) { return this.request<Box>("DELETE", `/boxes/${enc(id)}`); }
  /** alias of deleteBox */
  down(id: string) { return this.deleteBox(id); }
  sleep(id: string) { return this.request<Box>("POST", `/boxes/${enc(id)}/sleep`, { body: {} }); }
  wake(id: string) { return this.request<Box>("POST", `/boxes/${enc(id)}/wake`, { body: {} }); }
  boxYaml(id: string) { return this.request<{ box_id: string; yaml: string; source: string }>("GET", `/boxes/${enc(id)}/yaml`); }
  events(id: string) { return this.request<List<BoxmesEvent>>("GET", `/boxes/${enc(id)}/events`); }

  // ---- exec ----
  exec(id: string, command: string, opts?: { cwd?: string; timeout_s?: number; tail_lines?: number; async?: false; session?: boolean }): Promise<ExecResult>;
  exec(id: string, command: string, opts: { cwd?: string; timeout_s?: number; tail_lines?: number; async: true; session?: boolean }): Promise<JobRef>;
  exec(id: string, command: string, opts: { cwd?: string; timeout_s?: number; tail_lines?: number; async?: boolean; session?: boolean } = {}): Promise<ExecResult | JobRef> {
    return this.request("POST", `/boxes/${enc(id)}/exec`, { body: { command, ...opts } });
  }
  execBatch(id: string, commands: BatchCommand[], opts: { stop_on_error?: boolean; cwd?: string; timeout_s?: number; tail_lines?: number } = {}) {
    return this.request<BatchResult>("POST", `/boxes/${enc(id)}/exec-batch`, { body: { commands, ...opts } });
  }
  /** Get a job; `wait` long-polls up to that many seconds (max 60). */
  job(jobId: string, wait?: number) { return this.request<Job>("GET", `/jobs/${enc(jobId)}`, { query: { wait } }); }
  /** Start a command async and long-poll until it finishes. */
  async run(id: string, command: string, opts: { cwd?: string; timeout_s?: number; tail_lines?: number; pollS?: number } = {}): Promise<Job> {
    const { pollS = 30, ...rest } = opts;
    const ref = await this.exec(id, command, { ...rest, async: true });
    for (;;) {
      const j = await this.job(ref.job_id, pollS);
      if (j.status === "done" || j.status === "failed") return j;
    }
  }
  logs(logId: string) { return this.request<string>("GET", `/logs/${enc(logId)}`, { raw: true }); }

  // ---- files ----
  read(id: string, path: string, range: { from?: number; to?: number } = {}) {
    return this.request<FileRead>("GET", `/boxes/${enc(id)}/files`, { query: { path, ...range } });
  }
  write(id: string, path: string, content: string) {
    return this.request<{ ok: boolean; path: string; bytes: number }>("PUT", `/boxes/${enc(id)}/files`, { body: { path, content } });
  }
  grep(id: string, pattern: string, path?: string) {
    return this.request<{ matches: { path: string; line: number; text: string }[]; truncated: boolean }>("POST", `/boxes/${enc(id)}/grep`, { body: { pattern, path } });
  }
  observe(id: string) { return this.request<Record<string, unknown>>("GET", `/boxes/${enc(id)}/observe`); }

  // ---- snapshots ----
  snapshot(id: string) { return this.request<Snapshot>("POST", `/boxes/${enc(id)}/snapshot`, { body: {} }); }
  snapshots(id: string) { return this.request<List<Snapshot>>("GET", `/boxes/${enc(id)}/snapshots`); }
  restore(id: string, snapshotId?: string) { return this.request<Box>("POST", `/boxes/${enc(id)}/restore`, { body: snapshotId ? { snapshot_id: snapshotId } : {} }); }
  fork(id: string, opts: { snapshot_id?: string; slug?: string } = {}) { return this.request<Box>("POST", `/boxes/${enc(id)}/fork`, { body: opts }); }

  // ---- v1.3: need-based selection + agent helpers ----
  /** Workload profiles + per-agent-kind defaults (no auth needed). */
  profiles() { return this.request<{ items: { id: string; name: string; description: string; template: string; lifecycle: Lifecycle }[]; kinds: { kind: string; profile: string }[] }>("GET", "/profiles"); }
  /** Rank placement options with price, ETA, score and reasons. Creates nothing. */
  recommend(input: { profile?: string; template?: string; lifecycle?: Lifecycle; requirements?: Requirements; untrusted?: boolean; fork?: boolean } = {}) {
    const { untrusted, fork, ...rest } = input;
    const requirements = untrusted === undefined && fork === undefined ? rest.requirements
      : { ...rest.requirements, ...(untrusted === undefined ? {} : { untrusted }), ...(fork === undefined ? {} : { fork }) };
    return this.request<Recommendation>("POST", "/recommend", { body: { ...rest, ...(requirements ? { requirements } : {}) } });
  }

  // ---- v1.4: sandbox API providers (T2 dial-in / T3 exec-only shim) ----
  /** Sandbox providers with adapter, tier, effective mode, capabilities, per-second pricing and verification level. */
  sandboxProviders() { return this.request<List<SandboxProvider>>("GET", "/sandbox/providers"); }
  /** Check a declarative (YAML) sandbox adapter without loading it (admin key). */
  lintAdapter(yaml: string) { return this.request<AdapterLintResult>("POST", "/sandbox/adapters/lint", { body: { yaml } }); }
  /** Get-or-create a box by name (idempotent); a sleeping box is woken and returned with a resume summary. */
  ensure(name: string, input: CreateBoxInput = {}) { return this.request<EnsureResult>("POST", "/boxes/ensure", { body: { ...input, name } }); }
  /** Wake if needed and summarise recent execs, jobs, files and ports. */
  resume(id: string) { return this.request<NonNullable<EnsureResult["resume"]>>("GET", `/boxes/${enc(id)}/resume`); }
  /** Copy-on-write clone of a live box on the same host. */
  clone(id: string, opts: { slug?: string } = {}) { return this.request<Box>("POST", `/boxes/${enc(id)}/clone`, { body: opts }); }
  /** Right-sizing suggestion for one box (or all running boxes when id is omitted). */
  rightsize(id?: string) { return this.request<Record<string, unknown>>("GET", id ? `/boxes/${enc(id)}/rightsize` : "/rightsize"); }

  // ---- v1.7: supervised app, gateway URLs, scoped URL tokens, wake settings ----
  /** Declare the box's long-running app: clone repo, install once, start, restart on crash, start again after wake/restore/clone, gate gateway traffic until ready. */
  setApp(id: string, spec: AppSpec) { return this.request<AppView>("PUT", `/boxes/${enc(id)}/app`, { body: spec }); }
  /** App spec + live status (state, ready, restarts, last_exit, supervisor). */
  app(id: string) { return this.request<AppView>("GET", `/boxes/${enc(id)}/app`); }
  restartApp(id: string) { return this.request<AppView>("POST", `/boxes/${enc(id)}/app/restart`, { body: {} }); }
  deleteApp(id: string) { return this.request<AppView>("DELETE", `/boxes/${enc(id)}/app`); }
  /** App output; pass the returned offset back to read only what is new. */
  appLogs(id: string, opts: { offset?: number; max?: number } = {}) {
    return this.request<{ data: string; offset: number; truncated?: boolean }>("GET", `/boxes/${enc(id)}/app/logs`, { query: { offset: opts.offset ?? -1, max: opts.max ?? 16384 } });
  }
  /** Exposed ports with url, kind, access and the stable gateway_url. */
  ports(id: string) { return this.request<PortsResult>("GET", `/boxes/${enc(id)}/ports`); }
  /** Expose a port; label (e.g. "api") names it in its URL https://<name>-<label>.<domain>/ (v1.9). */
  expose(id: string, port: number, label?: string) { return this.request<PortsResult>("POST", `/boxes/${enc(id)}/ports`, { body: label ? { port, label } : { port } }); }
  /** Issue a scoped, expiring, revocable token for one box port (token + url shown once; private defaults to true). */
  createUrlToken(id: string, port: number, opts: { ttl_s?: number; label?: string; private?: boolean } = {}) {
    return this.request<UrlToken>("POST", `/boxes/${enc(id)}/ports/${port}/tokens`, { body: opts });
  }
  urlTokens(id: string, port: number) { return this.request<{ box_id: string; port: number; access: PortAccess; gateway_url: string; items: UrlToken[] }>("GET", `/boxes/${enc(id)}/ports/${port}/tokens`); }
  revokeUrlToken(id: string, port: number, tokenId: string) { return this.request<UrlToken>("DELETE", `/boxes/${enc(id)}/ports/${port}/tokens/${enc(tokenId)}`); }
  setPortAccess(id: string, port: number, access: PortAccess) { return this.request<PortView>("PUT", `/boxes/${enc(id)}/ports/${port}`, { body: { access } }); }
  /** Whether a request to the gateway URL wakes the sleeping box (default on). */
  /** v1.9: name a port in its gateway URL (https://<name>-<label>.<domain>/). */
  setPortLabel(id: string, port: number, label: string) { return this.request<PortView>("PUT", `/boxes/${enc(id)}/ports/${port}`, { body: { label } }); }
  /** v1.9: set the box's readable gateway name (https://<name>.<domain>/); taken / reserved names → BoxmesError with next. */
  renameUrl(id: string, name: string) { return this.request<Box>("PATCH", `/boxes/${enc(id)}`, { body: { subdomain: name } }); }
  setWakeOnRequest(id: string, on: boolean) { return this.request<Box>("PATCH", `/boxes/${enc(id)}`, { body: { wake_on_request: on } }); }
  /** Lifecycle capability flags per provider. */
  capabilities() { return this.request<List<LifecycleCaps & { provider: string; group: string }>>("GET", "/capabilities"); }
  /** Gateway domain, box URL pattern (v1.9 https://<name>.<domain>/ + label/alias patterns), reserved subdomains, provider-preview policy; check probes the public URL. */
  gateway(check = false) { return this.request<GatewayInfo>("GET", "/gateway", { query: check ? { check: "1" } : undefined }); }

  // ---- v1.10 access: tickets, TCP forward, SSH gateway, durable terminal ----
  /** How to reach the box beyond HTTP: commands (box forward / box ssh / ssh-config), WebSocket endpoints, allowed TCP ports, terminal sessions, SSH host key. */
  access(id: string) { return this.request<AccessInfo>("GET", `/boxes/${enc(id)}/access`); }
  /** Single-use access ticket (terminal | tcp | ssh): `ticket` is shown once, `url` is the WebSocket to open; redeem before expires_at (default 60 s). */
  ticket(id: string, purpose: TicketPurpose, opts: { port?: number; ttl_s?: number; session_id?: string; allow?: boolean } = {}) {
    return this.request<AccessTicket>("POST", `/boxes/${enc(id)}/tickets`, { body: { purpose, ...opts } });
  }
  tickets(id: string) { return this.request<List<AccessTicket>>("GET", `/boxes/${enc(id)}/tickets`); }
  /** Revoke one ticket (or "all"); the sessions it opened close. */
  revokeTicket(id: string, ticketId = "all") { return this.request<{ revoked: number }>("DELETE", `/boxes/${enc(id)}/tickets/${enc(ticketId)}`); }
  /** Add an in-box port to the TCP forward allowlist (exposed ports and 22 always are). */
  allowForwardPort(id: string, port: number) { return this.request<{ box_id: string; allowed_ports: number[] }>("POST", `/boxes/${enc(id)}/forward-ports`, { body: { port } }); }
  terminals(id: string) { return this.request<List<TerminalSession> & { detach_ttl_s: number }>("GET", `/boxes/${enc(id)}/terminals`); }
  killTerminal(id: string, sessionId = "all") { return this.request<{ killed: number }>("DELETE", `/boxes/${enc(id)}/terminals/${enc(sessionId)}`); }
  /** SSH gateway host key (known_hosts line + fingerprint), direct listener, ProxyCommand. */
  sshInfo() { return this.request<{ known_hosts: string; host_key_fingerprint: string; host_key_alias: string; direct: string; proxy_command: string; domain: string; /** v1.11 */ user_ca?: string; cert_max_ttl_s?: number; sftp?: string }>("GET", "/ssh"); }
  sshKeys() { return this.request<List<SshKey>>("GET", "/ssh/keys"); }
  addSshKey(publicKey: string, name?: string) { return this.request<SshKey>("POST", "/ssh/keys", { body: { public_key: publicKey, name } }); }
  deleteSshKey(keyId: string) { return this.request<{ deleted: boolean }>("DELETE", `/ssh/keys/${enc(keyId)}`); }

  // ---- v1.11 access P1: SSH certificates, browser (CDP), desktop (VNC) ----
  /** Short-lived SSH user certificate for one box (ttl_s ≤ 43200); revoke with revokeTicket(box, cert.id). */
  sshCert(boxId: string, publicKey: string, ttlS?: number) { return this.request<SshCert>("POST", "/ssh/certs", { body: { box: boxId, public_key: publicKey, ttl_s: ttlS } }); }
  /** Start (or reuse) Chromium in the box; cdp_url works with chromium.connectOverCDP / puppeteer.connect. */
  browser(boxId: string, opts: { ttl_s?: number; headless?: boolean } = {}) { return this.request<BrowserSession>("POST", `/boxes/${enc(boxId)}/browser`, { body: opts }); }
  /** Just the CDP WebSocket URL (starts the browser when needed). */
  async cdpUrl(boxId: string, ttlS?: number) { return (await this.browser(boxId, { ttl_s: ttlS })).cdp_url; }
  browserStatus(boxId: string) { return this.request<BrowserState>("GET", `/boxes/${enc(boxId)}/browser`); }
  stopBrowser(boxId: string) { return this.request<{ box_id: string; stopped: boolean }>("DELETE", `/boxes/${enc(boxId)}/browser`); }
  /** Start the desktop; viewer_url = single-use noVNC page, vnc_url = RFB over WebSocket. */
  desktop(boxId: string, opts: { width?: number; height?: number; view_only?: boolean; ttl_s?: number } = {}) { return this.request<DesktopSession>("POST", `/boxes/${enc(boxId)}/desktop`, { body: opts }); }
  desktopStatus(boxId: string) { return this.request<DesktopState>("GET", `/boxes/${enc(boxId)}/desktop`); }
  stopDesktop(boxId: string) { return this.request<{ box_id: string; stopped: boolean }>("DELETE", `/boxes/${enc(boxId)}/desktop`); }
  /** View-only (default) share link, iframe-able, TTL 60 s … 24 h. */
  shareDesktop(boxId: string, opts: { ttl_s?: number; view_only?: boolean } = {}) { return this.request<DesktopShare>("POST", `/boxes/${enc(boxId)}/desktop/shares`, { body: { ttl_s: opts.ttl_s ?? 3600, view_only: opts.view_only ?? true } }); }
  desktopShares(boxId: string) { return this.request<List<DesktopShare>>("GET", `/boxes/${enc(boxId)}/desktop/shares`); }
  /** Revoke one share link (or "all"): viewers disconnect, the link answers 410. */
  revokeDesktopShares(boxId: string, shareId = "all") { return this.request<{ revoked: number; viewers_closed: number }>("DELETE", `/boxes/${enc(boxId)}/desktop/shares/${enc(shareId)}`); }

  // ---- misc ----
  templates() { return this.request<List<Template>>("GET", "/templates"); }
  overview() { return this.request<Record<string, unknown>>("GET", "/overview"); }
  snippet(agentId: string, kind?: string, lang?: string) { return this.request<Snippet>("GET", `/agents/${enc(agentId)}/snippet`, { query: { kind, lang } }); }
  createAgent(input: { name: string; kind?: string; budget_day_usd?: number; budget_month_usd?: number; locale?: string }) {
    return this.request<Agent>("POST", "/agents", { body: input });
  }
  /**
   * Create an API key (`key` is returned once). `agentId = null` from a workspace caller makes a v2.0 workspace key
   * (scopes default to boxes:read + boxes:write + exec). Expiry via `expires_in_days` or `expires_at` (RFC3339, future).
   */
  createKey(agentId: string | null, name = "sdk", scopes?: KeyScope[], opts: { expires_in_days?: number; expires_at?: string; workspace_id?: string } = {}) {
    return this.request<ApiKey>("POST", "/keys", { body: { agent_id: agentId, name, scopes, ...opts } });
  }
  listKeys() { return this.request<List<ApiKey>>("GET", "/keys"); }
  revokeKey(keyId: string) { return this.request<{ ok: boolean }>("DELETE", `/keys/${enc(keyId)}`); }

  // ---- v2.0 tenancy: account, workspaces, members, invites ----
  // me / switchWorkspace / createWorkspace / acceptInvite need a session token (bxs_…) as apiKey.
  /** Signed-in user, current workspace, role and permissions. */
  me() { return this.request<Me>("GET", "/auth/me"); }
  /** Point the session at another workspace the user belongs to (404 when not a member). */
  switchWorkspace(workspaceId: string) { return this.request<Me>("POST", "/auth/workspace", { body: { workspace_id: workspaceId } }); }
  listWorkspaces() { return this.request<List<Workspace>>("GET", "/workspaces"); }
  /** New workspace owned by the caller (plan = instance default); does not switch the session. */
  createWorkspace(name: string) { return this.request<Workspace>("POST", "/workspaces", { body: { name } }); }
  /** Current workspace with role, plan, effective quota, permissions and member_count. */
  getWorkspace() { return this.request<Workspace>("GET", "/workspaces/current"); }
  renameWorkspace(name: string) { return this.request<Workspace>("PATCH", "/workspaces/current", { body: { name } }); }
  workspaceUsage() { return this.request<Usage>("GET", "/workspaces/current/usage"); }
  /** Workspace audit log (audit:read — owner, admin, auditor), newest first. v2.2: items carry actor_kind,
   *  actor_label, ip, target, outcome; page with `before: <next_cursor>`. */
  workspaceAudit(filter: AuditFilter & { limit?: number; before?: string } = {}) {
    return this.request<List<AuditEntry>>("GET", "/workspaces/current/audit", { query: auditQuery(filter) });
  }
  /** v2.2: export the audit log (oldest first, ≤ 50 000 rows) as CSV or NDJSON text. */
  exportAudit(format: "csv" | "json" = "csv", filter: AuditFilter = {}) {
    return this.request<string>("GET", "/workspaces/current/audit/export", { query: { ...auditQuery(filter), format }, raw: true });
  }
  /** Built-in plans and quotas (no auth). */
  plans() { return this.request<List<{ id: Plan; quota: Quota }>>("GET", "/plans"); }
  listMembers() { return this.request<List<Member>>("GET", "/workspaces/current/members"); }
  /** Owner role can only be granted / changed by owners; the last owner cannot be demoted. */
  updateMemberRole(userId: string, role: Role) { return this.request<Member>("PATCH", `/workspaces/current/members/${enc(userId)}`, { body: { role } }); }
  /** Remove a member (members:write), or leave with your own user id. */
  removeMember(userId: string) { return this.request<{ ok: boolean }>("DELETE", `/workspaces/current/members/${enc(userId)}`); }
  /** Invite an email (7 days). `invite_url` is returned once. */
  createInvite(email: string, role: Role = "developer") { return this.request<WorkspaceInvite>("POST", "/workspaces/current/invites", { body: { email, role } }); }
  listInvites() { return this.request<List<WorkspaceInvite>>("GET", "/workspaces/current/invites"); }
  revokeInvite(inviteId: string) { return this.request<{ ok: boolean }>("DELETE", `/workspaces/current/invites/${enc(inviteId)}`); }
  /** Preview an invite by its bxi_… token (no auth). */
  getInvite(token: string) { return this.request<InvitePreview>("GET", `/workspace-invites/${enc(token)}`); }
  /** Join the invited workspace (session of the invited email); it becomes the current workspace. */
  acceptInvite(token: string) { return this.request<Me>("POST", `/workspace-invites/${enc(token)}/accept`, { body: {} }); }
  /** Platform admin: every workspace with plan, members, boxes and month spend. */
  adminWorkspaces() { return this.request<List<Workspace & { members: number; boxes: number; spent_month_usd: number }>>("GET", "/admin/workspaces"); }
  /** Platform admin: set plan, quota_overrides, status or name. */
  adminUpdateWorkspace(workspaceId: string, patch: { plan?: Plan | ""; quota_overrides?: Partial<Omit<Quota, "plan">>; status?: "active" | "suspended"; name?: string }) {
    return this.request<Workspace>("PATCH", `/admin/workspaces/${enc(workspaceId)}`, { body: patch });
  }

  // ---- v2.1 billing: prepaid credit wallet (1 credit = $0.01) ----
  /** Wallet of the current workspace: balance, free credit, runway, auto top-up, top-up tier, packs, plan prices.
   * `enabled` false = billing off on this instance (self-host); `billable` false = unlimited plan. */
  billing() { return this.request<BillingView>("GET", "/billing"); }
  /** Start a payment for a credit pack (5 | 20 | 50 | 100 | 500 USD) or a monthly plan (pro | team). Send the user to `url`;
   * the credit arrives with the provider's webhook (`status: "succeeded"` = already credited, fake provider). Needs billing:write. */
  checkout(sel: { pack: CreditPackId | number } | { plan: "pro" | "team" | (string & {}) }, urls: { success_url?: string; return_url?: string } = {}) {
    const body: Record<string, unknown> = { ...urls };
    if ("pack" in sel && sel.pack !== undefined) body.pack = String(sel.pack);
    if ("plan" in sel && sel.plan !== undefined) body.plan = sel.plan;
    if ((body.pack === undefined) === (body.plan === undefined)) throw new TypeError("checkout: pass exactly one of pack or plan");
    return this.request<CheckoutView>("POST", "/billing/checkout", { body });
  }
  /** Charge the saved payment method `amount_usd` (5..1000) when the balance drops below `threshold_usd`;
   * `low_balance_usd` sets the low-balance alert (0 = 20 % of the last top-up). Returns the wallet. */
  setAutoTopup(input: { enabled: boolean; threshold_usd?: number; amount_usd?: number; low_balance_usd?: number }) {
    return this.request<BillingView>("PUT", "/billing/auto-topup", { body: { threshold_usd: 0, amount_usd: 0, ...input } });
  }
  /** Credit ledger, newest first (limit ≤ 1000, default 100). */
  transactions(f: { type?: CreditTxType; from?: string; to?: string; limit?: number } = {}) {
    return this.request<List<CreditTx>>("GET", "/billing/transactions", { query: f });
  }
  /** Invoices issued by the payment provider (merchant of record), with a PDF `url` when available. */
  invoices() { return this.request<List<Invoice>>("GET", "/billing/invoices"); }
  /** Customer-portal link (cards, receipts, subscription). 404 until the workspace paid once. */
  portal(returnUrl?: string) { return this.request<{ url: string; expires_at?: string }>("POST", "/billing/portal", { body: returnUrl ? { return_url: returnUrl } : {} }); }
  /** Platform admin: add (> 0 → grant) or remove (< 0 → adjust) credit; `type: "topup"` records an offline payment
   * (counts toward the top-up tier). `idempotency_key` (also sent as the Idempotency-Key header) makes retries safe. */
  grantCredits(workspaceId: string, input: { amount_usd: number; reason: string; type?: "grant" | "adjust" | "topup"; expires_in_days?: number; idempotency_key?: string }) {
    return this.request<CreditTx>("POST", `/admin/workspaces/${enc(workspaceId)}/credits`, {
      body: input, headers: input.idempotency_key ? { "Idempotency-Key": input.idempotency_key } : undefined,
    });
  }
  /** alias of grantCredits */
  adminGrantCredits(workspaceId: string, input: { amount_usd: number; reason: string; type?: "grant" | "adjust" | "topup"; expires_in_days?: number; idempotency_key?: string }) {
    return this.grantCredits(workspaceId, input);
  }

  // ---- v2.2 trust & safety (M18) ----
  /** Public abuse form (no auth needed) → `{id, status: "received"}`. */
  reportAbuse(input: { kind: AbuseKind; detail: string; url?: string; box_id?: string; email?: string }) {
    return this.request<{ id: string; status: "received" }>("POST", "/abuse/reports", { body: input });
  }
  /** Platform admin kill switch: suspend the workspace and sleep its running boxes. */
  suspendWorkspace(workspaceId: string, input: { reason: string; keep_boxes?: boolean; report_id?: string; notify_owner?: boolean }) {
    return this.request<{ workspace: Record<string, unknown>; boxes_slept: string[] }>("POST", `/admin/workspaces/${enc(workspaceId)}/suspend`, { body: input });
  }
  /** Platform admin: lift the kill switch (boxes stay asleep until woken). */
  unsuspendWorkspace(workspaceId: string, note?: string) {
    return this.request<Record<string, unknown>>("POST", `/admin/workspaces/${enc(workspaceId)}/unsuspend`, { body: note ? { note } : {} });
  }
  /** Platform admin: abuse report queue, newest first. */
  abuseReports(f: { status?: "open" | "actioned" | "dismissed"; workspace_id?: string; limit?: number } = {}) {
    return this.request<List<AbuseReport>>("GET", "/admin/abuse/reports", { query: f });
  }
  abuseReport(id: string) { return this.request<AbuseReport>("GET", `/admin/abuse/reports/${enc(id)}`); }
  /** Platform admin: close an open report, optionally acting on its box or workspace. */
  resolveAbuseReport(id: string, input: { action: "dismiss" | "noted" | "sleep_box" | "terminate_box" | "suspend_workspace"; note?: string }) {
    return this.request<AbuseReport>("POST", `/admin/abuse/reports/${enc(id)}/resolve`, { body: input });
  }

  // ---- v2.4 growth (M17): waitlist, referrals, invite campaigns, funnel ----
  /** Join the waitlist (no auth): position, status token, share code + link. */
  joinWaitlist(input: { email: string; note?: string } & GrowthAttribution) {
    return this.request<WaitlistStatus>("POST", "/waitlist", { body: input });
  }
  /** Waitlist position by the status token of the join answer (no auth). */
  waitlistStatus(token: string) { return this.request<WaitlistStatus>("GET", "/waitlist/me", { query: { token } }); }
  /** Signed-in user: referral code, link, referred accounts and rewards. */
  myReferrals() { return this.request<ReferralView>("GET", "/referrals/me"); }
  /** Platform admin: invite codes with redemptions and per-code funnel stats. */
  platformInvites() { return this.request<List<InviteCode>>("GET", "/admin/invites"); }
  createPlatformInvite(input: { code?: string; max_uses?: number; expires_in_hours?: number; note?: string; email?: string; campaign?: string; channel?: string } = {}) {
    return this.request<InviteCode>("POST", "/admin/invites", { body: input });
  }
  /** Platform admin: N codes (1..1000) for a campaign / channel. */
  bulkInvites(input: { count: number; campaign?: string; channel?: string; max_uses?: number; expires_in_hours?: number; note?: string }) {
    return this.request<{ count: number; codes: InviteCode[] }>("POST", "/admin/invites/bulk", { body: input });
  }
  /** Platform admin: one single-use code per address; without mail, codes come back with email_not_configured. */
  emailInvites(input: { emails?: string[]; text?: string; campaign?: string; channel?: string; expires_in_hours?: number; note?: string }) {
    return this.request<EmailInvitesResult>("POST", "/admin/invites/email", { body: input });
  }
  adminWaitlist(f: { sort?: "joined" | "referrals" } = {}) { return this.request<List<WaitlistEntry>>("GET", "/admin/waitlist", { query: f }); }
  /** Platform admin: mail single-use codes to chosen waitlist emails or the first N not yet invited. */
  inviteWaitlist(input: { emails?: string[]; count?: number; sort?: "joined" | "referrals"; expires_in_hours?: number; campaign?: string; channel?: string }) {
    return this.request<List<{ email: string; code?: string; invite_id?: string; sent?: boolean; email_not_configured?: boolean; error?: string }>>("POST", "/admin/waitlist/invite", { body: input });
  }
  removeFromWaitlist(email: string) { return this.request<{ ok: boolean }>("DELETE", `/admin/waitlist/${enc(email)}`); }
  growthFunnel(f: { campaign?: string; channel?: string; from?: string; to?: string } = {}) {
    return this.request<GrowthFunnel>("GET", "/admin/growth/funnel", { query: f });
  }
  growthCampaigns(f: { from?: string; to?: string } = {}) { return this.request<List<CampaignRow>>("GET", "/admin/growth/campaigns", { query: f }); }
  growthReferrals(f: { limit?: number } = {}) { return this.request<List<ReferrerRow>>("GET", "/admin/growth/referrals", { query: f }); }

  // ---- v2.4 in-app feedback inbox (temporary developer tool) ----
  /** Send a report (enabled per BOXMES_FEEDBACK; GET /auth/me says `feedback: true`). images: base64 (data: URL accepted), ≤ 3. */
  sendFeedback(input: { kind?: FeedbackKind; title: string; body?: string; context?: Record<string, unknown>; images?: { mime?: string; data: string }[] }) {
    return this.request<{ id: string; status: FeedbackStatus; images: number }>("POST", "/feedback", { body: input });
  }
  /** Platform admin: feedback inbox, newest first (no image bytes). */
  feedbackList(f: { status?: FeedbackStatus; since?: string; limit?: number; offset?: number } = {}) {
    return this.request<List<Feedback>>("GET", "/admin/feedback", { query: f });
  }
  feedback(id: string) { return this.request<Feedback>("GET", `/admin/feedback/${enc(id)}`); }
  /** Platform admin: set status and/or reply note. */
  updateFeedback(id: string, patch: { status?: FeedbackStatus; note?: string }) {
    return this.request<Feedback>("PATCH", `/admin/feedback/${enc(id)}`, { body: patch });
  }
  /** Platform admin: every matching report with images as base64 (back up before a redeploy). */
  exportFeedback(f: { status?: FeedbackStatus; since?: string; limit?: number; offset?: number } = {}) {
    return this.request<{ exported_at: string; count: number; items: Feedback[] }>("GET", "/admin/feedback/export", { query: f });
  }

  // ---- v2.2 customer webhooks (M19) — webhooks:write (owner, admin) ----
  /** Event types an endpoint can subscribe to (exact, "<group>.*" or "*"). */
  webhookEventTypes() { return this.request<List<WebhookEventType>>("GET", "/webhooks/event-types"); }
  listWebhooks() { return this.request<List<WebhookEndpoint>>("GET", "/webhooks"); }
  /** Register an https endpoint; the answer carries `secret` (whsec_…) once. */
  createWebhook(input: { url: string; events: string[]; description?: string; enabled?: boolean }) {
    return this.request<WebhookEndpoint & { secret: string }>("POST", "/webhooks", { body: input });
  }
  getWebhook(id: string) { return this.request<WebhookEndpoint>("GET", `/webhooks/${enc(id)}`); }
  /** enabled=false pauses; enabled=true re-enables and resets the failure count. */
  updateWebhook(id: string, patch: { url?: string; events?: string[]; description?: string; enabled?: boolean }) {
    return this.request<WebhookEndpoint>("PATCH", `/webhooks/${enc(id)}`, { body: patch });
  }
  deleteWebhook(id: string) { return this.request<void>("DELETE", `/webhooks/${enc(id)}`); }
  /** New secret; the previous one keeps signing (second v1=) for 24 h. */
  rotateWebhookSecret(id: string) { return this.request<WebhookEndpoint & { secret: string }>("POST", `/webhooks/${enc(id)}/rotate-secret`); }
  /** Send one signed sample event now → the delivery (one attempt). */
  testWebhook(id: string, event?: string) { return this.request<WebhookDelivery>("POST", `/webhooks/${enc(id)}/test`, { body: event ? { event } : {} }); }
  webhookDeliveries(id: string, f: { status?: WebhookDelivery["status"]; event?: string; limit?: number } = {}) {
    return this.request<List<WebhookDelivery>>("GET", `/webhooks/${enc(id)}/deliveries`, { query: f });
  }
  webhookDelivery(deliveryId: string) { return this.request<WebhookDelivery>("GET", `/webhooks/deliveries/${enc(deliveryId)}`); }
  /** Send a past delivery again now (same event id, new delivery id). */
  redeliverWebhook(deliveryId: string) { return this.request<WebhookDelivery>("POST", `/webhooks/deliveries/${enc(deliveryId)}/redeliver`); }

  // ---- v2.2 infra: provider accounts (platform admin) ----
  /** KPI summary + one row per provider (accounts, balance, spend, runway, alerts). */
  adminProviders() { return this.request<{ summary: InfraSummary; items: AdminProviderRow[] }>("GET", "/admin/providers"); }
  adminProvider(provider: string) {
    return this.request<AdminProviderRow & { prefs: Record<string, unknown>; strategy_config: ProviderStrategy; accounts: ProviderAccount[]; alerts: InfraAlert[] }>("GET", `/admin/providers/${enc(provider)}`);
  }
  listProviderAccounts(provider: string, opts: { archived?: boolean } = {}) {
    return this.request<List<ProviderAccount>>("GET", `/admin/providers/${enc(provider)}/accounts`, { query: opts.archived ? { archived: "1" } : undefined });
  }
  getProviderAccount(provider: string, accountId: string) { return this.request<ProviderAccount>("GET", `/admin/providers/${enc(provider)}/accounts/${enc(accountId)}`); }
  /** Check a key without saving it. */
  validateProviderAccount(provider: string, token: string, externalId?: string) {
    return this.request<AccountTestResult>("POST", `/admin/providers/${enc(provider)}/accounts/validate`, { body: { token, external_id: externalId } });
  }
  createProviderAccount(provider: string, input: ProviderAccountInput & { label: string; token: string }) {
    return this.request<ProviderAccount>("POST", `/admin/providers/${enc(provider)}/accounts`, { body: input });
  }
  /** Merge-patch: scheduling, manual balance / credit / limits / dates, caps, thresholds. */
  updateProviderAccount(provider: string, accountId: string, patch: ProviderAccountInput) {
    return this.request<ProviderAccount>("PATCH", `/admin/providers/${enc(provider)}/accounts/${enc(accountId)}`, { body: patch });
  }
  rotateProviderAccount(provider: string, accountId: string, token: string, externalId?: string) {
    return this.request<ProviderAccount>("POST", `/admin/providers/${enc(provider)}/accounts/${enc(accountId)}/rotate`, { body: { token, external_id: externalId } });
  }
  testProviderAccount(provider: string, accountId: string) { return this.request<AccountTestResult>("POST", `/admin/providers/${enc(provider)}/accounts/${enc(accountId)}/test`); }
  setProviderAccountState(provider: string, accountId: string, action: "enable" | "disable" | "drain" | "undrain" | "reset") {
    return this.request<ProviderAccount>("POST", `/admin/providers/${enc(provider)}/accounts/${enc(accountId)}/${action}`);
  }
  deleteProviderAccount(provider: string, accountId: string, opts: { force?: boolean; reason?: string; purge?: boolean } = {}) {
    const query: Record<string, string> = {};
    if (opts.force) query.force = "1";
    if (opts.reason) query.reason = opts.reason;
    if (opts.purge) query.purge = "1";
    return this.request<unknown>("DELETE", `/admin/providers/${enc(provider)}/accounts/${enc(accountId)}`, { query });
  }
  providerStrategy(provider: string) { return this.request<ProviderStrategy>("GET", `/admin/providers/${enc(provider)}/strategy`); }
  setProviderStrategy(provider: string, input: { strategy: AccountStrategy | ""; sticky_minutes?: number; failover_across_accounts?: boolean }) {
    return this.request<ProviderStrategy>("PUT", `/admin/providers/${enc(provider)}/strategy`, { body: input });
  }
  infraAlerts(status?: "open" | "acked" | "closed" | "all") { return this.request<List<InfraAlert>>("GET", "/admin/infra/alerts", { query: status ? { status } : undefined }); }
  ackInfraAlert(alertId: string) { return this.request<InfraAlert>("POST", `/admin/infra/alerts/${enc(alertId)}/ack`); }

  // ---- v2.2 M29-S: sandbox accounts with several API keys (platform admin) ----
  /** Sandbox API tab: per-account concurrency gauges, groups, credit and the template matrix. Sandbox providers only. */
  providerSandboxAccounts(provider: string) { return this.request<SandboxAccountsView>("GET", `/admin/providers/${enc(provider)}/sandbox`); }
  /** Read the account's templates / snapshots from the provider with its own key (no template API → 400). */
  syncAccountTemplates(provider: string, accountId: string) {
    return this.request<TemplateSyncResult>("POST", `/admin/providers/${enc(provider)}/accounts/${enc(accountId)}/templates/sync`);
  }

  // ---- v2.3 M29 phase B: balance history (platform admin) ----
  /** Balance / spend snapshots of an account (oldest first) with stale flag and runway trend; days 1..90 (default 7). */
  accountBalanceHistory(provider: string, accountId: string, days = 7) {
    return this.request<BalanceHistory>("GET", `/admin/providers/${enc(provider)}/accounts/${enc(accountId)}/balance/history`, { query: { days: String(days) } });
  }
  /** Provider aggregate: accounts' last points summed per bucket (USD), burn, runway, stale accounts. */
  providerBalanceHistory(provider: string, days = 7) {
    return this.request<ProviderBalanceHistory>("GET", `/admin/providers/${enc(provider)}/balance/history`, { query: { days: String(days) } });
  }

  // ---- tool bridge ----
  /** Execute a Boxmes tool by name through the MCP endpoint (same argument mapping as MCP). */
  async callTool<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const resp = await this.request<{ result?: { structuredContent?: unknown; content?: { text?: string }[]; isError?: boolean }; error?: { message: string } }>(
      "POST", "/mcp", { body: { jsonrpc: "2.0", id: Date.now(), method: "tools/call", params: { name, arguments: args } } });
    if (resp.error) throw new BoxmesError(400, { code: "INVALID", message: resp.error.message });
    const r = resp.result ?? {};
    let out: unknown = r.structuredContent;
    if (out === undefined) {
      const text = (r.content ?? []).map((c) => c.text ?? "").join("");
      try { out = JSON.parse(text); } catch { out = text; }
    }
    if (r.isError && out && typeof out === "object" && "error" in out) {
      const e = (out as { error: ApiErrorBody }).error;
      throw apiError(400, e, out);
    }
    return out as T;
  }
}

// ---- function-calling helpers ----

export interface OpenAITool { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown>; strict?: boolean } }

/** Boxmes tools in OpenAI Chat Completions format (fetched from the server). */
export async function asOpenAITools(client: Boxmes = new Boxmes()): Promise<OpenAITool[]> {
  return (await client.tools("openai")) as OpenAITool[];
}
/** Boxmes tools in Anthropic Messages format. */
export async function asAnthropicTools(client: Boxmes = new Boxmes()) {
  return (await client.tools("anthropic")) as { name: string; description: string; input_schema: Record<string, unknown> }[];
}
/** Boxmes tools as Gemini Tool objects. */
export async function asGeminiTools(client: Boxmes = new Boxmes()) {
  return (await client.tools("gemini")) as { functionDeclarations: { name: string; description: string; parameters: Record<string, unknown> }[] }[];
}
/** Vercel AI SDK-style tool map: { box_exec: { description, parameters(JSON Schema), execute } }. */
export async function asToolMap(client: Boxmes = new Boxmes()) {
  const tools = await asOpenAITools(client);
  const map: Record<string, { description: string; parameters: Record<string, unknown>; execute: (args: Record<string, unknown>) => Promise<unknown> }> = {};
  for (const t of tools) {
    map[t.function.name] = { description: t.function.description, parameters: t.function.parameters, execute: (args) => client.callTool(t.function.name, args) };
  }
  return map;
}

/** Execute one tool call and return a JSON string for the tool-result message (errors are returned, not thrown). */
export async function handleToolCall(name: string, args: string | Record<string, unknown> | undefined, client: Boxmes = new Boxmes()): Promise<string> {
  const parsed = typeof args === "string" ? (args ? JSON.parse(args) : {}) : args ?? {};
  try {
    const out = await client.callTool(name, parsed);
    return typeof out === "string" ? out : JSON.stringify(out);
  } catch (e) {
    if (e instanceof BoxmesError) return JSON.stringify({ error: { code: e.code, message: e.apiMessage, hint: e.hint, retry_after_s: e.retryAfterS } });
    throw e;
  }
}

/** @deprecated Renamed to {@link Boxmes} (Boxa → Boxmes). */
export const Boxa = Boxmes;
/** @deprecated Renamed to {@link Boxmes}. */
export type Boxa = Boxmes;
/** @deprecated Renamed to {@link BoxmesError}. */
export const BoxaError = BoxmesError;
/** @deprecated Renamed to {@link BoxmesError}. */
export type BoxaError = BoxmesError;
/** @deprecated Renamed to {@link BoxmesOptions}. */
export type BoxaOptions = BoxmesOptions;
/** @deprecated Renamed to {@link BoxmesEvent}. */
export type BoxaEvent = BoxmesEvent;

/** @deprecated Renamed to {@link Boxmes} (Boxaz → Boxmes). */
export const Boxaz = Boxmes;
/** @deprecated Renamed to {@link Boxmes}. */
export type Boxaz = Boxmes;
/** @deprecated Renamed to {@link BoxmesError}. */
export const BoxazError = BoxmesError;
/** @deprecated Renamed to {@link BoxmesError}. */
export type BoxazError = BoxmesError;
/** @deprecated Renamed to {@link BoxmesOptions}. */
export type BoxazOptions = BoxmesOptions;
/** @deprecated Renamed to {@link BoxmesEvent}. */
export type BoxazEvent = BoxmesEvent;

export default Boxmes;

// ---- v1.7 types ----
export type RestartPolicy = "always" | "on-failure" | "never";
export interface AppSpec {
  start: string; repo?: string; ref?: string; install?: string; port?: number; /** v1.9: URL label of port */ label?: string;
  ready?: { http?: string; tcp?: boolean }; restart?: RestartPolicy; env?: Record<string, string>; workdir?: string; backoff_max_s?: number;
}
export interface AppStatus {
  state: "none" | "cloning" | "installing" | "starting" | "ready" | "backoff" | "exited" | "stopped" | "failed" | "sleeping";
  ready: boolean; pid?: number; restarts: number; last_exit?: number; started_at?: string; ready_at?: string; message?: string; supervisor?: "boxd" | "script"; spec_hash?: string;
}
export interface AppView { box_id: string; spec: AppSpec | null; status: AppStatus }
export type PortAccess = "public" | "token";
export interface PortView { port: number; url: string; kind: string; public: boolean; note?: string; caveats?: string[]; gateway_url?: string; access: PortAccess; provider_preview?: "private" | "public";
  /** v1.9: text label (web, api, …), primary = served at the bare box name, alias_url = legacy <key>-<port> URL */
  label?: string; primary?: boolean; alias_url?: string }
export interface PortsResult { box_id: string; url: string; /** v1.9 */ name?: string; primary_port?: number; ports: PortView[] }
export interface UrlToken { id: string; box_id: string; port: number; label?: string; prefix: string; token?: string; url?: string; expires_at: string; created_at: string; revoked_at?: string; expired?: boolean }
export interface LifecycleCaps { memory_pause: boolean; wake_on_http_native: boolean; wake_via_gateway: boolean; fork: boolean; inbound_http: boolean; max_runtime: number; private_preview?: boolean; note?: string }
// v1.10 access
export type TicketPurpose = "terminal" | "tcp" | "ssh" | "cdp" | "vnc" | "ssh_cert" | "vnc_share";
export interface AccessTicket {
  id: string; box_id: string; purpose: TicketPurpose; port?: number; session_id?: string; prefix: string;
  /** Only in the create response. */ ticket?: string; url?: string; core_url?: string; command?: string;
  expires_at: string; created_at: string; redeemed_at?: string; revoked_at?: string; live?: number;
}
export interface TerminalSession {
  id: string; box_id: string; name?: string; cols: number; rows: number; viewers: number; controlled: boolean;
  created_at: string; last_io: string; detached_at?: string; expires_at?: string; exited?: boolean; exit_code?: number; buffered_bytes: number;
}
export interface SshKey { id: string; name: string; public_key: string; fingerprint: string; agent_id?: string; created_at: string }
export interface AccessInfo {
  box_id: string; name?: string; host?: string; link: "boxd" | "agent" | "agent-on-demand" | "none"; live: Record<string, number>;
  tcp: { url: string; core_url: string; allowed_ports: number[]; auth: string };
  terminal: { url: string; core_url: string; detach_ttl_s: number; sessions: TerminalSession[] };
  ssh: { url: string; core_url: string; host: string; proxy_command: string; command: string; config: string; known_hosts: string; host_key_fingerprint: string; direct?: string; features: string };
  /** v1.11 */ cdp?: AccessAddon; desktop?: AccessAddon;
  commands: Record<string, string>; notes?: string[]; tickets: string;
}
/** v1.11: the on-demand browser / desktop in an access summary. */
export interface AccessAddon { url: string; core_url: string; page?: string; start: string; running: boolean; clients: number }
/** v1.11: short-lived SSH user certificate (POST /v1/ssh/certs). */
export interface SshCert {
  id: string; box_id: string; certificate: string; serial: number; principals: string[]; valid_after: string; valid_before: string; fingerprint: string;
  host: string; user: string; proxy_command: string; known_hosts: string; command: string; direct_command?: string; config: string; user_ca: string;
}
export interface BrowserState {
  box_id: string; running: boolean; headless: boolean; source?: "found" | "installed" | "existing"; binary?: string; version?: Record<string, string>;
  started: boolean; start_ms?: number; clients: number; idle_stop_s: number; port: number; note?: string;
}
/** CDP endpoint: pass cdp_url to Playwright chromium.connectOverCDP() or puppeteer.connect({ browserWSEndpoint }). */
export interface BrowserSession extends BrowserState { cdp_url: string; http_url?: string; core_url: string; ticket_id: string; expires_at: string; live_view?: string }
export interface DesktopState {
  box_id: string; running: boolean; display?: string; width?: number; height?: number; vnc_server?: string; wm?: string; started: boolean; start_ms?: number;
  viewers: number; shares: number; idle_stop_s: number; port: number; browser_on_desktop: boolean; note?: string;
}
export interface DesktopSession extends DesktopState { vnc_url: string; viewer_url: string; core_url: string; ticket_id: string; view_only: boolean; expires_at: string }
export interface DesktopShare { id: string; box_id: string; /** only when created */ url?: string; prefix: string; view_only: boolean; expires_at: string; created_at: string; revoked_at?: string; viewers: number; uses: number; actor?: string }

export interface GatewayInfo {
  mode: "host" | "path" | "relative"; domain: string; domain_source: "env" | "settings" | "none"; public_url: string; url_pattern: string; /** v1.9 */ label_pattern?: string; alias_pattern?: string; internet_facing: boolean;
  reserved: string[]; provider_preview: "auto" | "private" | "public"; provider_preview_source: "env" | "settings" | "default"; private_previews: boolean;
  providers: { provider: string; preview_host: boolean; private_preview: boolean; note: string }[];
  check?: { ok: boolean; status?: number; latency_ms: number; error?: string; checked_at: string };
}

// ---- v2.0 tenancy ----
export type Role = "owner" | "admin" | "developer" | "billing" | "viewer" | "auditor";
export type Plan = "free" | "pro" | "team" | "unlimited";
/** Effective workspace limits; 0 means unlimited. */
export interface Quota {
  plan: string; max_boxes: number; max_cpu_per_box: number; max_ram_mb_per_box: number; max_ttl_hours: number;
  public_url: boolean; egress: "restricted" | "open"; max_members: number; max_agents: number; max_keys: number;
  max_secrets: number; max_boxes_per_minute: number;
}
export interface Workspace {
  id: string; name: string; owner_user_id: string; plan?: string; quota_overrides?: Partial<Omit<Quota, "plan">>;
  status?: "active" | "suspended"; created_at: string; created_by?: string;
  /** caller's role (GET /workspaces, /workspaces/current) */
  role?: string;
  /** GET /workspaces/current */
  quota?: Quota; permissions?: string[]; member_count?: number;
}
export interface Me { user: { id: string; email: string; name?: string; [k: string]: unknown }; workspace: Workspace | null; workspaces: Workspace[]; role: string; permissions: string[]; platform_admin: boolean }
export interface Usage {
  workspace_id: string; plan: string; quota: Quota;
  used: { boxes: number; boxes_total: number; agents: number; keys: number; secrets: number; members: number; spent_today_usd: number; spent_month_usd: number };
}
export interface Member { user_id: string; email: string; name?: string; role: string; email_verified: boolean; joined_at: string }
export interface WorkspaceInvite {
  id: string; workspace_id: string; email: string; role: string; invited_by: string; expires_at: string;
  accepted_at: string | null; accepted_by?: string; created_at: string; status: "pending" | "accepted" | "expired";
  /** create response only */
  invite_url?: string; mailed?: boolean;
}
export interface InvitePreview { workspace: { id: string; name: string }; email: string; role: string; invited_by: string; expires_at: string; status: "pending" | "accepted" | "expired"; account_exists: boolean }
export type LocationRegion = "eu" | "us" | "apac" | "sandbox" | "local" | "other";
export interface BoxLocation { region: LocationRegion; country?: string; city?: string; provider: string; site: string; host?: string }
export interface LocationRow extends BoxLocation { running: number; sleeping: number; total: number; cost_today_usd: number }
export interface RegionRow { region: string; running: number; sleeping: number; total: number; cost_today_usd: number }
export interface LocationsView { items: LocationRow[]; regions: RegionRow[]; total: RegionRow }

// ---- v2.1 billing ----
export type CreditPackId = "5" | "20" | "50" | "100" | "500";
export interface CreditPack { id: CreditPackId | (string & {}); usd: number; credits: number }
export interface PlanPrice { plan: string; usd_month: number; included_credit_usd: number; included_credits: number }
export interface BillingView {
  enabled: boolean; billable: boolean; provider?: string; provider_ready: boolean; provider_note?: string; workspace_id: string; plan: string;
  balance_credits: number; balance_usd: number; free_credit_credits: number; next_grant_expiry?: string; lifetime_topup_usd: number;
  low_balance_threshold_credits: number; low_balance: boolean; payment_required: boolean; empty_since?: string; service_grace_until?: string;
  burn_usd_per_day: number; runway_days?: number; metered_through?: string;
  auto_topup: { enabled: boolean; threshold_usd: number; amount_usd: number; threshold_credits: number; amount_credits: number; pending_since?: string; last_error?: string };
  tier: { unlock_at_usd: number; topped_up_usd: number; unlocked: boolean; public_url: boolean; egress: string };
  packs: CreditPack[] | null; plans: PlanPrice[] | null; prices: { vcpu_hour_usd: number; gb_ram_hour_usd: number; markup: number };
}
export type CreditTxType = "topup" | "usage" | "grant" | "refund" | "adjust" | "expire";
export interface CreditTx {
  id: string; workspace_id: string; ts: string; type: CreditTxType; amount_credits: number; balance_after: number;
  remaining_credits?: number; expires_at?: string; ref?: string; note?: string; actor?: string;
}
export interface Invoice {
  id: string; workspace_id: string; provider: string; provider_ref: string; number?: string; description?: string;
  amount_cents: number; currency: string; status: string; url?: string; created_at: string;
}
export interface CheckoutView {
  provider: string; checkout_id: string; url: string; status: "open" | "succeeded" | (string & {}); expires_at?: string;
  kind: "pack" | "plan"; pack?: string; plan?: string; credits: number; amount_usd: number; billing?: BillingView;
}

// ---- v2.2 customer webhooks (M19) + workspace audit (M20) ----

export interface WebhookEventType { type: string; group: string; description: string }
export interface WebhookEndpoint {
  id: string; workspace_id: string; url: string; description?: string; events: string[]; enabled: boolean;
  disabled_reason?: "paused" | "auto_disabled"; secret_preview: string; previous_secret_expires_at?: string;
  consecutive_failures: number; last_delivery_at?: string; last_status?: "succeeded" | "failed"; last_success_at?: string;
  created_by?: string; created_at: string; updated_at: string;
}
export interface WebhookAttempt { at: string; status_code?: number; duration_ms: number; error?: string; response_body?: string }
export interface WebhookDelivery {
  id: string; endpoint_id: string; workspace_id: string; event_id: string; event_type: string;
  payload: { id: string; type: string; created_at: string; workspace_id: string; data: Record<string, unknown> };
  status: "pending" | "retrying" | "succeeded" | "failed"; attempts: WebhookAttempt[]; next_attempt_at?: string;
  test?: boolean; redelivery_of?: string; created_at: string; updated_at: string;
}
export interface AuditEntry extends BoxmesEvent {
  workspace_id?: string; ip?: string;
  actor_kind: "user" | "key" | "agent" | "admin" | "system" | "other"; actor_label?: string;
  target?: { kind: string; id: string }; outcome: "success" | "failure";
}
export interface AuditFilter {
  actor?: string; actor_kind?: AuditEntry["actor_kind"]; type?: string; types?: string[]; box?: string; agent?: string;
  ip?: string; q?: string; from?: string; to?: string;
}

function auditQuery(f: AuditFilter & { limit?: number; before?: string }): Query {
  const { types, ...rest } = f;
  return { ...rest, ...(types && types.length ? { types: types.join(",") } : {}) } as Query;
}

const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

/**
 * Check a Boxmes webhook delivery: `header` is X-Boxmes-Signature (`t=<unix>,v1=<hex>[,v1=<hex>]`), `body` the raw
 * request body. v1 = hex(HMAC-SHA256(secret, "<t>." + body)); any matching v1 passes (two for 24 h after a rotation).
 * `toleranceSec` bounds clock skew (0 = no check). Uses WebCrypto (Node ≥ 18, browsers, edge runtimes).
 */
export async function verifyWebhook(secret: string, header: string, body: string | Uint8Array, toleranceSec = 300, nowSec = Date.now() / 1000): Promise<boolean> {
  let ts = 0;
  const sigs: string[] = [];
  for (const part of (header || "").split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === "t") ts = Number(v) || 0;
    else if (k === "v1") sigs.push(v);
  }
  if (!ts || !sigs.length) return false;
  if (toleranceSec && Math.abs(nowSec - ts) > toleranceSec) return false;
  const te = new TextEncoder();
  const raw = typeof body === "string" ? te.encode(body) : body;
  const prefix = te.encode(`${ts}.`);
  const msg = new Uint8Array(prefix.length + raw.length);
  msg.set(prefix, 0);
  msg.set(raw, prefix.length);
  const key = await globalThis.crypto.subtle.importKey("raw", te.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const want = hex(await globalThis.crypto.subtle.sign("HMAC", key, msg));
  let ok = false;
  for (const s of sigs) {
    if (s.length !== want.length) continue;
    let d = 0;
    for (let i = 0; i < s.length; i++) d |= s.charCodeAt(i) ^ want.charCodeAt(i);
    if (d === 0) ok = true;
  }
  return ok;
}
