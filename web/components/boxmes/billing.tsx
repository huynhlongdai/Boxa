"use client";
// v2.1 Cài đặt › Thanh toán (spec UI v2 §14, M15): số dư + runway, credit tặng / đã nạp, gói nạp 5–500 USD → checkout,
// nâng gói, tự nạp, lịch sử giao dịch, hoá đơn, cổng quản lý thanh toán. Đọc: quyền view; ghi: billing:write.
// Khi instance không bật thanh toán (GET /v1/billing → enabled=false) chỉ hiện trạng thái "đang tắt (tự host)".
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { AlertTriangle, CircleDollarSign, CreditCard, ExternalLink, FileText, Gift, Globe, History, Lock, Power, Repeat, Rocket, Save, ShieldCheck, Wallet } from "lucide-react";
import { api, paths } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { useFmt } from "@/lib/format";
import { useSession } from "@/lib/session";
import { CREDIT_TX_TYPES, PERMS, type BillingView, type CheckoutView, type CreditPack, type CreditTx, type Invoice, type List, type PlanPrice } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Empty, ErrorBox, LoadingRows } from "./page";
import { usePlanLabel } from "./workspace";

/** 1 credit = $0.01. */
export const creditsToUsd = (c: number) => Math.round(c) / 100;

/** GET /v1/billing của workspace hiện tại (null khi chưa có phiên / chưa có workspace). */
export function useBilling(opts?: { refreshInterval?: number }) {
  const { session, me } = useSession();
  return useApi<BillingView>(session && (me?.workspace || !me) ? paths.billing : null, opts);
}

/** Mức cảnh báo của số dư: đỏ khi hết tiền, vàng khi dưới ngưỡng. */
export function balanceTone(b: Pick<BillingView, "payment_required" | "low_balance">) {
  return b.payment_required ? "text-st-error" : b.low_balance ? "text-st-warning" : "text-foreground";
}

/** URL quay về sau checkout / cổng thanh toán (trang này). */
function returnUrls() {
  const base = typeof window === "undefined" ? "" : `${window.location.origin}/settings/billing`;
  return { success_url: `${base}?checkout=success`, return_url: base };
}

/**
 * Bắt đầu checkout gói nạp / gói tháng. Cổng thật (Polar) → chuyển trình duyệt tới `url`;
 * provider fake trả `status: "succeeded"` (credit đã vào) → chỉ báo thành công và tải lại số dư.
 */
export function useCheckout() {
  const t = useTranslations("billing");
  const { usd } = useFmt();
  const { run, pending } = useAction();
  const start = React.useCallback(
    async (sel: { pack: string } | { plan: string }) => {
      const r = await run(`checkout-${"pack" in sel ? sel.pack : sel.plan}`, () => api.checkout(sel, returnUrls()), {
        revalidate: [paths.billing, (k) => k.startsWith("/billing/"), paths.workspaceUsage, paths.workspaceCurrent],
      });
      if (!r) return null;
      if (r.status === "succeeded") toast.success(t("checkoutDone", { amount: usd(r.amount_usd, 2), credits: r.credits }));
      else if (r.url) {
        toast.message(t("checkoutRedirect"));
        window.location.assign(r.url);
      }
      return r as CheckoutView;
    },
    [run, t, usd],
  );
  return { start, pending };
}

