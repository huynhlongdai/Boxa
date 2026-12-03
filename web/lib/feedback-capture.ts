"use client";
// v2.4 widget góp ý: bộ đệm vòng phía client — ~20 lỗi console gần nhất và ~20 request thất bại gần nhất
// (status ≥ 400 hoặc lỗi mạng), đính kèm vào báo cáo để agent dev tái hiện lỗi.
// Cài một lần khi module được nạp ở trình duyệt; không gửi đi đâu cho tới khi người dùng bấm Gửi.
// Không ghi body request/response; giá trị query nhạy cảm (token, key, secret…) bị che.

export interface ConsoleErr {
  t: string;
  msg: string;
}
export interface FailedFetch {
  t: string;
  method: string;
  url: string;
  status: number;
  error?: string;
}

const MAX = 20;
const errs: ConsoleErr[] = [];
const fails: FailedFetch[] = [];
const push = <T,>(buf: T[], v: T) => {
  buf.push(v);
  if (buf.length > MAX) buf.splice(0, buf.length - MAX);
};
const now = () => new Date().toISOString();
const clip = (s: string, n = 500) => (s.length > n ? `${s.slice(0, n)}…` : s);

const SENSITIVE = /token|key|secret|password|passwd|sig|auth|code|session/i;
/** Bỏ origin trùng trang, che giá trị query nhạy cảm. */
export function safeUrl(raw: string): string {
  try {
    const u = new URL(raw, window.location.href);
    for (const k of [...u.searchParams.keys()]) if (SENSITIVE.test(k)) u.searchParams.set(k, "***");
    const s = u.origin === window.location.origin ? u.pathname + u.search : u.toString();
    return clip(s, 300);
  } catch {
    return clip(String(raw), 300);
  }
}

function fmtArg(a: unknown): string {
  if (a instanceof Error) return `${a.name}: ${a.message}${a.stack ? `\n${a.stack.split("\n").slice(1, 4).join("\n")}` : ""}`;
  if (typeof a === "string") return a;
  try {
    return JSON.stringify(a);
  } catch {
    return String(a);
  }
}

type W = Window & { __boxmesFeedbackCapture?: boolean };

export function installFeedbackCapture() {
  if (typeof window === "undefined") return;
  const w = window as W;
  if (w.__boxmesFeedbackCapture) return;
  w.__boxmesFeedbackCapture = true;

  const origError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      push(errs, { t: now(), msg: clip(args.map(fmtArg).join(" "), 800) });
    } catch {
      /* bỏ qua */
    }
    origError(...args);
  };
  window.addEventListener("error", (e) => {
    push(errs, { t: now(), msg: clip(`${e.message || "error"}${e.filename ? ` @ ${safeUrl(e.filename)}:${e.lineno}:${e.colno}` : ""}`, 800) });
  });
  window.addEventListener("unhandledrejection", (e) => {
    push(errs, { t: now(), msg: clip(`unhandledrejection: ${fmtArg(e.reason)}`, 800) });
  });

  const origFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
    try {
      const res = await origFetch(input, init);
      if (res.status >= 400) push(fails, { t: now(), method, url: safeUrl(url), status: res.status });
      return res;
    } catch (err) {
      const name = (err as Error)?.name;
      if (name !== "AbortError") push(fails, { t: now(), method, url: safeUrl(url), status: 0, error: clip(fmtArg(err), 200) });
      throw err;
    }
  };
}

/** Ảnh chụp bộ đệm hiện tại (bản sao). */
export function feedbackBuffers() {
  return { console_errors: errs.slice(), failed_fetches: fails.slice() };
}

installFeedbackCapture();
