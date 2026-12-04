// Chuẩn hoá hình dạng dữ liệu thật từ core trước khi tới UI.
//
// Core (Go) bỏ trường slice/map rỗng khi có `omitempty` (vd sandbox.Info.notes) và trả `null` cho slice/map nil không
// có `omitempty`. Mock luôn trả mảng đầy đủ nên UI từng giả định `p.notes.length`… → trên bản thật trang
// Hạ tầng › Sandbox API văng "Application error" (TypeError: reading 'length' of undefined, 2026-12-04).
// Mọi GET đi qua http.get đều được chuẩn hoá ở đây, nên SWR cache luôn giữ dạng đã chuẩn hoá cho mọi component.
import type { AdapterLintResult, AdminProviderDetail, AdminProviderRow, AdminProvidersView, SandboxAccountRow, SandboxAccountsView, SandboxInfo } from "./types";

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === "object" && !Array.isArray(v);
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const rec = <T>(v: unknown): Record<string, T> => (isRec(v) ? (v as Record<string, T>) : {});

/** Một mục sandbox.Info / SandboxProvider: mọi trường mảng luôn là mảng, capabilities/pricing luôn là object. */
export function normSandboxInfo<T extends SandboxInfo>(p: T): T {
  if (!isRec(p)) return p;
  return {
    ...p,
    capabilities: rec(p.capabilities),
    pricing: rec(p.pricing),
    sizes: arr(p.sizes),
    regions: arr(p.regions),
    templates: arr(p.templates),
    credentials: arr(p.credentials),
    env_vars: arr(p.env_vars),
    notes: arr(p.notes),
    from_usd_h: typeof p.from_usd_h === "number" ? p.from_usd_h : 0,
    initials: p.initials || (p.id ?? "").slice(0, 2).toUpperCase(),
    color: p.color || "#64748b",
  } as T;
}

function normSandboxRow(r: SandboxAccountRow): SandboxAccountRow {
  if (!isRec(r)) return r;
  const n = (v: unknown) => (typeof v === "number" ? v : 0);
  return {
    ...r,
    running: n(r.running), group_running: n(r.group_running), in_flight: n(r.in_flight),
    creates_last_sec: n(r.creates_last_sec), creates_last_min: n(r.creates_last_min),
    templates: rec(r.templates), scopes: arr(r.scopes),
    scope_problems: Array.isArray(r.scope_problems) ? r.scope_problems : undefined,
  };
}

/** GET /admin/providers/{id}/sandbox */
export function normSandboxAccounts(v: SandboxAccountsView): SandboxAccountsView {
  if (!isRec(v)) return v;
  return { ...v, templates: arr(v.templates), accounts: arr<SandboxAccountRow>(v.accounts).map(normSandboxRow) };
}

/** GET /admin/providers/{id}: các danh sách lồng nhau của tài khoản. */
export function normAdminProviderDetail(d: AdminProviderDetail): AdminProviderDetail {
  if (!isRec(d)) return d;
  const accounts = arr<AdminProviderDetail["accounts"][number]>(d.accounts).map((a) => (isRec(a) ? {
    ...a,
    tags: arr(a.tags), scopes: arr(a.scopes), regions: arr(a.regions),
    templates: arr(a.templates), templates_missing: arr(a.templates_missing),
    limits: rec(a.limits), thresholds: rec(a.thresholds),
  } : a)) as AdminProviderDetail["accounts"];
  return { ...d, accounts, alerts: arr(d.alerts) } as AdminProviderDetail;
}

/** GET /admin/providers: số đếm luôn là số (core cũ chưa có các trường v2.4; core bỏ trường omitempty). */
export function normAdminProviders(v: AdminProvidersView): AdminProvidersView {
  if (!isRec(v)) return v;
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  const items = arr<AdminProviderRow>(v.items).filter(isRec).map((r) => ({
    ...r,
    accounts_total: n(r.accounts_total), accounts_healthy: n(r.accounts_healthy), accounts_degraded: n(r.accounts_degraded),
    accounts_broken: n(r.accounts_broken), accounts_disabled: n(r.accounts_disabled), hosts_live: n(r.hosts_live), boxes_live: n(r.boxes_live),
    spend_today_usd: n(r.spend_today_usd), spend_month_usd: n(r.spend_month_usd), forecast_month_usd: n(r.forecast_month_usd),
    max_limit_pct: n(r.max_limit_pct), open_alerts: n(r.open_alerts), sandboxes_running: n(r.sandboxes_running), slots_used: n(r.slots_used),
    slots_limit: n(r.slots_limit), templates_known: n(r.templates_known), templates_missing: n(r.templates_missing), credit_usd: n(r.credit_usd),
    balance_by_currency: isRec(r.balance_by_currency) ? r.balance_by_currency : undefined,
    primary_account: isRec(r.primary_account) ? r.primary_account : undefined,
  })) as AdminProviderRow[];
  const s = rec<unknown>(v.summary);
  return { ...v, items, summary: { ...s, balance_by_currency: rec(s.balance_by_currency) } as AdminProvidersView["summary"] };
}

const RULES: [RegExp, (d: unknown) => unknown][] = [
  [/^\/admin\/providers(\?.*)?$/, (d) => normAdminProviders(d as AdminProvidersView)],
  [/^\/sandbox\/providers(\?.*)?$/, (d) => (isRec(d) ? { ...d, items: arr<SandboxInfo>(d.items).map(normSandboxInfo) } : d)],
  [/^\/admin\/providers\/[^/?]+\/sandbox(\?.*)?$/, (d) => normSandboxAccounts(d as SandboxAccountsView)],
  [/^\/admin\/providers\/[^/?]+(\?.*)?$/, (d) => normAdminProviderDetail(d as AdminProviderDetail)],
];

/** Chuẩn hoá theo đường dẫn API (không có /api/boxmes). Đường dẫn khác: trả nguyên. */
export function normalizeResponse<T>(path: string, data: T): T {
  for (const [re, fn] of RULES) if (re.test(path)) return fn(data) as T;
  return data;
}

/** POST /sandbox/adapters/lint → info (nếu có) cũng được chuẩn hoá. */
export function normLint(r: AdapterLintResult): AdapterLintResult {
  if (!isRec(r) || !isRec((r as AnyRec).info)) return r;
  return { ...r, info: normSandboxInfo((r as unknown as { info: SandboxInfo }).info) } as AdapterLintResult;
}
