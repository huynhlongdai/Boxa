"use client";
// v2.4 growth (M17) — Quản trị nền tảng › Tăng trưởng: funnel theo chiến dịch/kênh/khoảng ngày, bảng chiến dịch,
// phát mã mời (đơn / hàng loạt / qua email — khi chưa cấu hình mail thì hiện mã để chép), mã đã phát,
// duyệt danh sách chờ (sắp theo số người giới thiệu, mời N người đầu), bảng xếp hạng giới thiệu.
// Dữ liệu: GET /admin/growth/{funnel,campaigns,referrals}, /admin/invites, /admin/waitlist (docs/api-contract-v1.md "v2.4 growth").
import * as React from "react";
import { useTranslations } from "next-intl";
import { Copy, Mail, Plus, Send, Trash2, X } from "lucide-react";
import { api, paths } from "@/lib/api";
import { useAction, useApi, startsWith } from "@/lib/hooks";
import { useFmt } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  FUNNEL_KEYS,
  type CampaignRow,
  type EmailInvitesResult,
  type GrowthFunnel,
  type List,
  type PlatformInvite,
  type ReferrerRow,
  type WaitlistEntry,
  type WaitlistInviteRow,
} from "@/lib/types";
import { Panel } from "@/components/boxmes/dispatch";
import { Empty, ErrorBox, LoadingRows, PageHeader } from "@/components/boxmes/page";
import { useCopy } from "@/components/boxmes/code-block";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

type Filter = { campaign: string; channel: string; from: string; to: string };
const NONE = "none";

function origin() {
  return typeof window !== "undefined" ? window.location.origin : "https://boxs.tech";
}
const signupLink = (code: string) => `${origin()}/signup?code=${encodeURIComponent(code)}`;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/** Nhãn chiến dịch/kênh: chuỗi rỗng = "(không)". */
function Tag({ v, kind }: { v: string; kind: "campaign" | "channel" }) {
  const t = useTranslations("growth.admin");
  if (!v) return <span className="font-mono text-xs text-muted-foreground">{t(kind === "campaign" ? "noCampaign" : "noChannel")}</span>;
  return <span translate="no" className={cn("font-mono text-ui", kind === "campaign" ? "text-foreground" : "text-failover")}>{v}</span>;
}

// ---------------------------------------------------------------- funnel

