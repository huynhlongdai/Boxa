"use client";
// Dải đường băng credit (Tổng quan, DESIGN.md §4): số dư thật theo thời gian (GET /billing/transactions, balance_after),
// dự báo tới lúc hết credit theo tốc độ đốt của core (GET /billing), đường "nếu chạy 24/7" (cùng tốc độ × tỉ lệ $/giờ
// box đang ngủ + đang chạy so với đang chạy, GET /boxes), vạch Reaper cho ngủ (audit box.sleeping của actor reaper) và
// mục đã duyệt. Ví tắt (BOXMES_BILLING=off) → nhịp chi theo sổ cái (GET /costs) so với ngân sách ngày.
import * as React from "react";
import { useTranslations } from "next-intl";
import { paths } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useFmt } from "@/lib/format";
import { useSession } from "@/lib/session";
import { useSpendSeries } from "@/lib/spend";
import { cn } from "@/lib/utils";
import { PERMS, type Approval, type AuditEntry, type BillingView, type Box, type CreditTx, type List, type Overview } from "@/lib/types";
import { Panel, runwayHours, useSpan } from "./dispatch";
import { Skeleton } from "@/components/ui/skeleton";

const RANGES = [1, 7, 30] as const;
type Range = (typeof RANGES)[number];
const HOUR = 3_600_000;
const VW = 1000;
const VH = 150;

