// MOCK MODE v2.1: thanh toán (M15/M16) — ví credit trả trước, checkout (giả lập provider fake: thành công ngay),
// tự nạp, giao dịch, hoá đơn, cổng thanh toán, admin tặng credit, 402 PAYMENT_REQUIRED, khoá `public`, 429 RATE_LIMITED.
// Bám core/internal/manager/billing.go + docs/api-contract-v1.md "v2.1 additions". 1 credit = $0.01.
// BOXMES_MOCK_BILLING=off → GET /billing {enabled:false} (giống core với BOXMES_BILLING=off).
import type { BillingView, CreditPack, CreditTx, ErrorCode, Invoice, PlanPrice } from "../types";

type Res = { status: number; body: unknown; headers?: Record<string, string> };
interface WSInfo { id: string; name: string; plan: string; status: string; created_at: string; members: number; suspended_reason?: string }
export interface Ctx21 {
  ok: (b: unknown, status?: number) => Res;
  list: <T>(items: T[]) => Res;
  err: (status: number, code: ErrorCode, key: string, params?: Record<string, string | number>) => Res;
  msg: (key: string, params?: Record<string, string | number>) => string;
  workspaces: () => { current: string; list: WSInfo[] };
  setPlan: (id: string, plan: string) => void;
  /** Hạn mức hiệu lực public_url (gói + bậc nạp) của workspace. */
  publicUrl: (id: string) => boolean;
  /** Tổng giá/giờ box đang chạy (để tính tốc độ tiêu). */
  burnPerHourUsd: () => number;
}

const PACKS: CreditPack[] = [5, 20, 50, 100, 500].map((usd) => ({ id: String(usd), usd, credits: usd * 100 }));
const PLAN_PRICES: PlanPrice[] = [
  { plan: "pro", usd_month: 20, included_credit_usd: 20, included_credits: 2000 },
  { plan: "team", usd_month: 99, included_credit_usd: 100, included_credits: 10000 },
];
const UNLOCK_USD = 10;
const GRACE_MS = 24 * 3600_000;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

interface Wallet {
  balance: number; // credits
  lifetime_topup: number; // credits
  low_threshold: number | null; // credits; null = 20% lần nạp/tặng gần nhất
  last_fill: number; // credits của lần nạp/tặng gần nhất
  empty_since: number | null;
  auto: { enabled: boolean; threshold: number; amount: number; last_error?: string };
  tx: CreditTx[];
  invoices: Invoice[];
  customer: boolean;
}
interface S21 { wallets: Record<string, Wallet>; seq: number }

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
type G = typeof globalThis & { __boxmesMock21?: S21 };

function txRow(ws: string, w: Wallet, type: CreditTx["type"], amount: number, extra: Partial<CreditTx> = {}, ts = Date.now()): CreditTx {
  const s = st();
  w.balance += amount;
  const row: CreditTx = { id: `ctx_${(++s.seq).toString(16)}${Math.random().toString(16).slice(2, 6)}`, workspace_id: ws, ts: new Date(ts).toISOString(), type, amount_credits: amount, balance_after: w.balance, ...extra };
  w.tx.unshift(row);
  return row;
}

