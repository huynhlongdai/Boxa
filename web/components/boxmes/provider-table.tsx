"use client";
// v2.4 Hạ tầng dạng bảng (góp ý chủ dự án 2026-12-04: "quản lý provider và Sandbox API quá rối, mỗi provider có nhiều
// API key để xoay vòng mà không thấy"). Một hàng mỗi provider (VPS + sandbox, cả chưa kết nối), mở rộng tại chỗ thành
// bảng các API key (M29 / M29-S): ưu tiên ▲▼, trạng thái + lỗi cuối, số dư / credit, runway, hết hạn, slot, nhóm,
// lần dùng cuối, thao tác (kiểm tra, bật/tắt, đặt chính, sửa, xoá). Dữ liệu: GET /admin/providers (tóm tắt v2.4) và
// lười theo hàng mở: GET /admin/providers/{p} (+ /sandbox với provider sandbox). Chỉ admin nền tảng.
import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, ExternalLink, LayoutGrid, Pause, Pencil, Play, Plus, RefreshCw, Rows3, Search, Star } from "lucide-react";
import { api, paths } from "@/lib/api";
import { startsWith, useAction, useApi } from "@/lib/hooks";
import { useFmt } from "@/lib/format";
import type { AdminProviderDetail, AdminProviderRow, AdminProvidersView, ProviderAccount, SandboxAccountRow, SandboxAccountsView } from "@/lib/types";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ErrorBox, LoadingRows } from "@/components/boxmes/page";
import { Mono } from "@/components/boxmes/status";
import { ProviderLogo } from "@/components/boxmes/sandbox";
import { AccountDrawer, AccountStatusChip, AddAccountDialog, DeleteAccountButton, Expiry, Runway, StrategyBadge, useMoney } from "@/components/boxmes/provider-accounts";
import { cn } from "@/lib/utils";

export type ProviderKind = "all" | "vps" | "sandbox";
type StatusFilter = "all" | "ok" | "attention" | "error" | "unconfigured";
type RowState = "ok" | "attention" | "error" | "unconfigured";

/** Trạng thái tổng của một provider, suy từ số tài khoản. */
export function rowState(r: AdminProviderRow): RowState {
  if (r.accounts_total === 0) return "unconfigured";
  if (r.accounts_healthy === 0) return "error";
  if ((r.accounts_broken ?? 0) > 0 || r.accounts_degraded > 0 || r.open_alerts > 0) return "attention";
  return "ok";
}
const STATE_TONE: Record<RowState, "green" | "yellow" | "red" | "gray"> = { ok: "green", attention: "yellow", error: "red", unconfigured: "gray" };

/** Bảng / thẻ: nhớ lựa chọn trong localStorage (mặc định bảng). */
export function useViewMode(key: string): ["table" | "cards", (v: "table" | "cards") => void] {
  const [mode, setMode] = React.useState<"table" | "cards">("table");
  React.useEffect(() => {
    try {
      const v = localStorage.getItem(key);
      if (v === "cards" || v === "table") setMode(v);
    } catch { /* localStorage có thể bị chặn */ }
  }, [key]);
  const set = React.useCallback((v: "table" | "cards") => {
    setMode(v);
    try { localStorage.setItem(key, v); } catch { /* bỏ qua */ }
  }, [key]);
  return [mode, set];
}

