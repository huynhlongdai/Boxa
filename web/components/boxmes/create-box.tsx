"use client";
import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { Calculator, Globe, Lock, Sparkles } from "lucide-react";
import { paths } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useFmt } from "@/lib/format";
import type { BillingView, Quote, WorkspaceUsage } from "@/lib/types";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Mono } from "./status";

/** Kết quả POST /quote: giá + lý do đặt chỗ + phương án khác. */
export function QuoteView({ quote, stale }: { quote: Quote; stale?: boolean }) {
  const t = useTranslations("createBox");
  const { usd, num } = useFmt();
  const billing = (b?: string) => (b === "burst" ? t("billingBurst") : b === "pool" ? t("billingPool") : null);
  return (
    <div className={cn("flex flex-col gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3.5 text-[13px]", stale && "opacity-60")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-medium text-primary"><Calculator className="size-4" /> {t("quoteTitle")}</p>
        {billing(quote.billing) && <Badge variant={quote.billing === "pool" ? "green" : "yellow"}>{billing(quote.billing)}</Badge>}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{t("placement")}</p>
          <Mono className="break-all">{quote.provider}/{quote.region}{quote.sku ? ` · ${quote.sku}` : ""}</Mono>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">{t("perHour")}</p>
          <Mono>{usd(quote.cost_per_hour)}</Mono>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">{t("expectedTotal")}</p>
          <Mono>{usd(quote.expected_total_usd)}</Mono>
          {quote.expected_hours ? <span className="ml-1 text-xs text-muted-foreground">{t("expectedHours", { hours: num(quote.expected_hours, 1) })}</span> : null}
        </div>
      </div>
      <div>
        <p className="flex items-center gap-1 text-xs text-muted-foreground"><Sparkles className="size-3" /> {t("why")}</p>
        <p className="mt-0.5">{quote.placement_reason || "—"}</p>
      </div>
      <div>
        <p className="mb-1 text-xs text-muted-foreground">{t("alternatives")}</p>
        {quote.alternatives?.length ? (
          <ul className="flex flex-col divide-y divide-border/60 rounded-md border border-border bg-background">
            {quote.alternatives.map((a, i) => (
              <li key={`${a.provider}-${a.region}-${a.sku ?? i}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-2.5 py-1.5">
                <Mono className="min-w-0 break-all">{a.provider}/{a.region}{a.sku ? ` · ${a.sku}` : ""}</Mono>
                <Mono className="text-muted-foreground">{usd(a.cost_per_hour)}</Mono>
                {a.expected_total_usd !== undefined && <Mono className="text-muted-foreground">Σ {usd(a.expected_total_usd)}</Mono>}
                {(a.placement_reason || a.reason) && <span className="w-full text-xs text-muted-foreground">{a.placement_reason || a.reason}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">{t("noAlternatives")}</p>
        )}
      </div>
      {stale && <p className="text-xs text-st-warning">{t("quoteStale")}</p>}
    </div>
  );
}

/**
 * v2.1: "URL công khai" (POST /boxes `public: true` — cổng mở công khai, không token URL).
 * Khoá khi hạn mức hiệu lực không có `public_url`; lý do: chưa nạp đủ bậc ($10) khi thanh toán bật, hoặc gói không có.
 */
export function PublicUrlToggle({ checked, onChange, enabled }: { checked: boolean; onChange: (v: boolean) => void; enabled: boolean }) {
  const t = useTranslations("createBox");
  const { usd } = useFmt();
  const { data: u } = useApi<WorkspaceUsage>(enabled ? paths.workspaceUsage : null);
  const { data: b } = useApi<BillingView>(enabled ? paths.billing : null);
  const allowed = !!u?.quota.public_url;
  const tierLocked = !!b?.enabled && b.billable && !b.tier.unlocked;
  const reason = !u ? null : allowed ? null : tierLocked
    ? t("publicLockedTier", { need: usd(Math.max(0, b!.tier.unlock_at_usd - b!.tier.topped_up_usd), 2), at: usd(b!.tier.unlock_at_usd, 0) })
    : t("publicLockedPlan");
  React.useEffect(() => {
    if (u && !allowed && checked) onChange(false);
  }, [u, allowed, checked, onChange]);
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-border px-3 py-2.5 text-[13px]" data-public-url={allowed ? "unlocked" : "locked"}>
      <label className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-1.5">{allowed ? <Globe className="size-3.5 shrink-0" /> : <Lock className="size-3.5 shrink-0 text-muted-foreground" />} {t("publicUrl")}</span>
        <Switch checked={checked && allowed} disabled={!allowed} onCheckedChange={onChange} aria-label={t("publicUrl")} />
      </label>
      <span className="text-xs text-muted-foreground">{reason ?? t("publicUrlHint")}</span>
      {reason && (
        <Link href={tierLocked ? "/settings/billing" : "/settings?tab=plan"} className="self-start text-xs text-primary hover:underline">
          {tierLocked ? t("publicTopUp") : t("publicSeePlan")}
        </Link>
      )}
    </div>
  );
}

// v2.4: hộp thoại Tạo box (luồng từng bước) nằm ở ./create-flow.
