// MOCK MODE v2.2 webhook khách (M19) + nhật ký audit workspace (M20).
// Bám core/internal/manager/webhooks.go + docs/api-contract-v1.md "v2.2 customer webhooks, transactional email, workspace audit".
// Trạng thái giữ trong bộ nhớ (globalThis). Gửi thử: URL có "fail" → HTTP 500, có "timeout" → hết giờ, còn lại → 200.
import type { AuditActorKind, AuditEntry, BoxmesEvent, ErrorCode, WebhookAttempt, WebhookCreated, WebhookDelivery, WebhookEndpoint, WebhookEventType } from "../types";
import { mockQuota, mockWorkspaceInfo } from "./v20";

type Res = { status: number; body: unknown; contentType?: string; headers?: Record<string, string> };
export interface CtxHooks {
  ok: (b: unknown, status?: number) => Res;
  list: <T>(items: T[]) => Res;
  err: (status: number, code: ErrorCode, key: string, params?: Record<string, string | number>) => Res;
  /** Sự kiện của mock chính (bảng events) — nguồn của audit. */
  events: BoxmesEvent[];
}

export const MOCK_WEBHOOK_EVENT_TYPES: WebhookEventType[] = [
  { type: "box.created", group: "box", description: "A box was requested (placement starts)." },
  { type: "box.running", group: "box", description: "A box is running (first start, wake or restore)." },
  { type: "box.sleeping", group: "box", description: "A box went to sleep (idle, TTL, budget, billing, abuse or by request)." },
  { type: "box.terminated", group: "box", description: "A box was deleted; data.cost_usd is its total cost." },
  { type: "box.failed", group: "box", description: "A box failed to provision or crashed." },
  { type: "job.finished", group: "job", description: "A background job ended (data.status: done | failed | timeout | canceled)." },
  { type: "budget.threshold", group: "budget", description: "An agent or the workspace used 80% of a budget (an approval was opened)." },
  { type: "approval.created", group: "approval", description: "Something waits for a human decision (budget, service stop, billing grace…)." },
  { type: "billing.low_balance", group: "billing", description: "The credit balance fell below the alert threshold." },
  { type: "billing.payment_required", group: "billing", description: "The credit balance reached zero: boxes sleep and new boxes are refused." },
  { type: "billing.restored", group: "billing", description: "A top-up brought the balance back above zero." },
  { type: "billing.topup", group: "billing", description: "Credit was added (checkout, auto top-up or subscription renewal)." },
  { type: "billing.auto_topup_failed", group: "billing", description: "An automatic top-up could not be charged." },
  { type: "quota.exceeded", group: "quota", description: "A request was refused because a plan quota is used up (data.quota, limit, used)." },
  { type: "abuse.detected", group: "abuse", description: "The abuse detector flagged a box of the workspace (data.kind, auto_actions)." },
  { type: "workspace.suspended", group: "workspace", description: "The workspace was suspended by the operator (kill switch)." },
  { type: "workspace.unsuspended", group: "workspace", description: "The suspension was lifted." },
];
const GROUPS = Array.from(new Set(MOCK_WEBHOOK_EVENT_TYPES.map((e) => e.group)));
const validEvent = (e: string) => e === "*" || MOCK_WEBHOOK_EVENT_TYPES.some((x) => x.type === e) || (e.endsWith(".*") && GROUPS.includes(e.slice(0, -2)));

