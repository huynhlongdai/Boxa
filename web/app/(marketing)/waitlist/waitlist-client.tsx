"use client";
// /waitlist: form tham gia (email, ghi chú; ?ref= + utm_* đi kèm) → trạng thái (vị trí, số người đã giới thiệu, link chia sẻ).
// Token trạng thái ("wlt_…") nằm trong ?token= và được nhớ trên máy này để quay lại xem vị trí.
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ListPlus, RefreshCw } from "lucide-react";
import { ApiError, api } from "@/lib/api";
import type { WaitlistStatus } from "@/lib/types";
import { useFmt } from "@/lib/format";
import { FlapBoard, FlapText } from "@/components/boxmes/dispatch";
import { ShareButtons, ShareLink } from "@/components/boxmes/share";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { FormError } from "@/components/auth-ui";

const KEY = "boxmes-waitlist-token";
const UTM = ["utm_source", "utm_medium", "utm_campaign"] as const;

function errText(x: unknown) {
  return x instanceof ApiError ? [x.message, x.hint].filter(Boolean).join(" — ") : String(x);
}

function Status({ st, onReset, onRefresh, busy }: { st: WaitlistStatus; onReset: () => void; onRefresh: () => void; busy: boolean }) {
  const t = useTranslations("growth.waitlist");
  const f = useFmt();
  const pos = st.position ?? 0;
  const digits = String(pos).padStart(4, "0");
  return (
    <div className="panel ticks flex flex-col gap-6 p-5 sm:p-7" data-waitlist-status aria-live="polite">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="lbl">{t("positionLabel")}</p>
          <div className="mt-3">
            <FlapBoard>
              <FlapText segs={[[digits, "live"]]} width={digits.length} />
            </FlapBoard>
          </div>
          {st.total ? <p className="mt-2 font-mono text-xs text-muted-foreground">{t("ofTotal", { total: f.num(st.total) })}</p> : null}
        </div>
        <div className="text-right">
          <p className="lbl">{t("referralsLabel")}</p>
          <p className="mt-2 font-display text-3xl font-semibold text-save" data-waitlist-referrals>{f.num(st.referrals)}</p>
        </div>
      </div>
      {st.invited ? (
        <div className="border border-save/40 border-l-2 border-l-save bg-save/5 p-4 text-sm">
          <p className="m-0 font-medium text-save"><span aria-hidden>✓ </span>{t("invitedTitle")}</p>
          <p className="m-0 mt-1 text-muted-foreground">{t("invitedBody")}</p>
          <Link href="/signup" className="mt-2 inline-block font-mono text-ui text-link hover:underline">{t("invitedCta")} ▸</Link>
        </div>
      ) : (
        <p className="m-0 text-sm text-muted-foreground">{t("moveUp")}</p>
      )}
      {st.share_url && (
        <>
          <ShareLink url={st.share_url} label={t("shareLabel")} testId="waitlist" />
          <ShareButtons url={st.share_url} text={t("shareText")} />
        </>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 font-mono text-xs text-muted-foreground">
        <span translate="no">{st.email}{st.joined_at ? ` · ${t("joined", { when: f.relTime(st.joined_at) })}` : ""}</span>
        <span className="flex gap-3">
          <button type="button" onClick={onRefresh} disabled={busy} className="inline-flex items-center gap-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <RefreshCw className="size-3" aria-hidden /> {t("refresh")}
          </button>
          <button type="button" onClick={onReset} className="hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("otherEmail")}</button>
        </span>
      </div>
    </div>
  );
}

export function WaitlistClient() {
  const t = useTranslations("growth.waitlist");
  const router = useRouter();
  const sp = useSearchParams();
  const ref = (sp.get("ref") ?? "").trim();
  const [token, setToken] = React.useState<string | null>(null);
  const [st, setSt] = React.useState<WaitlistStatus | null>(null);
  const [existing, setExisting] = React.useState(false);
  const [email, setEmail] = React.useState(sp.get("email") ?? "");
  const [note, setNote] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [ready, setReady] = React.useState(false);

  const load = React.useCallback(async (tok: string) => {
    setBusy(true);
    setErr(null);
    try {
      setSt(await api.waitlistMe(tok));
      setToken(tok);
    } catch (x) {
      if (x instanceof ApiError && x.status === 404) {
        try { localStorage.removeItem(KEY); } catch { /* noop */ }
        setErr(t("tokenGone"));
      } else setErr(errText(x));
      setSt(null);
    } finally {
      setBusy(false);
      setReady(true);
    }
  }, [t]);

  React.useEffect(() => {
    let tok = sp.get("token");
    if (!tok) {
      try { tok = localStorage.getItem(KEY); } catch { /* noop */ }
    }
    if (tok) void load(tok);
    else setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setExisting(false);
    try {
      const utm = Object.fromEntries(UTM.map((k) => [k, sp.get(k) ?? ""]).filter(([, v]) => v));
      const r = await api.joinWaitlist({ email: email.trim(), ...(note.trim() ? { note: note.trim() } : {}), ...(ref ? { ref } : {}), ...utm });
      if (!r.token) {
        setExisting(true);
        return;
      }
      try { localStorage.setItem(KEY, r.token); } catch { /* noop */ }
      setToken(r.token);
      setSt(r);
      const q = new URLSearchParams(sp.toString());
      q.set("token", r.token);
      q.delete("email");
      router.replace(`/waitlist?${q.toString()}`, { scroll: false });
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    try { localStorage.removeItem(KEY); } catch { /* noop */ }
    setSt(null);
    setToken(null);
    const q = new URLSearchParams(sp.toString());
    q.delete("token");
    router.replace(q.size ? `/waitlist?${q.toString()}` : "/waitlist", { scroll: false });
  };

  if (!ready) return <div className="panel ticks h-80 animate-pulse" />;
  if (st && token) return <Status st={st} busy={busy} onReset={reset} onRefresh={() => void load(token)} />;

  return (
    <div className="panel ticks flex flex-col gap-5 p-5 sm:p-7" data-waitlist-form>
      <div>
        <h2 className="m-0 font-display text-xl font-semibold">{t("formTitle")}</h2>
        <p className="m-0 mt-1 text-ui text-muted-foreground">{t("formDesc")}</p>
      </div>
      {ref && (
        <p className="m-0 border border-failover/40 bg-failover/5 px-3 py-2 font-mono text-xs text-failover" data-waitlist-ref>
          <span aria-hidden>◇ </span>{t("refNote", { code: ref })}
        </p>
      )}
      {existing ? (
        <div className="flex flex-col gap-3" role="status">
          <p className="m-0 text-sm">{t("existing")}</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild><Link href={`/login?email=${encodeURIComponent(email.trim())}`}>{t("existingLogin")}</Link></Button>
            <Button variant="outline" onClick={() => setExisting(false)}>{t("otherEmail")}</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field label={t("email")}>
            <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} data-waitlist-email />
          </Field>
          <Field label={t("note")} hint={t("noteHint")}>
            <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder={t("notePh")} />
          </Field>
          {err && <FormError>{err}</FormError>}
          <Button type="submit" disabled={busy || !email.trim()} data-waitlist-submit>
            <ListPlus /> {busy ? t("joining") : t("join")}
          </Button>
          <p className="m-0 text-center text-ui text-muted-foreground">
            {t("haveCode")} <Link href="/signup" className="text-link hover:underline">{t("haveCodeLink")}</Link>
          </p>
        </form>
      )}
    </div>
  );
}