function newWallet(ws: string, seed: "kecon" | "acme" | "fresh"): Wallet {
  const w: Wallet = { balance: 0, lifetime_topup: 0, low_threshold: null, last_fill: 500, empty_since: null, auto: { enabled: false, threshold: 0, amount: 0 }, tx: [], invoices: [], customer: false };
  const grant = txRow(ws, w, "grant", 500, { remaining_credits: 500, note: "free credit", ref: "free:" + ws }, Date.now() - (seed === "fresh" ? 0 : 20 * DAY));
  if (seed === "kecon") {
    for (let d = 19; d >= 1; d--) txRow(ws, w, "usage", -Math.round(60 + ((d * 37) % 90)), { note: `usage ${d}d` }, Date.now() - d * DAY);
    grant.remaining_credits = 62;
    txRow(ws, w, "topup", 2000, { ref: "ord_k1", note: "pack 20 · polar" }, Date.now() - 15 * DAY);
    txRow(ws, w, "topup", 1000, { ref: "ord_k2", note: "auto top-up · polar" }, Date.now() - 4 * DAY);
    w.lifetime_topup = 3000;
    w.last_fill = 1000;
    w.balance = 1437;
    w.tx[0].balance_after = 1437;
    w.auto = { enabled: true, threshold: 500, amount: 2000 };
    w.customer = true;
    w.invoices = [
      { id: "inv_k2", workspace_id: ws, provider: "polar", provider_ref: "ord_k2", number: "BOXMES-0002", description: "Boxmes credit $10 (auto top-up)", amount_cents: 1000, currency: "usd", status: "paid", url: "https://sandbox.polar.sh/invoice/ord_k2.pdf", created_at: ago(4 * DAY) },
      { id: "inv_k1", workspace_id: ws, provider: "polar", provider_ref: "ord_k1", number: "BOXMES-0001", description: "Boxmes credit pack $20", amount_cents: 2000, currency: "usd", status: "paid", url: "https://sandbox.polar.sh/invoice/ord_k1.pdf", created_at: ago(15 * DAY) },
    ];
  } else if (seed === "acme") {
    for (let d = 9; d >= 1; d--) txRow(ws, w, "usage", -Math.round(500 / 9) - (d === 1 ? 2 : 0), { note: `usage ${d}d` }, Date.now() - d * DAY);
    grant.remaining_credits = 0;
    w.balance = -4;
    w.tx[0].balance_after = -4;
    w.empty_since = Date.now() - 3 * HOUR;
  }
  return w;
}

function st(): S21 {
  const g = globalThis as G;
  if (!g.__boxmesMock21) g.__boxmesMock21 = { wallets: {}, seq: 0 };
  return g.__boxmesMock21;
}

export const billingOn = () => (process.env.BOXMES_MOCK_BILLING ?? "on") !== "off";

function wallet(ws: string): Wallet {
  const s = st();
  if (!s.wallets[ws]) s.wallets[ws] = newWallet(ws, ws === "ws_kecon" ? "kecon" : ws === "ws_acme" ? "acme" : "fresh");
  return s.wallets[ws];
}

/** v2.1: tổng nạp ≥ $10 → mở URL công khai + egress mở (đọc bởi lib/mock/v20.ts). */
export function tierUnlocked(ws: string): boolean {
  if (!billingOn() || ws === "ws_default") return false;
  return wallet(ws).lifetime_topup >= UNLOCK_USD * 100;
}

const lowThreshold = (w: Wallet) => w.low_threshold ?? Math.round(w.last_fill * 0.2);
const usd = (c: number) => Math.round(c) / 100;

function view(c: Ctx21, ws: string): BillingView {
  const info = c.workspaces().list.find((x) => x.id === ws);
  const plan = info?.plan ?? "free";
  const v: BillingView = {
    enabled: billingOn(), billable: false, provider_ready: false, workspace_id: ws, plan,
    balance_credits: 0, balance_usd: 0, free_credit_credits: 0, lifetime_topup_usd: 0, low_balance_threshold_credits: 0, low_balance: false, payment_required: false,
    burn_usd_per_day: 0, auto_topup: { enabled: false, threshold_usd: 0, amount_usd: 0, threshold_credits: 0, amount_credits: 0 },
    tier: { unlock_at_usd: UNLOCK_USD, topped_up_usd: 0, unlocked: false, public_url: c.publicUrl(ws), egress: c.publicUrl(ws) ? "open" : "restricted" },
    packs: PACKS, plans: PLAN_PRICES, prices: { vcpu_hour_usd: 0.006, gb_ram_hour_usd: 0.003, markup: 1.15 },
  };
  if (!v.enabled) return v;
  v.provider = "fake";
  v.provider_ready = true;
  v.billable = plan !== "unlimited";
  if (!v.billable) return v;
  const w = wallet(ws);
  v.balance_credits = w.balance;
  v.balance_usd = usd(w.balance);
  v.lifetime_topup_usd = usd(w.lifetime_topup);
  v.low_balance_threshold_credits = lowThreshold(w);
  v.low_balance = w.balance > 0 && w.balance < v.low_balance_threshold_credits;
  v.payment_required = w.balance <= 0;
  if (w.empty_since) {
    v.empty_since = new Date(w.empty_since).toISOString();
    v.service_grace_until = new Date(w.empty_since + GRACE_MS).toISOString();
  }
  v.metered_through = new Date(Math.floor(Date.now() / MIN) * MIN).toISOString();
  v.auto_topup = { enabled: w.auto.enabled, threshold_credits: w.auto.threshold, amount_credits: w.auto.amount, threshold_usd: usd(w.auto.threshold), amount_usd: usd(w.auto.amount), ...(w.auto.last_error ? { last_error: w.auto.last_error } : {}) };
  v.tier.topped_up_usd = v.lifetime_topup_usd;
  v.tier.unlocked = w.lifetime_topup >= UNLOCK_USD * 100;
  for (const g of w.tx) if (g.type === "grant") v.free_credit_credits += g.remaining_credits ?? 0;
  const day = -w.tx.filter((x) => x.type === "usage" && Date.parse(x.ts) >= Date.now() - DAY).reduce((a, x) => a + x.amount_credits, 0);
  v.burn_usd_per_day = Math.round((usd(day) || c.burnPerHourUsd() * 1.15 * 24) * 10000) / 10000;
  if (v.burn_usd_per_day > 0 && v.balance_usd > 0) v.runway_days = Math.round((v.balance_usd / v.burn_usd_per_day) * 10000) / 10000;
  return v;
}

