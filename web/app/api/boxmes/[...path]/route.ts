// Proxy: trình duyệt → /api/boxmes/<path> → Boxmes Core (<BOXMES_API>/<path>), gắn Bearer key từ cookie httpOnly.
// Tiền tố đặc biệt "_root/": /api/boxmes/_root/llms.txt → <gốc Core>/llms.txt (bỏ /v1) cho các endpoint discovery v1.1.
// Accept-Language: lấy theo cookie boxmes_locale (ngôn ngữ dashboard) để lỗi từ Core trả về đúng ngôn ngữ; không có cookie thì
// chuyển nguyên header của trình duyệt.
// Ở MOCK MODE, trả dữ liệu giả lập từ lib/mock theo đúng contract.
import { cookies } from "next/headers";
import { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { sessionKey, coreBase, isMock } from "@/lib/server/config";
import { localeCookie, normalizeLocale, resolveLocale } from "@/i18n/config";
import { handleMock } from "@/lib/mock/handler";
import { csrfCheck } from "@/lib/server/csrf";
import { mockAppLogStream, mockStream } from "@/lib/mock/stream";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ path: string[] }> };

/** v1.7: GET /boxes/{id}/app/logs?follow=1 là luồng SSE. */
function isAppLogFollow(segs: string[], q: URLSearchParams) {
  const f = q.get("follow");
  return segs[0] === "boxes" && segs[2] === "app" && segs[3] === "logs" && segs.length === 4 && (f === "1" || f === "true");
}

const json = (status: number, body: unknown, extra?: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...extra } });

/** Các endpoint không cần đăng nhập (contract v1.1: discovery + health; v2.0: cấu hình đăng ký, gói, xem lời mời, quên mật khẩu). */
function isPublic(segs: string[], method: string) {
  if (["health", "_root", "openapi.json", "tools", "agent-kinds", "profiles", "errors", "plans", "waitlist"].includes(segs[0])) return true;
  if (segs[0] === "workspace-invites" && segs.length === 2 && method === "GET") return true;
  const p = segs.join("/");
  if (p === "abuse/reports" && method === "POST") return true; // v2.2 (M18): form /abuse công khai
  return ["auth/config", "auth/verify-email", "auth/password/forgot", "auth/password/reset"].includes(p);
}

/**
 * v2.0: đăng nhập / đăng ký trả token phiên trong body — chỉ được đi qua route riêng /api/auth/login|signup
 * (route đó cất token vào cookie HttpOnly), không bao giờ qua proxy tới JS của trình duyệt.
 */
function isTokenIssuing(segs: string[]) {
  const p = segs.join("/");
  return p === "auth/login" || p === "auth/signup";
}

async function handle(req: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  const segs = path ?? [];
  const search = req.nextUrl.searchParams;
  const jar = await cookies();
  const key = sessionKey(jar);
  const mock = await isMock();
  const cookieLocale = normalizeLocale(localeCookie(jar));
  const browserLang = req.headers.get("accept-language");
  const locale = resolveLocale(cookieLocale, browserLang);
  const acceptLanguage = cookieLocale ? `${cookieLocale}, en;q=0.5` : browserLang || locale;

  // v2.0 chống CSRF (Origin/Referer khớp Host + double-submit khi có cookie phiên) — xem lib/server/csrf.ts.
  const csrf = csrfCheck(req);
  if (csrf || isTokenIssuing(segs)) {
    const te = await getTranslations({ locale, namespace: "apiErrors" });
    if (csrf) return json(403, { error: { code: "POLICY_DENIED", message: te(csrf === "origin" ? "csrfOrigin" : "csrfToken"), hint: te("csrfHint") } });
    return json(404, { error: { code: "NOT_FOUND", message: te("useAuthRoute"), hint: te("useAuthRouteHint") } });
  }

  if (mock) {
    if (segs[0] === "stream") {
      return new Response(mockStream(req.signal), {
        headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Boxmes-Mock": "1" },
      });
    }
    if (req.method === "GET" && isAppLogFollow(segs, search)) {
      const st = mockAppLogStream(segs[1], req.signal);
      if (st) {
        return new Response(st, {
          headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no", "X-Boxmes-Mock": "1" },
        });
      }
    }
    let body: Record<string, unknown> = {};
    if (!["GET", "HEAD"].includes(req.method)) {
      try {
        body = (await req.json()) as Record<string, unknown>;
      } catch {
        body = {};
      }
    }
    const apiBase = process.env.NEXT_PUBLIC_BOXMES_API || "http://localhost:8080/v1";
    const r = handleMock(req.method, segs, search, body, apiBase, locale);
    const extra = { "X-Boxmes-Mock": "1", "Content-Language": locale, Vary: "Accept-Language, Cookie", ...r.headers };
    if (r.status === 204) return new Response(null, { status: 204, headers: extra });
    if (typeof r.body === "string") {
      return new Response(r.body, { status: r.status, headers: { "Content-Type": r.contentType ?? "text/plain; charset=utf-8", ...extra } });
    }
    return json(r.status, r.body, extra);
  }

  const t = await getTranslations({ locale, namespace: "apiErrors" });
  if (!key && !isPublic(segs, req.method)) {
    return json(401, { error: { code: "UNAUTHORIZED", message: t("notLoggedIn"), hint: t("notLoggedInHint") } });
  }

  const root = segs[0] === "_root";
  const base = root ? coreBase().replace(/\/v1$/, "") : coreBase();
  const rest = root ? segs.slice(1) : segs;
  const target = `${base}/${rest.map(encodeURIComponent).join("/")}${search.toString() ? `?${search}` : ""}`;
  const headers = new Headers();
  for (const h of ["content-type", "accept", "idempotency-key", "last-event-id"]) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set("Accept-Language", acceptLanguage);
  if (key) headers.set("Authorization", `Bearer ${key}`);

  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body: ["GET", "HEAD"].includes(req.method) ? undefined : await req.arrayBuffer(),
      cache: "no-store",
      signal: req.signal,
      redirect: "manual",
    });
    const out = new Headers();
    for (const h of ["content-type", "content-disposition", "cache-control", "content-language", "retry-after"]) {
      const v = upstream.headers.get(h);
      if (v) out.set(h, v);
    }
    if (segs[0] === "stream" || isAppLogFollow(segs, search)) {
      out.set("Cache-Control", "no-cache, no-transform");
      out.set("X-Accel-Buffering", "no");
      out.set("Connection", "keep-alive");
    }
    return new Response(upstream.body, { status: upstream.status, headers: out });
  } catch (e) {
    return json(502, {
      error: { code: "PROVIDER_FAILED", message: t("coreUnreachable"), hint: `${t("coreUnreachableHint", { url: coreBase() })} ${(e as Error).message}` },
    });
  }
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
