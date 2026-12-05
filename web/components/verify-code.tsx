"use client";
// Xác minh email bằng mã 6 số (review1 2026-12-05): ô nhập mã + "Xác minh" + "Gửi lại" có đếm ngược.
// POST /v1/auth/verify-email/code {code} → {ok, email}; POST /v1/auth/verify-email/resend → 202 | 429 (retry_after_s) | 403 email_not_configured.
// Chỉ hiện khi core gửi được mail (GET /auth/config email_verification=true); không có mail thì không đòi xác minh.
import * as React from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2, MailCheck, RotateCw } from "lucide-react";
import { ApiError, http, paths } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { AuthConfig } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Core có gửi được mail không (→ có đòi xác minh không). undefined = đang hỏi. */
export function useEmailVerification(): { required: boolean | undefined; cooldown: number } {
  const { data } = useApi<AuthConfig>(paths.authConfig, { revalidateOnFocus: false, dedupingInterval: 60_000 });
  return { required: data ? Boolean(data.email_verification && data.email_configured) : undefined, cooldown: data?.resend_cooldown_s ?? 60 };
}

type Status = { kind: "idle" } | { kind: "busy" } | { kind: "sent" } | { kind: "ok" } | { kind: "error"; text: string };

function errText(e: unknown, fallback: string) {
  return e instanceof ApiError ? [e.message, e.hint].filter(Boolean).join(" — ") : fallback;
}

export function VerifyCodeForm({ email, cooldownS = 60, onVerified, compact, className }: {
  email?: string;
  cooldownS?: number;
  onVerified?: (email?: string) => void;
  compact?: boolean;
  className?: string;
}) {
  const t = useTranslations("workspace");
  const [code, setCode] = React.useState("");
  const [status, setStatus] = React.useState<Status>({ kind: "idle" });
  const [until, setUntil] = React.useState(0);
  const [now, setNow] = React.useState(() => Date.now());
  const id = React.useId();
  React.useEffect(() => {
    if (until <= now) return;
    const h = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(h);
  }, [until, now]);
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  const digits = code.replace(/\D/g, "");

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (digits.length !== 6) return;
    setStatus({ kind: "busy" });
    try {
      const r = await http.post<{ ok: boolean; email?: string }>("/auth/verify-email/code", { code: digits });
      setStatus({ kind: "ok" });
      onVerified?.(r.email);
    } catch (x) {
      setStatus({ kind: "error", text: errText(x, t("verifyFailed")) });
    }
  };
  const resend = async () => {
    setStatus({ kind: "busy" });
    try {
      await http.post("/auth/verify-email/resend");
      setUntil(Date.now() + cooldownS * 1000);
      setNow(Date.now());
      setStatus({ kind: "sent" });
    } catch (x) {
      if (x instanceof ApiError && x.status === 429) {
        x.notified = true;
        setUntil(Date.now() + Math.max(1, Math.ceil(x.retryAfter ?? cooldownS)) * 1000);
        setNow(Date.now());
        setStatus({ kind: "idle" });
        return;
      }
      setStatus({ kind: "error", text: errText(x, t("verifyFailed")) });
    }
  };

  if (status.kind === "ok") {
    return (
      <p role="status" className={cn("flex items-center gap-2 text-ui text-st-running", className)} data-verify-done>
        <CheckCircle2 className="size-4 shrink-0" aria-hidden /> {t("verifyDone")}
      </p>
    );
  }
  return (
    <form onSubmit={verify} className={cn("flex min-w-0 flex-wrap items-center gap-2", className)} aria-label={t("verifyCodeLabel")} data-verify-code-form>
      <label htmlFor={id} className={cn("text-ui", compact && "sr-only")}>{t("verifyCodeLabel")}</label>
      <Input
        id={id}
        name="code"
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/[^\d\s-]/g, "").slice(0, 9))}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9 -]*"
        placeholder="123456"
        aria-describedby={`${id}-status`}
        className="h-8 w-28 font-mono tracking-[0.2em]"
        data-verify-code
      />
      <Button type="submit" size="xs" disabled={digits.length !== 6 || status.kind === "busy"}>
        <MailCheck aria-hidden /> {status.kind === "busy" ? t("verifyChecking") : t("verifyCodeSubmit")}
      </Button>
      <Button type="button" size="xs" variant="ghost" disabled={left > 0 || status.kind === "busy"} onClick={resend} data-verify-resend>
        <RotateCw aria-hidden /> {left > 0 ? t("verifyResendIn", { s: left }) : t("verifyResend")}
      </Button>
      <span id={`${id}-status`} role="status" aria-live="polite" className={cn("min-w-0 basis-full text-xs", status.kind === "error" ? "text-st-error" : "text-muted-foreground")}>
        {status.kind === "error" ? status.text : status.kind === "sent" ? (email ? t("verifySentTo", { email }) : t("verifySent")) : t("verifyCodeHint")}
      </span>
    </form>
  );
}