const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const now = () => new Date().toISOString();
const rnd = (n: number) => Array.from({ length: n }, () => "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 56)]).join("");

interface EP extends WebhookEndpoint { _secret: string }
interface Extra extends AuditEntry { workspace_id: string }
interface T { seq: number; endpoints: EP[]; deliveries: WebhookDelivery[]; audit: Extra[] }
type G = typeof globalThis & { __boxmesMockHooks?: T };

const preview = (secret: string) => `whsec_…${secret.slice(-4)}`;
const pub = (e: EP): WebhookEndpoint => {
  const { _secret, ...rest } = e;
  void _secret;
  return { ...rest, secret_preview: preview(_secret) };
};

function seedDelivery(id: string, ep: string, type: string, status: WebhookDelivery["status"], at: number, attempts: WebhookAttempt[], extra: Partial<WebhookDelivery> = {}): WebhookDelivery {
  const evt = `evt_${id.slice(4)}`;
  return {
    id, endpoint_id: ep, workspace_id: "ws_default", event_id: evt, event_type: type, status, attempts,
    payload: { id: evt, type, created_at: ago(at), workspace_id: "ws_default", data: type.startsWith("box.") ? { box: { id: "box_7f3a91", slug: "shopee-crawl-01", status: type.slice(4) } } : { status: "done", exit_code: 0 } },
    created_at: ago(at), updated_at: ago(Math.max(0, at - 1000)), ...extra,
  };
}

function st(): T {
  const g = globalThis as G;
  if (!g.__boxmesMockHooks) {
    const ok = (at: number, ms = 142): WebhookAttempt => ({ at: ago(at), status_code: 200, duration_ms: ms, response_body: "ok" });
    const e500 = (at: number): WebhookAttempt => ({ at: ago(at), status_code: 500, duration_ms: 311, response_body: "{\"error\":\"internal\"}" });
    const tmo = (at: number): WebhookAttempt => ({ at: ago(at), duration_ms: 10000, error: "timeout after 10s" });
    g.__boxmesMockHooks = {
      seq: 20,
      endpoints: [
        {
          id: "whk_m1", workspace_id: "ws_default", url: "https://hooks.example.com/boxmes", description: "Slack bridge (prod)", events: ["box.*", "billing.*"],
          enabled: true, _secret: "whsec_demoPrimarySecret7Kq2", secret_preview: "", consecutive_failures: 0, last_delivery_at: ago(8 * MIN), last_status: "succeeded", last_success_at: ago(8 * MIN),
          created_by: "user:anh@boxmes.local", created_at: ago(9 * DAY), updated_at: ago(2 * DAY),
        },
        {
          id: "whk_m2", workspace_id: "ws_default", url: "https://ci.kecon.vn/fail-hook", description: "CI (cũ)", events: ["job.finished"],
          enabled: false, disabled_reason: "auto_disabled", _secret: "whsec_demoCiSecret9xY4", secret_preview: "", consecutive_failures: 10, last_delivery_at: ago(5 * HOUR), last_status: "failed", last_success_at: ago(6 * DAY),
          created_by: "key:ci-bot", created_at: ago(20 * DAY), updated_at: ago(5 * HOUR),
        },
      ],
      deliveries: [
        seedDelivery("whd_m1", "whk_m1", "box.running", "succeeded", 8 * MIN, [ok(8 * MIN)]),
        seedDelivery("whd_m2", "whk_m1", "billing.topup", "succeeded", 3 * HOUR, [e500(3 * HOUR), ok(3 * HOUR - 30_000, 98)]),
        seedDelivery("whd_m3", "whk_m1", "box.sleeping", "retrying", 25 * MIN, [tmo(25 * MIN), e500(24 * MIN)], { next_attempt_at: new Date(Date.now() + 9 * MIN).toISOString() }),
        seedDelivery("whd_m4", "whk_m1", "webhook.test", "succeeded", 2 * DAY, [ok(2 * DAY)], { test: true }),
        seedDelivery("whd_m5", "whk_m2", "job.finished", "failed", 29 * HOUR, Array.from({ length: 10 }, (_, i) => e500(29 * HOUR - i * 2 * HOUR))),
      ],
      audit: [
        { id: "aud_m1", ts: ago(40 * MIN), actor: "user:anh@boxmes.local", actor_kind: "user", actor_label: "anh@boxmes.local", ip: "203.113.152.10", box_id: null, agent_id: null, type: "auth.login_failed", message: "Sign-in failed: wrong password", cost_usd: null, outcome: "failure", workspace_id: "ws_default" },
        { id: "aud_m2", ts: ago(2 * DAY), actor: "user:anh@boxmes.local", actor_kind: "user", actor_label: "anh@boxmes.local", ip: "203.113.152.10", box_id: null, agent_id: null, type: "webhook.secret_rotated", message: "Rotated secret of webhook whk_m1", cost_usd: null, outcome: "success", target: { kind: "webhook", id: "whk_m1" }, workspace_id: "ws_default" },
        { id: "aud_m3", ts: ago(5 * HOUR), actor: "system", actor_kind: "system", box_id: null, agent_id: null, type: "webhook.disabled", message: "Webhook whk_m2 disabled after 10 failed deliveries", cost_usd: null, outcome: "failure", target: { kind: "webhook", id: "whk_m2" }, workspace_id: "ws_default" },
        { id: "aud_m4", ts: ago(3 * DAY), actor: "user:anh@boxmes.local", actor_kind: "user", actor_label: "anh@boxmes.local", ip: "2402:800:6314::1", box_id: null, agent_id: null, type: "member.role_changed", message: "lan@kecon.vn → admin", cost_usd: null, outcome: "success", target: { kind: "member", id: "usr_lan" }, workspace_id: "ws_default" },
      ],
    };
  }
  return g.__boxmesMockHooks;
}

const userIp = (actor: string) => {
  let h = 0;
  for (const ch of actor) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `113.161.${(h >> 8) % 250}.${h % 250}`;
};
function toAudit(e: BoxmesEvent): AuditEntry {
  const a = e.actor || "";
  const kind: AuditActorKind = a.startsWith("user:") ? "user" : a.startsWith("key:") ? (a === "key:admin" ? "admin" : "key") : a.startsWith("agent:") ? "agent" : a === "system" || a === "" ? "system" : "other";
  const label = kind === "system" ? undefined : a.includes(":") ? a.slice(a.indexOf(":") + 1) : a;
  const target = e.box_id ? { kind: "box", id: e.box_id } : e.agent_id ? { kind: "agent", id: e.agent_id } : undefined;
  const failure = /fail|denied|error|refused|rejected/.test(e.type);
  return { ...e, workspace_id: "ws_default", actor_kind: kind, actor_label: label, ip: kind === "system" ? undefined : userIp(a), target, outcome: failure ? "failure" : "success" };
}

function pushAudit(t: T, ws: string, type: string, message: string, target?: { kind: string; id: string }, outcome: "success" | "failure" = "success") {
  t.seq += 1;
  t.audit.push({ id: `aud_${t.seq.toString(16)}${rnd(3)}`, ts: now(), actor: "user:anh@boxmes.local", actor_kind: "user", actor_label: "anh@boxmes.local", ip: "203.113.152.10", box_id: null, agent_id: null, type, message, cost_usd: null, outcome, target, workspace_id: ws });
}

function allAudit(c: CtxHooks, ws: string): AuditEntry[] {
  const t = st();
  const base = ws === "ws_default" ? c.events.map(toAudit) : [];
  return [...base, ...t.audit.filter((a) => a.workspace_id === ws)].sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts) || (a.id < b.id ? 1 : -1));
}

