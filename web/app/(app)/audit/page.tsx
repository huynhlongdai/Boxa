"use client";
// v2.2 (M20): nhật ký audit của workspace — GET /v1/workspaces/current/audit (quyền audit:read: owner, admin, auditor).
// Bảng: thời gian, người làm (user / key / agent…), IP, hành động, đối tượng, kết quả; lọc; tải thêm theo next_cursor;
// xuất CSV / NDJSON qua /audit/export cùng bộ lọc.
import * as React from "react";
import useSWRInfinite from "swr/infinite";
import { Download, FilterX, ScrollText } from "lucide-react";
import { useTranslations } from "next-intl";
import { paths } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useFmt } from "@/lib/format";
import { useSession } from "@/lib/session";
import { PERMS, type AuditActorKind, type AuditEntry, type AuditFilters, type CurrentWorkspace, type List } from "@/lib/types";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Mono } from "@/components/boxmes/status";
import { Empty, ErrorBox, LoadingRows, PageHeader } from "@/components/boxmes/page";

const PAGE = 50;
const KINDS: AuditActorKind[] = ["user", "key", "agent", "admin", "system", "other"];
const TYPE_PREFIXES = ["auth", "member", "key", "box", "exec", "agent", "secret", "approval", "budget", "billing", "webhook", "audit", "workspace", "settings", "emergency"];
const KIND_TONE: Record<AuditActorKind, "blue" | "default" | "green" | "yellow" | "gray" | "outline"> = { user: "blue", key: "default", agent: "green", admin: "yellow", system: "gray", other: "outline" };

function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = React.useState(v);
  React.useEffect(() => {
    const id = setTimeout(() => setD(v), ms);
    return () => clearTimeout(id);
  }, [v, ms]);
  return d;
}

function AuditTable() {
  const t = useTranslations("audit");
  const tc = useTranslations("common");
  const f = useFmt();
  const [kind, setKind] = React.useState<AuditActorKind | "">("");
  const [type, setType] = React.useState("");
  const [text, setText] = React.useState("");
  const [ip, setIp] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const q = useDebounced(text.trim());
  const ipD = useDebounced(ip.trim());
  const filters: AuditFilters = { actor_kind: kind || undefined, type: type || undefined, q: q || undefined, ip: ipD || undefined, from: from || undefined, to: to || undefined };
  const fkey = JSON.stringify(filters);
  const { data, error, size, setSize, isValidating, mutate } = useSWRInfinite<List<AuditEntry>>(
    (i, prev) => (prev && !prev.next_cursor ? null : paths.workspaceAudit({ ...JSON.parse(fkey), limit: PAGE, before: prev?.next_cursor ?? undefined })),
    { revalidateFirstPage: false },
  );
  const rows = data?.flatMap((p) => p.items) ?? [];
  const more = !!data?.[data.length - 1]?.next_cursor;
  const loadingMore = isValidating && size > (data?.length ?? 0);
  const any = kind || type || text || ip || from || to;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2" data-audit-filters>
        <Select value={kind} onChange={(e) => setKind(e.target.value as AuditActorKind | "")} aria-label={t("colActor")} className="w-auto">
          <option value="">{t("anyActor")}</option>
          {KINDS.map((k) => <option key={k} value={k}>{t(`kind.${k}`)}</option>)}
        </Select>
        <Select value={type} onChange={(e) => setType(e.target.value)} aria-label={t("colAction")} className="w-auto">
          <option value="">{t("anyAction")}</option>
          {TYPE_PREFIXES.map((p) => <option key={p} value={`${p}.`}>{p}.*</option>)}
        </Select>
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={t("searchPh")} aria-label={tc("search")} className="w-full sm:w-56" />
        <Input value={ip} onChange={(e) => setIp(e.target.value)} placeholder={t("ipPh")} aria-label="IP" className="w-full font-mono sm:w-40" />
        <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">{t("from")}<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" /></label>
        <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">{t("to")}<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" /></label>
        {any && <Button size="sm" variant="ghost" onClick={() => { setKind(""); setType(""); setText(""); setIp(""); setFrom(""); setTo(""); }}><FilterX /> {tc("clearFilters")}</Button>}
        <div className="ml-auto flex gap-2" data-audit-export>
          <Button size="sm" variant="secondary" asChild><a href={paths.workspaceAuditExport("csv", filters)} download><Download /> CSV</a></Button>
          <Button size="sm" variant="secondary" asChild><a href={paths.workspaceAuditExport("json", filters)} download><Download /> JSON</a></Button>
        </div>
      </div>
      {error ? <ErrorBox error={error} retry={() => mutate()} /> : !data ? <LoadingRows rows={6} /> : !rows.length ? <Empty title={t("empty")} desc={any ? t("emptyFiltered") : undefined} /> : (
        <Card>
          <Table data-audit-table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH>{tc("time")}</TH><TH>{t("colActor")}</TH><TH>IP</TH><TH>{t("colAction")}</TH><TH>{t("colTarget")}</TH><TH>{t("colResult")}</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((e) => (
                <TR key={e.id}>
                  <TD className="whitespace-nowrap text-[13px] text-muted-foreground" title={e.ts}>{f.dateTime(e.ts)}</TD>
                  <TD className="max-w-[220px]">
                    <Badge variant={KIND_TONE[e.actor_kind] ?? "outline"}>{t(`kind.${KINDS.includes(e.actor_kind) ? e.actor_kind : "other"}`)}</Badge>
                    <span className="ml-1.5 break-all text-[13px]">{e.actor_label || e.actor}</span>
                  </TD>
                  <TD className="whitespace-nowrap"><Mono className="text-xs">{e.ip || "—"}</Mono></TD>
                  <TD className="min-w-[220px]">
                    <Mono className="text-xs">{e.type}</Mono>
                    <p className="mt-0.5 text-[13px] text-muted-foreground">{e.message}</p>
                  </TD>
                  <TD className="whitespace-nowrap text-[13px]">{e.target ? <><span className="text-muted-foreground">{e.target.kind}</span> <Mono className="text-xs">{e.target.id}</Mono></> : "—"}</TD>
                  <TD><Badge variant={e.outcome === "failure" ? "red" : "green"}>{t(`outcome.${e.outcome === "failure" ? "failure" : "success"}`)}</Badge></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      {rows.length > 0 && (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{t("shown", { n: rows.length })}</span>
          {more && <Button size="sm" variant="secondary" disabled={loadingMore} onClick={() => setSize(size + 1)} data-audit-more>{loadingMore ? tc("loading") : t("loadMore")}</Button>}
        </div>
      )}
    </div>
  );
}

export default function AuditPage() {
  const t = useTranslations("audit");
  const { can, session } = useSession();
  const allowed = can(PERMS.audit);
  const { data: ws } = useApi<CurrentWorkspace>(allowed ? paths.workspaceCurrent : null, { refreshInterval: 0 });
  const days = ws?.quota.audit_retention_days;
  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-2"><ScrollText className="size-5" /> {t("title")}</span>}
        desc={<>{t("desc")}{days !== undefined && <> {days > 0 ? t("retention", { days }) : t("retentionForever")}</>}</>}
      />
      {!session ? <LoadingRows /> : allowed ? <AuditTable /> : <Empty title={t("noPermission")} desc={t("noPermissionDesc")} />}
    </>
  );
}
