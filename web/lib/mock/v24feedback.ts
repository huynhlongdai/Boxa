// MOCK MODE v2.4 hộp thư góp ý trong app: POST /feedback (JSON + base64), admin list / chi tiết / ảnh / đổi trạng thái +
// ghi chú / export. Bám core/internal/manager/feedback.go + docs/api-contract-v1.md "v2.4 in-app feedback".
import type { ErrorCode, Feedback, FeedbackKind, FeedbackStatus } from "../types";
import { FEEDBACK_KINDS, FEEDBACK_STATUSES } from "../types";

type Res = { status: number; body: unknown; headers?: Record<string, string>; contentType?: string };
export interface CtxFeedback {
  ok: (b: unknown, status?: number) => Res;
  list: <T>(items: T[]) => Res;
  err: (status: number, code: ErrorCode, key: string, params?: Record<string, string | number>) => Res;
}

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const MIN = 60_000;
type Stored = Feedback & { _data: string[] };
type G = typeof globalThis & { __boxmesMockFeedback?: { items: Stored[]; seq: number } };

const SVG = (label: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#111827"/><rect x="40" y="40" width="300" height="120" fill="none" stroke="#ef4444" stroke-width="4"/><text x="320" y="200" fill="#9ca3af" font-family="sans-serif" font-size="22" text-anchor="middle">${label}</text></svg>`;

function st() {
  const g = globalThis as G;
  if (!g.__boxmesMockFeedback) {
    g.__boxmesMockFeedback = {
      seq: 2,
      items: [
        {
          id: "fb_m1", workspace_id: "ws_default", user_id: "usr_owner", user_email: "owner@boxmes.dev", kind: "bug", title: "Nút Sleep không đổi trạng thái",
          body: "Bấm Sleep trên box kecon-api, badge vẫn Running sau 30 giây.", status: "new", created_at: ago(8 * MIN), updated_at: ago(8 * MIN),
          images: [{ n: 1, mime: "image/svg+xml", size: 812 }], _data: [""],
          context: {
            url: "http://localhost:3000/boxes/box_7f3a91", route: "/boxes/box_7f3a91", viewport: "1440x900", dpr: 2, locale: "vi", user_agent: "Mozilla/5.0 (Macintosh) Chrome/131",
            workspace_id: "ws_default", console_errors: [{ t: ago(9 * MIN), msg: "TypeError: Cannot read properties of undefined (reading 'status')" }],
            failed_fetches: [{ t: ago(9 * MIN), method: "POST", url: "/api/boxmes/boxes/box_7f3a91/sleep", status: 502 }],
          },
        },
        {
          id: "fb_m2", workspace_id: "ws_default", user_id: "usr_owner", user_email: "owner@boxmes.dev", kind: "idea", title: "Thêm bộ lọc theo agent ở trang Chi phí",
          status: "done", note: "Đã có ở commit 3b28192", created_at: ago(2 * 24 * 60 * MIN), updated_at: ago(24 * 60 * MIN), images: [], _data: [],
          context: { route: "/costs", viewport: "1280x720", locale: "vi", console_errors: [], failed_fetches: [] },
        },
      ],
    };
  }
  return g.__boxmesMockFeedback;
}

const pub = (f: Stored, withData = false): Feedback => {
  const { _data, ...rest } = f;
  return { ...rest, images: f.images.map((im, i) => (withData ? { ...im, data: _data[i] || Buffer.from(SVG(f.title)).toString("base64") } : im)) };
};

export function handleFeedback(c: CtxFeedback, M: string, segs: string[], q: URLSearchParams, body: Record<string, unknown>): Res | null {
  const [r0, r1, r2, r3, r4] = segs;
  const s = st();
  if (r0 === "feedback" && !r1 && M === "POST") {
    const kind = String(body.kind || "bug") as FeedbackKind;
    if (!FEEDBACK_KINDS.includes(kind)) return c.err(400, "INVALID", "v24_fb_kind", { kinds: FEEDBACK_KINDS.join(", ") });
    const text = String(body.body ?? "").trim();
    const title = String(body.title ?? "").trim() || text.split("\n")[0].trim();
    if (!title) return c.err(400, "INVALID", "v24_fb_title");
    const imgs = Array.isArray(body.images) ? (body.images as { mime?: string; data?: string }[]) : [];
    if (imgs.length > 3) return c.err(400, "INVALID", "v24_fb_images", { max: 3 });
    const now = new Date().toISOString();
    const f: Stored = {
      id: `fb_${(++s.seq).toString(16).padStart(4, "0")}`, workspace_id: "ws_default", user_id: "usr_owner", user_email: "owner@boxmes.dev", kind, title: title.slice(0, 200),
      body: text, context: (body.context as Feedback["context"]) ?? undefined, status: "new", created_at: now, updated_at: now,
      images: imgs.map((im, i) => ({ n: i + 1, mime: im.mime || "image/webp", size: Math.floor((String(im.data ?? "").length * 3) / 4) })),
      _data: imgs.map((im) => String(im.data ?? "")),
    };
    s.items.unshift(f);
    return c.ok({ id: f.id, status: f.status, images: f.images.length }, 201);
  }
  if (r0 !== "admin" || r1 !== "feedback") return null;
  const status = q.get("status") ?? "";
  if (status && !FEEDBACK_STATUSES.includes(status as FeedbackStatus)) return c.err(400, "INVALID", "v24_fb_status", { statuses: FEEDBACK_STATUSES.join(", ") });
  const filtered = () => {
    const since = q.get("since") ? Date.parse(q.get("since")!) : 0;
    return s.items.filter((f) => (!status || f.status === status) && (!since || Date.parse(f.created_at) >= since));
  };
  if (!r2 && M === "GET") {
    const limit = Math.min(500, Number(q.get("limit")) || 50), offset = Math.max(0, Number(q.get("offset")) || 0);
    return c.list(filtered().slice(offset, offset + limit).map((f) => pub(f)));
  }
  if (r2 === "export" && !r3 && M === "GET") {
    const items = filtered().slice(0, 500).map((f) => pub(f, true));
    return c.ok({ exported_at: new Date().toISOString(), count: items.length, items });
  }
  const f = r2 ? s.items.find((x) => x.id === r2) : undefined;
  if (r2 && !f) return c.err(404, "NOT_FOUND", "v24_fb_not_found", { id: r2 });
  if (!f) return null;
  if (!r3 && M === "GET") return c.ok(pub(f));
  if (!r3 && M === "PATCH") {
    if (body.status === undefined && body.note === undefined) return c.err(400, "INVALID", "v24_fb_patch");
    if (body.status !== undefined && !FEEDBACK_STATUSES.includes(body.status as FeedbackStatus)) return c.err(400, "INVALID", "v24_fb_status", { statuses: FEEDBACK_STATUSES.join(", ") });
    if (body.status !== undefined) f.status = body.status as FeedbackStatus;
    if (body.note !== undefined) f.note = String(body.note).trim() || undefined;
    f.updated_at = new Date().toISOString();
    return c.ok(pub(f));
  }
  if (r3 === "images" && r4 && M === "GET") {
    const n = Number(r4);
    if (!f.images.some((im) => im.n === n)) return c.err(404, "NOT_FOUND", "v24_fb_not_found", { id: `${f.id}/images/${r4}` });
    // MOCK: proxy chỉ trả chuỗi → ảnh minh hoạ SVG (core thật trả đúng byte ảnh đã gửi)
    return { status: 200, body: SVG(`${f.title} #${n}`), contentType: "image/svg+xml" };
  }
  return null;
}