const dayStart = (v: string, end: boolean) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return Date.parse(`${v}T00:00:00Z`) + (end ? DAY - 1 : 0);
  return Date.parse(v);
};
function filterAudit(items: AuditEntry[], q: URLSearchParams) {
  const actor = q.get("actor"), ak = q.get("actor_kind"), type = q.get("type"), types = q.get("types"), box = q.get("box"), agent = q.get("agent"), ip = q.get("ip"), text = q.get("q"), from = q.get("from"), to = q.get("to");
  const fromT = from ? dayStart(from, false) : NaN, toT = to ? dayStart(to, true) : NaN;
  const typeList = types ? types.split(",").map((x) => x.trim()).filter(Boolean) : [];
  return items.filter((e) =>
    (!actor || e.actor.includes(actor) || (e.actor_label ?? "").includes(actor)) &&
    (!ak || e.actor_kind === ak) &&
    (!type || e.type.startsWith(type)) &&
    (!typeList.length || typeList.includes(e.type)) &&
    (!box || e.box_id === box) &&
    (!agent || e.agent_id === agent) &&
    (!ip || (e.ip ?? "").startsWith(ip)) &&
    (!text || e.message.toLowerCase().includes(text.toLowerCase())) &&
    (Number.isNaN(fromT) || Date.parse(e.ts) >= fromT) &&
    (Number.isNaN(toT) || Date.parse(e.ts) <= toT));
}

const csvCell = (v: unknown) => {
  const s = v === undefined || v === null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Gửi thử một lần (mock): kết quả theo URL. */
function attempt(url: string): WebhookAttempt {
  if (url.includes("timeout")) return { at: now(), duration_ms: 10000, error: "timeout after 10s" };
  if (url.includes("fail")) return { at: now(), status_code: 500, duration_ms: 287, response_body: "{\"error\":\"internal\"}" };
  return { at: now(), status_code: 200, duration_ms: 120 + Math.floor(Math.random() * 80), response_body: "ok" };
}

function checkUrl(c: CtxHooks, raw: unknown): Res | string {
  const u = String(raw ?? "").trim();
  let p: URL;
  try { p = new URL(u); } catch { return c.err(400, "INVALID", "v22_wh_url"); }
  if (p.protocol !== "https:" || p.username || p.password) return c.err(400, "INVALID", "v22_wh_url");
  const h = p.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".internal") || h.endsWith(".local") || /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|0\.)/.test(h) || h === "[::1]") {
    return c.err(400, "INVALID", "v22_wh_private", { host: h });
  }
  return u;
}
function checkEvents(c: CtxHooks, raw: unknown): Res | string[] {
  const evs = Array.isArray(raw) ? Array.from(new Set(raw.map((x) => String(x).trim()).filter(Boolean))) : [];
  if (!evs.length) return c.err(400, "INVALID", "v22_wh_events");
  const bad = evs.find((e) => !validEvent(e));
  if (bad) return c.err(400, "INVALID", "v22_wh_event_unknown", { event: bad });
  return evs;
}

