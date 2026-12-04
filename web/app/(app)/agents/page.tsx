"use client";
import * as React from "react";
import Link from "next/link";
import { Bot, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { paths } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { Agent, List } from "@/lib/types";
import { useFmt } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { BudgetBar, MoneyBudget } from "@/components/boxmes/budget";
import { AgentWizard } from "@/components/boxmes/agent-wizard";
import { Empty, ErrorBox, LoadingRows, PageHeader } from "@/components/boxmes/page";
import { Can } from "@/lib/session";
import { PERMS } from "@/lib/types";

export default function AgentsPage() {
  const { data, error, isLoading, mutate } = useApi<List<Agent>>(paths.agents);
  const [open, setOpen] = React.useState(false);
  const [key, setKey] = React.useState(0);
  const t = useTranslations("agents");
  const tc = useTranslations("common");
  const { relTime } = useFmt();
  return (
    <>
      <PageHeader
        title={t("title")}
        desc={t("desc")}
        actions={
          <Can perm={PERMS.agentsWrite}>
          <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setKey((k) => k + 1); }}>
            <DialogTrigger asChild><Button size="sm"><Plus /> {t("create")}</Button></DialogTrigger>
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>{t("create")}</DialogTitle>
                <DialogDescription>{t("createDesc")}</DialogDescription>
              </DialogHeader>
              <AgentWizard key={key} compact />
            </DialogContent>
          </Dialog>
          </Can>
        }
      />
      {error ? <ErrorBox error={error} retry={() => mutate()} /> : isLoading || !data ? <LoadingRows /> : !data.items.length ? (
        <Empty icon={<Bot />} title={t("empty")} desc={t("emptyDesc")} action={<Can perm={PERMS.agentsWrite}><Button size="sm" onClick={() => setOpen(true)}><Plus /> {t("create")}</Button></Can>} />
      ) : (
        <>
          <div className="hidden md:block">
            <Table wrapperClassName="rounded-lg border border-border bg-card">
              <THead><TR className="hover:bg-transparent"><TH>{tc("name")}</TH><TH>{t("colKind")}</TH><TH numeric>{t("colBoxes")}</TH><TH>{t("colToday")}</TH><TH>{t("colMonth")}</TH><TH>{t("colLastCall")}</TH></TR></THead>
              <TBody>
                {data.items.map((a) => (
                  <TR key={a.id}>
                    <TD><Link href={`/agents/${a.id}`} translate="no" className="font-mono text-ui font-medium hover:text-link hover:underline">{a.name}</Link></TD>
                    <TD><Badge variant="outline" className="font-mono">{a.kind}</Badge></TD>
                    <TD numeric>{a.box_count}</TD>
                    <TD className="min-w-[150px]"><MoneyBudget spent={a.spent_today_usd} budget={a.budget_day_usd} /><BudgetBar spent={a.spent_today_usd} budget={a.budget_day_usd} className="mt-1" /></TD>
                    <TD className="min-w-[150px]"><MoneyBudget spent={a.spent_month_usd} budget={a.budget_month_usd} /><BudgetBar spent={a.spent_month_usd} budget={a.budget_month_usd} className="mt-1" /></TD>
                    <TD className="whitespace-nowrap text-ui text-muted-foreground">{relTime(a.last_call_at)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <div className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border bg-card md:hidden">
            {data.items.map((a) => (
              <Link key={a.id} href={`/agents/${a.id}`} className="transition-colors duration-fast hover:bg-surface-2/50">
                <div className="p-3.5">
                  <div className="flex items-center justify-between">
                    <span translate="no" className="min-w-0 truncate font-mono text-sm font-medium">{a.name}</span>
                    <Badge variant="outline" className="font-mono">{a.kind}</Badge>
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                    <span>{t("mobileLine", { boxes: tc("boxCount", { n: a.box_count }), last: relTime(a.last_call_at) })}</span>
                    <MoneyBudget spent={a.spent_today_usd} budget={a.budget_day_usd} />
                  </div>
                  <BudgetBar spent={a.spent_today_usd} budget={a.budget_day_usd} className="mt-2" />
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </>
  );
}
