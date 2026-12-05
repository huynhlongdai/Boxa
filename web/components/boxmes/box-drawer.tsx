"use client";
// Drawer chi tiết box (Boxes, DESIGN.md §4): khoá/giá trị kiểu mono, vòng đời 24 giờ (chi theo giờ từ sổ cái + mốc sự
// kiện), sự kiện gần nhất (GET /boxes/{id}/events), dòng `box ssh`, thứ tự định tuyến (GET /providers chain_rank), thao tác.
import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowUpRight, Copy } from "lucide-react";
import { toast } from "sonner";
import { paths } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useFmt } from "@/lib/format";
import { providerName, useLocationFmt } from "@/lib/location";
import { siteKey } from "@/lib/geo";
import { cn } from "@/lib/utils";
import { PERMS, type Box, type BoxmesEvent, type List, type Provider } from "@/lib/types";
import { Can } from "@/lib/session";
import { BoxActions } from "./box-actions";
import { BoxStatusChip, LifecycleBadge } from "./status";
import { Drawer, Sparkline, SpendBar, StatusSquare, squareOf } from "./dispatch";
import { Skeleton } from "@/components/ui/skeleton";

function evTone(type: string): { g: string; c: string } {
  if (/fail|error|down|oom|refus/.test(type)) return { g: "×", c: "text-alert" };
  if (/sleep/.test(type)) return { g: "☾", c: "text-sleep" };
  if (/failover|retry|resume|wake/.test(type)) return { g: "↺", c: "text-failover" };
  if (/running|ready|created|provision/.test(type)) return { g: "✓", c: "text-save" };
  return { g: "·", c: "text-muted-foreground" };
}