/** Ghi credit (nạp / tặng / admin) + gỡ trạng thái hết tiền. */
function credit(ws: string, amount: number, type: CreditTx["type"], extra: Partial<CreditTx> = {}) {
  const w = wallet(ws);
  if (type === "grant") extra = { remaining_credits: amount, ...extra };
  const row = txRow(ws, w, type, amount, extra);
  if (type === "topup") w.lifetime_topup += amount;
  if (amount > 0 && (type === "topup" || type === "grant")) w.last_fill = amount;
  if (w.balance > 0) w.empty_since = null;
  else if (!w.empty_since) w.empty_since = Date.now();
  return row;
}

function paymentRequired(c: Ctx21, ws: string): Res {
  const w = wallet(ws);
  return {
    status: 402,
    body: {
      error: {
        code: "PAYMENT_REQUIRED", message: c.msg("v21_payment_required", { balance: `$${usd(w.balance).toFixed(2)}` }), hint: c.msg("v21_payment_required_hint"),
        docs_url: "https://boxmes.dev/docs/errors#payment_required",
        details: { balance_credits: w.balance, balance_usd: usd(w.balance), billing_url: "/settings/billing", packs: PACKS },
        next: ["GET /v1/billing", "POST /v1/billing/checkout"],
      },
    },
  };
}

/** Cổng chặn trước handler box: 402 khi ví rỗng (tạo / fork / clone / restore / wake), 403 khi `public` bị khoá. */
function gate(c: Ctx21, ws: string, M: string, segs: string[], body: Record<string, unknown>): Res | null {
  if (M !== "POST" || segs[0] !== "boxes" || segs[1] === "ensure" || segs[1] === "locations") return null;
  const creating = segs.length === 1 || ["fork", "clone", "restore", "wake"].includes(segs[2] ?? "");
  if (!creating) return null;
  const v = view(c, ws);
  if (v.enabled && v.billable && v.payment_required) return paymentRequired(c, ws);
  if (segs.length === 1 && body.public === true && !c.publicUrl(ws)) {
    const plan = v.plan;
    return {
      status: 403,
      body: { error: { code: "QUOTA_EXCEEDED", message: "workspace quota public_url exceeded (limit false)", hint: `Top up ${UNLOCK_USD} USD or upgrade the plan to get public URLs.`, details: { quota: "public_url", limit: false, plan, upgrade_url: "/settings/billing" }, next: ["GET /v1/billing", "POST /v1/billing/checkout"] } },
    };
  }
  return null;
}

