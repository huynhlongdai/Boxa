"use client";
// v2.2 (M19): Cài đặt › Webhooks — endpoint HTTPS của workspace, chọn sự kiện, bật/tắt, secret hiện một lần
// (tạo / xoay), gửi thử, lịch sử gửi (trạng thái, số lần thử, gửi lại). Cần quyền webhooks:write; hạn mức max_webhooks.
import * as React from "react";
import { AlertTriangle, ChevronDown, ChevronRight, KeyRound, Pencil, Plus, RefreshCw, Send, Trash2, Webhook } from "lucide-react";
import { useTranslations } from "next-intl";
import { api, paths } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import { useFmt } from "@/lib/format";
import { useSession } from "@/lib/session";
import { PERMS, type CurrentWorkspace, type DeliveryStatus, type List, type WebhookCreated, type WebhookDelivery, type WebhookEndpoint, type WebhookEventType } from "@/lib/types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmButton } from "@/components/boxmes/confirm";
import { CopyButton } from "@/components/boxmes/code-block";
import { Mono } from "@/components/boxmes/status";
import { Empty, ErrorBox, LoadingRows } from "@/components/boxmes/page";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<DeliveryStatus, "green" | "red" | "yellow" | "blue"> = { succeeded: "green", failed: "red", retrying: "yellow", pending: "blue" };

/** Kiểm URL phía trình duyệt (core kiểm lại kỹ hơn: IP nội bộ sau khi phân giải). */
export function webhookUrlProblem(raw: string): "required" | "https" | "creds" | "private" | null {
  const u = raw.trim();
  if (!u) return "required";
  let p: URL;
  try { p = new URL(u); } catch { return "https"; }
  if (p.protocol !== "https:") return "https";
  if (p.username || p.password) return "creds";
  const h = p.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^(10\.|127\.|192\.168\.|169\.254\.|0\.)/.test(h)) return "private";
  return null;
}

