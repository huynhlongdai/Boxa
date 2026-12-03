"use client";
// v2.4 hộp thư góp ý (admin nền tảng): danh sách theo trạng thái (mới / đang xử lý / xong), chi tiết kèm ảnh + ngữ cảnh,
// đổi trạng thái + ghi chú phản hồi, xuất JSON (kèm ảnh base64) để sao lưu trước mỗi lần redeploy.
import * as React from "react";
import { useTranslations } from "next-intl";
import { Download, ExternalLink, Save } from "lucide-react";
import { api, paths } from "@/lib/api";
import { useAction, useApi, startsWith } from "@/lib/hooks";
import { FEEDBACK_STATUSES, type Feedback, type FeedbackKind, type FeedbackStatus, type List } from "@/lib/types";
import { useFmt } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Select, Textarea } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Mono } from "@/components/boxmes/status";
import { Empty, ErrorBox, LoadingRows, PageHeader } from "@/components/boxmes/page";

const PAGE = 50;
const statusTone = (s: FeedbackStatus) => (s === "new" ? "blue" : s === "in_progress" ? "yellow" : "green") as "blue" | "yellow" | "green";
const kindTone = (k: FeedbackKind) => (k === "bug" ? "red" : k === "idea" ? "default" : "gray") as "red" | "default" | "gray";

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations("feedback");
  const f = useFmt();
  const { data, error } = useApi<Feedback>(paths.adminFeedbackOne(id));
  const { run, pending } = useAction();
  const [status, setStatus] = React.useState<FeedbackStatus | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const st = status ?? data?.status ?? "new";
  const nt = note ?? data?.note ?? "";
  const ctx = data?.context ?? {};
  const rows: [string, React.ReactNode][] = data
    ? [
        [t("admin.user"), data.user_email || data.user_id || "—"],
        [t("admin.workspace"), data.workspace_id ? <Mono>{data.workspace_id}</Mono> : "—"],
        [t("admin.url"), ctx.url ? <a href={String(ctx.url)} target="_blank" rel="noreferrer" className="break-all text-primary hover:underline">{String(ctx.url)}</a> : "—"],
        [t("admin.viewport"), `${ctx.viewport ?? "—"}${ctx.dpr ? ` @${ctx.dpr}x` : ""}`],
        [t("admin.locale"), ctx.locale ?? "—"],
        [t("admin.commit"), ctx.commit ? <Mono>{String(ctx.commit).slice(0, 12)}</Mono> : "—"],
        [t("admin.userAgent"), <span key="ua" className="break-all text-[12px]">{ctx.user_agent ?? "—"}</span>],
      ]
    : [];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl" data-feedback-detail>
        {error ? (
          <ErrorBox error={error} />
        ) : !data ? (
          <LoadingRows />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2">
                <Badge variant={kindTone(data.kind)}>{t(`kinds.${data.kind}`)}</Badge>
                <span className="break-words">{data.title}</span>
              </DialogTitle>
              <DialogDescription>
                <Mono>{data.id}</Mono> · {f.dateTime(data.created_at)}
              </DialogDescription>
            </DialogHeader>
            {data.images.length > 0 && (
              <div className="flex flex-col gap-2">
                {data.images.map((im) => (
                  <a key={im.n} href={paths.adminFeedbackImage(data.id, im.n)} target="_blank" rel="noreferrer" className="group relative block overflow-hidden rounded-md border border-border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={paths.adminFeedbackImage(data.id, im.n)} alt={`${data.title} #${im.n}`} className="max-h-[60dvh] w-full bg-black/40 object-contain" data-feedback-image />
                    <span className="absolute right-2 top-2 hidden items-center gap-1 rounded bg-black/70 px-2 py-1 text-[11px] text-white group-hover:flex">
                      <ExternalLink className="size-3" /> {t("admin.openImage")} · {f.bytes(im.size)}
                    </span>
                  </a>
                ))}
              </div>
            )}
            <div>
              <p className="mb-1 text-[12px] font-medium text-muted-foreground">{t("body")}</p>
              <p className="whitespace-pre-wrap break-words text-[13.5px]">{data.body || <span className="text-muted-foreground">{t("admin.noBody")}</span>}</p>
            </div>
            <div className="grid gap-x-4 gap-y-1.5 text-[13px] sm:grid-cols-[9rem_1fr]">
              {rows.map(([k, v]) => (
                <React.Fragment key={k}>
                  <span className="text-muted-foreground">{k}</span>
                  <span className="min-w-0">{v}</span>
                </React.Fragment>
              ))}
            </div>
            <details open={(ctx.console_errors?.length ?? 0) > 0} className="rounded-md border border-border px-3 py-2">
              <summary className="cursor-pointer text-[13px]">{t("admin.consoleErrors", { n: ctx.console_errors?.length ?? 0 })}</summary>
              <ul className="mt-2 flex flex-col gap-1">
                {(ctx.console_errors ?? []).map((e, i) => (
                  <li key={i} className="whitespace-pre-wrap break-all font-mono text-[11.5px]"><span className="text-muted-foreground">{f.dateTime(e.t)}</span> {e.msg}</li>
                ))}
              </ul>
            </details>
            <details open={(ctx.failed_fetches?.length ?? 0) > 0} className="rounded-md border border-border px-3 py-2">
              <summary className="cursor-pointer text-[13px]">{t("admin.failedFetches", { n: ctx.failed_fetches?.length ?? 0 })}</summary>
              <ul className="mt-2 flex flex-col gap-1">
                {(ctx.failed_fetches ?? []).map((e, i) => (
                  <li key={i} className="break-all font-mono text-[11.5px]">
                    <span className="text-muted-foreground">{f.dateTime(e.t)}</span> <span className={cn(e.status >= 500 || e.status === 0 ? "text-st-error" : "text-st-warning")}>{e.status || "ERR"}</span> {e.method} {e.url} {e.error ?? ""}
                  </li>
                ))}
              </ul>
            </details>
            <details className="rounded-md border border-border px-3 py-2">
              <summary className="cursor-pointer text-[13px]">{t("admin.raw")}</summary>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px]">{JSON.stringify(data, null, 2)}</pre>
            </details>
            <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
              <Field label={t("admin.colStatus")}>
                <Select value={st} onChange={(e) => setStatus(e.target.value as FeedbackStatus)} data-feedback-status>
                  {FEEDBACK_STATUSES.map((s) => (
                    <option key={s} value={s}>{t(`status.${s}`)}</option>
                  ))}
                </Select>
              </Field>
              <Field label={t("admin.note")}>
                <Textarea rows={2} value={nt} onChange={(e) => setNote(e.target.value)} placeholder={t("admin.notePh")} maxLength={4000} data-feedback-note />
              </Field>
            </div>
            <div className="flex justify-end">
              <Button
                data-feedback-save
                disabled={pending === "save" || (st === data.status && nt === (data.note ?? ""))}
                onClick={() =>
                  void run("save", () => api.adminPatchFeedback(data.id, { status: st, note: nt }), {
                    success: t("admin.saved"),
                    revalidate: [startsWith("/admin/feedback")],
                  }).then((r) => {
                    if (r) {
                      setStatus(null);
                      setNote(null);
                    }
                  })
                }
              >
                <Save className="size-4" /> {t("admin.save")}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function FeedbackInboxPage() {
  const t = useTranslations("feedback");
  const tn = useTranslations("nav");
  const f = useFmt();
  const [status, setStatus] = React.useState<FeedbackStatus | "">("");
  const [offset, setOffset] = React.useState(0);
  const [open, setOpen] = React.useState<string | null>(null);
  const { data, error } = useApi<List<Feedback>>(paths.adminFeedback({ status, limit: PAGE, offset }), { refreshInterval: 30000 });

  return (
    <div className="flex flex-col gap-4" data-feedback-inbox>
      <PageHeader
        title={t("admin.pageTitle")}
        desc={t("admin.pageDesc")}
        actions={
          <Button asChild variant="outline" size="sm">
            <a href={paths.adminFeedbackExport} download="boxmes-feedback.json" data-feedback-export>
              <Download className="size-4" /> {t("admin.export")}
            </a>
          </Button>
        }
      />
      <div className="flex flex-wrap gap-1.5" aria-label={tn("feedback")}>
        {(["", ...FEEDBACK_STATUSES] as const).map((s) => (
          <Button key={s || "all"} size="sm" variant={status === s ? "default" : "outline"} onClick={() => { setStatus(s); setOffset(0); }}>
            {s ? t(`status.${s}`) : t("admin.all")}
          </Button>
        ))}
      </div>
      {error ? (
        <ErrorBox error={error} />
      ) : !data ? (
        <LoadingRows />
      ) : !data.items.length && offset === 0 ? (
        <Empty title={t("admin.empty")} desc={t("admin.emptyDesc")} />
      ) : (
        <Card>
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH>{t("admin.colTime")}</TH>
                <TH>{t("admin.colKind")}</TH>
                <TH>{t("admin.colTitle")}</TH>
                <TH className="hidden md:table-cell">{t("admin.user")}</TH>
                <TH>{t("admin.colStatus")}</TH>
                <TH className="hidden text-right sm:table-cell">{t("admin.colImages")}</TH>
              </TR>
            </THead>
            <TBody>
              {data.items.map((x) => (
                <TR key={x.id} className="cursor-pointer" onClick={() => setOpen(x.id)} data-feedback-row={x.id}>
                  <TD className="whitespace-nowrap text-[13px] text-muted-foreground" title={f.dateTime(x.created_at)}>{f.relTime(x.created_at)}</TD>
                  <TD><Badge variant={kindTone(x.kind)}>{t(`kinds.${x.kind}`)}</Badge></TD>
                  <TD className="max-w-[28rem]">
                    <p className="truncate text-[13.5px]">{x.title}</p>
                    {x.note && <p className="truncate text-[12px] text-muted-foreground">↳ {x.note}</p>}
                  </TD>
                  <TD className="hidden text-[13px] md:table-cell">{x.user_email || "—"}</TD>
                  <TD><Badge variant={statusTone(x.status)}>{t(`status.${x.status}`)}</Badge></TD>
                  <TD className="hidden text-right font-mono text-[13px] sm:table-cell">{x.images.length}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      {data && (offset > 0 || data.items.length === PAGE) && (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{t("admin.prev")}</Button>
          <Button size="sm" variant="outline" disabled={data.items.length < PAGE} onClick={() => setOffset(offset + PAGE)}>{t("admin.next")}</Button>
        </div>
      )}
      {open && <Detail id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