function Stat({ label, value, sub, className }: { label: string; value: React.ReactNode; sub?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1 rounded-md border border-border p-3", className)}>
      <span className="text-[12.5px] text-muted-foreground">{label}</span>
      <span className="font-mono text-lg leading-tight">{value}</span>
      {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
    </div>
  );
}

/** Trạng thái "đang tắt": instance tự host không bật BOXMES_BILLING. */
function BillingDisabled() {
  const t = useTranslations("billing");
  return (
    <Card data-billing-disabled>
      <CardContent className="flex flex-col items-center gap-2 px-6 py-12 text-center">
        <Power className="size-7 text-muted-foreground" />
        <p className="text-sm font-medium">{t("disabledTitle")}</p>
        <p className="max-w-md text-[13px] text-muted-foreground">{t("disabledDesc")}</p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          <Button asChild size="sm" variant="outline"><Link href="/costs">{t("seeCosts")}</Link></Button>
          <Button asChild size="sm" variant="ghost"><Link href="/settings?tab=plan">{t("seePlanTab")}</Link></Button>
        </div>
      </CardContent>
    </Card>
  );
}

function NotBillable({ plan }: { plan: string }) {
  const t = useTranslations("billing");
  const planLabel = usePlanLabel();
  return (
    <Card data-billing-not-billable>
      <CardContent className="flex flex-col items-center gap-2 px-6 py-12 text-center">
        <ShieldCheck className="size-7 text-st-running" />
        <p className="text-sm font-medium">{t("notBillableTitle", { plan: planLabel(plan) })}</p>
        <p className="max-w-md text-[13px] text-muted-foreground">{t("notBillableDesc")}</p>
      </CardContent>
    </Card>
  );
}

function Banners({ b }: { b: BillingView }) {
  const t = useTranslations("billing");
  const f = useFmt();
  return (
    <>
      {!b.provider_ready && (
        <div className="flex items-start gap-2 rounded-lg border border-st-warning/30 bg-st-warning/5 p-3 text-[13px]" data-billing-provider-note>
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-st-warning" />
          <span className="min-w-0"><span className="font-medium text-st-warning">{t("providerNotReady")}</span>{b.provider_note && <span className="block break-words text-muted-foreground">{b.provider_note}</span>}</span>
        </div>
      )}
      {b.payment_required ? (
        <div className="flex items-start gap-2 rounded-lg border border-st-error/30 bg-st-error/5 p-3 text-[13px]" data-billing-empty>
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-st-error" />
          <span className="min-w-0">
            <span className="font-medium text-st-error">{t("emptyTitle")}</span>
            <span className="block text-muted-foreground">{t("emptyDesc")}</span>
            {b.service_grace_until && <span className="block text-muted-foreground">{t("graceUntil", { time: f.dateTime(b.service_grace_until), rel: f.relTime(b.service_grace_until) })}</span>}
          </span>
        </div>
      ) : b.low_balance ? (
        <div className="flex items-start gap-2 rounded-lg border border-st-warning/30 bg-st-warning/5 p-3 text-[13px]" data-billing-low>
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-st-warning" />
          <span className="min-w-0"><span className="font-medium text-st-warning">{t("lowTitle")}</span><span className="block text-muted-foreground">{t("lowDesc", { threshold: f.usd(creditsToUsd(b.low_balance_threshold_credits), 2) })}</span></span>
        </div>
      ) : null}
    </>
  );
}

function BalanceCard({ b }: { b: BillingView }) {
  const t = useTranslations("billing");
  const f = useFmt();
  const free = Math.max(0, Math.min(b.free_credit_credits, b.balance_credits));
  const paid = Math.max(0, b.balance_credits - free);
  const tier = b.tier;
  const tierPct = tier.unlock_at_usd > 0 ? Math.min(100, (tier.topped_up_usd / tier.unlock_at_usd) * 100) : 100;
  return (
    <Card data-billing-balance>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2"><Wallet className="size-4" /> {t("balance")}</CardTitle>
        <CardDescription>{t("balanceDesc")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
          <div>
            <p className={cn("font-mono text-4xl font-semibold tracking-tight", balanceTone(b))} data-balance-usd={b.balance_usd}>{f.usd(b.balance_usd, 2)}</p>
            <p className="mt-1 font-mono text-xs text-muted-foreground">{t("credits", { n: f.num(b.balance_credits, 0) })}</p>
          </div>
          <div className="pb-1 text-[13px]" data-runway>
            {b.runway_days !== undefined && b.runway_days !== null ? (
              <span className={cn("font-medium", b.runway_days < 3 ? "text-st-warning" : "text-foreground")}>{t("runway", { days: f.num(b.runway_days, b.runway_days < 10 ? 1 : 0) })}</span>
            ) : (
              <span className="text-muted-foreground">{b.payment_required ? t("runwayEmpty") : t("runwayIdle")}</span>
            )}
            <span className="block text-xs text-muted-foreground">{t("burn", { usd: f.usd(b.burn_usd_per_day) })}</span>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={t("freeCredit")} value={f.usd(creditsToUsd(free), 2)} sub={b.next_grant_expiry ? t("expires", { time: f.dateTime(b.next_grant_expiry) }) : t("freeCreditHint")} />
          <Stat label={t("paidCredit")} value={f.usd(creditsToUsd(paid), 2)} sub={t("paidCreditHint")} />
          <Stat label={t("lifetimeTopup")} value={f.usd(b.lifetime_topup_usd, 2)} />
          <Stat label={t("autoTopup")} value={b.auto_topup.enabled ? t("on") : t("off")} sub={b.auto_topup.enabled ? t("autoSummary", { amount: f.usd(b.auto_topup.amount_usd, 2), threshold: f.usd(b.auto_topup.threshold_usd, 2) }) : undefined} />
        </div>
        <div className="flex flex-col gap-1.5 rounded-md border border-border p-3" data-tier={tier.unlocked ? "unlocked" : "locked"}>
          <span className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
            <span className="flex items-center gap-1.5 font-medium"><Globe className="size-3.5" /> {t("tierTitle")}</span>
            {tier.unlocked || tier.public_url ? <Badge variant="green">{t("tierUnlocked")}</Badge> : <Badge variant="gray"><Lock className="size-3" /> {t("tierLocked")}</Badge>}
          </span>
          <span className="block h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
            <span className={cn("block h-full rounded-full", tier.unlocked ? "bg-st-running" : "bg-primary")} style={{ width: `${tierPct}%` }} />
          </span>
          <span className="text-xs text-muted-foreground">
            {tier.unlocked ? t("tierUnlockedDesc") : t("tierProgress", { done: f.usd(tier.topped_up_usd, 2), need: f.usd(tier.unlock_at_usd, 2) })}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

function PacksCard({ b, canWrite }: { b: BillingView; canWrite: boolean }) {
  const t = useTranslations("billing");
  const f = useFmt();
  const { start, pending } = useCheckout();
  const packs: CreditPack[] = b.packs ?? [];
  const disabled = !canWrite || !b.provider_ready || !!pending;
  return (
    <Card data-billing-packs>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><CircleDollarSign className="size-4" /> {t("topUp")}</CardTitle>
        <CardDescription>{t("topUpDesc")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {packs.map((p) => (
            <button
              key={p.id}
              type="button"
              data-pack={p.id}
              disabled={disabled}
              onClick={() => start({ pack: p.id })}
              className="flex flex-col items-start gap-0.5 rounded-md border border-border bg-background px-3 py-2.5 text-left transition-colors hover:border-primary/60 hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="font-mono text-lg font-semibold">{f.usd(p.usd, 0)}</span>
              <span className="font-mono text-[11.5px] text-muted-foreground">{t("credits", { n: f.num(p.credits, 0) })}</span>
              {pending === `checkout-${p.id}` && <span className="text-[11px] text-primary">{t("opening")}</span>}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t("topUpNote", { provider: b.provider ?? "—" })}</p>
        {!canWrite && <NeedWrite />}
      </CardContent>
    </Card>
  );
}

function PlansCard({ b, canWrite }: { b: BillingView; canWrite: boolean }) {
  const t = useTranslations("billing");
  const f = useFmt();
  const planLabel = usePlanLabel();
  const { start, pending } = useCheckout();
  const plans: PlanPrice[] = b.plans ?? [];
  if (!plans.length) return null;
  return (
    <Card data-billing-plans>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Rocket className="size-4" /> {t("plansTitle")}</CardTitle>
        <CardDescription>{t("plansDesc")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2">
        {plans.map((p) => {
          const current = p.plan === b.plan;
          return (
            <div key={p.plan} className={cn("flex flex-col gap-2 rounded-md border p-3", current ? "border-primary/50 bg-primary/5" : "border-border")} data-plan-offer={p.plan}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{planLabel(p.plan)}</span>
                {current && <Badge variant="blue">{t("currentPlan")}</Badge>}
              </div>
              <p className="font-mono text-xl">{t("perMonth", { usd: f.usd(p.usd_month, 0) })}</p>
              <p className="text-xs text-muted-foreground">{t("includedCredit", { usd: f.usd(p.included_credit_usd, 0) })}</p>
              {!current && (
                <Button size="sm" className="self-start" disabled={!canWrite || !b.provider_ready || !!pending} onClick={() => start({ plan: p.plan })}>
                  {pending === `checkout-${p.plan}` ? t("opening") : t("upgrade")}
                </Button>
              )}
            </div>
          );
        })}
        <p className="text-xs text-muted-foreground sm:col-span-2">
          {t("plansNote")} <Link href="/settings?tab=plan" className="text-primary hover:underline">{t("comparePlans")}</Link>
        </p>
      </CardContent>
    </Card>
  );
}

function NeedWrite() {
  const t = useTranslations("billing");
  return <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-billing-readonly><Lock className="size-3" /> {t("needWrite")}</p>;
}

function AutoTopupCard({ b, canWrite }: { b: BillingView; canWrite: boolean }) {
  const t = useTranslations("billing");
  const f = useFmt();
  const { run, pending } = useAction();
  const [enabled, setEnabled] = React.useState(b.auto_topup.enabled);
  const [threshold, setThreshold] = React.useState(String(b.auto_topup.enabled ? b.auto_topup.threshold_usd : 5));
  const [amount, setAmount] = React.useState(String(b.auto_topup.enabled ? b.auto_topup.amount_usd : 20));
  const [low, setLow] = React.useState("");
  const th = Number(threshold);
  const am = Number(amount);
  const invalid = enabled && (!(am >= 5 && am <= 1000) || !(th >= 0));
  const save = () =>
    run("autotopup", () => api.setAutoTopup({ enabled, threshold_usd: th || 0, amount_usd: am || 0, ...(low.trim() !== "" ? { low_balance_usd: Number(low) } : {}) }), {
      success: t("autoSaved"),
      revalidate: [paths.billing],
    });
  return (
    <Card data-billing-autotopup>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Repeat className="size-4" /> {t("autoTopup")}</CardTitle>
        <CardDescription>{t("autoDesc")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <label className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5 text-[13px]">
          <span className="min-w-0">{t("autoEnable")}<span className="block text-xs text-muted-foreground">{t("autoEnableHint")}</span></span>
          <Switch checked={enabled} disabled={!canWrite} onCheckedChange={setEnabled} aria-label={t("autoEnable")} />
        </label>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t("autoThreshold")} hint={t("autoThresholdHint")}>
            <Input type="number" min={0} step={1} value={threshold} disabled={!canWrite || !enabled} onChange={(e) => setThreshold(e.target.value)} className="font-mono" />
          </Field>
          <Field label={t("autoAmount")} hint={t("autoAmountHint")}>
            <Input type="number" min={5} max={1000} step={1} value={amount} disabled={!canWrite || !enabled} onChange={(e) => setAmount(e.target.value)} className="font-mono" aria-invalid={invalid} />
          </Field>
          <Field label={t("lowAlert")} hint={t("lowAlertHint", { current: f.usd(creditsToUsd(b.low_balance_threshold_credits), 2) })}>
            <Input type="number" min={0} step={1} value={low} placeholder={String(creditsToUsd(b.low_balance_threshold_credits))} disabled={!canWrite} onChange={(e) => setLow(e.target.value)} className="font-mono" />
          </Field>
        </div>
        {b.auto_topup.pending_since && <p className="text-xs text-muted-foreground">{t("autoPending", { time: f.relTime(b.auto_topup.pending_since) })}</p>}
        {b.auto_topup.last_error && <p className="break-words text-xs text-st-error" data-autotopup-error>{t("autoError", { error: b.auto_topup.last_error })}</p>}
        {invalid && <p className="text-xs text-st-warning">{t("autoInvalid")}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" disabled={!canWrite || invalid || !!pending} onClick={save}><Save /> {t("autoSave")}</Button>
          {!canWrite && <NeedWrite />}
        </div>
      </CardContent>
    </Card>
  );
}

function useTxLabel() {
  const t = useTranslations("billing");
  return (type: string) => ((CREDIT_TX_TYPES as string[]).includes(type) ? t(`tx.${type}` as "tx.topup") : type);
}
const TX_TONE: Record<string, "green" | "blue" | "gray" | "yellow" | "red" | "outline"> = { topup: "green", grant: "blue", usage: "outline", refund: "yellow", adjust: "gray", expire: "red" };

function TransactionsCard() {
  const t = useTranslations("billing");
  const tc = useTranslations("common");
  const f = useFmt();
  const label = useTxLabel();
  const [type, setType] = React.useState("");
  const { data, error, mutate } = useApi<List<CreditTx>>(paths.billingTransactions({ type: type || undefined, limit: 100 }));
  return (
    <Card data-billing-transactions>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1.5">
          <CardTitle className="flex items-center gap-2"><History className="size-4" /> {t("transactions")}</CardTitle>
          <CardDescription>{t("transactionsDesc")}</CardDescription>
        </div>
        <Select value={type} onChange={(e) => setType(e.target.value)} aria-label={t("txType")} className="w-auto">
          <option value="">{t("txAll")}</option>
          {CREDIT_TX_TYPES.map((x) => <option key={x} value={x}>{label(x)}</option>)}
        </Select>
      </CardHeader>
      <CardContent className="px-0 sm:px-0">
        {error ? <div className="px-4"><ErrorBox error={error} retry={() => mutate()} /></div> : !data ? <div className="px-4"><LoadingRows rows={3} /></div> : !data.items.length ? <div className="px-4"><Empty title={t("txEmpty")} /></div> : (
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH>{tc("time")}</TH><TH>{t("txType")}</TH><TH className="text-right">{t("txAmount")}</TH><TH className="hidden text-right sm:table-cell">{t("txBalanceAfter")}</TH><TH className="hidden md:table-cell">{t("txNote")}</TH>
              </TR>
            </THead>
            <TBody>
              {data.items.map((x) => (
                <TR key={x.id} data-tx={x.type}>
                  <TD className="whitespace-nowrap text-[13px] text-muted-foreground">{f.dateTime(x.ts)}</TD>
                  <TD><Badge variant={TX_TONE[x.type] ?? "outline"}>{label(x.type)}</Badge></TD>
                  <TD className={cn("whitespace-nowrap text-right font-mono text-[13px]", x.amount_credits > 0 ? "text-st-running" : x.amount_credits < 0 ? "text-foreground" : "text-muted-foreground")}>
                    {x.amount_credits > 0 ? "+" : ""}{f.usd(creditsToUsd(x.amount_credits), 2)}
                  </TD>
                  <TD className="hidden whitespace-nowrap text-right font-mono text-[13px] text-muted-foreground sm:table-cell">{f.usd(creditsToUsd(x.balance_after), 2)}</TD>
                  <TD className="hidden max-w-[320px] text-[12.5px] text-muted-foreground md:table-cell">
                    <span className="break-words">{x.note || x.ref || "—"}</span>
                    {x.type === "grant" && x.remaining_credits !== undefined && <span className="block font-mono text-[11px]">{t("grantLeft", { usd: f.usd(creditsToUsd(x.remaining_credits), 2) })}{x.expires_at ? ` · ${t("expires", { time: f.dateTime(x.expires_at) })}` : ""}</span>}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function useInvoiceStatus() {
  const t = useTranslations("billing");
  return (s: string) => (["paid", "refunded", "partially_refunded", "pending"].includes(s) ? t(`invoiceStatus.${s}` as "invoiceStatus.paid") : s);
}

function InvoicesCard({ b, canWrite }: { b: BillingView; canWrite: boolean }) {
  const t = useTranslations("billing");
  const f = useFmt();
  const st = useInvoiceStatus();
  const { run, pending } = useAction();
  const { data, error, mutate } = useApi<List<Invoice>>(paths.billingInvoices);
  const money = (i: Invoice) => {
    try {
      return new Intl.NumberFormat(f.tag, { style: "currency", currency: (i.currency || "usd").toUpperCase() }).format(i.amount_cents / 100);
    } catch {
      return `${(i.amount_cents / 100).toFixed(2)} ${i.currency}`;
    }
  };
  const portal = async () => {
    const r = await run("portal", () => api.billingPortal(returnUrls().return_url));
    if (r?.url) window.location.assign(r.url);
  };
  return (
    <Card data-billing-invoices>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1.5">
          <CardTitle className="flex items-center gap-2"><FileText className="size-4" /> {t("invoices")}</CardTitle>
          <CardDescription>{t("invoicesDesc")}</CardDescription>
        </div>
        <Button size="sm" variant="outline" disabled={!canWrite || !b.provider_ready || !!pending} onClick={portal} data-billing-portal>
          <CreditCard /> {pending === "portal" ? t("opening") : t("portal")}
        </Button>
      </CardHeader>
      <CardContent className="px-0 sm:px-0">
        {error ? <div className="px-4"><ErrorBox error={error} retry={() => mutate()} /></div> : !data ? <div className="px-4"><LoadingRows rows={2} /></div> : !data.items.length ? <div className="px-4"><Empty title={t("invoicesEmpty")} desc={t("invoicesEmptyDesc")} /></div> : (
          <Table>
            <THead>
              <TR className="hover:bg-transparent"><TH>{t("invoiceDate")}</TH><TH>{t("invoiceNumber")}</TH><TH className="text-right">{t("invoiceAmount")}</TH><TH>{t("invoiceStatusCol")}</TH><TH className="text-right" /></TR>
            </THead>
            <TBody>
              {data.items.map((i) => (
                <TR key={i.id}>
                  <TD className="whitespace-nowrap text-[13px] text-muted-foreground">{f.dateTime(i.created_at)}</TD>
                  <TD className="text-[13px]"><span className="font-mono">{i.number || i.provider_ref}</span>{i.description && <span className="block text-xs text-muted-foreground">{i.description}</span>}</TD>
                  <TD className="whitespace-nowrap text-right font-mono text-[13px]">{money(i)}</TD>
                  <TD><Badge variant={i.status === "paid" ? "green" : i.status.includes("refund") ? "yellow" : "gray"}>{st(i.status)}</Badge></TD>
                  <TD className="text-right">{i.url ? <a href={i.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] text-primary hover:underline">PDF <ExternalLink className="size-3" /></a> : <span className="text-muted-foreground">—</span>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

/** Quay về từ checkout (?checkout=success): báo đang chờ webhook, tải lại số dư vài lần. */
function CheckoutReturn() {
  const sp = useSearchParams();
  const t = useTranslations("billing");
  const { mutate } = useBilling();
  const done = sp.get("checkout") === "success";
  React.useEffect(() => {
    if (!done) return;
    toast.success(t("checkoutReturned"));
    const timers = [3000, 8000, 20000].map((ms) => setTimeout(() => mutate(), ms));
    return () => timers.forEach(clearTimeout);
  }, [done, mutate, t]);
  return null;
}

/** Cài đặt › Thanh toán. */
export function BillingTab() {
  const { can } = useSession();
  const { data: b, error, mutate } = useBilling();
  const canWrite = can(PERMS.billingWrite);
  if (error) return <ErrorBox error={error} retry={() => mutate()} />;
  if (!b) return <div className="flex flex-col gap-4"><Skeleton className="h-56" /><Skeleton className="h-40" /></div>;
  if (!b.enabled) return <BillingDisabled />;
  if (!b.billable) return <NotBillable plan={b.plan} />;
  return (
    <div className="flex flex-col gap-4" data-billing-tab>
      <React.Suspense fallback={null}><CheckoutReturn /></React.Suspense>
      <Banners b={b} />
      <BalanceCard b={b} />
      <PacksCard b={b} canWrite={canWrite} />
      <div className="grid gap-4 xl:grid-cols-2">
        <AutoTopupCard key={JSON.stringify(b.auto_topup)} b={b} canWrite={canWrite} />
        <PlansCard b={b} canWrite={canWrite} />
      </div>
      <TransactionsCard />
      <InvoicesCard b={b} canWrite={canWrite} />
    </div>
  );
}

/** Top bar: số dư ví (cập nhật trực tiếp qua SSE billing.balance); vàng dưới ngưỡng, đỏ khi hết. */
export function BalanceChip() {
  const t = useTranslations("billing");
  const { usd } = useFmt();
  const { data: b } = useBilling({ refreshInterval: 120_000 });
  if (!b?.enabled || !b.billable) return null;
  return (
    <Link
      href="/settings/billing"
      data-balance-chip={b.payment_required ? "empty" : b.low_balance ? "low" : "ok"}
      title={t("chipTitle")}
      className={cn(
        "flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[12px]",
        b.payment_required ? "border-st-error/40 bg-st-error/10" : b.low_balance ? "border-st-warning/40 bg-st-warning/10" : "border-border",
      )}
    >
      <Wallet className={cn("size-3.5", balanceTone(b))} />
      <span className={balanceTone(b)}>{usd(b.balance_usd, 2)}</span>
      {b.free_credit_credits > 0 && !b.payment_required && <Gift className="hidden size-3 text-muted-foreground sm:block" aria-label={t("freeCredit")} />}
    </Link>
  );
}