/** SSE: mỗi nhịp (mô phỏng 1 phút) trừ ví workspace hiện tại theo box đang chạy → sự kiện billing.balance. */
export function meterTick(c: Pick<Ctx21, "workspaces" | "burnPerHourUsd">): { workspace_id: string; balance_credits: number; balance_usd: number } | null {
  if (!billingOn()) return null;
  const { current, list } = c.workspaces();
  const info = list.find((x) => x.id === current);
  if (!info || info.plan === "unlimited") return null;
  const w = wallet(current);
  const cost = Math.round(((c.burnPerHourUsd() * 1.15) / 60) * 100);
  if (cost > 0 && w.balance > 0) {
    const last = w.tx[0];
    if (last?.type === "usage" && Date.now() - Date.parse(last.ts) < HOUR) {
      last.amount_credits -= cost;
      w.balance -= cost;
      last.balance_after = w.balance;
    } else txRow(current, w, "usage", -cost, { note: "metered" });
    // credit tặng tiêu trước
    let left = cost;
    for (const g of [...w.tx].reverse()) {
      if (g.type !== "grant" || !g.remaining_credits || left <= 0) continue;
      const take = Math.min(left, g.remaining_credits);
      g.remaining_credits -= take;
      left -= take;
    }
    if (w.balance <= 0 && !w.empty_since) w.empty_since = Date.now();
  }
  return { workspace_id: current, balance_credits: w.balance, balance_usd: usd(w.balance) };
}