export function handleHooks(c: CtxHooks, M: string, segs: string[], q: URLSearchParams, body: Record<string, unknown>): Res | null {
  const [r0, r1, r2, r3] = segs;
  const ws = mockWorkspaceInfo().current;
  // ---- audit workspace (M20) ----
  if (r0 === "workspaces" && r1 === "current" && r2 === "audit" && M === "GET") {
    const t = st();
    let items = filterAudit(allAudit(c, ws), q);
    if (r3 === "export") {
      const format = q.get("format") === "json" ? "json" : "csv";
      items = items.slice(0, 50_000).reverse();
      pushAudit(t, ws, "audit.exported", `Exported ${items.length} audit rows (${format})`);
      const day = new Date().toISOString().slice(0, 10);
      if (format === "json") {
        return { status: 200, body: items.map((e) => JSON.stringify(e)).join("\n") + (items.length ? "\n" : ""), contentType: "application/x-ndjson; charset=utf-8", headers: { "Content-Disposition": `attachment; filename="boxmes-audit-${day}.ndjson"` } };
      }
      const head = "ts,id,actor_kind,actor,actor_label,ip,type,target_kind,target_id,outcome,box_id,agent_id,message";
      const rows = items.map((e) => [e.ts, e.id, e.actor_kind, e.actor, e.actor_label, e.ip, e.type, e.target?.kind, e.target?.id, e.outcome, e.box_id, e.agent_id, e.message].map(csvCell).join(","));
      return { status: 200, body: [head, ...rows].join("\n") + "\n", contentType: "text/csv; charset=utf-8", headers: { "Content-Disposition": `attachment; filename="boxmes-audit-${day}.csv"` } };
    }
    if (r3) return null;
    const before = q.get("before");
    if (before) {
      const i = items.findIndex((e) => e.id === before);
      items = i >= 0 ? items.slice(i + 1) : [];
    }
    const limit = Math.min(1000, Math.max(1, Number(q.get("limit")) || 200));
    const page = items.slice(0, limit);
    return c.ok({ items: page, next_cursor: items.length > limit ? page[page.length - 1].id : null });
  }

  if (r0 !== "webhooks") return null;
  const t = st();
  if (r1 === "event-types" && M === "GET") return c.list(MOCK_WEBHOOK_EVENT_TYPES);

  // ---- delivery theo id ----
  if (r1 === "deliveries" && r2) {
    const d = t.deliveries.find((x) => x.id === r2 && x.workspace_id === ws);
    if (!d) return c.err(404, "NOT_FOUND", "v22_wh_delivery_not_found", { id: r2 });
    if (!r3 && M === "GET") return c.ok(d);
    if (r3 === "redeliver" && M === "POST") {
      const ep = t.endpoints.find((e) => e.id === d.endpoint_id);
      if (!ep) return c.err(404, "NOT_FOUND", "v22_wh_not_found", { id: d.endpoint_id });
      const a = attempt(ep.url);
      t.seq += 1;
      const nd: WebhookDelivery = { ...d, id: `whd_${t.seq.toString(16)}${rnd(4)}`, status: a.status_code === 200 ? "succeeded" : "failed", attempts: [a], next_attempt_at: undefined, redelivery_of: d.id, created_at: now(), updated_at: now() };
      t.deliveries.unshift(nd);
      Object.assign(ep, { last_delivery_at: now(), last_status: nd.status, ...(nd.status === "succeeded" ? { last_success_at: now() } : {}) });
      pushAudit(t, ws, "webhook.redelivered", `Redelivered ${d.event_type} (${d.event_id}) to ${ep.url}`, { kind: "webhook", id: ep.id });
      return c.ok(nd);
    }
    return null;
  }

  // ---- danh sách / tạo ----
  if (!r1) {
    if (M === "GET") return c.list(t.endpoints.filter((e) => e.workspace_id === ws).map(pub));
    if (M === "POST") {
      const max = mockQuota(ws).max_webhooks ?? 0;
      const used = t.endpoints.filter((e) => e.workspace_id === ws).length;
      if (max > 0 && used >= max) return c.err(403, "QUOTA_EXCEEDED", "v22_wh_quota", { limit: max, used });
      const url = checkUrl(c, body.url);
      if (typeof url !== "string") return url;
      const events = checkEvents(c, body.events);
      if (!Array.isArray(events)) return events;
      t.seq += 1;
      const secret = `whsec_${rnd(32)}`;
      const enabled = body.enabled !== false;
      const ep: EP = {
        id: `whk_${t.seq.toString(16)}${rnd(4)}`, workspace_id: ws, url, description: String(body.description ?? "").trim().slice(0, 200) || undefined, events, enabled,
        disabled_reason: enabled ? undefined : "paused", _secret: secret, secret_preview: "", consecutive_failures: 0, created_by: "user:anh@boxmes.local", created_at: now(), updated_at: now(),
      };
      t.endpoints.push(ep);
      pushAudit(t, ws, "webhook.created", `Created webhook ${ep.id} → ${url}`, { kind: "webhook", id: ep.id });
      return c.ok({ ...pub(ep), secret } satisfies WebhookCreated, 201);
    }
    return null;
  }

  const ep = t.endpoints.find((e) => e.id === r1 && e.workspace_id === ws);
  if (!ep) return c.err(404, "NOT_FOUND", "v22_wh_not_found", { id: r1 });
  if (!r2) {
    if (M === "GET") return c.ok(pub(ep));
    if (M === "DELETE") {
      t.endpoints = t.endpoints.filter((e) => e !== ep);
      for (const d of t.deliveries) if (d.endpoint_id === ep.id && (d.status === "pending" || d.status === "retrying")) Object.assign(d, { status: "failed", next_attempt_at: undefined, updated_at: now() });
      pushAudit(t, ws, "webhook.deleted", `Deleted webhook ${ep.id}`, { kind: "webhook", id: ep.id });
      return { status: 204, body: null };
    }
    if (M === "PATCH") {
      const patch: Partial<EP> = {};
      if (body.url !== undefined) {
        const url = checkUrl(c, body.url);
        if (typeof url !== "string") return url;
        patch.url = url;
      }
      if (body.events !== undefined) {
        const events = checkEvents(c, body.events);
        if (!Array.isArray(events)) return events;
        patch.events = events;
      }
      if (body.description !== undefined) patch.description = String(body.description ?? "").trim().slice(0, 200) || undefined;
      if (body.enabled !== undefined) {
        patch.enabled = !!body.enabled;
        if (patch.enabled) Object.assign(patch, { disabled_reason: undefined, consecutive_failures: 0 });
        else patch.disabled_reason = "paused";
      }
      Object.assign(ep, patch, { updated_at: now() });
      pushAudit(t, ws, "webhook.updated", `Updated webhook ${ep.id} (${Object.keys(patch).filter((k) => k !== "disabled_reason" && k !== "consecutive_failures").join(", ")})`, { kind: "webhook", id: ep.id });
      return c.ok(pub(ep));
    }
    return null;
  }
  if (r2 === "rotate-secret" && M === "POST") {
    const secret = `whsec_${rnd(32)}`;
    Object.assign(ep, { _secret: secret, previous_secret_expires_at: new Date(Date.now() + DAY).toISOString(), updated_at: now() });
    pushAudit(t, ws, "webhook.secret_rotated", `Rotated secret of webhook ${ep.id}`, { kind: "webhook", id: ep.id });
    return c.ok({ ...pub(ep), secret } satisfies WebhookCreated);
  }
  if (r2 === "test" && M === "POST") {
    const type = String(body.event ?? "").trim() || "webhook.test";
    if (type !== "webhook.test" && !MOCK_WEBHOOK_EVENT_TYPES.some((x) => x.type === type)) return c.err(400, "INVALID", "v22_wh_event_unknown", { event: type });
    const a = attempt(ep.url);
    t.seq += 1;
    const id = `whd_${t.seq.toString(16)}${rnd(4)}`;
    const evt = `evt_${rnd(12)}`;
    const d: WebhookDelivery = {
      id, endpoint_id: ep.id, workspace_id: ws, event_id: evt, event_type: type, status: a.status_code === 200 ? "succeeded" : "failed", attempts: [a], test: true,
      payload: { id: evt, type, created_at: now(), workspace_id: ws, data: { test: true, message: "Boxmes test event" } }, created_at: now(), updated_at: now(),
    };
    t.deliveries.unshift(d);
    Object.assign(ep, { last_delivery_at: now(), last_status: d.status, ...(d.status === "succeeded" ? { last_success_at: now() } : {}) });
    return c.ok(d);
  }
  if (r2 === "deliveries" && M === "GET") {
    const status = q.get("status"), event = q.get("event");
    const limit = Math.min(1000, Math.max(1, Number(q.get("limit")) || 100));
    const items = t.deliveries.filter((d) => d.endpoint_id === ep.id && (!status || d.status === status) && (!event || d.event_type === event))
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, limit);
    return c.list(items);
  }
  return null;
}