function useWhen() {
  const { tag } = useFmt();
  return React.useMemo(() => {
    const dt = new Intl.DateTimeFormat(tag, { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
    const d = new Intl.DateTimeFormat(tag, { weekday: "short", day: "2-digit", month: "2-digit" });
    return { dt: (ms: number) => dt.format(ms), d: (ms: number) => d.format(ms) };
  }, [tag]);
}

/** Đầu mỗi ngày (giờ địa phương) trong [a, b]. */
function midnights(a: number, b: number) {
  const out: number[] = [];
  const d = new Date(a);
  d.setHours(24, 0, 0, 0);
  while (d.getTime() < b) {
    out.push(d.getTime());
    d.setDate(d.getDate() + 1);
  }
  return out;
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

export function BurnStrip({ overview, boxes, className }: { overview: Overview | undefined; boxes: Box[]; className?: string }) {
  const t = useTranslations("burn");
  const { session, me, can } = useSession();
  const ready = Boolean(session && (me?.workspace || !me));
  const [range, setRange] = React.useState<Range>(7);
  const { data: bill } = useApi<BillingView>(ready ? paths.billing : null, { shouldRetryOnError: false });
  const billing = bill?.enabled ? bill : null;
  const [anchor] = React.useState(() => Math.floor(Date.now() / 60_000) * 60_000);
  const from = anchor - range * 24 * HOUR;
  const fromIso = new Date(from).toISOString();
  const { data: tx } = useApi<List<CreditTx>>(billing ? paths.billingTransactions({ from: fromIso, limit: 500 }) : null);
  const { data: audit } = useApi<List<AuditEntry>>(ready && can(PERMS.audit) ? paths.workspaceAudit({ type: "box.sleeping", from: fromIso, limit: 200 }) : null, { shouldRetryOnError: false });
  const { data: appr } = useApi<List<Approval>>(ready ? paths.approvals : null);
  const { series } = useSpendSeries(range * 24 * HOUR, range === 1 ? 24 : range === 7 ? 56 : 60, ready && !billing && bill !== undefined);
  const { usd } = useFmt();
  const when = useWhen();
  const span = useSpan();

  const reaperTs = (audit?.items ?? []).filter((e) => e.actor === "reaper").map((e) => Date.parse(e.ts)).filter((x) => x >= from);
  const approvedTs = (appr?.items ?? []).filter((a) => a.status === "approved").map((a) => Date.parse(a.created_at)).filter((x) => x >= from);

  const head = (
    <span className="flex items-center gap-3">
      <span className="hidden flex-wrap items-center gap-3 font-mono text-2xs text-muted-foreground lg:flex">
        {billing ? (
          <>
            <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 bg-live" />{t("legendBalance")}</span>
            <span className="flex items-center gap-1.5"><i className="h-0 w-4 border-t-2 border-dashed border-live" />{t("legendForecast")}</span>
            <span className="flex items-center gap-1.5"><i className="h-0 w-4 border-t-2 border-dotted border-foreground/60" />{t("legend247")}</span>
          </>
        ) : (
          <>
            <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 bg-live" />{t("legendSpend")}</span>
            <span className="flex items-center gap-1.5"><i className="h-0 w-4 border-t-2 border-dashed border-alert/70" />{t("legendBudget")}</span>
          </>
        )}
        <span className="flex items-center gap-1.5"><i className="h-3 w-0.5 bg-sleep" />{t("legendReaper")}</span>
        <span className="flex items-center gap-1.5"><i className="size-2 rotate-45 bg-live" />{t("legendApproved")}</span>
      </span>
      <span role="radiogroup" aria-label={t("range")} className="flex border border-border-strong font-mono text-2xs">
        {RANGES.map((r) => (
          <button key={r} type="button" role="radio" aria-checked={range === r} onClick={() => setRange(r)} className={cn("px-2 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", range === r ? "bg-raised text-foreground" : "text-muted-foreground hover:text-foreground")}>
            {t(`r${r}` as "r1")}
          </button>
        ))}
      </span>
    </span>
  );

  // ---------- chế độ ví (billing on)
  let chart: React.ReactNode = <Skeleton className="h-[170px]" />;
  let side: React.ReactNode = null;
  if (billing) {
    const bal = billing.balance_usd;
    const burnH = billing.burn_usd_per_day / 24;
    const rw = runwayHours(billing);
    const running = boxes.filter((b) => b.status === "running").reduce((a, b) => a + (b.cost_per_hour || 0), 0);
    const all = boxes.filter((b) => b.status === "running" || b.status === "sleeping").reduce((a, b) => a + (b.cost_per_hour || 0), 0);
    const burn247 = burnH > 0 && running > 0 && all > running ? burnH * (all / running) : null;
    const rw247 = burn247 ? bal / burn247 : null;
    const future = Math.max(range * 24 * HOUR * 0.8, rw !== null ? Math.min(rw * HOUR * 1.08, range * 24 * HOUR * 1.6) : 0);
    const x0 = from;
    const x1 = anchor + future;
    // lịch sử số dư (tx cũ → mới)
    const txs = [...(tx?.items ?? [])].filter((x) => Date.parse(x.ts) >= from).sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
    const hist: [number, number][] = [];
    if (txs.length) {
      hist.push([from, (txs[0].balance_after - txs[0].amount_credits) / 100]);
      for (const x of txs) hist.push([Date.parse(x.ts), x.balance_after / 100]);
    } else hist.push([from, bal]);
    hist.push([anchor, bal]);
    const ymax = niceMax(Math.max(...hist.map((p) => p[1]), bal) * 1.1);
    const X = (ms: number) => ((ms - x0) / (x1 - x0)) * VW;
    const Y = (v: number) => VH - (Math.max(0, v) / ymax) * VH;
    const path = hist.map(([ms, v], i) => `${i ? "L" : "M"}${X(ms).toFixed(1)},${Y(v).toFixed(1)}`).join("");
    const endMs = rw !== null ? anchor + rw * HOUR : null;
    const fcEnd = endMs !== null && endMs <= x1 ? [endMs, 0] : [x1, bal - burnH * ((x1 - anchor) / HOUR)];
    const e247 = rw247 !== null ? anchor + rw247 * HOUR : null;
    const g247 = e247 !== null && e247 <= x1 ? [e247, 0] : rw247 !== null ? [x1, bal - (burn247 ?? 0) * ((x1 - anchor) / HOUR)] : null;
    const nowX = X(anchor);
    const ticks = [0, ymax / 3, (2 * ymax) / 3, ymax];
    const days = midnights(x0, x1).filter((_, i, a) => a.length <= 10 || i % Math.ceil(a.length / 8) === 0);
    chart = (
      <svg viewBox={`-48 -26 ${VW + 60} ${VH + 50}`} className="h-auto w-full" role="img" aria-label={t("aria", { left: usd(bal, 2), when: endMs ? when.dt(endMs) : "—" })}>
        <defs>
          <linearGradient id="burn-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="hsl(var(--live))" stopOpacity="0.22" />
            <stop offset="1" stopColor="hsl(var(--live))" stopOpacity="0" />
          </linearGradient>
          <pattern id="burn-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="hsl(var(--save))" strokeOpacity="0.3" strokeWidth="1.5" />
          </pattern>
        </defs>
        {ticks.map((v) => (
          <g key={v}>
            <line x1="0" x2={VW} y1={Y(v)} y2={Y(v)} stroke="hsl(var(--chart-grid))" strokeDasharray={v === 0 ? undefined : "2 4"} />
            <text x="-10" y={Y(v) + 3.5} textAnchor="end" className="fill-[hsl(var(--chart-axis))] font-mono text-[10px]">{usd(v, v < 10 ? 2 : 0)}</text>
          </g>
        ))}
        {days.map((d) => (
          <g key={d}>
            <line x1={X(d)} x2={X(d)} y1="0" y2={VH} stroke="hsl(var(--chart-grid))" />
            <text x={X(d) + 5} y={VH + 17} className="fill-[hsl(var(--chart-axis))] font-mono text-[10px]">{when.d(d)}</text>
          </g>
        ))}
        {g247 && <polygon points={`${nowX},${Y(bal)} ${X(g247[0])},${Y(g247[1])} ${X(fcEnd[0])},${Y(Math.max(0, fcEnd[1]))}`} fill="url(#burn-hatch)" />}
        <path d={`${path}L${nowX},${VH}L${X(hist[0][0])},${VH}Z`} fill="url(#burn-fill)" />
        <path d={path} fill="none" stroke="hsl(var(--live))" strokeWidth="2" style={{ filter: "drop-shadow(0 0 4px hsl(var(--live) / 0.6))" }} />
        {burnH > 0 && <line x1={nowX} y1={Y(bal)} x2={X(fcEnd[0])} y2={Y(Math.max(0, fcEnd[1]))} stroke="hsl(var(--live))" strokeWidth="1.6" strokeDasharray="5 4" opacity="0.85" />}
        {g247 && <line x1={nowX} y1={Y(bal)} x2={X(g247[0])} y2={Y(Math.max(0, g247[1]))} stroke="hsl(var(--foreground))" strokeOpacity="0.55" strokeWidth="1.6" strokeDasharray="1.5 4" strokeLinecap="round" />}
        <line x1={nowX} x2={nowX} y1="-6" y2={VH} stroke="hsl(var(--foreground))" strokeOpacity="0.5" />
        <rect x={nowX - 34} y="-22" width="68" height="15" fill="hsl(var(--foreground))" />
        <text x={nowX} y="-11" textAnchor="middle" className="fill-[hsl(var(--background))] font-mono text-[10px] font-bold tracking-[0.12em]">{t("now")}</text>
        {endMs !== null && endMs <= x1 && (
          <g>
            <line x1={X(endMs)} x2={X(endMs)} y1={VH - 74} y2={VH} stroke="hsl(var(--live))" strokeWidth="1.5" />
            <text x={X(endMs) - 8} y={VH - 80} textAnchor="end" className="fill-[hsl(var(--live))] font-mono text-[11px] font-bold tracking-[0.08em]">{t("endAt", { when: when.dt(endMs) })}</text>
          </g>
        )}
        {g247 && e247 !== null && e247 <= x1 && rw !== null && rw247 !== null && rw > rw247 && (
          <text x={(nowX + X(fcEnd[0])) / 2} y={Y(bal * 0.14)} textAnchor="middle" className="fill-[hsl(var(--save))] font-mono text-[11px] font-bold tracking-[0.1em]">{t("reaperGain", { span: span(rw - rw247) })}</text>
        )}
        {reaperTs.map((ms, i) => <rect key={i} x={X(ms) - 1} y={VH - 10} width="2" height="10" fill="hsl(var(--sleep))" />)}
        {approvedTs.map((ms, i) => {
          const v = hist.reduce((acc, p) => (p[0] <= ms ? p[1] : acc), hist[0][1]);
          return <rect key={i} x={X(ms) - 4} y={Y(v) - 12} width="8" height="8" transform={`rotate(45 ${X(ms)} ${Y(v) - 8})`} fill="hsl(var(--live))" stroke="hsl(var(--background))" strokeWidth="1.5" />;
        })}
      </svg>
    );
    side = (
      <>
        <div>
          <span className="lbl">{t("end")}</span>
          <b className="block font-display text-lg font-semibold text-live">{endMs ? when.dt(endMs) : t("noBurn")}</b>
          {rw !== null && <em className="font-mono text-2xs not-italic text-muted-foreground">≈ {t("inSpan", { span: span(rw) })}</em>}
        </div>
        {rw247 !== null && e247 !== null && (
          <div>
            <span className="lbl">{t("if247")}</span>
            <b className="block font-display text-lg font-semibold text-foreground/80">{when.dt(e247)}</b>
            <em className="font-mono text-2xs not-italic text-muted-foreground">{t("onlySpan", { span: span(rw247) })}</em>
          </div>
        )}
        <ReaperStat count={reaperTs.length} range={range} saved={overview?.saved_vs_247_usd} audit={Boolean(audit)} />
      </>
    );
  } else if (bill !== undefined && series) {
    // ---------- ví tắt: nhịp chi so với ngân sách
    const perBucketBudget = overview?.budget_day ? (overview.budget_day * series.bucketMs) / (24 * HOUR) : 0;
    const ymax = niceMax(Math.max(...series.total, perBucketBudget, 1e-6) * 1.15);
    const n = series.total.length;
    const X = (i: number) => (i / Math.max(1, n - 1)) * VW;
    const Y = (v: number) => VH - (v / ymax) * VH;
    const startIdx = series.coveredFrom === null ? n : Math.max(0, Math.floor((series.coveredFrom - from) / series.bucketMs));
    const pts = series.total.map((v, i) => [X(i), Y(v)] as const).slice(startIdx);
    const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
    const XT = (ms: number) => ((ms - from) / (anchor - from)) * VW;
    chart = (
      <svg viewBox={`-48 -26 ${VW + 60} ${VH + 50}`} className="h-auto w-full" role="img" aria-label={t("spendAria")}>
        <defs>
          <linearGradient id="spend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="hsl(var(--live))" stopOpacity="0.22" />
            <stop offset="1" stopColor="hsl(var(--live))" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, ymax / 2, ymax].map((v) => (
          <g key={v}>
            <line x1="0" x2={VW} y1={Y(v)} y2={Y(v)} stroke="hsl(var(--chart-grid))" strokeDasharray={v === 0 ? undefined : "2 4"} />
            <text x="-10" y={Y(v) + 3.5} textAnchor="end" className="fill-[hsl(var(--chart-axis))] font-mono text-[10px]">{usd(v, 2)}</text>
          </g>
        ))}
        {midnights(from, anchor).map((m) => (
          <g key={m}>
            <line x1={XT(m)} x2={XT(m)} y1="0" y2={VH} stroke="hsl(var(--chart-grid))" />
            <text x={XT(m) + 5} y={VH + 17} className="fill-[hsl(var(--chart-axis))] font-mono text-[10px]">{when.d(m)}</text>
          </g>
        ))}
        {perBucketBudget > 0 && <line x1="0" x2={VW} y1={Y(perBucketBudget)} y2={Y(perBucketBudget)} stroke="hsl(var(--alert))" strokeOpacity="0.7" strokeDasharray="5 4" />}
        {pts.length > 1 && <path d={`${d}L${pts[pts.length - 1][0]},${VH}L${pts[0][0]},${VH}Z`} fill="url(#spend-fill)" />}
        {pts.length > 1 && <path d={d} fill="none" stroke="hsl(var(--live))" strokeWidth="2" />}
        {reaperTs.map((ms, i) => <rect key={i} x={XT(ms) - 1} y={VH - 10} width="2" height="10" fill="hsl(var(--sleep))" />)}
        {approvedTs.map((ms, i) => <rect key={i} x={XT(ms) - 4} y={VH - 22} width="8" height="8" transform={`rotate(45 ${XT(ms)} ${VH - 18})`} fill="hsl(var(--live))" />)}
        {series.coveredFrom === null && <text x={VW / 2} y={VH / 2} textAnchor="middle" className="fill-[hsl(var(--muted-foreground))] font-mono text-[12px]">{t("noSpend")}</text>}
      </svg>
    );
    side = (
      <>
        <div>
          <span className="lbl">{t("today")}</span>
          <b className="block font-display text-lg font-semibold">{usd(overview?.spent_today ?? 0, 2)} <span className="font-mono text-xs font-normal text-muted-foreground">/ {usd(overview?.budget_day ?? 0, 2)}</span></b>
          <em className="font-mono text-2xs not-italic text-muted-foreground">{t("month", { spent: usd(overview?.spent_month ?? 0, 2), budget: usd(overview?.budget_month ?? 0, 0) })}</em>
        </div>
        <ReaperStat count={reaperTs.length} range={range} saved={overview?.saved_vs_247_usd} audit={Boolean(audit)} />
        {series.truncated && <p className="font-mono text-2xs text-muted-foreground">{t("truncated")}</p>}
      </>
    );
  }

  return (
    <Panel id="burn" glyph="▁▃▅" title={billing ? t("title") : t("titleSpend")} right={head} className={className}>
      <div className="flex flex-col gap-4 p-3 lg:flex-row lg:items-stretch">
        <div className="min-w-0 flex-1 overflow-x-auto"><div className="min-w-[640px]">{chart}</div></div>
        {side && <div className="flex shrink-0 flex-row flex-wrap gap-x-8 gap-y-4 border-border lg:w-60 lg:flex-col lg:border-l lg:pl-5">{side}</div>}
      </div>
    </Panel>
  );
}

function ReaperStat({ count, range, saved, audit }: { count: number; range: Range; saved?: number; audit: boolean }) {
  const t = useTranslations("burn");
  const { usd } = useFmt();
  return (
    <div>
      <span className="lbl">{t("reaperSlept")}</span>
      {audit ? <b className="block font-display text-lg font-semibold text-sleep">{t("times", { n: count, range: t(`r${range}` as "r1") })}</b> : <b className="block font-display text-lg font-semibold text-sleep">Reaper</b>}
      {saved !== undefined && <em className="font-mono text-2xs not-italic text-muted-foreground">{t("savedMonth", { usd: usd(saved, 2) })}</em>}
    </div>
  );
}