function SecretDialog({ secret, onClose }: { secret: WebhookCreated | null; onClose: () => void }) {
  const t = useTranslations("webhooks");
  const tc = useTranslations("common");
  return (
    <Dialog open={!!secret} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg" data-webhook-secret>
        <DialogHeader>
          <DialogTitle>{t("secretTitle")}</DialogTitle>
          <DialogDescription>{t("secretDesc")}</DialogDescription>
        </DialogHeader>
        {secret && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 rounded-md border border-border bg-surface-2 px-3 py-2">
              <span className="min-w-0 flex-1 break-all font-mono text-[13px]">{secret.secret}</span>
              <CopyButton text={secret.secret} />
            </div>
            <p className="flex items-start gap-1.5 text-xs text-st-warning"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {t("secretOnce")}</p>
            {secret.previous_secret_expires_at && <p className="text-xs text-muted-foreground">{t("secretOverlap")}</p>}
          </div>
        )}
        <DialogFooter><Button onClick={onClose}>{tc("close")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Chọn sự kiện: "*" (tất cả), "<nhóm>.*" hoặc từng loại. */
function EventPicker({ types, value, onChange }: { types: WebhookEventType[]; value: string[]; onChange: (v: string[]) => void }) {
  const t = useTranslations("webhooks");
  const all = value.includes("*");
  const groups = Array.from(new Set(types.map((x) => x.group)));
  const toggle = (v: string, on: boolean) => onChange(on ? [...value.filter((x) => x !== v), v] : value.filter((x) => x !== v));
  return (
    <div className="flex flex-col gap-2" data-webhook-events>
      <label className="flex items-center gap-2 text-[13px] font-medium">
        <input type="checkbox" className="accent-primary" checked={all} onChange={(e) => onChange(e.target.checked ? ["*"] : [])} /> {t("allEvents")} <Mono className="text-xs">*</Mono>
      </label>
      {!all && (
        <div className="grid max-h-64 gap-2 overflow-y-auto rounded-md border border-border p-2 sm:grid-cols-2">
          {groups.map((g) => {
            const wild = `${g}.*`;
            const gOn = value.includes(wild);
            return (
              <div key={g} className="flex flex-col gap-1">
                <label className="flex items-center gap-2 text-[13px] font-medium">
                  <input type="checkbox" className="accent-primary" checked={gOn} onChange={(e) => onChange(e.target.checked ? [...value.filter((x) => !x.startsWith(`${g}.`)), wild] : value.filter((x) => x !== wild))} />
                  <Mono className="text-xs">{wild}</Mono>
                </label>
                {types.filter((x) => x.group === g).map((x) => (
                  <label key={x.type} className={cn("ml-5 flex items-start gap-2 text-xs", gOn && "opacity-50")} title={x.description}>
                    <input type="checkbox" className="mt-0.5 accent-primary" disabled={gOn} checked={gOn || value.includes(x.type)} onChange={(e) => toggle(x.type, e.target.checked)} />
                    <span className="font-mono">{x.type}</span>
                  </label>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function EndpointDialog({ open, onOpenChange, edit, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; edit?: WebhookEndpoint; onCreated: (w: WebhookCreated) => void }) {
  const t = useTranslations("webhooks");
  const tc = useTranslations("common");
  const { data: types } = useApi<List<WebhookEventType>>(open ? paths.webhookEventTypes : null, { refreshInterval: 0 });
  const { run, pending } = useAction();
  const [url, setUrl] = React.useState("");
  const [desc, setDesc] = React.useState("");
  const [events, setEvents] = React.useState<string[]>([]);
  const [enabled, setEnabled] = React.useState(true);
  const [touched, setTouched] = React.useState(false);
  React.useEffect(() => {
    if (!open) return;
    setUrl(edit?.url ?? "");
    setDesc(edit?.description ?? "");
    setEvents(edit?.events ?? ["box.*"]);
    setEnabled(edit?.enabled ?? true);
    setTouched(false);
  }, [open, edit]);
  const problem = webhookUrlProblem(url);
  const submit = async () => {
    setTouched(true);
    if (problem || !events.length) return;
    if (edit) {
      const r = await run("wh-edit", () => api.updateWebhook(edit.id, { url: url.trim(), events, description: desc.trim() }), { success: tc("saved"), revalidate: [paths.webhooks] });
      if (r) onOpenChange(false);
    } else {
      const r = await run("wh-create", () => api.createWebhook({ url: url.trim(), events, description: desc.trim() || undefined, ...(enabled ? {} : { enabled: false }) }), { revalidate: [paths.webhooks, paths.workspaceCurrent] });
      if (r) { onOpenChange(false); onCreated(r); }
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" data-webhook-dialog>
        <DialogHeader>
          <DialogTitle>{edit ? t("editTitle") : t("addTitle")}</DialogTitle>
          <DialogDescription>{t("dialogDesc")}</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <Field label={t("url")} hint={touched && problem ? <span className="text-st-error">{t(`urlErr.${problem}`)}</span> : t("urlHint")}>
            <Input value={url} onChange={(e) => setUrl(e.target.value)} onBlur={() => setTouched(true)} placeholder="https://example.com/boxmes-hook" className="font-mono" autoFocus inputMode="url" />
          </Field>
          <Field label={tc("description")}>
            <Input value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={200} placeholder={t("descPh")} />
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">{t("events")}</span>
            {types ? <EventPicker types={types.items} value={events} onChange={setEvents} /> : <LoadingRows rows={2} />}
            {touched && !events.length && <p className="text-xs text-st-error">{t("eventsRequired")}</p>}
          </div>
          {!edit && (
            <label className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5 text-[13px]">
              <span>{t("enableNow")}</span>
              <Switch checked={enabled} onCheckedChange={setEnabled} />
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>{tc("cancel")}</Button>
            <Button type="submit" disabled={!!pending || (touched && (!!problem || !events.length))}>{edit ? tc("save") : tc("create")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeliveryLog({ ep }: { ep: WebhookEndpoint }) {
  const t = useTranslations("webhooks");
  const f = useFmt();
  const [status, setStatus] = React.useState("");
  const [open, setOpen] = React.useState<string | null>(null);
  const key = paths.webhookDeliveries(ep.id, status || undefined);
  const { data, error, mutate } = useApi<List<WebhookDelivery>>(key, { refreshInterval: 15000 });
  const { run, pending } = useAction();
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3" data-webhook-deliveries>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-medium">{t("deliveries")}</span>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t("deliveryStatus")} className="h-8 w-auto text-[13px]">
          <option value="">{t("anyStatus")}</option>
          {(["succeeded", "failed", "retrying", "pending"] as const).map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
        </Select>
      </div>
      {error ? <ErrorBox error={error} retry={() => mutate()} /> : !data ? <LoadingRows rows={2} /> : !data.items.length ? <p className="py-3 text-center text-[13px] text-muted-foreground">{t("noDeliveries")}</p> : (
        <Table>
          <THead><TR className="hover:bg-transparent"><TH className="w-6" /><TH>{t("colTime")}</TH><TH>{t("colEvent")}</TH><TH>{t("colStatus")}</TH><TH>{t("colAttempts")}</TH><TH>{t("colLast")}</TH><TH /></TR></THead>
          <TBody>
            {data.items.map((d) => {
              const last = d.attempts[d.attempts.length - 1];
              const isOpen = open === d.id;
              return (
                <React.Fragment key={d.id}>
                  <TR className="cursor-pointer" onClick={() => setOpen(isOpen ? null : d.id)}>
                    <TD>{isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}</TD>
                    <TD className="whitespace-nowrap text-[13px] text-muted-foreground">{f.dateTime(d.created_at)}</TD>
                    <TD className="whitespace-nowrap">
                      <Mono className="text-xs">{d.event_type}</Mono>
                      {d.test && <Badge variant="outline" className="ml-1.5">{t("test")}</Badge>}
                      {d.redelivery_of && <Badge variant="outline" className="ml-1.5">{t("redelivery")}</Badge>}
                    </TD>
                    <TD><Badge variant={STATUS_TONE[d.status]}>{t(`status.${d.status}`)}</Badge></TD>
                    <TD className="font-mono text-[13px]">{d.attempts.length}</TD>
                    <TD className="whitespace-nowrap text-[13px]">
                      {last ? <><Mono>{last.status_code ?? last.error ?? "—"}</Mono> <span className="text-muted-foreground">· {f.ms(last.duration_ms)}</span></> : "—"}
                      {d.next_attempt_at && <span className="block text-xs text-muted-foreground">{t("nextAttempt", { when: f.relTime(d.next_attempt_at) })}</span>}
                    </TD>
                    <TD className="text-right" onClick={(e) => e.stopPropagation()}>
                      <Button size="xs" variant="secondary" disabled={!!pending} data-webhook-redeliver
                        onClick={() => run(`rd-${d.id}`, () => api.redeliverWebhook(d.id), { success: (r) => t(r.status === "succeeded" ? "redeliverOk" : "redeliverFail"), revalidate: [(k) => k.startsWith(`/webhooks/${encodeURIComponent(ep.id)}/deliveries`), paths.webhooks] })}>
                        <RefreshCw /> {t("redeliver")}
                      </Button>
                    </TD>
                  </TR>
                  {isOpen && (
                    <TR className="hover:bg-transparent">
                      <TD />
                      <TD colSpan={6} className="pb-3">
                        <ol className="mb-2 flex flex-col gap-1 text-xs">
                          {d.attempts.map((a, i) => (
                            <li key={i} className="flex flex-wrap gap-x-3 gap-y-0.5">
                              <span className="text-muted-foreground">#{i + 1} {f.dateTime(a.at)}</span>
                              <Mono className={cn(a.status_code && a.status_code < 300 ? "text-st-running" : "text-st-error")}>{a.status_code ?? a.error ?? "—"}</Mono>
                              <span className="text-muted-foreground">{f.ms(a.duration_ms)}</span>
                              {a.response_body && <span className="min-w-0 break-all font-mono text-muted-foreground">{a.response_body.slice(0, 200)}</span>}
                            </li>
                          ))}
                        </ol>
                        <p className="mb-1 text-xs text-muted-foreground">{t("payload")} · <Mono>{d.event_id}</Mono></p>
                        <pre className="max-h-48 overflow-auto rounded-md border border-border bg-surface-2 p-2 font-mono text-[11.5px]">{JSON.stringify(d.payload, null, 2)}</pre>
                      </TD>
                    </TR>
                  )}
                </React.Fragment>
              );
            })}
          </TBody>
        </Table>
      )}
    </div>
  );
}

function EndpointCard({ ep, onEdit, onSecret }: { ep: WebhookEndpoint; onEdit: () => void; onSecret: (w: WebhookCreated) => void }) {
  const t = useTranslations("webhooks");
  const tc = useTranslations("common");
  const f = useFmt();
  const { run, pending } = useAction();
  const [showLog, setShowLog] = React.useState(false);
  const revalidate = [paths.webhooks, (k: string) => k.startsWith(`/webhooks/${encodeURIComponent(ep.id)}/deliveries`)];
  const state = ep.enabled ? "active" : ep.disabled_reason === "auto_disabled" ? "auto_disabled" : "paused";
  return (
    <Card data-webhook-endpoint={ep.id}>
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="break-all font-mono text-[13px] font-medium">{ep.url}</p>
            {ep.description && <p className="mt-0.5 text-[13px] text-muted-foreground">{ep.description}</p>}
            <div className="mt-2 flex flex-wrap gap-1">{ep.events.map((e) => <Badge key={e} variant="outline" className="font-mono">{e}</Badge>)}</div>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={state === "active" ? "green" : state === "auto_disabled" ? "red" : "gray"}>{t(`state.${state}`)}</Badge>
            <Switch aria-label={t("enabled")} checked={ep.enabled} disabled={!!pending} data-webhook-toggle
              onCheckedChange={(c) => run(`tg-${ep.id}`, () => api.updateWebhook(ep.id, { enabled: c }), { success: c ? t("enabledToast") : t("pausedToast"), revalidate })} />
          </div>
        </div>
        {state === "auto_disabled" && <p className="flex items-start gap-1.5 rounded-md border border-st-error/30 bg-st-error/5 px-3 py-2 text-xs text-st-error"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {t("autoDisabledHint", { n: ep.consecutive_failures })}</p>}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
          <div><dt className="text-muted-foreground">{t("secret")}</dt><dd className="font-mono">{ep.secret_preview}</dd></div>
          <div><dt className="text-muted-foreground">{t("lastDelivery")}</dt><dd>{ep.last_delivery_at ? <>{f.relTime(ep.last_delivery_at)} {ep.last_status && <Badge variant={ep.last_status === "succeeded" ? "green" : "red"} className="ml-1">{t(`status.${ep.last_status}`)}</Badge>}</> : t("never")}</dd></div>
          <div><dt className="text-muted-foreground">{t("lastSuccess")}</dt><dd>{ep.last_success_at ? f.relTime(ep.last_success_at) : t("never")}</dd></div>
          <div><dt className="text-muted-foreground">{t("failures")}</dt><dd className={cn("font-mono", ep.consecutive_failures > 0 && "text-st-error")}>{ep.consecutive_failures}</dd></div>
        </dl>
        {ep.previous_secret_expires_at && Date.parse(ep.previous_secret_expires_at) > Date.now() && <p className="text-xs text-muted-foreground">{t("overlapUntil", { when: f.dateTime(ep.previous_secret_expires_at) })}</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={!!pending} data-webhook-test
            onClick={() => run(`ts-${ep.id}`, () => api.testWebhook(ep.id), {
              success: (d) => { const a = d.attempts[d.attempts.length - 1]; return d.status === "succeeded" ? t("testOk", { code: a?.status_code ?? 200 }) : t("testFail", { reason: String(a?.status_code ?? a?.error ?? "?") }); },
              revalidate,
            }).then((d) => { if (d) setShowLog(true); })}>
            <Send /> {t("sendTest")}
          </Button>
          <Button size="sm" variant="secondary" onClick={onEdit}><Pencil /> {t("edit")}</Button>
          <ConfirmButton size="sm" variant="secondary" title={t("rotateTitle")} desc={t("rotateDesc")} confirmLabel={t("rotate")} data-webhook-rotate
            onConfirm={async () => { const r = await run(`rt-${ep.id}`, () => api.rotateWebhookSecret(ep.id), { revalidate: [paths.webhooks] }); if (r) onSecret(r); }}>
            <KeyRound /> {t("rotate")}
          </ConfirmButton>
          <ConfirmButton size="sm" variant="ghost" destructive title={t("deleteTitle")} desc={t("deleteDesc", { url: ep.url })} confirmLabel={tc("delete")}
            onConfirm={() => run(`dl-${ep.id}`, () => api.deleteWebhook(ep.id), { success: tc("deleted"), revalidate: [paths.webhooks, paths.workspaceCurrent] })}>
            <Trash2 /> {tc("delete")}
          </ConfirmButton>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setShowLog((x) => !x)}>
            {showLog ? <ChevronDown /> : <ChevronRight />} {t("deliveries")}
          </Button>
        </div>
        {showLog && <DeliveryLog ep={ep} />}
      </CardContent>
    </Card>
  );
}

/** Tab Cài đặt › Webhooks. */
export function WebhooksTab() {
  const t = useTranslations("webhooks");
  const { can } = useSession();
  const allowed = can(PERMS.webhooks);
  const { data, error, mutate } = useApi<List<WebhookEndpoint>>(allowed ? paths.webhooks : null);
  const { data: ws } = useApi<CurrentWorkspace>(allowed ? paths.workspaceCurrent : null, { refreshInterval: 0 });
  const [dialog, setDialog] = React.useState<{ edit?: WebhookEndpoint } | null>(null);
  const [secret, setSecret] = React.useState<WebhookCreated | null>(null);
  if (!allowed) return <Empty title={t("noPermission")} desc={t("noPermissionDesc")} />;
  const max = ws?.quota.max_webhooks ?? 0;
  const used = data?.items.length ?? 0;
  const full = max > 0 && used >= max;
  return (
    <div className="flex flex-col gap-4" data-webhooks-tab>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2"><Webhook className="size-4" /> {t("title")}</CardTitle>
            <CardDescription className="mt-1">{t("desc")}</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {ws && <Badge variant={full ? "yellow" : "outline"} data-webhook-quota>{max > 0 ? t("quota", { used, max }) : t("quotaUnlimited", { used })}</Badge>}
            <Button size="sm" disabled={full} onClick={() => setDialog({})} data-webhook-add><Plus /> {t("add")}</Button>
          </div>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground">
          {full ? <p className="text-st-warning">{t("quotaFull")}</p> : null}
          <p>{t.rich("verifyHint", { mono: (c) => <Mono className="text-[11.5px]">{c}</Mono> })}</p>
        </CardContent>
      </Card>
      {error ? <ErrorBox error={error} retry={() => mutate()} /> : !data ? <LoadingRows rows={3} /> : !data.items.length ? (
        <Empty title={t("empty")} desc={t("emptyDesc")} action={<Button size="sm" onClick={() => setDialog({})} disabled={full}><Plus /> {t("add")}</Button>} />
      ) : (
        data.items.map((ep) => <EndpointCard key={ep.id} ep={ep} onEdit={() => setDialog({ edit: ep })} onSecret={setSecret} />)
      )}
      <EndpointDialog open={!!dialog} onOpenChange={(o) => { if (!o) setDialog(null); }} edit={dialog?.edit} onCreated={setSecret} />
      <SecretDialog secret={secret} onClose={() => setSecret(null)} />
    </div>
  );
}
