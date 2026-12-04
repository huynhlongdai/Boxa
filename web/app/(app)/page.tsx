"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowRight, Receipt } from "lucide-react";
import { paths } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { Overview } from "@/lib/types";
import { pct } from "@/lib/utils";
import { useFmt } from "@/lib/format";
import { Skeleton } from "@/components/ui/skeleton";
import { Stat, StatStrip } from "@/components/boxmes/budget";
import { ApprovalList } from "@/components/boxmes/approvals";
import { StackedCostChart } from "@/components/boxmes/charts";
import { EmergencyButton } from "@/components/boxmes/emergency";
import { Empty, ErrorBox, PageHeader, Section } from "@/components/boxmes/page";
import { Badge } from "@/components/ui/badge";
import { Can } from "@/lib/session";
import { PERMS } from "@/lib/types";

// Tổng quan (DESIGN.md: Operate): dải chỉ số tiền/trạng thái → "Cần anh" + top task → chi phí 7 ngày.
// Không lưới thẻ KPI; mỗi vùng là một Section, chỉ danh sách duyệt nằm trong khung.
export default function OverviewPage() {
  const { data, error, mutate } = useApi<Overview>(paths.overview);
  const t = useTranslations("overview");
  const { usd, pct: fpct } = useFmt();

  return (
    <>
      <PageHeader
        title={t("title")}
        desc={t("desc")}
        actions={<Can perm={PERMS.emergency}><EmergencyButton /></Can>}
      />
      {error && <div className="mb-4"><ErrorBox error={error} retry={() => mutate()} /></div>}

      {data ? (
        <StatStrip>
          <Stat
            label={t("spentToday")}
            value={<span>{usd(data.spent_today)} <span className="whitespace-nowrap text-sm font-normal text-muted-foreground">/ {usd(data.budget_day)}</span></span>}
            spent={data.spent_today}
            budget={data.budget_day}
            sub={t("ofDayBudget", { pct: fpct(pct(data.spent_today, data.budget_day)) })}
          />
          <Stat
            label={t("spentMonth")}
            value={<span>{usd(data.spent_month, 2)} <span className="whitespace-nowrap text-sm font-normal text-muted-foreground">/ {usd(data.budget_month, 0)}</span></span>}
            spent={data.spent_month}
            budget={data.budget_month}
            sub={t("ofMonthBudget", { pct: fpct(pct(data.spent_month, data.budget_month)) })}
          />
          <Stat
            label={t("runningSleeping")}
            value={<span><span className="text-st-running">{data.boxes_running}</span> <span className="text-muted-foreground">/ {data.boxes_sleeping}</span></span>}
            sub={<Link href="/boxes" className="inline-flex items-center gap-1 text-link hover:underline">{t("seeBoxes")} <ArrowRight className="size-3" aria-hidden /></Link>}
          />
          <Stat label={t("saved")} tone="green" value={usd(data.saved_vs_247_usd, 2)} sub={t("savedDesc")} />
        </StatStrip>
      ) : (
        <Skeleton className="h-[124px]" />
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-5">
        <Section
          className="lg:col-span-3"
          id="needs-you"
          title={<>{t("needsYou")}{data && data.approvals_pending > 0 && <Badge variant="yellow">{data.approvals_pending}</Badge>}</>}
        >
          <ApprovalList />
        </Section>

        <Section className="lg:col-span-2" id="top-tasks" title={t("topTasks")}>
          {data ? (
            data.top_tasks.length ? (
              <ol className="flex flex-col">
                {data.top_tasks.map((task, i) => {
                  const max = data.top_tasks[0].cost_usd || 1;
                  return (
                    <li key={task.box_id}>
                      <Link href={`/boxes/${task.box_id}`} className="group -mx-2 flex items-center gap-3 rounded-md px-2 py-2 transition-colors duration-fast hover:bg-surface-2/60">
                        <span className="tabular w-4 shrink-0 text-xs text-muted-foreground">{i + 1}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-3">
                            <p className="truncate font-mono text-ui group-hover:text-link" translate="no">{task.slug}</p>
                            <span className="tabular shrink-0 text-ui font-medium">{usd(task.cost_usd)}</span>
                          </div>
                          <p className="truncate text-xs text-muted-foreground">{task.agent_name}</p>
                          <div className="mt-1.5 h-1 rounded-full bg-surface-2" aria-hidden>
                            <div className="h-1 rounded-full bg-primary/70" style={{ width: `${(task.cost_usd / max) * 100}%` }} />
                          </div>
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
        </Section>
      </div>

      <Section
        className="mt-8"
        id="cost-7d"
        title={t("cost7d")}
        right={<Link href="/costs" className="inline-flex shrink-0 items-center gap-1 text-ui text-link hover:underline">{t("details")} <ArrowRight className="size-3.5" aria-hidden /></Link>}
      >
        {data ? <StackedCostChart data={data.cost_7d} height={260} /> : <Skeleton className="h-[260px]" />}
      </Section>
    </>
  );
}