function FunnelPanel({ filter, setFilter, campaigns }: { filter: Filter; setFilter: (f: Filter) => void; campaigns: CampaignRow[] }) {
  const t = useTranslations("growth.admin");
  const f = useFmt();
  const q = { campaign: filter.campaign || undefined, channel: filter.channel || undefined, from: filter.from || undefined, to: filter.to || undefined };
  const { data, error, mutate } = useApi<GrowthFunnel>(paths.growthFunnel(q), { refreshInterval: 60000 });
  const camps = [...new Set(campaigns.map((c) => c.campaign))];
  const chans = [...new Set(campaigns.map((c) => c.channel))];
  const top = data?.stages.find((s) => s.key === "issued")?.count ?? 0;
  const signed = data?.stages.find((s) => s.key === "signed_up")?.count ?? 0;
  const active = !!(filter.campaign || filter.channel || filter.from || filter.to);
  return (
    <Panel
      id="growth-funnel"
      title={t("funnelTitle")}
      glyph="▼"
      className="lg:col-span-7"
      right={active ? (
        <button type="button" onClick={() => setFilter({ campaign: "", channel: "", from: "", to: "" })} className="inline-flex items-center gap-1 font-mono text-2xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="size-3" aria-hidden /> {t("clearFilter")}
        </button>
      ) : undefined}
      bodyClassName="flex flex-col gap-4 p-4"
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-growth-filter>
        <Field label={t("campaign")}>
          <Select value={filter.campaign} onChange={(e) => setFilter({ ...filter, campaign: e.target.value })} data-growth-filter-campaign>
            <option value="">{t("all")}</option>
            {camps.map((c) => <option key={c || NONE} value={c || NONE}>{c || t("noCampaign")}</option>)}
          </Select>
        </Field>
        <Field label={t("channel")}>
          <Select value={filter.channel} onChange={(e) => setFilter({ ...filter, channel: e.target.value })}>
            <option value="">{t("all")}</option>
            {chans.map((c) => <option key={c || NONE} value={c || NONE}>{c || t("noChannel")}</option>)}
          </Select>
        </Field>
        <Field label={t("from")}><Input type="date" value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value })} className="font-mono" /></Field>
        <Field label={t("to")}><Input type="date" value={filter.to} onChange={(e) => setFilter({ ...filter, to: e.target.value })} className="font-mono" /></Field>
      </div>
      {error ? <ErrorBox error={error} retry={() => mutate()} /> : !data ? <LoadingRows rows={6} /> : (
        <>
          <dl className="grid grid-cols-2 gap-px border border-border bg-border sm:grid-cols-5" data-growth-strip>
            {([
              ["codes", data.codes],
              ["seats", data.seats],
              ["redeemed", data.redeemed],
              ["waitlistJoined", data.waitlist_joined],
              ["referred", data.referred],
            ] as const).map(([k, v], i) => (
              <div key={k} className={cn("bg-background px-3 py-2.5", i === 4 && "col-span-2 sm:col-span-1")}>
                <dt className="lbl">{t(`strip.${k}`)}</dt>
                <dd className="mt-0.5 font-display text-xl font-semibold">{f.num(v)}</dd>
              </div>
            ))}
          </dl>
          <ol className="flex flex-col gap-2.5" data-growth-funnel>
            {FUNNEL_KEYS.map((k, i) => {
              const s = data.stages.find((x) => x.key === k) ?? { key: k, count: 0 };
              // Bước so sánh: đăng ký ↔ lượt phát; nạp tiền ↔ box đầu (giữ 7 ngày là nhánh riêng, so với tài khoản đủ 7 ngày).
              const prevKey = k === "paid" ? "first_box" : FUNNEL_KEYS[i - 1];
              const prev = i > 0 ? data.stages.find((x) => x.key === prevKey)?.count ?? 0 : 0;
              const base = k === "issued" ? top : Math.max(top, signed);
              const w = base > 0 ? Math.max(1.5, (s.count / base) * 100) : 0;
              const conv = k === "retained_7d" ? pct(s.count, s.eligible ?? 0) : i > 0 ? pct(s.count, k === "signed_up" ? top : prev) : null;
              const tone = k === "paid" ? "bg-save" : k === "issued" ? "bg-sleep/70" : "bg-live-fill";
              return (
                <li key={k} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-ui sm:grid-cols-[10rem_minmax(0,1fr)_8.5rem]">
                  <span className="col-start-1 row-start-1 flex items-center gap-2 truncate">
                    <span aria-hidden className="font-mono text-2xs text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
                    {t(`stage.${k}`)}
                  </span>
                  <span className="relative col-span-2 row-start-2 h-4 border border-border bg-background sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:h-5" aria-hidden>
                    <span className={cn("absolute inset-y-0 left-0", tone)} style={{ width: `${Math.min(100, w)}%` }} />
                  </span>
                  <span className="col-start-2 row-start-1 flex items-baseline justify-end gap-2 font-mono sm:col-start-3">
                    <b className="text-foreground">{f.num(s.count)}</b>
                    <span className="w-14 text-right text-xs text-muted-foreground" title={k === "retained_7d" ? t("eligibleHint", { n: s.eligible ?? 0 }) : undefined}>
                      {conv === null ? "" : `${f.num(conv, 1)}%`}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
          <p className="font-mono text-2xs text-muted-foreground">{t("funnelNote")}</p>
        </>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- create codes

function CodesOut({ rows, note }: { rows: { email?: string; code: string; link: string }[]; note?: React.ReactNode }) {
  const t = useTranslations("growth.admin");
  const copy = useCopy();
  const all = rows.map((r) => (r.email ? `${r.email},${r.code},${r.link}` : `${r.code}\t${r.link}`)).join("\n");
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3" data-growth-codes-out aria-live="polite">
      {note}
      <div className="flex items-center justify-between gap-2">
        <span className="lbl">{t("created", { n: rows.length })}</span>
        <Button size="xs" variant="secondary" onClick={() => void copy(all)} data-growth-copy-all><Copy /> {rows[0]?.email ? t("copyCsv") : t("copyAll")}</Button>
      </div>
      <ul className="flex max-h-56 flex-col divide-y divide-border overflow-auto border border-border">
        {rows.map((r) => (
          <li key={r.code} className="flex items-center gap-2 px-2.5 py-1.5">
            <div className="min-w-0 flex-1">
              {r.email && <p className="truncate text-xs text-muted-foreground" translate="no">{r.email}</p>}
              <p className="truncate font-mono text-ui font-bold text-live" translate="no">{r.code}</p>
            </div>
            <Button size="xs" variant="ghost" onClick={() => void copy(r.code)} aria-label={t("copyCode", { code: r.code })}><Copy /></Button>
            <Button size="xs" variant="outline" onClick={() => void copy(r.link)}>{t("copyLink")}</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Mode = "single" | "bulk" | "email";

function CreatePanel() {
  const t = useTranslations("growth.admin");
  const { run, pending } = useAction();
  const [mode, setMode] = React.useState<Mode>("single");
  const [campaign, setCampaign] = React.useState("");
  const [channel, setChannel] = React.useState("");
  const [maxUses, setMaxUses] = React.useState(1);
  const [hours, setHours] = React.useState(336);
  const [note, setNote] = React.useState("");
  const [code, setCode] = React.useState("");
  const [count, setCount] = React.useState(10);
  const [emails, setEmails] = React.useState("");
  const [out, setOut] = React.useState<{ rows: { email?: string; code: string; link: string }[]; mail?: EmailInvitesResult } | null>(null);
  const reval = [startsWith("/admin/invites"), startsWith("/admin/growth")];
  const common = { campaign: campaign.trim() || undefined, channel: channel.trim() || undefined, expires_in_hours: hours > 0 ? hours : undefined, note: note.trim() || undefined };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setOut(null);
    if (mode === "single") {
      const r = await run("create", () => api.createPlatformInvite({ ...common, code: code.trim() || undefined, max_uses: maxUses }), { success: t("createdToast"), revalidate: reval });
      if (r) { setOut({ rows: [{ code: r.code, link: signupLink(r.code) }] }); setCode(""); }
    } else if (mode === "bulk") {
      const r = await run("create", () => api.bulkInvites({ ...common, count, max_uses: maxUses }), { success: t("createdToast"), revalidate: reval });
      if (r) setOut({ rows: r.codes.map((c) => ({ code: c.code, link: signupLink(c.code) })) });
    } else {
      const r = await run("create", () => api.emailInvites({ ...common, text: emails }), { revalidate: reval });
      if (r) {
        setOut({ mail: r, rows: r.results.filter((x) => x.code).map((x) => ({ email: x.email, code: x.code!, link: x.link || signupLink(x.code!) })) });
        if (r.sent === r.results.length) setEmails("");
      }
    }
  };

  const failed = out?.mail?.results.filter((x) => x.error) ?? [];
  return (
    <Panel id="growth-create" title={t("createTitle")} glyph="+" className="lg:col-span-5" bodyClassName="flex flex-col gap-3 p-4">
      <div role="tablist" aria-label={t("createTitle")} className="grid grid-cols-3 border border-border-strong">
        {(["single", "bulk", "email"] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => { setMode(m); setOut(null); }}
            className={cn("h-9 font-mono text-xs transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", mode === m ? "bg-surface-2 text-live" : "text-muted-foreground hover:text-foreground")}
            data-growth-mode={m}
          >
            {t(`mode.${m}`)}
          </button>
        ))}
      </div>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-2">
          <Field label={t("campaign")} hint={t("slugHint")}><Input value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="launch-week" className="font-mono" maxLength={60} data-growth-campaign /></Field>
          <Field label={t("channel")}><Input value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="x" className="font-mono" maxLength={60} list="growth-channels" /></Field>
        </div>
        <datalist id="growth-channels">{["x", "discord", "zalo", "facebook", "email", "partner", "waitlist"].map((c) => <option key={c} value={c} />)}</datalist>
        {mode === "single" && (
          <div className="grid grid-cols-2 gap-2">
            <Field label={t("code")} hint={t("codeHint")}><Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="font-mono" maxLength={40} autoComplete="off" /></Field>
            <Field label={t("maxUses")}><Input type="number" min={1} max={100000} value={maxUses} onChange={(e) => setMaxUses(Number(e.target.value))} className="font-mono" /></Field>
          </div>
        )}
        {mode === "bulk" && (
          <div className="grid grid-cols-2 gap-2">
            <Field label={t("count")} hint={t("countHint")}><Input type="number" min={1} max={1000} value={count} onChange={(e) => setCount(Number(e.target.value))} className="font-mono" data-growth-count /></Field>
            <Field label={t("maxUsesEach")}><Input type="number" min={1} max={100000} value={maxUses} onChange={(e) => setMaxUses(Number(e.target.value))} className="font-mono" /></Field>
          </div>
        )}
        {mode === "email" && (
          <Field label={t("emails")} hint={t("emailsHint")}>
            <Textarea rows={4} value={emails} onChange={(e) => setEmails(e.target.value)} placeholder={"lan@kecon.vn, hoa@acme.dev\nminh@saigonlabs.vn"} className="font-mono text-ui" data-growth-emails />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Field label={t("expires")} hint={t("expiresHint")}><Input type="number" min={0} value={hours} onChange={(e) => setHours(Number(e.target.value))} className="font-mono" /></Field>
          <Field label={t("note")}><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
        </div>
        <Button type="submit" disabled={pending === "create" || (mode === "email" && !emails.trim()) || (mode === "bulk" && !(count >= 1 && count <= 1000))} data-growth-create>
          {mode === "email" ? <Mail /> : <Plus />} {t(`submit.${mode}`)}
        </Button>
      </form>
      {out && (
        <CodesOut
          rows={out.rows}
          note={out.mail && (
            <>
              {out.mail.email_not_configured ? (
                <p className="border border-live/40 border-l-2 border-l-live bg-live/5 px-3 py-2 text-ui" role="status" data-growth-mail-off>
                  <span aria-hidden className="text-live">◆ </span>{t("mailOff", { n: out.mail.created })}
                </p>
              ) : (
                <p className="text-ui text-save" role="status"><span aria-hidden>✓ </span>{t("mailSent", { sent: out.mail.sent, n: out.mail.results.length })}</p>
              )}
              {failed.length > 0 && (
                <ul className="flex flex-col gap-0.5 text-xs text-alert">
                  {failed.map((x) => <li key={x.email}><span aria-hidden>▲ </span><span translate="no">{x.email}</span> — {x.error}</li>)}
                </ul>
              )}
            </>
          )}
        />
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- campaigns table

function CampaignsPanel({ rows, error, retry, onPick }: { rows?: CampaignRow[]; error?: unknown; retry: () => void; onPick: (c: CampaignRow) => void }) {
  const t = useTranslations("growth.admin");
  const f = useFmt();
  return (
    <Panel id="growth-campaigns" title={t("campaignsTitle")} glyph="■" className="lg:col-span-12" right={<span className="font-mono text-2xs text-muted-foreground">{t("campaignsHint")}</span>}>
      {error ? <div className="p-4"><ErrorBox error={error} retry={retry} /></div> : !rows ? <div className="p-4"><LoadingRows /></div> : !rows.length ? (
        <Empty compact className="m-4" title={t("campaignsEmpty")} desc={t("campaignsEmptyDesc")} />
      ) : (
        <Table data-growth-campaigns>
          <THead>
            <TR className="hover:bg-transparent">
              <TH>{t("campaign")}</TH>
              <TH>{t("channel")}</TH>
              <TH numeric>{t("col.codes")}</TH>
              <TH numeric className="hidden md:table-cell">{t("col.redeemed")}</TH>
              <TH numeric className="hidden lg:table-cell">{t("col.waitlist")}</TH>
              <TH numeric>{t("col.signedUp")}</TH>
              <TH numeric className="hidden sm:table-cell">{t("col.verified")}</TH>
              <TH numeric className="hidden md:table-cell">{t("col.firstBox")}</TH>
              <TH numeric className="hidden lg:table-cell">{t("col.retained")}</TH>
              <TH numeric>{t("col.paid")}</TH>
              <TH numeric className="hidden sm:table-cell">{t("col.conv")}</TH>
              <TH className="hidden xl:table-cell">{t("col.last")}</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => {
              const conv = pct(r.paid, r.signed_up);
              return (
                <TR key={`${r.campaign}\0${r.channel}`} className="cursor-pointer" onClick={() => onPick(r)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onPick(r)} data-growth-campaign-row={r.campaign || NONE}>
                  <TD><Tag v={r.campaign} kind="campaign" /></TD>
                  <TD><Tag v={r.channel} kind="channel" /></TD>
                  <TD numeric className="font-mono">{r.codes ? f.num(r.codes) : "—"}</TD>
                  <TD numeric className="hidden font-mono md:table-cell">{r.seats ? `${f.num(r.redeemed)}/${f.num(r.seats)}` : "—"}</TD>
                  <TD numeric className="hidden font-mono lg:table-cell">{f.num(r.waitlist_joined)}</TD>
                  <TD numeric className="font-mono font-bold">{f.num(r.signed_up)}</TD>
                  <TD numeric className="hidden font-mono sm:table-cell">{f.num(r.verified)}</TD>
                  <TD numeric className="hidden font-mono md:table-cell">{f.num(r.first_box)}</TD>
                  <TD numeric className="hidden font-mono lg:table-cell" title={t("eligibleHint", { n: r.eligible_7d })}>{f.num(r.retained_7d)}<span className="text-muted-foreground">/{f.num(r.eligible_7d)}</span></TD>
                  <TD numeric className="font-mono text-save">{f.num(r.paid)}</TD>
                  <TD numeric className="hidden font-mono text-muted-foreground sm:table-cell">{conv === null ? "—" : `${f.num(conv, 1)}%`}</TD>
                  <TD className="hidden whitespace-nowrap text-xs text-muted-foreground xl:table-cell">{r.last_signup_at ? f.relTime(r.last_signup_at) : "—"}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- issued codes

function IssuedPanel() {
  const t = useTranslations("growth.admin");
  const f = useFmt();
  const copy = useCopy();
  const { run, pending } = useAction();
  const { data, error, mutate } = useApi<List<PlatformInvite>>(paths.adminInvites, { refreshInterval: 0 });
  const [all, setAll] = React.useState(false);
  const items = data?.items ?? [];
  const shown = all ? items : items.slice(0, 12);
  return (
    <Panel id="growth-issued" title={t("issuedTitle")} glyph="◇" className="lg:col-span-12" right={data ? <span className="font-mono text-2xs text-muted-foreground">{t("issuedCount", { n: items.length })}</span> : undefined}>
      {error ? <div className="p-4"><ErrorBox error={error} retry={() => mutate()} /></div> : !data ? <div className="p-4"><LoadingRows /></div> : !items.length ? (
        <Empty compact className="m-4" title={t("issuedEmpty")} desc={t("issuedEmptyDesc")} />
      ) : (
        <>
          <Table data-growth-issued>
            <THead>
              <TR className="hover:bg-transparent">
                <TH>{t("code")}</TH>
                <TH className="hidden sm:table-cell">{t("campaign")} · {t("channel")}</TH>
                <TH numeric>{t("col.uses")}</TH>
                <TH numeric className="hidden md:table-cell">{t("col.signedUp")}</TH>
                <TH numeric className="hidden md:table-cell">{t("col.paid")}</TH>
                <TH className="hidden lg:table-cell">{t("note")}</TH>
                <TH className="hidden md:table-cell">{t("col.expires")}</TH>
                <TH><span className="sr-only">{t("actions")}</span></TH>
              </TR>
            </THead>
            <TBody>
              {shown.map((c) => {
                const full = c.uses >= c.max_uses;
                const expired = !!c.expires_at && Date.parse(c.expires_at) < Date.now();
                return (
                  <TR key={c.id}>
                    <TD>
                      <span className={cn("font-mono text-ui font-bold", full || expired ? "text-muted-foreground line-through decoration-alert" : "text-live")} translate="no">{c.code}</span>
                      {(full || expired) && <span className="ml-2 font-mono text-2xs text-muted-foreground">{full ? t("used") : t("expired")}</span>}
                    </TD>
                    <TD className="hidden sm:table-cell"><Tag v={c.campaign} kind="campaign" /> <span className="text-muted-foreground">·</span> <Tag v={c.channel} kind="channel" /></TD>
                    <TD numeric className="font-mono">{f.num(c.uses)}/{f.num(c.max_uses)}</TD>
                    <TD numeric className="hidden font-mono md:table-cell">{f.num(c.stats?.signed_up ?? 0)}</TD>
                    <TD numeric className="hidden font-mono text-save md:table-cell">{f.num(c.stats?.paid ?? 0)}</TD>
                    <TD className="hidden max-w-[16rem] truncate text-xs text-muted-foreground lg:table-cell">{c.note || "—"}</TD>
                    <TD className="hidden whitespace-nowrap text-xs text-muted-foreground md:table-cell">{c.expires_at ? f.dateTime(c.expires_at) : t("never")}</TD>
                    <TD className="whitespace-nowrap text-right">
                      <Button size="xs" variant="ghost" onClick={() => void copy(signupLink(c.code))}><Copy /> {t("copyLink")}</Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        aria-label={t("deleteCode", { code: c.code })}
                        disabled={pending === c.id}
                        onClick={() => {
                          if (window.confirm(t("deleteConfirm", { code: c.code }))) void run(c.id, () => api.deletePlatformInvite(c.id), { success: t("deleted"), revalidate: [startsWith("/admin/invites"), startsWith("/admin/growth")] });
                        }}
                      >
                        <Trash2 className="text-alert" />
                      </Button>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
          {items.length > 12 && (
            <div className="border-t border-border px-4 py-2 text-right">
              <Button size="xs" variant="ghost" onClick={() => setAll(!all)}>{all ? t("showLess") : t("showAll", { n: items.length })}</Button>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- waitlist review

function WaitlistPanel() {
  const t = useTranslations("growth.admin");
  const f = useFmt();
  const { run, pending } = useAction();
  const [sort, setSort] = React.useState<"joined" | "referrals">("referrals");
  const [hideInvited, setHideInvited] = React.useState(true);
  const [n, setN] = React.useState(5);
  const [sel, setSel] = React.useState<Set<string>>(new Set());
  const [out, setOut] = React.useState<WaitlistInviteRow[] | null>(null);
  const { data, error, mutate } = useApi<List<WaitlistEntry>>(paths.adminWaitlist(sort), { refreshInterval: 60000 });
  const items = (data?.items ?? []).filter((e) => !hideInvited || !e.invited_at);
  const pendingCount = (data?.items ?? []).filter((e) => !e.invited_at).length;
  const reval = [startsWith("/admin/waitlist"), startsWith("/admin/invites"), startsWith("/admin/growth")];
  const done = (r: List<WaitlistInviteRow> | undefined) => {
    if (!r) return;
    setOut(r.items);
    setSel(new Set());
  };
  const toggle = (email: string) => setSel((s) => {
    const x = new Set(s);
    if (x.has(email)) x.delete(email);
    else x.add(email);
    return x;
  });
  return (
    <Panel
      id="growth-waitlist"
      title={t("waitlistTitle")}
      glyph="☰"
      className="lg:col-span-7"
      right={data ? <span className="font-mono text-2xs text-muted-foreground">{t("waitlistCount", { n: pendingCount, total: data.items.length })}</span> : undefined}
      bodyClassName="flex flex-col"
    >
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-3">
        <div className="flex flex-col gap-1">
          <span className="lbl" id="wl-sort">{t("sortBy")}</span>
          <div role="radiogroup" aria-labelledby="wl-sort" className="flex border border-border-strong">
            {(["referrals", "joined"] as const).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={sort === s} onClick={() => setSort(s)} data-growth-sort={s}
                className={cn("h-8 px-3 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", sort === s ? "bg-surface-2 text-live" : "text-muted-foreground hover:text-foreground")}>
                {t(`sort.${s}`)}
              </button>
            ))}
          </div>
        </div>
        <label className="flex h-8 items-center gap-2 text-ui">
          <input type="checkbox" checked={hideInvited} onChange={(e) => setHideInvited(e.target.checked)} className="size-4 accent-primary" />
          {t("hideInvited")}
        </label>
        <form
          className="ml-auto flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run("top", () => api.inviteWaitlist({ count: n, sort }), { success: t("invitedToast"), revalidate: reval }).then(done);
          }}
        >
          <Field label={t("topN")}><Input type="number" min={1} max={500} value={n} onChange={(e) => setN(Number(e.target.value))} className="w-20 font-mono" data-growth-topn /></Field>
          <Button type="submit" size="sm" disabled={pending === "top" || !(n >= 1) || !pendingCount} data-growth-invite-top><Send /> {t("inviteTop", { n })}</Button>
        </form>
      </div>
      {sel.size > 0 && (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-2 px-3 py-2">
          <span className="font-mono text-xs">{t("selected", { n: sel.size })}</span>
          <Button size="xs" disabled={pending === "sel"} onClick={() => void run("sel", () => api.inviteWaitlist({ emails: [...sel] }), { success: t("invitedToast"), revalidate: reval }).then(done)}>
            <Send /> {t("inviteSelected")}
          </Button>
        </div>
      )}
      {out && (
        <div className="border-b border-border p-3">
          <CodesOut
            rows={out.filter((r) => r.code).map((r) => ({ email: r.email, code: r.code!, link: signupLink(r.code!) }))}
            note={out.some((r) => r.email_not_configured) ? (
              <p className="border border-live/40 border-l-2 border-l-live bg-live/5 px-3 py-2 text-ui" role="status" data-growth-mail-off>
                <span aria-hidden className="text-live">◆ </span>{t("mailOff", { n: out.filter((r) => r.code).length })}
              </p>
            ) : undefined}
          />
        </div>
      )}
      {error ? <div className="p-4"><ErrorBox error={error} retry={() => mutate()} /></div> : !data ? <div className="p-4"><LoadingRows /></div> : !items.length ? (
        <Empty compact className="m-4" title={t("waitlistEmpty")} desc={t("waitlistEmptyDesc")} />
      ) : (
        <Table wrapperClassName="max-h-[28rem] overflow-auto" data-growth-waitlist>
          <THead sticky>
            <TR className="hover:bg-transparent">
              <TH className="w-8"><span className="sr-only">{t("select")}</span></TH>
              <TH numeric>#</TH>
              <TH>{t("email")}</TH>
              <TH numeric>{t("col.referrals")}</TH>
              <TH className="hidden md:table-cell">{t("col.source")}</TH>
              <TH className="hidden sm:table-cell">{t("col.joined")}</TH>
              <TH>{t("col.status")}</TH>
            </TR>
          </THead>
          <TBody>
            {items.map((e) => (
              <TR key={e.email} data-growth-wl-row={e.email}>
                <TD>
                  {!e.invited_at && (
                    <input type="checkbox" checked={sel.has(e.email)} onChange={() => toggle(e.email)} aria-label={t("selectEmail", { email: e.email })} className="size-4 accent-primary" />
                  )}
                </TD>
                <TD numeric className="font-mono text-muted-foreground">{e.position ?? "—"}</TD>
                <TD className="max-w-[14rem] truncate font-mono text-ui" translate="no" title={e.note || undefined}>{e.email}</TD>
                <TD numeric className={cn("font-mono", e.referrals > 0 ? "font-bold text-save" : "text-muted-foreground")}>{f.num(e.referrals)}</TD>
                <TD className="hidden text-xs md:table-cell">
                  {e.referred_code ? <span className="font-mono text-failover" translate="no">ref {e.referred_code}</span> : e.utm_source || e.utm_campaign ? (
                    <span className="font-mono" translate="no">{[e.utm_source, e.utm_campaign].filter(Boolean).join(" / ")}</span>
                  ) : <span className="text-muted-foreground">{t("organic")}</span>}
                </TD>
                <TD className="hidden whitespace-nowrap text-xs text-muted-foreground sm:table-cell" title={f.dateTime(e.created_at)}>{f.relTime(e.created_at)}</TD>
                <TD>{e.invited_at ? <Badge variant="mint"><span aria-hidden>✓</span> {t("invited")}</Badge> : <Badge variant="outline"><span aria-hidden>◇</span> {t("waiting")}</Badge>}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- leaderboard

function LeaderboardPanel() {
  const t = useTranslations("growth.admin");
  const f = useFmt();
  const { data, error, mutate } = useApi<List<ReferrerRow>>(paths.growthReferrals, { refreshInterval: 60000 });
  return (
    <Panel id="growth-leaders" title={t("leadersTitle")} glyph="▲" className="lg:col-span-5">
      {error ? <div className="p-4"><ErrorBox error={error} retry={() => mutate()} /></div> : !data ? <div className="p-4"><LoadingRows /></div> : !data.items.length ? (
        <Empty compact className="m-4" title={t("leadersEmpty")} desc={t("leadersEmptyDesc")} />
      ) : (
        <Table data-growth-leaders>
          <THead>
            <TR className="hover:bg-transparent">
              <TH numeric>#</TH>
              <TH>{t("referrer")}</TH>
              <TH numeric>{t("col.signedUp")}</TH>
              <TH numeric className="hidden sm:table-cell">{t("col.waitlist")}</TH>
              <TH numeric>{t("col.paid")}</TH>
              <TH numeric>{t("col.earned")}</TH>
            </TR>
          </THead>
          <TBody>
            {data.items.map((r, i) => (
              <TR key={r.user_id}>
                <TD numeric className={cn("font-mono", i === 0 ? "font-bold text-live" : "text-muted-foreground")}>{i + 1}</TD>
                <TD className="max-w-[12rem]">
                  <p className="truncate text-ui" translate="no">{r.email}</p>
                  {r.code && <p className="font-mono text-2xs text-muted-foreground" translate="no">{r.code}{r.rejected ? ` · ${t("rejected", { n: r.rejected })}` : ""}</p>}
                </TD>
                <TD numeric className="font-mono font-bold">{f.num(r.signed_up)}</TD>
                <TD numeric className="hidden font-mono sm:table-cell">{f.num(r.waitlist_joins)}</TD>
                <TD numeric className="font-mono">{f.num(r.paid)}</TD>
                <TD numeric className="font-mono text-save">{f.usd(r.earned_usd, 0)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- page

export default function GrowthPage() {
  const t = useTranslations("growth.admin");
  const [filter, setFilter] = React.useState<Filter>({ campaign: "", channel: "", from: "", to: "" });
  const { data, error, mutate } = useApi<List<CampaignRow>>(paths.growthCampaigns({ from: filter.from || undefined, to: filter.to || undefined }), { refreshInterval: 60000 });
  return (
    <div className="flex flex-col gap-4" data-growth>
      <PageHeader title={t("pageTitle")} desc={t("pageDesc")} />
      <div className="grid gap-4 lg:grid-cols-12">
        <FunnelPanel filter={filter} setFilter={setFilter} campaigns={data?.items ?? []} />
        <CreatePanel />
        <CampaignsPanel
          rows={data?.items}
          error={error}
          retry={() => mutate()}
          onPick={(c) => {
            setFilter({ ...filter, campaign: c.campaign || NONE, channel: c.channel || NONE });
            document.getElementById("growth-funnel-h")?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
        />
        <WaitlistPanel />
        <LeaderboardPanel />
        <IssuedPanel />
      </div>
    </div>
  );
}
