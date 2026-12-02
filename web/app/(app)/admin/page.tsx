"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Activity, AlertTriangle, Ban, FilterX, Gift, Plus, Save, ShieldAlert, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { api, paths } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { WORKSPACE_KEY_SCOPES, type AbuseAction, type AbuseReport, type AbuseStatus, type AdminSystem, type AdminUser, type AdminWorkspaceRow, type Agent, type ApiKey, type BoxmesEvent, type Health, type List, type Quotas, type SchedJob, type Settings } from "@/lib/types";
import { usePlanLabel } from "@/components/boxmes/workspace";
import { cn } from "@/lib/utils";
import { useFmt } from "@/lib/format";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ConfirmButton } from "@/components/boxmes/confirm";
import { CopyButton } from "@/components/boxmes/code-block";
import { Dot, Mono } from "@/components/boxmes/status";
import { Empty, ErrorBox, LoadingRows, PageHeader } from "@/components/boxmes/page";

function SystemTab() {
  const { data, error } = useApi<AdminSystem>(paths.adminSystem, { refreshInterval: 15000 });
  const { data: health } = useApi<Health>(paths.health);
  const t = useTranslations("admin");
  const tc = useTranslations("common");
  const f = useFmt();
  if (error) return <ErrorBox error={error} />;
  if (!data) return <LoadingRows />;
  const tone = (s: string) => (s === "ok" ? "green" : s === "degraded" ? "yellow" : "red") as "green" | "yellow" | "red";
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card className="p-4"><p className="text-xs text-muted-foreground">{t("version")}</p><p className="mt-1 font-mono text-lg">{data.version}</p></Card>
        <Card className="p-4"><p className="text-xs text-muted-foreground">{t("uptime")}</p><p className="mt-1 font-mono text-lg">{f.seconds(data.uptime_s)}</p></Card>
        <Card className="p-4"><p className="text-xs text-muted-foreground">{t("health")}</p><p className="mt-1 text-lg">{health?.ok ? <span className="text-st-running">{t("ok")}</span> : <span className="text-st-error">{t("fail")}</span>}</p></Card>
        <Card className="p-4"><p className="text-xs text-muted-foreground">{t("dbBurst")}</p><p className="mt-1 break-words font-mono text-lg">{data.db ?? "—"} · {data.auto_burst ? t("on") : t("off")}</p></Card>
      </div>
      <Card>
        <Table>
          <THead><TR className="hover:bg-transparent"><TH>{t("component")}</TH><TH>{tc("status")}</TH><TH className="hidden md:table-cell">{t("detail")}</TH><TH className="text-right">{t("latency")}</TH></TR></THead>
          <TBody>
            {data.components.map((c) => (
              <TR key={c.name}>
                <TD><Mono>{c.name}</Mono></TD>
                <TD><Badge variant={tone(c.status)}><Dot tone={tone(c.status)} />{["ok", "degraded", "down"].includes(c.status) ? t(`compStatus.${c.status}`) : c.status}</Badge></TD>
                <TD className="hidden text-[13px] text-muted-foreground md:table-cell">{c.detail ?? ""}</TD>
                <TD className={cn("text-right font-mono text-[13px]", c.latency_ms > 500 && "text-st-warning")}>{c.latency_ms < 1 ? c.latency_ms.toFixed(2) : Math.round(c.latency_ms)} ms</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>
    </div>
  );
}

function JobsTab() {
  const { data, error } = useApi<List<SchedJob>>(paths.adminJobs, { refreshInterval: 10000 });
  const t = useTranslations("admin");
  const tc = useTranslations("common");
  const f = useFmt();
  if (error) return <ErrorBox error={error} />;
  if (!data) return <LoadingRows />;
  if (!data.items.length) return <Empty title={t("noJobs")} />;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] text-muted-foreground">{t("jobsDesc")}</p>
      <Card>
        <Table>
          <THead><TR className="hover:bg-transparent"><TH>{t("colJob")}</TH><TH>{t("colEvery")}</TH><TH>{t("colLastRun")}</TH><TH>{tc("status")}</TH><TH>{t("colDuration")}</TH><TH className="text-right">{t("colRuns")}</TH></TR></THead>
          <TBody>
            {data.items.map((j) => (
              <TR key={j.name}>
                <TD><Mono>{j.name}</Mono></TD>
                <TD className="whitespace-nowrap text-[13px]">{t("every", { time: f.seconds(j.interval_s) })}</TD>
                <TD className="whitespace-nowrap text-[13px] text-muted-foreground">{f.relTime(j.last_run_at)}</TD>
                <TD>
                  <Badge variant={j.last_status === "ok" ? "green" : j.last_status ? "red" : "gray"}>{j.last_status === "ok" ? t("jobOk") : j.last_status || t("neverRan")}</Badge>
                  {j.last_error && <p className="mt-1 max-w-[320px] text-xs text-st-error">{j.last_error}</p>}
                </TD>
                <TD className="whitespace-nowrap font-mono text-[13px]">{f.ms(j.duration_ms)}</TD>
                <TD className="text-right font-mono text-[13px]">{f.num(j.runs)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>
    </div>
  );
}

function AuditTab() {
  const [actor, setActor] = React.useState("");
  const [type, setType] = React.useState("");
  const { data, error } = useApi<List<BoxmesEvent>>(paths.adminAudit({ actor: actor || undefined, type: type || undefined }));
  const t = useTranslations("admin");
  const tc = useTranslations("common");
  const { dateTime } = useFmt();
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Input value={actor} onChange={(e) => setActor(e.target.value)} placeholder={t("actorPh")} aria-label={t("colActor")} className="font-mono sm:w-64" />
        <Select value={type} onChange={(e) => setType(e.target.value)} aria-label={t("colType")}>
          <option value="">{t("anyType")}</option>
          {["box", "exec", "agent", "key", "secret", "host", "provider", "approval", "budget", "settings", "emergency", "terminal"].map((t) => <option key={t} value={t}>{t}.*</option>)}
        </Select>
        {(actor || type) && <Button size="sm" variant="ghost" onClick={() => { setActor(""); setType(""); }}><FilterX /> {tc("clearFilters")}</Button>}
      </div>
      {error ? <ErrorBox error={error} /> : !data ? <LoadingRows /> : !data.items.length ? <Empty title={t("noEvents")} /> : (
        <Card>
          <Table>
            <THead><TR className="hover:bg-transparent"><TH>{tc("time")}</TH><TH>{t("colActor")}</TH><TH>{t("colType")}</TH><TH>{t("colMessage")}</TH></TR></THead>
            <TBody>
              {data.items.slice(0, 200).map((e) => (
                <TR key={e.id}>
                  <TD className="whitespace-nowrap text-[13px] text-muted-foreground">{dateTime(e.ts)}</TD>
                  <TD className="whitespace-nowrap"><Mono>{e.actor}</Mono></TD>
                  <TD><Badge variant={e.type.includes("fail") || e.type.startsWith("emergency") ? "red" : "outline"} className="font-mono">{e.type}</Badge></TD>
                  <TD className="min-w-[240px] text-[13px]">{e.message}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

function KeysTab() {
  const { data, error } = useApi<List<ApiKey>>(paths.keys);
  const { data: agents } = useApi<List<Agent>>(paths.agents);
  const { run, pending } = useAction();
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  // v2.0/v2.1: phạm vi key workspace; billing:write (v2.1) = mua credit, tự nạp, cổng thanh toán.
  const [scopes, setScopes] = React.useState<string[]>(["admin"]);
  const [created, setCreated] = React.useState<ApiKey | null>(null);
  const t = useTranslations("admin");
  const tc = useTranslations("common");
  const ta = useTranslations("agentDetail");
  const { relTime } = useFmt();
  const agentName = (id: string | null) => (id ? agents?.items.find((a) => a.id === id)?.name ?? id : null);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <LoadingRows />;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setCreated(null); setName(""); setScopes(["admin"]); } }}>
          <DialogTrigger asChild><Button size="sm"><Plus /> {t("createAdminKey")}</Button></DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>{t("createAdminKey")}</DialogTitle><DialogDescription>{t("adminKeyDesc")}</DialogDescription></DialogHeader>
            {!created ? (
              <>
                <Field label={ta("keyName")}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("keyNamePh")} /></Field>
                <div className="flex flex-col gap-1.5" data-key-scopes>
                  <span className="text-[13px] font-medium">{ta("scopes")}</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {WORKSPACE_KEY_SCOPES.map((s) => (
                      <label key={s} className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-[12.5px]">
                        <input type="checkbox" className="accent-primary" checked={scopes.includes(s)} onChange={(e) => setScopes((x) => (e.target.checked ? [...x, s] : x.filter((y) => y !== s)))} />
                        <span className="font-mono">{s}</span>
                      </label>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">{t("scopesHint")}</p>
                </div>
                <DialogFooter><Button disabled={!name || !scopes.length || !!pending} onClick={async () => { const k = await run("k", () => api.createKey({ name, agent_id: null, scopes }), { revalidate: [paths.keys] }); if (k) setCreated(k); }}>{tc("create")}</Button></DialogFooter>
              </>
            ) : (
              <div className="rounded-lg border border-st-warning/40 bg-st-warning/5 p-3">
                <p className="flex items-center gap-1.5 text-[13px] font-medium text-st-warning"><AlertTriangle className="size-4 shrink-0" /> {t("onceOnly")}</p>
                <div className="mt-2 flex items-center gap-2"><code className="min-w-0 flex-1 truncate rounded border border-border bg-background px-2 py-1.5 font-mono text-[13px]">{created.key}</code><CopyButton text={created.key ?? ""} label={tc("copyKey")} /></div>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
      <Card>
        <Table>
          <THead><TR className="hover:bg-transparent"><TH>{tc("name")}</TH><TH>{ta("prefix")}</TH><TH>{tc("agent")}</TH><TH>{ta("scopes")}</TH><TH>{ta("lastUsed")}</TH><TH className="text-right">{tc("status")}</TH></TR></THead>
          <TBody>
            {data.items.map((k) => (
              <TR key={k.id}>
                <TD className="text-[13px]">{k.name}</TD>
                <TD><Mono>{k.prefix}…</Mono></TD>
                <TD>{agentName(k.agent_id) ? <Link href={`/agents/${k.agent_id}`} className="font-mono text-[12.5px] hover:text-primary">{agentName(k.agent_id)}</Link> : <Badge variant="yellow">{t("adminBadge")}</Badge>}</TD>
                <TD><div className="flex flex-wrap gap-1">{k.scopes.map((s) => <Badge key={s} variant="outline" className="font-mono">{s}</Badge>)}</div></TD>
                <TD className="whitespace-nowrap text-[13px] text-muted-foreground">{relTime(k.last_used_at)}</TD>
                <TD className="text-right">
                  {k.revoked_at ? <Badge variant="gray">{t("revoked")}</Badge> : (
                    <ConfirmButton size="xs" variant="outline" destructive title={t("revokeTitle", { prefix: k.prefix })} desc={k.scopes.includes("admin") ? t("revokeAdminDesc") : t("revokeAgentDesc")} confirmLabel={ta("revoke")}
                      onConfirm={() => run("r", () => api.revokeKey(k.id), { success: t("revoked"), revalidate: [paths.keys] })}>{ta("revoke")}</ConfirmButton>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>
    </div>
  );
}

/** Khoá quota đã biết → đơn vị ("@box"/"@request" = dịch theo admin.unit). */
const QUOTA_UNITS: Record<string, string> = {
  max_boxes_per_agent: "@box",
  max_concurrent_boxes: "@box",
  max_cpu_per_box: "vCPU",
  max_ram_mb_per_box: "MB",
  max_disk_gb_per_box: "GB",
  rate_limit_per_minute: "@request",
  max_spend_day_usd: "USD",
};

function QuotaForm({ initial }: { initial: Quotas }) {
  const [q, setQ] = React.useState(initial);
  const { run, pending } = useAction();
  const t = useTranslations("admin");
  const keys = Object.keys(initial).filter((k) => typeof initial[k] === "number");
  return (
    <Card>
      <CardHeader><CardTitle>{t("tabs.quotas")}</CardTitle><CardDescription>{t("quotasDesc")}</CardDescription></CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {keys.map((k) => {
          const known = k in QUOTA_UNITS;
          const label = known ? t(`quota.${k}`) : k;
          const rawUnit = QUOTA_UNITS[k] ?? "";
          const unit = rawUnit.startsWith("@") ? t(`unit.${rawUnit.slice(1)}`) : rawUnit;
          return (
            <Field key={k} label={label} hint={<><span className="font-mono">{k}</span>{unit ? ` · ${unit}` : ""}</>}>
              <Input type="number" min={0} step={k.endsWith("_usd") ? 0.5 : 1} value={q[k]} onChange={(e) => setQ((x) => ({ ...x, [k]: Number(e.target.value) }))} className="font-mono" />
            </Field>
          );
        })}
        <div className="flex justify-end sm:col-span-2 lg:col-span-3">
          <Button disabled={JSON.stringify(q) === JSON.stringify(initial) || !!pending} onClick={() => run("q", () => api.saveQuotas(q), { success: t("savedQuotas"), revalidate: [paths.adminQuotas] })}><Save /> {t("saveQuotas")}</Button>
        </div>
      </CardContent>
    </Card>
  );
}

function QuotasTab() {
  const { data, error } = useApi<Quotas>(paths.adminQuotas, { refreshInterval: 0 });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <LoadingRows />;
  return <QuotaForm key={JSON.stringify(data)} initial={data} />;
}

function FeaturesTab() {
  const { data: s, error } = useApi<Settings>(paths.settings);
  const { run, pending } = useAction();
  const [msg, setMsg] = React.useState<string | null>(null);
  const t = useTranslations("admin");
  if (error) return <ErrorBox error={error} />;
  if (!s) return <LoadingRows />;
  const message = msg ?? s.maintenance.message;
  const save = (next: Settings, success: string) => run("s", () => api.saveSettings(next), { success, revalidate: [paths.settings] });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader><CardTitle>{t("features")}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-2">
          <label className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5 text-[13px] opacity-80">
            <span className="min-w-0">{t("gpu")}<span className="block text-xs text-muted-foreground">{t("gpuHint")}</span></span>
            <span className="flex items-center gap-2"><Badge variant="outline" className="font-mono">P5</Badge><Switch checked={false} disabled aria-label="GPU (P5)" /></span>
          </label>
        </CardContent>
      </Card>
      <Card className={cn(s.maintenance.enabled && "border-st-warning/50")}>
        <CardHeader><CardTitle>{t("maintenance")}</CardTitle><CardDescription>{t("maintenanceDesc")}</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-3">
          <label className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5 text-[13px]">
            <span className="font-medium">{s.maintenance.enabled ? t("underMaintenance") : t("normal")}</span>
            <Switch checked={s.maintenance.enabled} disabled={!!pending} onCheckedChange={(c) => save({ ...s, maintenance: { enabled: c, message } }, c ? t("maintenanceOn") : t("maintenanceOff"))} />
          </label>
          <Field label={t("bannerMessage")}><Textarea rows={2} value={message} onChange={(e) => setMsg(e.target.value)} /></Field>
          <div className="flex justify-end"><Button size="sm" variant="secondary" disabled={message === s.maintenance.message || !!pending} onClick={() => save({ ...s, maintenance: { ...s.maintenance, message } }, t("messageSaved"))}><Save /> {t("saveMessage")}</Button></div>
        </CardContent>
      </Card>
    </div>
  );
}

function UsersTab() {
  const { data, error } = useApi<List<AdminUser>>(paths.adminUsers);
  const t = useTranslations("admin");
  const { relTime } = useFmt();
  if (error) return <ErrorBox error={error} />;
  if (!data) return <LoadingRows />;
  const roleTone: Record<string, "yellow" | "blue" | "gray"> = { owner: "yellow", admin: "blue", member: "gray", viewer: "gray" };
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <Table>
          <THead><TR className="hover:bg-transparent"><TH>{t("colUser")}</TH><TH>{t("colRole")}</TH><TH>{t("colWorkspaces")}</TH><TH>{t("colNote")}</TH></TR></THead>
          <TBody>
            {data.items.map((u) => (
              <TR key={u.id}>
                <TD><p className="text-[13px] font-medium">{u.name || u.email}</p>{u.name && <Mono className="text-muted-foreground">{u.email}</Mono>}</TD>
                <TD>{(() => { const role = u.platform_admin ? "admin" : (u.workspaces?.[0]?.role ?? "member"); return <Badge variant={roleTone[role] ?? "gray"}>{roleTone[role] ? t(`role.${role}`) : role}</Badge>; })()}</TD>
                <TD className="text-[13px]">{u.workspaces?.length ? u.workspaces.map((w) => `${w.name} (${w.role})`).join(", ") : "—"}</TD>
                <TD className="text-[13px] text-muted-foreground">{u.email_verified === false ? t("emailUnverified") : u.last_login_at ? t("lastLogin", { time: relTime(u.last_login_at) }) : "—"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>
      <p className="text-xs text-muted-foreground">{t("usersNote")}</p>
    </div>
  );
}

/** v2.1: tặng / trừ credit cho một workspace (POST /v1/admin/workspaces/{id}/credits). */
function GrantCreditsDialog({ ws, onDone }: { ws: AdminWorkspaceRow; onDone: () => void }) {
  const t = useTranslations("admin");
  const tc = useTranslations("common");
  const { run, pending } = useAction();
  const [open, setOpen] = React.useState(false);
  const [amount, setAmount] = React.useState("10");
  const [reason, setReason] = React.useState("");
  const [type, setType] = React.useState<"" | "grant" | "adjust" | "topup">("");
  const [days, setDays] = React.useState("");
  const idem = React.useMemo(() => (open ? crypto.randomUUID() : ""), [open]);
  const amt = Number(amount);
  const valid = Number.isFinite(amt) && amt !== 0 && reason.trim().length > 0;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="xs" variant="outline" data-grant-credits={ws.id}><Gift /> {t("grantCredits")}</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("grantTitle", { name: ws.name })}</DialogTitle><DialogDescription>{t("grantDesc")}</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("grantAmount")} hint={t("grantAmountHint")}><Input type="number" step={1} value={amount} onChange={(e) => setAmount(e.target.value)} className="font-mono" /></Field>
          <Field label={t("grantType")}>
            <Select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
              <option value="">{t("grantTypeAuto")}</option>
              <option value="grant">{t("grantTypeGrant")}</option>
              <option value="adjust">{t("grantTypeAdjust")}</option>
              <option value="topup">{t("grantTypeTopup")}</option>
            </Select>
          </Field>
          <Field label={t("grantReason")} className="sm:col-span-2"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("grantReasonPh")} maxLength={200} /></Field>
          <Field label={t("grantExpires")} hint={t("grantExpiresHint")}><Input type="number" min={0} value={days} onChange={(e) => setDays(e.target.value)} className="font-mono" /></Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>{tc("cancel")}</Button>
          <Button
            disabled={!valid || !!pending}
            onClick={async () => {
              const r = await run("grant", () => api.adminGrantCredits(ws.id, { amount_usd: amt, reason: reason.trim(), ...(type ? { type } : {}), ...(Number(days) > 0 ? { expires_in_days: Number(days) } : {}), idempotency_key: idem }), { success: t("granted") });
              if (r) { setOpen(false); setReason(""); onDone(); }
            }}
          >
            {t("grantSubmit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** v2.2 (M18): kill switch — khoá workspace (ngủ mọi box đang chạy, email cho owner). */
function SuspendDialog({ ws, onDone }: { ws: AdminWorkspaceRow; onDone: () => void }) {
  const t = useTranslations("admin");
  const tc = useTranslations("common");
  const { run, pending } = useAction();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [keep, setKeep] = React.useState(false);
  const [notify, setNotify] = React.useState(true);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="xs" variant="outline" className="text-st-error" data-suspend-ws={ws.id}><Ban /> {t("suspend")}</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("suspendTitle", { name: ws.name })}</DialogTitle><DialogDescription>{t("suspendDesc")}</DialogDescription></DialogHeader>
        <Field label={t("suspendReason")}><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("suspendReasonPh")} maxLength={500} rows={3} /></Field>
        <label className="flex items-center justify-between gap-3 text-[13px]">{t("suspendKeepBoxes")}<Switch checked={keep} onCheckedChange={setKeep} /></label>
        <label className="flex items-center justify-between gap-3 text-[13px]">{t("suspendNotify")}<Switch checked={notify} onCheckedChange={setNotify} /></label>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>{tc("cancel")}</Button>
          <Button
            variant="destructive"
            disabled={!reason.trim() || !!pending}
            onClick={async () => {
              const r = await run("suspend", () => api.adminSuspendWorkspace(ws.id, { reason: reason.trim(), keep_boxes: keep, notify_owner: notify }), { success: (v) => t("suspended", { n: v.boxes_slept.length }) });
              if (r) { setOpen(false); setReason(""); onDone(); }
            }}
          >
            <Ban /> {t("suspendSubmit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UnsuspendButton({ ws, onDone }: { ws: AdminWorkspaceRow; onDone: () => void }) {
  const t = useTranslations("admin");
  const { run } = useAction();
  return (
    <ConfirmButton size="xs" variant="outline" data-unsuspend-ws={ws.id} title={t("unsuspendTitle", { name: ws.name })} desc={t("unsuspendDesc")} confirmLabel={t("unsuspend")}
      onConfirm={async () => { const r = await run("unsuspend", () => api.adminUnsuspendWorkspace(ws.id), { success: t("unsuspended") }); if (r) onDone(); }}>
      <ShieldCheck /> {t("unsuspend")}
    </ConfirmButton>
  );
}

const ABUSE_ACTIONS: AbuseAction[] = ["noted", "dismiss", "sleep_box", "terminate_box", "suspend_workspace"];

function ResolveAbuse({ r, onDone }: { r: AbuseReport; onDone: () => void }) {
  const t = useTranslations("admin");
  const tc = useTranslations("common");
  const { run, pending } = useAction();
  const [open, setOpen] = React.useState(false);
  const [action, setAction] = React.useState<AbuseAction>("noted");
  const [note, setNote] = React.useState("");
  const needsBox = action === "sleep_box" || action === "terminate_box";
  const blocked = (needsBox && !r.box_id) || (action === "suspend_workspace" && !r.workspace_id);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="xs" variant="outline" data-resolve-abuse={r.id}>{t("abuseResolve")}</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("abuseResolveTitle")}</DialogTitle><DialogDescription>{r.summary}</DialogDescription></DialogHeader>
        <Field label={t("abuseAction")}>
          <Select value={action} onChange={(e) => setAction(e.target.value as AbuseAction)}>
            {ABUSE_ACTIONS.map((a) => <option key={a} value={a}>{t(`abuseActions.${a}`)}</option>)}
          </Select>
        </Field>
        {blocked && <p className="text-[13px] text-st-error">{t(needsBox ? "abuseNoBox" : "abuseNoWs")}</p>}
        <Field label={t("abuseNote")}><Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} /></Field>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>{tc("cancel")}</Button>
          <Button
            variant={action === "terminate_box" || action === "suspend_workspace" ? "destructive" : "default"}
            disabled={blocked || !!pending}
            onClick={async () => {
              const v = await run("resolve", () => api.adminResolveAbuse(r.id, action, note.trim() || undefined), { success: t("abuseResolved") });
              if (v) { setOpen(false); setNote(""); onDone(); }
            }}
          >
            {t("abuseResolveSubmit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const ABUSE_STATUS_VARIANT: Record<AbuseStatus, "red" | "green" | "outline"> = { open: "red", actioned: "green", dismissed: "outline" };

/** v2.2 (M18): hàng chờ báo cáo lạm dụng — detector (CPU đầy kéo dài), form abuse@ công khai, admin. */
function AbuseTab() {
  const t = useTranslations("admin");
  const f = useFmt();
  const [status, setStatus] = React.useState<"" | AbuseStatus>("open");
  const { data, error, mutate } = useApi<List<AbuseReport>>(status ? `${paths.adminAbuse}?status=${status}` : paths.adminAbuse);
  const { mutate: mutateWs } = useApi<List<AdminWorkspaceRow>>(paths.adminWorkspaces);
  return (
    <Card data-admin-abuse>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div><CardTitle className="flex items-center gap-2"><ShieldAlert className="size-4" /> {t("tabs.abuse")}</CardTitle><CardDescription>{t("abuseDesc")}</CardDescription></div>
        <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="w-40">
          <option value="open">{t("abuseStatus.open")}</option>
          <option value="actioned">{t("abuseStatus.actioned")}</option>
          <option value="dismissed">{t("abuseStatus.dismissed")}</option>
          <option value="">{t("abuseAll")}</option>
        </Select>
      </CardHeader>
      {error ? <ErrorBox error={error} retry={() => mutate()} /> : !data ? <LoadingRows /> : !data.items.length ? <Empty title={t("abuseEmpty")} /> : (
        <Table>
          <THead><TR className="hover:bg-transparent"><TH>{t("abuseColKind")}</TH><TH>{t("abuseColSummary")}</TH><TH className="hidden md:table-cell">{t("colWorkspace")}</TH><TH>{t("abuseColStatus")}</TH><TH className="hidden md:table-cell">{t("abuseColAt")}</TH><TH className="text-right" /></TR></THead>
          <TBody>
            {data.items.map((r) => (
              <TR key={r.id} data-abuse-row={r.id}>
                <TD className="align-top"><Badge variant={r.kind === "mining" || r.kind === "phishing" || r.kind === "malware" ? "red" : "yellow"}>{t(`abuseKinds.${r.kind}`)}</Badge><p className="mt-1 text-xs text-muted-foreground">{t(`abuseSources.${r.source}`)}</p></TD>
                <TD className="max-w-[420px] align-top">
                  <p className="text-[13px]">{r.summary}</p>
                  {r.detail && <p className="text-xs text-muted-foreground">{r.detail}</p>}
                  {r.box_slug && <Mono className="text-xs text-muted-foreground">{r.box_slug}</Mono>}
                  {!!r.auto_actions?.length && <p className="mt-1 flex flex-wrap gap-1">{r.auto_actions.map((a) => <Badge key={a} variant="outline">{t(`abuseAuto.${a}`)}</Badge>)}</p>}
                  {r.resolution && <p className="mt-1 text-xs text-muted-foreground">{t(`abuseActions.${r.resolution}`)}{r.note ? ` — ${r.note}` : ""}</p>}
                </TD>
                <TD className="hidden align-top md:table-cell"><Mono className="text-muted-foreground">{r.workspace_id ?? "—"}</Mono></TD>
                <TD className="align-top"><Badge variant={ABUSE_STATUS_VARIANT[r.status]}>{t(`abuseStatus.${r.status}`)}</Badge></TD>
                <TD className="hidden align-top text-[13px] text-muted-foreground md:table-cell">{f.relTime(r.created_at)}</TD>
                <TD className="text-right align-top">{r.status === "open" && <ResolveAbuse r={r} onDone={() => { mutate(); mutateWs(); }} />}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </Card>
  );
}

/** v2.0 GET /v1/admin/workspaces + v2.1 hành động tặng credit (spec UI v2 §17 "Workspace"). */
function WorkspacesTab() {
  const { data, error, mutate } = useApi<List<AdminWorkspaceRow>>(paths.adminWorkspaces);
  const t = useTranslations("admin");
  const planLabel = usePlanLabel();
  const { usd } = useFmt();
  if (error) return <ErrorBox error={error} retry={() => mutate()} />;
  if (!data) return <LoadingRows />;
  if (!data.items.length) return <Empty title={t("noWorkspaces")} />;
  return (
    <Card data-admin-workspaces>
      <Table>
        <THead><TR className="hover:bg-transparent"><TH>{t("colWorkspace")}</TH><TH>{t("colPlan")}</TH><TH className="text-right">{t("colMembers")}</TH><TH className="text-right">{t("colBoxes")}</TH><TH className="text-right">{t("colSpentMonth")}</TH><TH className="text-right" /></TR></THead>
        <TBody>
          {data.items.map((w) => (
            <TR key={w.id}>
              <TD><p className="text-[13px] font-medium">{w.name}</p><Mono className="text-muted-foreground">{w.id}</Mono>{w.status && w.status !== "active" && <Badge variant="red" className="ml-1">{t(w.status === "suspended" ? "statusSuspended" : "statusOther", { s: w.status })}</Badge>}{w.suspended_reason && <p className="text-xs text-st-error">{w.suspended_reason}</p>}</TD>
              <TD><Badge variant="blue">{planLabel(w.plan)}</Badge></TD>
              <TD className="text-right font-mono text-[13px]">{w.members}</TD>
              <TD className="text-right font-mono text-[13px]">{w.boxes}</TD>
              <TD className="text-right font-mono text-[13px]">{usd(w.spent_month_usd)}</TD>
              <TD className="text-right">
                <div className="flex justify-end gap-1.5">
                  {w.plan !== "unlimited" ? <GrantCreditsDialog ws={w} onDone={() => mutate()} /> : <span className="text-xs text-muted-foreground">{t("notBilled")}</span>}
                  {w.id !== "ws_default" && (w.status === "suspended" ? <UnsuspendButton ws={w} onDone={() => mutate()} /> : <SuspendDialog ws={w} onDone={() => mutate()} />)}
                </div>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Card>
  );
}

const TABS = ["system", "jobs", "audit", "keys", "quotas", "features", "users", "workspaces", "abuse"] as const;

function Inner() {
  const sp = useSearchParams();
  const router = useRouter();
  const tab = sp.get("s") ?? "system";
  const t = useTranslations("admin");
  return (
    <>
      <PageHeader title={t("title")} desc={t("desc")} actions={<Badge variant="outline"><Activity className="size-3" /> {t("scope")}</Badge>} />
      <Tabs value={tab} onValueChange={(v) => router.replace(`/admin?s=${v}`, { scroll: false })}>
        <TabsList>{TABS.map((v) => <TabsTrigger key={v} value={v}>{t(`tabs.${v}`)}</TabsTrigger>)}</TabsList>
        <TabsContent value="system"><SystemTab /></TabsContent>
        <TabsContent value="jobs"><JobsTab /></TabsContent>
        <TabsContent value="audit"><AuditTab /></TabsContent>
        <TabsContent value="keys"><KeysTab /></TabsContent>
        <TabsContent value="quotas"><QuotasTab /></TabsContent>
        <TabsContent value="features"><FeaturesTab /></TabsContent>
        <TabsContent value="users"><UsersTab /></TabsContent>
        <TabsContent value="workspaces"><WorkspacesTab /></TabsContent>
        <TabsContent value="abuse"><AbuseTab /></TabsContent>
      </Tabs>
    </>
  );
}

export default function AdminPage() {
  return <React.Suspense fallback={<LoadingRows />}><Inner /></React.Suspense>;
}