export function handleV21(c: Ctx21, M: string, segs: string[], q: URLSearchParams, body: Record<string, unknown>): Res | null {
  // Mô phỏng 429 cho dev/smoke: thêm ?_mock_rate_limit=1 vào bất kỳ request nào.
  if (q.get("_mock_rate_limit") === "1") {
    const group = M === "GET" ? "read" : "write";
    return { status: 429, headers: { "Retry-After": "7" }, body: { error: { code: "RATE_LIMITED", message: c.msg("v21_rate_limited", { limit: 600, group }), hint: c.msg("v21_rate_limited_hint"), retry_after_s: 7, details: { group, limit_per_minute: 600, workspace_id: c.workspaces().current }, next: ["wait retry_after_s, then retry"] } } };
  }
  const [r0, r1, r2, r3] = segs;
  const ws = (q.get("workspace") || c.workspaces().current) as string;

  const g = gate(c, ws, M, segs, body);
  if (g) return g;

  // ---- admin: danh sách workspace + tặng credit ----
  if (r0 === "admin" && r1 === "workspaces") {
    if (!r2 && M === "GET") {
      return c.list(c.workspaces().list.map((w) => ({ id: w.id, name: w.name, plan: w.plan, status: w.status, ...(w.suspended_reason ? { suspended_reason: w.suspended_reason } : {}), created_at: w.created_at, members: w.members, boxes: 0, spent_month_usd: 0 })));
    }
    if (r2 && r3 === "credits" && M === "POST") {
      if (!c.workspaces().list.some((w) => w.id === r2)) return c.err(404, "NOT_FOUND", "not_found", { what: `workspace ${r2}` });
      if (!billingOn()) return c.err(400, "INVALID", "v21_billing_off");
      const amt = Number(body.amount_usd);
      const reason = String(body.reason ?? "").trim();
      if (!Number.isFinite(amt) || amt === 0) return c.err(400, "INVALID", "v20_invalid", { what: "amount_usd" });
      if (!reason) return c.err(400, "INVALID", "v20_invalid", { what: "reason" });
      const type = (String(body.type ?? "") || (amt > 0 ? "grant" : "adjust")) as CreditTx["type"];
      if (!["grant", "adjust", "topup"].includes(type) || (type !== "adjust" && amt < 0)) return c.err(400, "INVALID", "v20_invalid", { what: "type" });
      const days = Number(body.expires_in_days ?? 0);
      const row = credit(r2, Math.round(amt * 100), type, { note: reason, actor: "user:usr_root", ...(type === "grant" && days > 0 ? { expires_at: new Date(Date.now() + days * DAY).toISOString() } : {}) });
      return c.ok(row, 201);
    }
    return null;
  }

  if (r0 !== "billing") return null;
  if (r1 === "webhooks") return billingOn() ? c.ok({ ok: true, status: "ignored" }) : c.err(404, "NOT_FOUND", "not_found", { what: "route" });

  const v = view(c, ws);
  if (!r1 && M === "GET") return c.ok(v);
  if (r1 === "transactions" && M === "GET") {
    if (!v.enabled || !v.billable) return c.list([]);
    const type = q.get("type");
    const limit = Math.min(1000, Math.max(1, Number(q.get("limit") || 100)));
    return c.list(wallet(ws).tx.filter((x) => !type || x.type === type).slice(0, limit));
  }
  if (r1 === "invoices" && M === "GET") return c.list(v.enabled && v.billable ? wallet(ws).invoices : []);

  // ghi: cần billing bật + workspace bị tính phí
  if (!v.enabled) return c.err(400, "INVALID", "v21_billing_off");
  if (!v.billable) return c.err(400, "INVALID", "v21_not_billable");
  const w = wallet(ws);

  if (r1 === "checkout" && M === "POST") {
    const pack = body.pack === undefined ? "" : String(body.pack);
    const plan = body.plan === undefined ? "" : String(body.plan);
    if ((pack && plan) || (!pack && !plan)) return c.err(400, "INVALID", "v20_invalid", { what: "pack | plan (exactly one)" });
    const id = `chk_${Math.random().toString(16).slice(2, 10)}`;
    if (pack) {
      const p = PACKS.find((x) => x.id === pack);
      if (!p) return c.err(400, "INVALID", "v20_invalid", { what: `pack ${pack}` });
      const order = `ord_${Math.random().toString(16).slice(2, 8)}`;
      credit(ws, p.credits, "topup", { ref: order, note: `pack ${p.id} · fake` });
      w.customer = true;
      w.invoices.unshift({ id: `inv_${order}`, workspace_id: ws, provider: "fake", provider_ref: order, number: `BOXMES-${String(w.invoices.length + 1).padStart(4, "0")}`, description: `Boxmes credit pack $${p.usd}`, amount_cents: p.usd * 100, currency: "usd", status: "paid", created_at: new Date().toISOString() });
      return c.ok({ provider: "fake", checkout_id: id, url: String(body.success_url ?? "/settings/billing?checkout=success"), status: "succeeded", kind: "pack", pack: p.id, credits: p.credits, amount_usd: p.usd, billing: view(c, ws) }, 201);
    }
    const pp = PLAN_PRICES.find((x) => x.plan === plan);
    if (!pp) return c.err(400, "INVALID", "v20_invalid", { what: `plan ${plan}` });
    c.setPlan(ws, plan);
    const order = `ord_${Math.random().toString(16).slice(2, 8)}`;
    credit(ws, pp.included_credits, "topup", { ref: order, note: `plan ${plan} · fake` });
    w.customer = true;
    w.invoices.unshift({ id: `inv_${order}`, workspace_id: ws, provider: "fake", provider_ref: order, number: `BOXMES-${String(w.invoices.length + 1).padStart(4, "0")}`, description: `Boxmes ${plan} — monthly`, amount_cents: pp.usd_month * 100, currency: "usd", status: "paid", created_at: new Date().toISOString() });
    return c.ok({ provider: "fake", checkout_id: id, url: String(body.success_url ?? "/settings/billing?checkout=success"), status: "succeeded", kind: "plan", plan, credits: pp.included_credits, amount_usd: pp.usd_month, billing: view(c, ws) }, 201);
  }
  if (r1 === "auto-topup" && M === "PUT") {
    const enabled = body.enabled === true;
    const th = Number(body.threshold_usd ?? 0);
    const am = Number(body.amount_usd ?? 0);
    if (enabled && (!(am >= 5) || am > 1000)) return c.err(400, "INVALID", "v20_invalid", { what: "amount_usd (5–1000)" });
    if (!(th >= 0)) return c.err(400, "INVALID", "v20_invalid", { what: "threshold_usd" });
    w.auto = { enabled, threshold: Math.round(th * 100), amount: Math.round(am * 100) };
    if (body.low_balance_usd !== undefined) {
      const lb = Number(body.low_balance_usd);
      if (!(lb >= 0)) return c.err(400, "INVALID", "v20_invalid", { what: "low_balance_usd" });
      w.low_threshold = lb > 0 ? Math.round(lb * 100) : null;
    }
    return c.ok(view(c, ws));
  }
  if (r1 === "portal" && M === "POST") {
    if (!w.customer) return c.err(404, "NOT_FOUND", "v21_no_customer");
    return c.ok({ url: String(body.return_url ?? "/settings/billing") + "?portal=mock", expires_at: new Date(Date.now() + HOUR).toISOString() });
  }
  return null;
}
