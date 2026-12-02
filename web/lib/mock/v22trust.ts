// MOCK MODE v2.2 an toàn & chống lạm dụng (M18): form báo cáo lạm dụng công khai, hàng chờ báo cáo,
// xử lý báo cáo, kill switch (khoá / gỡ khoá workspace). Bám core/internal/manager/trust.go + docs/api-contract-v1.md
// "v2.2 trust & safety".
import type { AbuseKind, AbuseReport, ErrorCode } from "../types";
import { mockSetSuspended, mockWorkspaceInfo } from "./v20";

type Res = { status: number; body: unknown; headers?: Record<string, string> };
export interface CtxTrust {
  ok: (b: unknown, status?: number) => Res;
  list: <T>(items: T[]) => Res;
  err: (status: number, code: ErrorCode, key: string, params?: Record<string, string | number>) => Res;
}

const KINDS: AbuseKind[] = ["mining", "port_scan", "smtp", "phishing", "malware", "other"];
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const MIN = 60_000;
type G = typeof globalThis & { __boxmesMockTrust?: { reports: AbuseReport[]; seq: number } };

function st() {
  const g = globalThis as G;
  if (!g.__boxmesMockTrust) {
    g.__boxmesMockTrust = {
      seq: 3,
      reports: [
        {
          id: "abr_m1", workspace_id: "ws_acme", box_id: "box_m1", box_slug: "acme-miner", kind: "mining", source: "detector", status: "open",
          summary: "box acme-miner held 99% CPU (1.0 vCPU) for 31m0s", created_at: ago(12 * MIN),
          evidence: { cpu_avg_pct: 99.1, cpu_min_pct: 96.4, vcpu: 1, samples: 186, window_s: 1860, threshold_pct: 90 }, auto_actions: ["box_slept"],
        },
        {
          id: "abr_p1", workspace_id: "ws_kecon", box_id: "box_p1", box_slug: "landing", kind: "phishing", source: "public", status: "open",
          summary: "phishing report for https://landing-7f3a.boxs.tech/login", url: "https://landing-7f3a.boxs.tech/login",
          detail: "Trang giả mạo đăng nhập ngân hàng", reporter_email: "security@example.org", reporter_ip_hash: "sha256:3b1f0c9a7d21", created_at: ago(95 * MIN),
        },
        {
          id: "abr_o1", workspace_id: "ws_acme", kind: "smtp", source: "public", status: "dismissed", summary: "smtp report", detail: "spam?",
          created_at: ago(3 * 24 * 60 * MIN), resolved_at: ago(2 * 24 * 60 * MIN), resolved_by: "key:admin", resolution: "dismiss", note: "không đủ bằng chứng",
        },
      ],
    };
  }
  return g.__boxmesMockTrust;
}

export function handleTrust(c: CtxTrust, M: string, segs: string[], q: URLSearchParams, body: Record<string, unknown>): Res | null {
  const [r0, r1, r2, r3] = segs;
  const s = st();
  // ---- form công khai ----
  if (r0 === "abuse" && r1 === "reports" && !r2 && M === "POST") {
    const kind = String(body.kind ?? "other") as AbuseKind;
    if (!KINDS.includes(kind)) return c.err(400, "INVALID", "v22_abuse_kind", { kinds: KINDS.join(", ") });
    if (!String(body.detail ?? "").trim() && !String(body.url ?? "").trim()) return c.err(400, "INVALID", "v22_abuse_detail");
    const r: AbuseReport = { id: `abr_${(++s.seq).toString(16)}`, kind, source: "public", status: "open", summary: `${kind} report` + (body.url ? ` for ${body.url}` : ""),
      detail: String(body.detail ?? ""), url: body.url ? String(body.url) : undefined, reporter_email: body.email ? String(body.email) : undefined, created_at: new Date().toISOString() };
    s.reports.unshift(r);
    return c.ok({ id: r.id, status: "received" }, 202);
  }
  if (r0 !== "admin") return null;
  // ---- kill switch ----
  if (r1 === "workspaces" && r2 && (r3 === "suspend" || r3 === "unsuspend") && M === "POST") {
    if (!mockWorkspaceInfo().list.some((w) => w.id === r2)) return c.err(404, "NOT_FOUND", "v22_ws_not_found", { id: r2 });
    if (r3 === "unsuspend") return c.ok(mockSetSuspended(r2, null));
    const reason = String(body.reason ?? "").trim();
    if (!reason) return c.err(400, "INVALID", "v22_reason_required");
    if (r2 === "ws_default") return c.err(400, "INVALID", "v22_default_ws");
    const w = mockSetSuspended(r2, reason);
    if (body.report_id) {
      const r = s.reports.find((x) => x.id === body.report_id && x.status === "open");
      if (r) Object.assign(r, { status: "actioned", resolution: "suspend_workspace", resolved_at: new Date().toISOString(), resolved_by: "key:admin", note: reason });
    }
    return c.ok({ workspace: w, boxes_slept: body.keep_boxes ? [] : ["box_mock_slept"] });
  }
  // ---- hàng chờ báo cáo ----
  if (r1 === "abuse" && r2 === "reports") {
    if (!r3 && M === "GET") {
      const status = q.get("status"), ws = q.get("workspace_id");
      return c.list(s.reports.filter((r) => (!status || r.status === status) && (!ws || r.workspace_id === ws)));
    }
    const r = r3 ? s.reports.find((x) => x.id === r3) : undefined;
    if (r3 && !r) return c.err(404, "NOT_FOUND", "v22_report_not_found", { id: r3 });
    if (r && segs[4] === undefined && M === "GET") return c.ok(r);
    if (r && segs[4] === "resolve" && M === "POST") {
      if (r.status !== "open") return c.err(400, "INVALID", "v22_report_closed", { id: r.id, status: r.status });
      const action = String(body.action ?? "");
      if (!["dismiss", "noted", "sleep_box", "terminate_box", "suspend_workspace"].includes(action)) return c.err(400, "INVALID", "v22_bad_action");
      if ((action === "sleep_box" || action === "terminate_box") && !r.box_id) return c.err(400, "INVALID", "v22_no_box");
      if (action === "suspend_workspace") {
        if (!r.workspace_id) return c.err(400, "INVALID", "v22_no_ws");
        mockSetSuspended(r.workspace_id, `abuse report ${r.id}` + (body.note ? `: ${body.note}` : ""));
      }
      Object.assign(r, { status: action === "dismiss" ? "dismissed" : "actioned", resolution: action, resolved_at: new Date().toISOString(), resolved_by: "key:admin", note: body.note ? String(body.note) : undefined });
      return c.ok(r);
    }
  }
  return null;
}