export function ViewToggle({ mode, onChange }: { mode: "table" | "cards"; onChange: (v: "table" | "cards") => void }) {
  const t = useTranslations("ptable");
  return (
    <span className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label={t("view")} data-view-toggle>
      {(["table", "cards"] as const).map((v) => (
        <button key={v} type="button" aria-pressed={mode === v} onClick={() => onChange(v)}
          className={cn("inline-flex h-7 items-center gap-1 rounded px-2 text-[12.5px]", mode === v ? "bg-surface-2 font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>
          {v === "table" ? <Rows3 className="size-3.5" /> : <LayoutGrid className="size-3.5" />}{t(`viewMode.${v}`)}
        </button>
      ))}
    </span>
  );
}

function AccountChips({ r }: { r: AdminProviderRow }) {
  const t = useTranslations("ptable");
  if (r.accounts_total === 0) return <span className="text-[12.5px] text-muted-foreground">{t("noKeys")}</span>;
  const broken = r.accounts_broken ?? 0;
  const disabled = r.accounts_disabled ?? 0;
  const warn = Math.max(0, r.accounts_degraded - broken);
  const chip = "inline-flex items-center rounded border px-1.5 py-px text-[11.5px] font-medium leading-4";
  return (
    <span className="inline-flex flex-nowrap items-center gap-1 whitespace-nowrap" data-account-chips>
      <span className={cn(chip, "border-border text-foreground")} title={t("chip.totalHint")}>{t("chip.total", { n: r.accounts_total })}</span>
      <span className={cn(chip, "border-st-running/30 bg-st-running/10 text-st-running")} title={t("chip.okHint")}>{t("chip.ok", { n: r.accounts_healthy })}</span>
      {broken > 0 && <span className={cn(chip, "border-st-error/30 bg-st-error/10 text-st-error")} title={t("chip.errorHint")}>{t("chip.error", { n: broken })}</span>}
      {warn > 0 && <span className={cn(chip, "border-st-warning/30 bg-st-warning/10 text-st-warning")} title={t("chip.warnHint")}>{t("chip.warn", { n: warn })}</span>}
      {disabled > 0 && <span className={cn(chip, "border-st-sleeping/30 bg-st-sleeping/10 text-st-sleeping")} title={t("chip.offHint")}>{t("chip.off", { n: disabled })}</span>}
    </span>
  );
}

function Usage({ r }: { r: AdminProviderRow }) {
  const t = useTranslations("ptable");
  if (r.accounts_total === 0 && !r.hosts_live && !r.slots_used) return <span className="text-muted-foreground">—</span>;
  if (r.group === "sandbox") {
    const used = r.slots_used ?? 0;
    const lim = r.slots_limit ?? 0;
    if (!lim) return <span className="whitespace-nowrap text-[12.5px] text-muted-foreground">{t("slotsNoLimit", { n: used })}</span>;
    return (
      <span className="flex w-28 flex-col gap-1" title={r.slots_partial ? t("slotsPartial") : undefined}>
        <Progress value={(used / lim) * 100} warnAt={80} dangerAt={95} />
        <span className="font-mono text-[11.5px] text-muted-foreground">{t("slots", { used, limit: lim })}{r.slots_partial ? "+" : ""}</span>
      </span>
    );
  }
  return (
    <span className="flex flex-col text-[12.5px]">
      <span className="whitespace-nowrap">{t("hosts", { n: r.hosts_live })} · {t("boxes", { n: r.boxes_live })}</span>
      {r.max_limit_pct > 0 && <span className={cn("font-mono text-[11.5px]", r.max_limit_pct >= 95 ? "text-st-error" : r.max_limit_pct >= 80 ? "text-st-warning" : "text-muted-foreground")}>{t("limitPct", { n: Math.round(r.max_limit_pct) })}</span>}
    </span>
  );
}

function BalanceCell({ r }: { r: AdminProviderRow }) {
  const money = useMoney();
  const t = useTranslations("ptable");
  const credit = r.credit_usd ?? 0;
  if (r.balance_usd === undefined && !credit) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex flex-col">
      {r.balance_usd !== undefined && <span className="font-mono text-[13px]">{money(r.balance_usd)}</span>}
      {Object.entries(r.balance_by_currency ?? {}).filter(([c]) => c !== "USD").map(([c, v]) => <span key={c} className="font-mono text-[11px] text-muted-foreground">{money(v, c)}</span>)}
      {credit > 0 && <span className="text-[11px] text-muted-foreground">{t("creditOf", { amount: money(credit) })}</span>}
      <span className="text-[11.5px]"><Runway days={r.runway_days} /></span>
    </span>
  );
}

/**
 * Bảng provider dùng chung cho Hạ tầng › Tài khoản, › Provider & host và › Sandbox API.
 * `kind` cố định nhóm (sandbox) hoặc là giá trị đầu của bộ lọc loại (all / vps).
 */
export function ProviderAccountsTable({ kind = "all", lockKind = false, toolbar }: { kind?: ProviderKind; lockKind?: boolean; toolbar?: React.ReactNode }) {
  const t = useTranslations("ptable");
  const tp = useTranslations("pa");
  const { data, error, mutate } = useApi<AdminProvidersView>(paths.adminProviders, { refreshInterval: 30000 });
  const [group, setGroup] = React.useState<ProviderKind>(kind);
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState<StatusFilter>("all");
  const [open, setOpen] = React.useState<Record<string, boolean>>({});
  const [adding, setAdding] = React.useState<AdminProviderRow | null>(null);
  if (error) return <ErrorBox error={error} retry={() => mutate()} />;
  if (!data) return <LoadingRows rows={4} />;
  const g = lockKind ? kind : group;
  const needle = q.trim().toLowerCase();
  const rows = data.items
    .filter((r) => g === "all" || r.group === g)
    .filter((r) => !needle || r.name.toLowerCase().includes(needle) || r.id.toLowerCase().includes(needle))
    .filter((r) => status === "all" || rowState(r) === status)
    .sort((a, b) => Number(b.accounts_total > 0) - Number(a.accounts_total > 0) || (a.group === b.group ? 0 : a.group === "vps" ? -1 : 1) || a.name.localeCompare(b.name));
  const sandbox = g === "sandbox";
  const cols = sandbox ? 10 : 9;
  const counts = { all: data.items.filter((r) => g === "all" || r.group === g).length, configured: data.items.filter((r) => (g === "all" || r.group === g) && r.accounts_total > 0).length };
  return (
    <div data-provider-table={g}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} className="h-8 w-48 pl-7 text-[13px]" data-provider-search />
        </div>
        {!lockKind && (
          <Select value={group} onChange={(e) => setGroup(e.target.value as ProviderKind)} aria-label={tp("filterGroup")} className="h-8 w-auto text-[13px]" data-provider-kind>
            <option value="all">{tp("groupAll")}</option>
            <option value="vps">{tp("groupVps")}</option>
            <option value="sandbox">{tp("groupSandbox")}</option>
          </Select>
        )}
        <Select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} aria-label={t("statusFilter")} className="h-8 w-auto text-[13px]" data-provider-status>
          {(["all", "ok", "attention", "error", "unconfigured"] as const).map((s) => <option key={s} value={s}>{t(`state.${s}`)}</option>)}
        </Select>
        <span className="text-[12.5px] text-muted-foreground">{t("countLine", { configured: counts.configured, total: counts.all })}</span>
        <span className="ml-auto flex items-center gap-2">{toolbar}</span>
      </div>
      <Card className="relative mb-6 overflow-x-auto">
        <Table>
          <THead>
            <TR className="hover:bg-transparent">
              <TH className="w-8" />
              <TH>{tp("col.provider")}</TH>
              <TH>{t("col.status")}</TH>
              <TH>{t("col.keys")}</TH>
              <TH className="hidden 2xl:table-cell">{tp("col.strategy")}</TH>
              <TH className="hidden 2xl:table-cell">{t("col.primary")}</TH>
              <TH>{sandbox ? t("col.credit") : t("col.balance")}</TH>
              <TH>{sandbox ? t("col.slots") : t("col.usage")}</TH>
              {sandbox && <TH className="hidden lg:table-cell">{t("col.templates")}</TH>}
              <TH className="hidden 2xl:table-cell">{t("col.lastCheck")}</TH>
              <TH className="sticky right-0 bg-card text-right">{t("col.actions")}</TH>
            </TR>
          </THead>
          <TBody>
            {rows.length === 0 ? (
              <TR><TD colSpan={cols + 1} className="py-6 text-center text-[13px] text-muted-foreground">{t("empty")}</TD></TR>
            ) : rows.map((r) => (
              <ProviderTableRow key={r.id} r={r} sandboxCols={sandbox} cols={cols + 1} open={!!open[r.id]}
                onToggle={() => setOpen((o) => ({ ...o, [r.id]: !o[r.id] }))} onAdd={() => setAdding(r)} />
            ))}
          </TBody>
        </Table>
      </Card>
      {adding && <AddAccountDialog provider={adding.id} providerName={adding.name} sandbox={adding.group === "sandbox"} open={!!adding}
        onOpenChange={(o) => { if (!o) setAdding(null); }} onCreated={() => setOpen((o) => ({ ...o, [adding.id]: true }))} />}
    </div>
  );
}

