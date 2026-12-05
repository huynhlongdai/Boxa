"use client";
import * as React from "react";
import Link from "next/link";
import { Download, FilterX, Lightbulb } from "lucide-react";
import { useTranslations } from "next-intl";
import { paths, type CostFilters } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { Agent, Box, CostsResponse, List, Overview, Suggestion } from "@/lib/types";
import { AGENT_COLORS, CHART } from "@/lib/utils";
import { useFmt } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { DonutChart, HBarChart, StackedCostChart } from "@/components/boxmes/charts";
import { Empty, ErrorBox, LoadingRows, PageHeader, Section } from "@/components/boxmes/page";
import { MoneyBudget, BudgetBar, Stat, StatStrip } from "@/components/boxmes/budget";
import { Mono } from "@/components/boxmes/status";
import { RightsizeList } from "@/components/boxmes/speed";


export default function CostsPage() {
  const t = useTranslations("costs");
  const tc = useTranslations("common");
  const { usd, dateTime } = useFmt();
  const [f, setF] = React.useState<CostFilters>({});
  const set = (k: keyof CostFilters, v: string) => setF((x) => ({ ...x, [k]: v || undefined }));
  const { data, error, isLoading, mutate } = useApi<CostsResponse>(paths.costs(f));
  const { data: agents } = useApi<List<Agent>>(paths.agents);
  const { data: boxes } = useApi<List<Box>>(paths.boxes());
  const { data: ov } = useApi<Overview>(paths.overview);
  const { data: sugg } = useApi<List<Suggestion>>(paths.suggestions);
  const agentName = (id: string) => agents?.items.find((a) => a.id === id)?.name ?? id;
  const boxSlug = (id: string) => boxes?.items.find((b) => b.id === id)?.slug ?? id;
  const [limit, setLimit] = React.useState(50);
  const any = Object.values(f).some(Boolean);

  return (
    <>
      <PageHeader
        title={t("title")}
        desc={t("desc")}
        actions={<Button size="sm" variant="secondary" asChild><a href={paths.costsCsv(f)} download><Download /> {t("exportCsv")}</a></Button>}
      />

      <StatStrip className="grid-cols-1 md:grid-cols-3 lg:grid-cols-3">
        <Stat label={t("totalFiltered")} value={data ? usd(data.summary.total, 4) : "…"}>
          {ov && <p className="text-xs text-muted-foreground">{t("thisMonth")} <MoneyBudget spent={ov.spent_month} budget={ov.budget_month} /></p>}
          {ov && <BudgetBar spent={ov.spent_month} budget={ov.budget_month} className="mt-1" />}
        </Stat>
        <Stat label={t("pool")} tone="green" value={data ? usd(data.summary.pool_usd) : "…"} sub={t("poolDesc")} />
        <Stat label={t("burst")} tone="warn" value={data ? usd(data.summary.burst_usd) : "…"} sub={t("burstDesc")} />
      </StatStrip>

      <div className="mt-8 grid gap-8 lg:grid-cols-3">
        <Section className="lg:col-span-2" id="by-agent" title={t("byAgent7d")}>
          {ov ? <StackedCostChart data={ov.cost_7d} /> : <Skeleton className="h-[240px]" />}
        </Section>
        <Section id="pool-burst" title={t("poolVsBurst")}>
          {data ? <DonutChart data={[{ name: t("poolLegend"), value: data.summary.pool_usd, color: CHART.live }, { name: t("burstLegend"), value: data.summary.burst_usd, color: CHART.failover }]} /> : <Skeleton className="h-[200px]" />}
        </Section>
      </div>

      <div className="mt-8 grid gap-8 lg:grid-cols-3">
        <Section id="by-provider" title={t("byProvider")}>
          {data ? <HBarChart data={Object.entries(data.summary.by_provider).sort((a, b) => b[1] - a[1]).map(([name, value]) => ({ name, value }))} /> : <Skeleton className="h-[200px]" />}
        </Section>
        <Section className="lg:col-span-2" id="suggestions" title={<><Lightbulb className="size-4 text-st-warning" aria-hidden /> {t("suggestions")}</>}>
          {!sugg ? <LoadingRows rows={3} /> : !sugg.items.length ? <p className="text-sm text-muted-foreground">{t("noSuggestions")}</p> : (
            <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {sugg.items.map((s, i) => (
                <li key={`${s.kind}-${i}`} className="flex items-start gap-3 p-3.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{s.title}</p>
                    <p className="mt-0.5 text-ui text-muted-foreground">{s.detail}</p>
                    {s.box_id && <Link href={`/boxes/${s.box_id}`} className="mt-1 inline-block text-xs text-link hover:underline">{t("openBox")}</Link>}
                  </div>
                  <Badge variant="green" className="shrink-0 tabular" title={t("estSaving")}>−{usd(s.saving_usd, 2)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <div className="mt-8">
      <RightsizeList />
      </div>

      <Section className="mt-8" id="ledger" title={t("ledger")}>
          <div className="mb-3 grid grid-cols-2 gap-2 md:flex md:flex-wrap">
            <Select value={f.agent ?? ""} onChange={(e) => set("agent", e.target.value)} aria-label={tc("agent")}>
              <option value="">{tc("anyAgent")}</option>
              {agents?.items.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
            <Select value={f.task ?? ""} onChange={(e) => set("task", e.target.value)} aria-label={t("taskBox")}>
              <option value="">{t("anyTask")}</option>
              {boxes?.items.map((b) => <option key={b.id} value={b.id}>{b.slug}</option>)}
            </Select>
            <Select value={f.provider ?? ""} onChange={(e) => set("provider", e.target.value)} aria-label={tc("provider")}>
              <option value="">{tc("anyProvider")}</option>
              {["hetzner", "vultr", "contabo", "digitalocean", "netcup"].map((p) => <option key={p} value={p}>{p}</option>)}
            </Select>
            <Input type="date" value={f.from ?? ""} onChange={(e) => set("from", e.target.value)} aria-label={t("from")} className="md:w-40" />
            <Input type="date" value={f.to ?? ""} onChange={(e) => set("to", e.target.value)} aria-label={t("to")} className="md:w-40" />
            {any && <Button size="sm" variant="ghost" onClick={() => setF({})}><FilterX /> {tc("clearFilters")}</Button>}
          </div>
          {error ? <ErrorBox error={error} retry={() => mutate()} /> : isLoading || !data ? <LoadingRows /> : !data.items.length ? <Empty title={t("empty")} action={any ? <Button size="sm" variant="outline" onClick={() => setF({})}><FilterX /> {tc("clearFilters")}</Button> : undefined} /> : (
            <>
              <Table wrapperClassName="rounded-lg border border-border bg-card">
                <THead><TR className="hover:bg-transparent"><TH>{tc("time")}</TH><TH>{tc("agent")}</TH><TH>{t("colBox")}</TH><TH>{tc("provider")}</TH><TH>{t("colKind")}</TH><TH className="hidden lg:table-cell">{t("colNote")}</TH><TH numeric>{t("colAmount")}</TH></TR></THead>
                <TBody>
                  {data.items.slice(0, limit).map((l) => (
                    <TR key={l.id}>
                      <TD className="whitespace-nowrap text-ui text-muted-foreground">{dateTime(l.ts)}</TD>
                      <TD className="whitespace-nowrap text-ui">
                        <span aria-hidden className="mr-1.5 inline-block size-2 rounded-sm" style={{ background: AGENT_COLORS[[...(agents?.items ?? [])].map((a) => a.name).sort().indexOf(agentName(l.agent_id)) % AGENT_COLORS.length] }} />
                        {agentName(l.agent_id)}
                      </TD>
                      <TD><Link href={`/boxes/${l.box_id}`} className="hover:text-link"><Mono>{boxSlug(l.box_id)}</Mono></Link></TD>
                      <TD><Mono>{l.provider}</Mono></TD>
                      <TD><Badge variant="outline" className="whitespace-nowrap">{["compute", "storage", "egress", "snapshot"].includes(l.kind) ? t(`kind.${l.kind}`) : l.kind}</Badge></TD>
                      <TD className="hidden max-w-[260px] truncate text-ui text-muted-foreground lg:table-cell">{l.note}</TD>
                      <TD numeric className="text-ui">{usd(l.amount_usd, 4)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              {data.items.length > limit && (
                <div className="flex justify-center pt-3"><Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + 50)}>{tc("showMore", { n: data.items.length - limit })}</Button></div>
              )}
            </>
          )}
      </Section>
    </>
  );
}
