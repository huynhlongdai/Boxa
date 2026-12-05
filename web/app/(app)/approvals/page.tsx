"use client";
import { useTranslations } from "next-intl";
import { paths } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useFmt } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Approval, Box, List } from "@/lib/types";
import { PageHeader } from "@/components/boxmes/page";
import { TriageRail } from "@/components/boxmes/triage";
import { Panel } from "@/components/boxmes/dispatch";
import { Skeleton } from "@/components/ui/skeleton";

/** "Cần anh" (spec §8): hộp thư phân loại bằng phím (J/K, A, R) + lịch sử đã xử lý. GET /approvals. */
export default function ApprovalsPage() {
  const t = useTranslations("approvals");
  const tt = useTranslations("triage");
  const { usd, relTime } = useFmt();
  const { data } = useApi<List<Approval>>(paths.approvals);
  const { data: boxes } = useApi<List<Box>>(paths.boxes());
  const active = (boxes?.items ?? []).filter((b) => b.status === "running" || b.status === "sleeping").length;
  const done = (data?.items ?? []).filter((a) => a.status !== "pending");
  return (
    <>
      <PageHeader title={t("pageTitle")} desc={t("pageDesc")} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <TriageRail boxCount={active} />
        <Panel id="decided" glyph="◇" title={tt("history")}>
          {!data ? (
            <div className="p-3"><Skeleton className="h-40" /></div>
          ) : !done.length ? (
            <p className="p-4 text-ui text-muted-foreground">{tt("historyEmpty")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {done.map((a) => (
                <li key={a.id} className="flex items-start gap-3 px-4 py-2.5">
                  <span aria-hidden className={cn("mt-0.5 w-3 text-center font-mono text-ui", a.status === "approved" ? "text-save" : a.status === "rejected" ? "text-alert" : "text-muted-foreground")}>
                    {a.status === "approved" ? "✓" : a.status === "rejected" ? "×" : "–"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-ui">{a.title}</p>
                    <p className="font-mono text-2xs text-muted-foreground">
                      {t(`type.${a.type}` as "type.budget")} · {relTime(a.created_at)} · {a.status === "approved" ? t("approved") : a.status === "expired" ? t("expired") : t("rejected")}
                    </p>
                  </div>
                  {a.amount_usd !== null && <span className="tabular font-mono text-xs text-muted-foreground">{usd(a.amount_usd, 2)}</span>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
