"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowRight, Receipt } from "lucide-react";
import { paths } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { Box, List, LocationsView, Overview } from "@/lib/types";
import { useFmt } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { StackedCostChart } from "@/components/boxmes/charts";
import { Empty, ErrorBox } from "@/components/boxmes/page";
import { Panel, SpendBar, SquareLegend, StatusSquare } from "@/components/boxmes/dispatch";
import { FleetMap } from "@/components/boxmes/fleet-map";
import { TriageRail } from "@/components/boxmes/triage";
import { BurnStrip } from "@/components/boxmes/burn-strip";

// Tổng quan — "Trạm điều phối" (DESIGN.md): dải chỉ số → bản đồ đội box + "Cần anh" → đường băng credit → top task + 7 ngày.
// Mọi số từ API thật: GET /overview, /boxes, /boxes/locations, /approvals, /billing(+transactions), audit.
function Kpi({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("relative flex min-w-0 flex-col gap-1.5 px-4 py-2 sm:px-5", className)}>
      <span className="lbl">{label}</span>
      {children}
    </div>
  );
}

export default function OverviewPage() {
  const { data, error, mutate } = useApi<Overview>(paths.overview);
  const { data: boxes } = useApi<List<Box>>(paths.boxes(), { refreshInterval: 60_000 });
  const { data: locs } = useApi<LocationsView>(paths.boxLocations, { refreshInterval: 60_000 });
  const t = useTranslations("overview");
  const tf = useTranslations("fleet");
  const { usd } = useFmt();
  const items = (boxes?.items ?? []).filter((b) => b.status !== "terminated");
  const run = items.filter((b) => b.status === "running").length;
  const sleep = items.filter((b) => b.status === "sleeping").length;
  const fail = items.filter((b) => b.status === "failed").length;
  const perHour = items.filter((b) => b.status === "running").reduce((a, b) => a + (b.cost_per_hour || 0), 0);
  const dayPct = data?.budget_day ? (data.spent_today / data.budget_day) * 100 : 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("desc")}</p>
        </div>
        <div className="grid grid-cols-2 border-y border-border sm:grid-cols-4 xl:ml-auto xl:border-y-0 [&>*]:border-border sm:[&>*+*]:border-l xl:[&>*]:border-l [&>*:nth-child(n+3)]:border-t sm:[&>*:nth-child(n+3)]:border-t-0">
          <Kpi label={t("kpiBoxes")}>
            {boxes ? (
              <span className="flex items-baseline gap-3">
                <b className="tabular font-display text-2xl font-semibold leading-none">{items.length}</b>
                <span className="flex items-center gap-2 font-mono text-2xs text-muted-foreground">
                  <span className="flex items-center gap-1"><StatusSquare state="run" size={8} label={tf("sqRun", { n: run })} />{run}</span>
                  <span className="flex items-center gap-1"><StatusSquare state="sleep" size={8} label={tf("sqSleep", { n: sleep })} />{sleep}</span>
                  {fail > 0 && <span className="flex items-center gap-1"><StatusSquare state="err" size={8} label={tf("sqErr", { n: fail })} />{fail}</span>}
                </span>
              </span>
            ) : <Skeleton className="h-6 w-20" />}
          </Kpi>
          <Kpi label={t("kpiNow")}>
            {boxes ? <b className="tabular font-display text-2xl font-semibold leading-none">{usd(perHour, 2)}<small className="ml-1 font-mono text-xs font-normal text-muted-foreground">{t("perHour")}</small></b> : <Skeleton className="h-6 w-20" />}
          </Kpi>
          <Kpi label={t("kpiToday")}>
            {data ? (
              data.budget_day > 0 ? (
                <>
                  <b className={cn("tabular font-display text-2xl font-semibold leading-none", dayPct >= 100 && "text-alert")}>{usd(data.spent_today, 2)}<small className="ml-1 font-mono text-xs font-normal text-muted-foreground">/ {usd(data.budget_day, 2)}</small></b>
                  <SpendBar spent={data.spent_today} budget={data.budget_day} />
                </>
              ) : (
                <span className="flex flex-col gap-1" data-no-budget>
                  <b className="tabular font-display text-2xl font-semibold leading-none">{usd(data.spent_today, 2)}</b>
                  <span className="text-xs text-muted-foreground">{t("noBudget")} · <Link href="/agents" className="text-link hover:underline">{t("setBudget")}</Link></span>
                </span>
              )
            ) : <Skeleton className="h-6 w-24" />}
          </Kpi>
          <Kpi label={t("kpiReaper")}>
            {data ? <b className="tabular font-display text-2xl font-semibold leading-none text-save">−{usd(data.saved_vs_247_usd, 2)}</b> : <Skeleton className="h-6 w-20" />}
          </Kpi>
        </div>
      </div>

      {error && <ErrorBox error={error} retry={() => mutate()} />}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Panel
          id="fleet"
          title={tf("title")}
          right={
            <>
              <SquareLegend className="hidden md:flex" failover={false} />
              <span className="flex border border-border-strong font-mono text-2xs">
                <span aria-current="true" className="bg-raised px-2 py-1 text-foreground">{tf("viewMap")}</span>
                <Link href="/boxes?group=location" className="px-2 py-1 text-muted-foreground hover:text-foreground">{tf("viewList")}</Link>
              </span>
            </>
          }
        >
          {locs && boxes ? <FleetMap locs={locs} boxes={items} /> : <Skeleton className="h-[420px]" />}
        </Panel>
        <TriageRail boxCount={run + sleep} className="xl:max-h-[540px]" />
      </div>

      <BurnStrip overview={data} boxes={items} />

      <div className="grid gap-4 lg:grid-cols-5">
        <Panel id="top-tasks" title={t("topTasks")} className="lg:col-span-2" bodyClassName="p-3">
          {data ? (
            data.top_tasks.length ? (
              <ol className="flex flex-col">
                {data.top_tasks.map((task, i) => {
                  const max = data.top_tasks[0].cost_usd || 1;
                  return (
                    <li key={task.box_id}>
                      <Link href={`/boxes/${task.box_id}`} className="group flex items-center gap-3 px-1 py-2 transition-colors duration-fast hover:bg-surface-2/60">
                        <span className="tabular w-4 shrink-0 font-mono text-2xs text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-3">
                            <p className="truncate font-mono text-ui group-hover:text-link" translate="no">{task.slug}</p>
                            <span className="tabular shrink-0 font-mono text-ui">{usd(task.cost_usd)}</span>
                          </div>
                          <p className="truncate text-xs text-muted-foreground">{task.agent_name}</p>
                          <span aria-hidden className="mt-1.5 block h-[3px] bg-border-strong"><span className="block h-full bg-live-fill" style={{ width: `${(task.cost_usd / max) * 100}%` }} /></span>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <Empty compact icon={<Receipt />} title={t("noCostToday")} />
            )
          ) : (
            <Skeleton className="h-48" />
          )}
        </Panel>
        <Panel
          id="cost-7d"
          title={t("cost7d")}
          className="lg:col-span-3"
          bodyClassName="p-3"
          right={<Link href="/costs" className="inline-flex shrink-0 items-center gap-1 font-mono text-2xs text-link hover:underline">{t("details")} <ArrowRight className="size-3" aria-hidden /></Link>}
        >
          {data ? <StackedCostChart data={data.cost_7d} height={230} /> : <Skeleton className="h-[230px]" />}
        </Panel>
      </div>
    </div>
  );
}
