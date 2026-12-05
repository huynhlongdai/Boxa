"use client";
// "Cần anh" dạng hộp thư phân loại bằng bàn phím (DESIGN.md §5): J/K chọn, A duyệt, R từ chối, Enter mở.
// Dữ liệu: GET /approvals (pending). Ảnh hưởng tới đường băng tính từ số tiền của mục và tốc độ đốt thật (GET /billing).
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { api, paths } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { useFmt } from "@/lib/format";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import { PERMS, type Approval, type BillingView, type List } from "@/lib/types";
import { useEmergency } from "./emergency";
import { Kbd, KeyHint, Panel, runwayHours, useHotkeys, useSpan } from "./dispatch";
import { ErrorBox } from "./page";
import { Skeleton } from "@/components/ui/skeleton";

const GLYPH: Record<Approval["type"], { g: string; c: string }> = {
  budget: { g: "◆", c: "text-live" },
  service_stop: { g: "☾", c: "text-sleep" },
  pool_expand: { g: "◇", c: "text-failover" },
  host_down: { g: "▲", c: "text-alert" },
  billing_grace: { g: "$", c: "text-live" },
};

export function TriageRail({ boxCount, className }: { boxCount: number; className?: string }) {
  const t = useTranslations("triage");
  const ta = useTranslations("approvals");
  const te = useTranslations("emergency");
  const router = useRouter();
  const { can, session, me } = useSession();
  const { data, error, mutate } = useApi<List<Approval>>(paths.approvals);
  const { data: bill } = useApi<BillingView>(session && (me?.workspace || !me) ? paths.billing : null, { shouldRetryOnError: false });
  const { run, pending } = useAction();
  const { usd, relTime } = useFmt();
  const span = useSpan();
  const emergency = useEmergency();
  const items = (data?.items ?? []).filter((a) => a.status === "pending");
  const [sel, setSel] = React.useState(0);
  const cur = items[Math.min(sel, items.length - 1)];
  const canDecide = can(PERMS.approvals);
  const reval = [paths.approvals, paths.overview, paths.hosts, paths.agents];
  const decide = (a: Approval | undefined, ok: boolean) => {
    if (!a || !canDecide || pending) return;
    run(ok ? "a" : "r", () => (ok ? api.approve(a.id) : api.reject(a.id)), { success: ok ? ta("approved") : ta("rejected"), revalidate: reval });
  };
  useHotkeys(
    {
      j: () => setSel((i) => Math.min(items.length - 1, i + 1)),
      k: () => setSel((i) => Math.max(0, i - 1)),
      a: () => decide(cur, true),
      r: () => decide(cur, false),
      Enter: () => cur && router.push("/approvals"),
    },
    items.length > 0,
  );

  const billing = bill?.enabled ? bill : null;
  const burnH = billing && billing.burn_usd_per_day > 0 ? billing.burn_usd_per_day / 24 : 0;
  const runway = billing ? runwayHours(billing) : null;

  return (
    <Panel
      id="needs-you"
      as="section"
      glyph="●"
      title={<>{t("title")}{items.length > 0 && <span className="ml-1 grid h-4 min-w-4 place-items-center bg-live-fill px-1 text-2xs font-bold tracking-normal text-live-foreground">{items.length}</span>}</>}
      right={items.length > 1 ? <span className="hidden items-center gap-1 font-mono text-2xs text-muted-foreground sm:flex"><Kbd>J</Kbd><Kbd>K</Kbd> {t("move")}</span> : undefined}
      className={cn("flex flex-col", className)}
      bodyClassName="flex min-h-0 flex-1 flex-col"
    >
      <div className="min-h-0 flex-1 overflow-y-auto" role="listbox" aria-label={t("title")} aria-activedescendant={cur ? `tri-${cur.id}` : undefined}>
        {error ? (
          <div className="p-3"><ErrorBox error={error} retry={() => mutate()} /></div>
        ) : !data ? (
          <div className="flex flex-col gap-2 p-3"><Skeleton className="h-16" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
        ) : !items.length ? (
          <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 px-6 py-8 text-center">
            <span className="grid size-8 place-items-center border border-save/50 text-save"><Check className="size-4" aria-hidden /></span>
            <p className="font-display text-sm font-semibold">{t("emptyTitle")}</p>
            <p className="text-ui text-muted-foreground">{t("emptyDesc")}</p>
          </div>
        ) : (
          items.map((a, i) => {
            const on = a === cur;
            const g = GLYPH[a.type] ?? GLYPH.budget;
            const impact = on && a.amount_usd && a.type === "budget" && burnH > 0 && runway !== null ? a.amount_usd / burnH : null;
            return (
              <div
                key={a.id}
                id={`tri-${a.id}`}
                role="option"
                aria-selected={on}
                onClick={() => setSel(i)}
                className={cn(
                  "relative cursor-pointer border-b border-border px-4 py-3 transition-colors duration-fast",
                  on ? "bg-live/[0.05] before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-live" : "hover:bg-surface-2/60",
                )}
              >
                <div className="flex items-start gap-3">
                  <span aria-hidden className={cn("mt-0.5 w-3 shrink-0 text-center font-mono text-ui", g.c)}>{g.g}</span>
                  <div className="min-w-0 flex-1">
                    <p className={cn("text-sm leading-snug", on ? "font-medium" : "")}>{a.title}</p>
                    <p className="mt-0.5 truncate font-mono text-2xs text-muted-foreground">{ta(`type.${a.type}` as "type.budget")} · {relTime(a.created_at)}</p>
                  </div>
                  {a.amount_usd !== null && <span className="tabular shrink-0 font-mono text-ui text-live">{a.type === "budget" ? "+" : ""}{usd(a.amount_usd, 2)}</span>}
                </div>
                {on && (
                  <div className="mt-2.5 pl-6">
                    {a.detail && <p className="text-ui italic text-muted-foreground">“{a.detail}”</p>}
                    {impact !== null && runway !== null && (
                      <p className="mt-2 font-mono text-2xs text-muted-foreground">
                        {t("ifApproved")} <b className="font-medium text-live">{t("runwayMinus", { span: span(impact) })}</b> → {t("runwayLeft", { span: span(Math.max(0, runway - impact)) })}
                      </p>
                    )}
                    {a.type === "billing_grace" && (
                      <p className="mt-2 text-xs" data-billing-grace><Link href="/settings/billing" className="text-link hover:underline">{ta("graceTopUp")}</Link> <span className="text-muted-foreground">· {ta("graceHint")}</span></p>
                    )}
                    {canDecide ? (
                      <div className="mt-2.5 flex flex-wrap items-center gap-4">
                        <button type="button" disabled={!!pending} onClick={(e) => { e.stopPropagation(); decide(a, true); }} className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
                          <KeyHint k="A" tone="live">{a.type === "billing_grace" ? ta("graceApprove") : ta("approve")}</KeyHint>
                        </button>
                        <button type="button" disabled={!!pending} onClick={(e) => { e.stopPropagation(); decide(a, false); }} className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
                          <KeyHint k="R">{ta("reject")}</KeyHint>
                        </button>
                        <Link href="/approvals" onClick={(e) => e.stopPropagation()} className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          <KeyHint k="↵">{t("open")}</KeyHint>
                        </Link>
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-muted-foreground">{t("noPerm")}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
      {can(PERMS.emergency) && (
        <div className="m-3 flex items-center gap-3 border border-alert/40 bg-[repeating-linear-gradient(135deg,hsl(var(--alert)/0.06)_0_6px,transparent_6px_12px)] px-3 py-2.5">
          <span className="font-mono text-2xs font-bold uppercase tracking-[0.18em] text-alert">{te("title")}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{t("stopAll", { n: boxCount })}</span>
          <button type="button" onClick={emergency.open} className="shrink-0 border border-alert/60 px-2 py-1 font-mono text-2xs font-bold uppercase tracking-[0.08em] text-alert hover:bg-alert/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t("stop")}
          </button>
        </div>
      )}
    </Panel>
  );
}
