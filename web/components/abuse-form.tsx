"use client";
// v2.2 (M18, 2026-12-03): trang công khai /abuse — ai cũng báo cáo được một box lạm dụng, không cần đăng nhập.
// Core: POST /v1/abuse/reports {kind, url?, box_id?, email?, detail} → 202 {id, status: "received"} (không bao giờ nói có khớp box hay không).
// Giới hạn theo IP (429 RATE_LIMITED). Proxy cho phép route này không cần đăng nhập (app/api/boxmes isPublic, chỉ POST).
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Flag } from "lucide-react";
import { useTranslations } from "next-intl";
import { AuthCardHeader, FormError } from "@/components/auth-ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { ApiError, http } from "@/lib/api";

export const ABUSE_KINDS = ["phishing", "malware", "smtp", "port_scan", "mining", "other"] as const;
type Kind = (typeof ABUSE_KINDS)[number];

function describe(e: unknown, fallback: string) {
  if (e instanceof ApiError) return [e.message, e.hint].filter(Boolean).join(" — ");
  return fallback;
}

export function AbuseReportForm() {
  const t = useTranslations("abuse");
  const sp = useSearchParams();
  const [kind, setKind] = React.useState<Kind>(() => {
    const k = sp.get("kind") as Kind | null;
    return k && (ABUSE_KINDS as readonly string[]).includes(k) ? k : "phishing";
  });
  const [url, setUrl] = React.useState(sp.get("url") ?? "");
  const [email, setEmail] = React.useState("");
  const [detail, setDetail] = React.useState("");
  const [receipt, setReceipt] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const ready = detail.trim().length > 0 || url.trim().length > 0;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await http.post<{ id: string; status: string }>("/abuse/reports", {
        kind,
        url: url.trim() || undefined,
        email: email.trim() || undefined,
        detail: detail.trim(),
      });
      setReceipt(r?.id ?? "");
    } catch (x) {
      setErr(describe(x, t("failed")));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="w-full min-w-0 break-words p-6" data-abuse-form>
      <AuthCardHeader title={t("title")} subtitle={t("subtitle")} />
      {receipt !== null ? (
        <div className="flex flex-col gap-4" data-abuse-receipt>
          <p className="flex items-start gap-2 text-[13.5px]"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-st-running" />{t("received")}</p>
          {receipt && <p className="text-[12.5px] text-muted-foreground">{t("reference")} <span className="font-mono">{receipt}</span></p>}
          <Button variant="outline" onClick={() => { setReceipt(null); setDetail(""); setUrl(""); }}>{t("another")}</Button>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field label={t("kind")}>
            <Select value={kind} onChange={(e) => setKind(e.target.value as Kind)} data-testid="abuse-kind">
              {ABUSE_KINDS.map((k) => <option key={k} value={k}>{t(`kinds.${k}`)}</option>)}
            </Select>
          </Field>
          <Field label={t("url")} hint={t("urlHint")}>
            <Input type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" maxLength={1000} />
          </Field>
          <Field label={t("detail")} hint={t("detailHint")}>
            <Textarea value={detail} onChange={(e) => setDetail(e.target.value)} rows={5} maxLength={4000} data-testid="abuse-detail" />
          </Field>
          <Field label={t("email")} hint={t("emailHint")}>
            <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" maxLength={200} />
          </Field>
          {err && <FormError>{err}</FormError>}
          <Button type="submit" disabled={busy || !ready}><Flag className="size-4" />{busy ? t("sending") : t("send")}</Button>
          <p className="text-center text-[12.5px] text-muted-foreground">{t("privacy")} <Link href="/login" className="text-primary hover:underline">{t("toLogin")}</Link></p>
        </form>
      )}
    </Card>
  );
}