function ProviderTableRow({ r, sandboxCols, cols, open, onToggle, onAdd }: { r: AdminProviderRow; sandboxCols: boolean; cols: number; open: boolean; onToggle: () => void; onAdd: () => void }) {
  const t = useTranslations("ptable");
  const tp = useTranslations("pa");
  const { relTime } = useFmt();
  const st = rowState(r);
  const href = `/infra/providers/${encodeURIComponent(r.id)}`;
  const unconfigured = st === "unconfigured";
  return (
    <>
      <TR data-provider-row={r.id} data-provider-state={st} className={cn(open && "bg-surface-2/40")}>
        <TD className="pr-0">
          <button type="button" onClick={onToggle} aria-expanded={open} aria-label={t(open ? "collapse" : "expand", { name: r.name })}
            className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-surface-2 hover:text-foreground" data-expand-provider={r.id}>
            {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </button>
        </TD>
        <TD className="whitespace-nowrap">
          <button type="button" onClick={onToggle} className="inline-flex items-center gap-2 text-left">
            <ProviderLogo id={r.id} className="size-7 rounded text-[9px]" />
            <span className="flex flex-col">
              <span className="font-medium leading-tight">{r.name}</span>
              <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground" title={t("col.type")}>
                <span className={r.group === "sandbox" ? "text-st-provisioning" : ""}>{r.group === "sandbox" ? tp("groupSandbox") : tp("groupVps")}</span> · <span className="font-mono">{r.tier}</span>
              </span>
            </span>
          </button>
        </TD>
        <TD>
          <span className="flex flex-col items-start gap-1 whitespace-nowrap">
            <Badge variant={STATE_TONE[st]}>{t(`state.${st}`)}</Badge>
            {r.open_alerts > 0 && <span className="text-[11px] text-st-warning" title={tp("col.alerts")}>{t("alertsN", { n: r.open_alerts })}</span>}
          </span>
        </TD>
        <TD><AccountChips r={r} /></TD>
        <TD className="hidden 2xl:table-cell">{unconfigured ? <span className="text-muted-foreground">—</span> : <StrategyBadge s={r.strategy} />}</TD>
        <TD className="hidden max-w-[11rem] 2xl:table-cell">
          {r.primary_account ? (
            <span className="flex flex-col">
              <span className="truncate text-[13px]" title={r.primary_account.label}>{r.primary_account.label}</span>
              <span className="text-[11px] text-muted-foreground">#{r.primary_account.priority}</span>
            </span>
          ) : <span className="text-muted-foreground">—</span>}
        </TD>
        <TD><BalanceCell r={r} /></TD>
        <TD><Usage r={r} /></TD>
        {sandboxCols && (
          <TD className="hidden whitespace-nowrap text-[12.5px] lg:table-cell">
            {r.templates_known ? <>{t("templatesN", { n: r.templates_known })}{r.templates_missing ? <Badge variant="red" className="ml-1" title={t("templatesMissingHint")}>{t("templatesMissing", { n: r.templates_missing })}</Badge> : null}</> : <span className="text-muted-foreground">—</span>}
          </TD>
        )}
        <TD className="hidden whitespace-nowrap text-[12.5px] text-muted-foreground 2xl:table-cell">{r.last_check_at ? relTime(r.last_check_at) : "—"}</TD>
        <TD className={cn("sticky right-0 whitespace-nowrap text-right", open ? "bg-surface-2" : "bg-card")}>
          <span className="inline-flex items-center gap-1.5">
            <Button size="xs" variant={unconfigured ? "default" : "outline"} onClick={onAdd} data-add-key={r.id} title={unconfigured ? t("connect") : t("addKey")}>
              <Plus /> <span className={unconfigured ? "" : "hidden xl:inline"}>{unconfigured ? t("connect") : t("addKey")}</span>
            </Button>
            <Link href={href} className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-surface-2 hover:text-foreground" aria-label={tp("openProvider", { name: r.name })} title={t("openDetail")}>
              <ExternalLink className="size-3.5" />
            </Link>
          </span>
        </TD>
      </TR>
      {open && (
        <TR className="hover:bg-transparent" data-provider-accounts-row={r.id}>
          <TD colSpan={cols} className="bg-surface-2/25 px-3 py-3">
            {/* w-0 + min-w-full: bảng con không kéo rộng bảng ngoài; tự cuộn ngang trong khung của nó */}
            <div className="w-0 min-w-full"><AccountsSubTable provider={r.id} name={r.name} sandbox={r.group === "sandbox"} onAdd={onAdd} /></div>
          </TD>
        </TR>
      )}
    </>
  );
}

const byPriority = (a: ProviderAccount, b: ProviderAccount) => a.priority - b.priority || a.id.localeCompare(b.id);

/** Bảng API key của một provider (mở tại chỗ, và là tab đầu tiên của trang chi tiết provider). */
export function AccountsSubTable({ provider, name, sandbox, onAdd, compact = true }: { provider: string; name: string; sandbox: boolean; onAdd?: () => void; compact?: boolean }) {
  const t = useTranslations("ptable");
  const tp = useTranslations("pa");
  const money = useMoney();
  const { relTime, dateTime } = useFmt();
  const { data, error, mutate } = useApi<AdminProviderDetail>(paths.adminProvider(provider), { refreshInterval: 20000 });
  const { data: sbx } = useApi<SandboxAccountsView>(sandbox ? paths.providerSandbox(provider) : null, { refreshInterval: 15000 });
  const { run, pending } = useAction();
  const [editId, setEditId] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState(false);
  if (error) return <ErrorBox error={error} retry={() => mutate()} />;
  if (!data) return <LoadingRows rows={2} />;
  const accounts = [...(data.accounts ?? [])].sort(byPriority);
  const slot = new Map<string, SandboxAccountRow>((sbx?.accounts ?? []).map((a) => [a.id, a]));
  const rv = [startsWith(paths.adminProvider(provider)), paths.adminProviders];
  const add = onAdd ?? (() => setAdding(true));

  // Đổi thứ tự: hai key khác ưu tiên → đổi chỗ (2 PATCH); trùng → đánh số lại 1..n (chỉ PATCH key đổi số).
  const applyOrder = async (order: ProviderAccount[], id: string) => {
    const patches = order.map((a, i) => ({ a, p: i + 1 })).filter((x) => x.a.priority !== x.p);
    await run(`prio:${id}`, async () => {
      for (const x of patches) await api.updateProviderAccount(provider, x.a.id, { priority: x.p });
      return patches.length;
    }, { success: t("orderSaved"), revalidate: rv });
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= accounts.length) return;
    const a = accounts[i], b = accounts[j];
    if (a.priority !== b.priority) {
      return run(`prio:${a.id}`, async () => {
        await api.updateProviderAccount(provider, a.id, { priority: b.priority });
        await api.updateProviderAccount(provider, b.id, { priority: a.priority });
        return true;
      }, { success: t("orderSaved"), revalidate: rv });
    }
    const order = [...accounts];
    [order[i], order[j]] = [order[j], order[i]];
    return applyOrder(order, a.id);
  };
  const makePrimary = (i: number) => {
    const a = accounts[i];
    const others = accounts.filter((x) => x.id !== a.id);
    const minOther = Math.min(99, ...others.map((x) => x.priority));
    if (minOther > 1) return run(`prio:${a.id}`, () => api.updateProviderAccount(provider, a.id, { priority: minOther - 1 }), { success: t("primarySaved", { label: a.label }), revalidate: rv });
    return applyOrder([a, ...others], a.id);
  };
  const state = (a: ProviderAccount, action: "enable" | "disable") => run(`${action}:${a.id}`, () => api.setProviderAccountState(provider, a.id, action), { success: tp(`toast.${action}`), revalidate: rv });
  const test = (a: ProviderAccount) => run(`test:${a.id}`, () => api.testProviderAccount(provider, a.id), {
    success: (r) => (r.ok ? (r.balance_error ? tp("toast.testOkBalanceFail", { ms: r.latency_ms, error: r.balance_error }) : tp("toast.testOk", { ms: r.latency_ms })) : tp("toast.testFail", { error: r.error ?? r.error_class ?? "?" })),
    revalidate: [...rv, startsWith(paths.providerAccount(provider, a.id))],
  });
  const primaryId = accounts.find((a) => a.enabled && a.stats?.eligible)?.id;
  const editing = accounts.find((a) => a.id === editId) ?? null;

  return (
    <div data-accounts-subtable={provider}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <p className="text-[13px] font-medium">{t("keysOf", { name, n: accounts.length })}</p>
        <span className="text-[12px] text-muted-foreground">{t("rotationHint", { s: tp(`strategy.${data.strategy_config?.effective_strategy ?? data.strategy}`) })}</span>
        <span className="ml-auto flex items-center gap-2">
          {sandbox && compact && <Link href={`/infra/providers/${encodeURIComponent(provider)}?tab=sandbox`} className="text-[12.5px] text-primary hover:underline" data-template-matrix-link>{t("templateMatrix")}</Link>}
          {compact && <Link href={`/infra/providers/${encodeURIComponent(provider)}`} className="text-[12.5px] text-primary hover:underline">{t("openDetail")}</Link>}
          <Button size="xs" onClick={add} data-add-key-inline={provider}><Plus /> {t("addKey")}</Button>
        </span>
      </div>
      {accounts.length === 0 ? (
        <div className="rounded-md border border-dashed border-border px-4 py-5 text-center text-[13px] text-muted-foreground">
          <p>{t("noKeysLong", { name })}</p>
          <Button size="sm" className="mt-2" onClick={add}><Plus /> {t("addKey")}</Button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-border bg-background">
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH>{tp("col.priority")}</TH>
                <TH>{tp("col.label")}</TH>
                <TH className="hidden xl:table-cell">{t("col.key")}</TH>
                <TH>{tp("col.status")}</TH>
                <TH>{sandbox ? tp("sbx.credit") : tp("col.balance")}</TH>
                <TH className="hidden sm:table-cell">{tp("col.runway")}</TH>
                <TH className="hidden lg:table-cell">{t("col.expiry")}</TH>
                <TH>{sandbox ? t("col.slots") : t("col.usage")}</TH>
                <TH className="hidden 2xl:table-cell">{t("col.groups")}</TH>
                <TH className="hidden 2xl:table-cell">{t("col.lastUsed")}</TH>
                <TH className="sticky right-0 bg-background text-right">{t("col.actions")}</TH>
              </TR>
            </THead>
            <TBody>
              {accounts.map((a, i) => {
                const s = a.stats;
                const sr = slot.get(a.id);
                const soonest = [a.token_expires_at, a.credit_expires_at, a.trial_ends_at, a.contract_ends_at].filter(Boolean).sort()[0];
                const busy = !!pending && pending.endsWith(a.id);
                const archived = a.status === "archived";
                const err = a.last_error ? `${a.last_error_class ? `[${a.last_error_class}] ` : ""}${a.last_error}` : a.status_reason ?? s?.ineligible;
                const used = sr ? sr.group_running + sr.in_flight : (s?.group_running ?? 0) + (s?.in_flight ?? 0);
                const lim = sr?.concurrent_limit ?? a.limits?.concurrent_sandboxes?.limit;
                return (
                  <TR key={a.id} data-key-row={a.id} data-key-status={a.status}>
                    <TD className="whitespace-nowrap">
                      <span className="inline-flex items-center gap-0.5">
                        <span className="w-7 font-mono text-[12.5px]">#{a.priority}</span>
                        <Button size="xs" variant="ghost" className="size-6 p-0" disabled={i === 0 || !!pending} onClick={() => move(i, -1)} aria-label={t("moveUp", { label: a.label })} data-move-up={a.id}><ArrowUp className="size-3.5" /></Button>
                        <Button size="xs" variant="ghost" className="size-6 p-0" disabled={i === accounts.length - 1 || !!pending} onClick={() => move(i, 1)} aria-label={t("moveDown", { label: a.label })}><ArrowDown className="size-3.5" /></Button>
                      </span>
                    </TD>
                    <TD className="min-w-[9rem]">
                      <button type="button" className="text-left text-[13px] font-medium hover:underline" onClick={() => setEditId(a.id)}>{a.label}</button>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                        {a.id === primaryId && <Badge variant="green" title={t("primaryHint")}><Star className="size-3" />{t("primary")}</Badge>}
                        {a.credential_source === "env" && <Badge variant="outline" title={tp("envHint")}>env</Badge>}
                        {a.external_id && <Mono className="text-[11px]">{a.external_id}</Mono>}
                        {a.limit_group && <span className="2xl:hidden" title={tp("limitGroupHint")}>· {tp("limitGroupTag", { g: a.limit_group })}</span>}
                      </span>
                    </TD>
                    <TD className="hidden whitespace-nowrap xl:table-cell"><span title={a.key_fingerprint}><Mono className="text-[11.5px] text-muted-foreground">{maskFp(a.key_fingerprint)}</Mono></span></TD>
                    <TD>
                      <span title={err || undefined} className="inline-flex flex-col">
                        <AccountStatusChip status={a.status} reason={err} cooldownUntil={a.cooldown_until} />
                        {err && a.status !== "active" && <span className="mt-0.5 line-clamp-1 max-w-[12rem] text-[11px] text-muted-foreground">{err}</span>}
                      </span>
                    </TD>
                    <TD className="whitespace-nowrap">
                      {a.credit_remaining !== undefined && a.balance === undefined ? (
                        <span className="flex flex-col"><span className="font-mono text-[13px]">{money(s?.balance_effective ?? a.credit_remaining, a.currency)}</span>
                          {a.credit_total ? <span className="text-[11px] text-muted-foreground">{t("ofTotal", { total: money(a.credit_total, a.currency) })}</span> : null}</span>
                      ) : s?.balance_effective !== undefined ? <span className="font-mono text-[13px]">{money(s.balance_effective, a.currency)}</span> : <span className="text-muted-foreground">—</span>}
                    </TD>
                    <TD className="hidden sm:table-cell"><Runway days={s?.runway_days} /></TD>
                    <TD className="hidden lg:table-cell"><Expiry iso={soonest} /></TD>
                    <TD className="whitespace-nowrap text-[12.5px]">
                      {sandbox ? (lim ? (
                        <span className="flex w-24 flex-col gap-1"><Progress value={(used / lim) * 100} warnAt={80} dangerAt={95} /><span className="font-mono text-[11px] text-muted-foreground">{used}/{lim}</span></span>
                      ) : <span className="text-muted-foreground">{t("slotsNoLimit", { n: used })}</span>) : t("hosts", { n: s?.hosts_live ?? 0 })}
                    </TD>
                    <TD className="hidden 2xl:table-cell">
                      <span className="flex flex-wrap gap-1">
                        {a.limit_group && <Badge variant="blue" title={tp("limitGroupHint")}>{tp("limitGroupTag", { g: a.limit_group })}</Badge>}
                        {a.billing_group && <Badge variant="outline" title={tp("billingGroupHint")}>{a.billing_group}</Badge>}
                        {!a.limit_group && !a.billing_group && <span className="text-muted-foreground">—</span>}
                      </span>
                    </TD>
                    <TD className="hidden whitespace-nowrap text-[12px] text-muted-foreground 2xl:table-cell" title={a.last_ok_at ? dateTime(a.last_ok_at) : undefined}>{a.last_ok_at ? relTime(a.last_ok_at) : "—"}</TD>
                    <TD className="sticky right-0 whitespace-nowrap bg-background text-right">
                      <span className="inline-flex flex-nowrap justify-end gap-1" data-key-actions>
                        <Button size="xs" variant="outline" disabled={busy || archived} onClick={() => test(a)} title={tp("action.test")} data-test-key={a.id}><RefreshCw className={cn(busy && pending?.startsWith("test") && "animate-spin")} /><span className="hidden 2xl:inline">{tp("action.test")}</span></Button>
                        {a.enabled
                          ? <Button size="xs" variant="outline" disabled={busy || archived} onClick={() => state(a, "disable")} title={tp("action.disable")}><Pause /><span className="hidden 2xl:inline">{tp("action.disable")}</span></Button>
                          : <Button size="xs" variant="outline" disabled={busy} onClick={() => state(a, "enable")} title={tp("action.enable")}><Play /><span className="hidden 2xl:inline">{tp("action.enable")}</span></Button>}
                        <Button size="xs" variant="outline" disabled={!!pending || i === 0 || archived} onClick={() => makePrimary(i)} title={t("setPrimary")} data-set-primary={a.id}><Star /><span className="hidden 2xl:inline">{t("setPrimary")}</span></Button>
                        <Button size="xs" variant="outline" onClick={() => setEditId(a.id)} title={t("edit")} data-edit-key={a.id}><Pencil /><span className="hidden 2xl:inline">{t("edit")}</span></Button>
                        {!archived && <DeleteAccountButton provider={provider} a={a} onDeleted={() => setEditId(null)} />}
                      </span>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </div>
      )}
      {!onAdd && <AddAccountDialog provider={provider} providerName={name} sandbox={sandbox} open={adding} onOpenChange={setAdding} onCreated={(id) => setEditId(id)} />}
      <AccountDrawer provider={provider} account={editing} sandbox={sandbox} onClose={() => setEditId(null)} />
    </div>
  );
}

/** Vân tay khoá rút gọn (không bao giờ có khoá thật): "sha256:3f9a1c0e2b7d" → "sha256:3f9a…2b7d". */
export function maskFp(fp?: string) {
  if (!fp) return "—";
  const [pre, rest] = fp.includes(":") ? [fp.slice(0, fp.indexOf(":") + 1), fp.slice(fp.indexOf(":") + 1)] : ["", fp];
  return rest.length > 10 ? `${pre}${rest.slice(0, 4)}…${rest.slice(-4)}` : fp;
}