export function BoxDrawer({ box, spend, open, onOpenChange }: { box: Box | null; spend?: number[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations("boxDrawer");
  const lf = useLocationFmt();
  const { usd, since, mb, num } = useFmt();
  const { data: ev } = useApi<List<BoxmesEvent>>(open && box ? paths.boxEvents(box.id) : null);
  const { data: prov } = useApi<List<Provider>>(open ? paths.providers : null, { shouldRetryOnError: false });
  const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  if (!box) return null;
  const site = box.location ? siteKey(box.location).toUpperCase() : box.region.toUpperCase();
  const pct = box.budget_usd ? Math.round((box.spent_usd / box.budget_usd) * 100) : null;
  const chain = (prov?.items ?? []).filter((p) => p.connected && (p.chain_rank ?? 0) > 0).sort((a, b) => (a.chain_rank ?? 0) - (b.chain_rank ?? 0));
  const inChain = chain.some((p) => p.id === box.provider);
  const route = inChain ? chain : [...(prov?.items ?? []).filter((p) => p.id === box.provider), ...chain];
  const cmd = `box ssh ${box.slug}`;
  const events = (ev?.items ?? []).slice(0, 6);
  const kv: [string, React.ReactNode][] = [
    [t("provider"), <span key="p" translate="no">{providerName(box.provider)}</span>],
    [t("region"), <span key="r" translate="no">{box.region || "—"}{box.location?.city ? ` · ${box.location.city}` : ""}</span>],
    [t("spec"), <span key="s">{box.spec.cpu} vCPU · {mb(box.spec.ram_mb)} · {usd(box.cost_per_hour, 3)}{t("perHour")}</span>],
    [t("uptime"), <span key="u" className={box.status === "running" ? "text-live" : box.status === "sleeping" ? "text-sleep" : undefined}>{box.status === "running" ? since(box.created_at) : box.status === "sleeping" ? t("asleepFor", { span: since(box.last_active_at ?? box.created_at) }) : "—"}</span>],
    [t("spend"), <span key="m">{usd(box.spent_usd, 2)} / {box.budget_usd ? usd(box.budget_usd, 2) : "∞"}{pct !== null ? ` · ${num(pct, 0)}%` : ""}</span>],
    [t("agent"), <span key="a" translate="no">{box.agent_name || "—"}</span>],
  ];
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title={box.slug} crumb={<>Boxes <span aria-hidden>/</span> {site} <span aria-hidden>/</span> <b className="font-medium text-foreground" translate="no">{box.id}</b></>}>
      <div className="flex flex-col gap-5 p-5">
        <div className="flex flex-col gap-3">
          <h2 className="flex items-center gap-3 font-display text-2xl font-semibold tracking-tight" translate="no">
            <StatusSquare state={squareOf(box.status)} size={20} />
            <span className="min-w-0 truncate">{box.slug}</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <BoxStatusChip status={box.status} />
            <LifecycleBadge lc={box.lifecycle} />
            {box.error && <span className="border border-alert/40 px-1.5 font-mono text-2xs text-alert">{box.error.slice(0, 48)}</span>}
          </div>
        </div>

        <dl className="grid grid-cols-2 border border-border">
          {kv.map(([k, v], i) => (
            <div key={k} className={cn("flex min-w-0 flex-col gap-1 border-border p-3", i % 2 === 1 && "border-l", i > 1 && "border-t")}>
              <dt className="lbl">{k}</dt>
              <dd className="truncate font-mono text-ui">{v}</dd>
            </div>
          ))}
        </dl>
        {box.budget_usd ? <SpendBar spent={box.spent_usd} budget={box.budget_usd} className="-mt-3" /> : null}

        <section aria-labelledby="bd-life">
          <div className="mb-2 flex items-center justify-between">
            <h3 id="bd-life" className="lbl">{t("lifecycle")}</h3>
            <span className="font-mono text-2xs text-muted-foreground">{t("spendPerHour")}</span>
          </div>
          <div className="border border-border p-3">
            {spend ? (
              <Sparkline values={spend} width={400} height={64} area tone={box.status === "sleeping" ? "sleep" : box.status === "failed" ? "alert" : "live"} className="h-16 w-full" label={t("lifecycleAria")} />
            ) : (
              <Skeleton className="h-16" />
            )}
          </div>
        </section>

        <section aria-labelledby="bd-ev" className="flex flex-col gap-1.5">
          <h3 id="bd-ev" className="lbl">{t("events")}</h3>
          {!ev ? <Skeleton className="h-20" /> : events.length === 0 ? <p className="text-ui text-muted-foreground">{t("noEvents")}</p> : (
            <ol className="flex flex-col">
              {events.map((e) => {
                const g = evTone(e.type);
                return (
                  <li key={e.id} className="flex items-baseline gap-3 border-b border-border/60 py-1.5 last:border-0">
                    <span className="tabular shrink-0 font-mono text-2xs text-muted-foreground">{fmtTime(e.ts)}</span>
                    <span aria-hidden className={cn("w-3 shrink-0 text-center font-mono text-xs", g.c)}>{g.g}</span>
                    <span className="min-w-0 text-ui">{e.message}</span>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <button
          type="button"
          onClick={() => navigator.clipboard?.writeText(cmd).then(() => toast.success(t("copied")), () => {})}
          className="flex items-center gap-2 border border-dashed border-border-strong px-3 py-2 text-left font-mono text-xs hover:border-live/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="text-live">$</span>
          <span translate="no" className="min-w-0 flex-1 truncate">{cmd}</span>
          <Copy className="size-3.5 text-muted-foreground" aria-hidden />
          <span className="text-2xs text-muted-foreground">{t("copy")}</span>
        </button>

        {route.length > 0 && (
          <section aria-labelledby="bd-route" className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h3 id="bd-route" className="lbl">{t("routing")}</h3>
              <span className="font-mono text-2xs text-muted-foreground">{t("routingHint")}</span>
            </div>
            <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {route.slice(0, 4).map((p, i) => {
                const cur = p.id === box.provider;
                return (
                  <li key={p.id} className={cn("flex flex-col gap-0.5 border p-2", cur ? "border-failover/70 bg-failover/[0.06] shadow-[0_0_12px_hsl(var(--failover)/0.25)]" : "border-border")}>
                    <span className="font-mono text-2xs text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
                    <span translate="no" className={cn("truncate text-ui font-medium", p.error && "text-muted-foreground line-through decoration-alert")}>{providerName(p.id)}</span>
                    <span className="truncate font-mono text-2xs text-muted-foreground">{cur ? (box.location ? lf.short(box.location) : box.region) : p.error ? t("providerError") : p.group === "sandbox" ? "sandbox" : "VPS"}</span>
                  </li>
                );
              })}
            </ol>
            {box.placement_reason && <p className="text-xs text-muted-foreground">{box.placement_reason}</p>}
          </section>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <Can perm={PERMS.boxesWrite}><BoxActions box={box} labels onDeleted={() => onOpenChange(false)} /></Can>
          <Link href={`/boxes/${box.id}`} className="inline-flex items-center gap-1 font-mono text-xs text-link hover:underline">{t("openFull")} <ArrowUpRight className="size-3.5" aria-hidden /></Link>
        </div>
      </div>
    </Drawer>
  );
}
