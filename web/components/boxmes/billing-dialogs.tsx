"use client";
// v2.1: phản hồi toàn cục cho lỗi từ API client (lib/api.ts phát sự kiện API_ERROR_EVENT):
//  - 402 PAYMENT_REQUIRED → hộp thoại "Hết credit": số dư, gói nạp nhanh (→ checkout), link Cài đặt › Thanh toán (spec UI v2 §18).
//  - 429 RATE_LIMITED → toast có thời gian thử lại (Retry-After / retry_after_s) và nhóm endpoint.
//  - v2.2: 403 EMAIL_UNVERIFIED → toast "xác thực email" với nút gửi lại email.
import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import { CreditCard, Wallet } from "lucide-react";
import { API_ERROR_EVENT, ApiError, http, isEmailUnverified, isPaymentRequired, isRateLimited, paths } from "@/lib/api";
import { useFmt } from "@/lib/format";
import { useSession } from "@/lib/session";
import { PERMS, type CreditPack } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCheckout } from "./billing";

const FALLBACK_PACKS: CreditPack[] = [5, 20, 50, 100, 500].map((usd) => ({ id: String(usd), usd, credits: usd * 100 }));

function PaymentRequiredDialog({ error, onClose }: { error: ApiError | null; onClose: () => void }) {
  const t = useTranslations("billing");
  const f = useFmt();
  const { can } = useSession();
  const { start, pending } = useCheckout();
  const d = (error?.details ?? {}) as { balance_usd?: number; packs?: CreditPack[] };
  const packs = Array.isArray(d.packs) && d.packs.length ? d.packs : FALLBACK_PACKS;
  const canWrite = can(PERMS.billingWrite);
  return (
    <Dialog open={!!error} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-payment-required-dialog>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Wallet className="size-5 text-st-error" /> {t("prTitle")}</DialogTitle>
          <DialogDescription>{t("prDesc")}</DialogDescription>
        </DialogHeader>
        <div className="flex items-baseline justify-between gap-3 rounded-md border border-st-error/30 bg-st-error/5 px-3 py-2.5">
          <span className="text-[13px] text-muted-foreground">{t("balance")}</span>
          <span className="font-mono text-xl text-st-error">{f.usd(d.balance_usd ?? 0, 2)}</span>
        </div>
        {error?.hint && <p className="text-[13px] text-muted-foreground">{error.hint}</p>}
        {canWrite ? (
          <div className="flex flex-col gap-2">
            <p className="text-[13px] font-medium">{t("prQuick")}</p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {packs.map((p) => (
                <Button key={p.id} variant="outline" size="sm" data-pack={p.id} disabled={!!pending} onClick={async () => { const r = await start({ pack: p.id }); if (r?.status === "succeeded") onClose(); }}>
                  {f.usd(p.usd, 0)}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-[13px] text-muted-foreground">{t("prAskOwner")}</p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t("prLater")}</Button>
          <Button asChild><Link href="/settings/billing" onClick={onClose}><CreditCard /> {t("prOpen")}</Link></Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Gắn một lần trong Providers: nghe lỗi 402 / 429 từ API client. */
export function BillingErrorListener() {
  const t = useTranslations("billing");
  const { mutate } = useSWRConfig();
  const [pr, setPr] = React.useState<ApiError | null>(null);
  React.useEffect(() => {
    const on = (ev: Event) => {
      const e = (ev as CustomEvent<ApiError>).detail;
      if (isPaymentRequired(e)) {
        setPr(e);
        mutate(paths.billing);
      } else if (isRateLimited(e)) {
        const s = Math.max(1, Math.ceil(e.retryAfter ?? 1));
        const group = typeof e.details?.group === "string" ? e.details.group : "";
        toast.warning(t("rateLimited", { s }), { id: "rate-limited", description: group ? t("rateLimitedGroup", { group, limit: String(e.details?.limit_per_minute ?? "?") }) : e.hint, duration: Math.min(15000, Math.max(4000, s * 1000)) });
      } else if (isEmailUnverified(e)) {
        const email = typeof e.details?.email === "string" ? e.details.email : "";
        toast.warning(t("emailUnverified"), {
          id: "email-unverified", duration: 12000,
          description: email ? t("emailUnverifiedDesc", { email }) : e.hint,
          action: { label: t("emailUnverifiedResend"), onClick: () => { http.post("/auth/verify-email/resend").then(() => toast.success(t("emailUnverifiedSent")), () => toast.error(t("emailUnverifiedFail"))); } },
        });
      }
    };
    window.addEventListener(API_ERROR_EVENT, on);
    return () => window.removeEventListener(API_ERROR_EVENT, on);
  }, [mutate, t]);
  return <PaymentRequiredDialog error={pr} onClose={() => setPr(null)} />;
}
