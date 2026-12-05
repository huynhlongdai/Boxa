// Landing boxs.tech — hướng "Trạm điều phối" (mockup research/ui-inspo/mock/dieuphoi/01-landing-hero.png).
// Route "/" của khách chưa đăng nhập được middleware rewrite về /welcome. Mọi chữ trong namespace "marketing".
// Chỉ nói điều có thật: thời gian sẵn sàng đo 12/2026, $5 một lần không cần thẻ, gói lấy từ GET /v1/plans.
// Bảng khởi hành, thanh runway và dải ngày của box là MINH HOẠ và được ghi rõ như vậy ngay trên chúng.
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { cn } from "@/lib/utils";
import s from "./landing.module.css";
import { docsUrl } from "./chrome";
import { CodeTabs, CopyPrompt, DeparturesBoard } from "./interactive";

const SANDBOX = ["E2B", "Novita", "Daytona", "Prized", "Blaxel", "Vercel Sandbox", "Render", "Upstash Box"];
const VPS = ["Hetzner", "Vultr", "DigitalOcean", "Contabo", "netcup", "Linode", "Runpod"];
/** Thời gian sẵn sàng trung vị đo thật (giây), 12/2026. */
const READY: Record<string, number> = { E2B: 3.7, Novita: 3.6, Daytona: 4.1 };

export function Bracket({ children, extra }: { children: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <p className="m-0 font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">
      [ <b className="font-medium text-live">{children}</b>
      {extra ? <span className="hidden sm:inline">&nbsp;·&nbsp;{extra}</span> : null} ]
    </p>
  );
}

export function PrimaryCta({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <Link
      href="/signup"
      className={cn(
        s.cta,
        "inline-flex h-[50px] items-center gap-2.5 whitespace-nowrap bg-primary px-[18px] font-mono text-ui font-bold uppercase tracking-[0.06em] text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
    >
      <span aria-hidden>▸</span>
      {children}
    </Link>
  );
}

function SectionHead({ id, label, t1, t2, sub }: { id: string; label: string; t1: string; t2: string; sub: React.ReactNode }) {
  return (
    <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
      <div className="lg:col-span-7">
        <Bracket>{label}</Bracket>
        <h2 id={id} className={cn(s.poster, s.h2, "mt-5")}>
          <span>{t1}</span>
          <span className={s.amber}>{t2}</span>
        </h2>
      </div>
      <p className="m-0 max-w-[52ch] text-base leading-relaxed text-muted-foreground lg:col-span-5 lg:pb-2">{sub}</p>
    </div>
  );
}

export async function Landing() {
  const t = await getTranslations("marketing");
  const locale = await getLocale();
  const docs = await docsUrl();
  const num = (n: number) => n.toLocaleString(locale === "vi" ? "vi-VN" : "en-US", { minimumFractionDigits: 1 });
  const strong = (c: React.ReactNode) => <strong className="font-semibold text-foreground">{c}</strong>;

  return (
    <main id="main" tabIndex={-1} className="outline-none">
      {/* ---------------------------------------------------------------- hero */}
      <section aria-labelledby="mk-hero-title" className={cn(s.wrap, "pt-10 sm:pt-12")}>
        <Bracket extra={<span translate="no">E2B · NOVITA · DAYTONA · HETZNER · +11</span>}>{t("hero.label")}</Bracket>
        <div className="mt-6 grid gap-8 lg:grid-cols-12 lg:items-end lg:gap-6">
          <h1 id="mk-hero-title" className={cn(s.poster, s.h1, "lg:col-span-8 lg:-ml-1")}>
            <span>{t("hero.title1")}</span>
            <span>{t("hero.title2")}</span>
            <span className={s.amber}>{t("hero.title3")}</span>
          </h1>
          <div className="lg:col-span-4 lg:pb-3">
            <p className="m-0 text-base leading-[1.62] text-foreground/80">{t.rich("hero.sub", { b: strong })}</p>
            <div className="mt-6 flex flex-wrap gap-2.5">
              <PrimaryCta>{t("hero.cta")}</PrimaryCta>
              <CopyPrompt text={t("hero.promptText", { url: docs })} />
            </div>
            <p className="mt-4 font-mono text-xs uppercase tracking-[0.04em] text-muted-foreground">{t("hero.fine")}</p>
          </div>
        </div>
        <div className="mt-10 lg:mt-8">
          <DeparturesBoard />
        </div>
      </section>

      {/* ---------------------------------------------------------------- 01 failover */}
      <section id="failover" aria-labelledby="mk-fo-title" className={cn(s.wrap, "mt-28 scroll-mt-8")}>
        <SectionHead id="mk-fo-title" label={t("fo.label")} t1={t("fo.t1")} t2={t("fo.t2")} sub={t("fo.sub")} />
        <div className="mt-10 grid gap-6 lg:grid-cols-12">
          <figure className="panel ticks m-0 p-5 lg:col-span-5" aria-label={t("fo.routeAria")}>
            <p className="lbl m-0 mb-4">■ {t("fo.routeTitle")}</p>
            <ol className="m-0 list-none space-y-0 p-0 font-mono text-ui">
              {[
                { who: "e2b #1", what: t("fo.skip"), cls: "text-alert", glyph: "▲", strike: true },
                { who: "e2b #2", what: t("fo.pick"), cls: "text-live", glyph: "■" },
                { who: "novita", what: t("fo.spare"), cls: "text-muted-foreground", glyph: "□" },
                { who: "hetzner-fsn1", what: t("fo.spare"), cls: "text-muted-foreground", glyph: "□" },
              ].map((r, i) => (
                <li key={r.who} className={cn("flex items-center gap-3 border-t border-border py-2.5 first:border-t-0", i === 1 && "bg-live/5")}>
                  <span aria-hidden className="w-5 text-center text-2xs text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
                  <span aria-hidden className={r.cls}>{r.glyph}</span>
                  <span translate="no" className={cn("w-32 truncate", r.strike && "text-muted-foreground line-through decoration-alert")}>{r.who}</span>
                  <span className={cn("ml-auto text-xs uppercase tracking-[0.08em]", r.cls)}>{r.what}</span>
                </li>
              ))}
            </ol>
            <figcaption className="mt-4 font-mono text-2xs uppercase tracking-[0.14em] text-muted-foreground">{t("fo.routeNote")}</figcaption>
          </figure>
          <ol className="m-0 grid list-none gap-px bg-border p-0 sm:grid-cols-2 lg:col-span-7">
            {(["k1", "k2", "k3", "k4"] as const).map((k, i) => (
              <li key={k} className="bg-background p-5">
                <p className="m-0 font-mono text-2xs uppercase tracking-[0.14em] text-failover">{String(i + 1).padStart(2, "0")} ▸</p>
                <h3 className="mt-2 font-display text-lg font-semibold">{t(`fo.${k}t`)}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{t(`fo.${k}b`)}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ---------------------------------------------------------------- 02 reaper */}
      <section id="reaper" aria-labelledby="mk-rp-title" className={cn(s.wrap, "mt-28 scroll-mt-8")}>
        <SectionHead id="mk-rp-title" label={t("rp.label")} t1={t("rp.t1")} t2={t("rp.t2")} sub={t("rp.sub")} />
        <figure className="panel ticks m-0 mt-10 p-5 sm:p-6" aria-label={t("rp.aria")}>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <p className="lbl m-0">■ {t("rp.title")}</p>
            <span className="ml-auto flex items-center gap-2 font-mono text-2xs uppercase tracking-[0.14em] text-live">
              <span aria-hidden className="size-1.5 bg-live-fill" />
              {t("demo")}
            </span>
          </div>
          {/* 24 ô giờ: chạy (hổ phách) / ngủ (chàm sọc) */}
          <div aria-hidden className="mt-5 grid grid-cols-[repeat(24,minmax(0,1fr))] gap-[3px]">
            {"SSSSSSSSRRRRSSRRRRRSSSSS".split("").map((c, i) => (
              <span key={i} className={cn("h-9", c === "R" ? s.run : s.sleep)} />
            ))}
          </div>
          <div aria-hidden className="mt-2 flex justify-between font-mono text-2xs text-muted-foreground">
            <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
          </div>
          <figcaption className="mt-5 flex flex-wrap gap-x-8 gap-y-2 font-mono text-xs">
            <span className="flex items-center gap-2"><span aria-hidden className={cn("size-3", s.run)} />{t("rp.run")}</span>
            <span className="flex items-center gap-2"><span aria-hidden className={cn("size-3", s.sleep)} /><span className="text-sleep">{t("rp.sleep")}</span></span>
            <span className="text-muted-foreground">{t("rp.note")}</span>
          </figcaption>
        </figure>
      </section>

      {/* ---------------------------------------------------------------- 03 runway */}
      <section id="runway" aria-labelledby="mk-rw-title" className={cn(s.wrap, "mt-28 scroll-mt-8")}>
        <SectionHead id="mk-rw-title" label={t("rw.label")} t1={t("rw.t1")} t2={t("rw.t2")} sub={t("rw.sub")} />
        <div className="mt-10 grid gap-6 lg:grid-cols-12">
          <figure className="panel ticks m-0 p-5 sm:p-6 lg:col-span-7" aria-label={t("rw.aria")}>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <p className="lbl m-0">■ {t("rw.title")}</p>
              <span className="ml-auto flex items-center gap-2 font-mono text-2xs uppercase tracking-[0.14em] text-live">
                <span aria-hidden className="size-1.5 bg-live-fill" />
                {t("demo")}
              </span>
            </div>
            <p className="mt-4 font-display text-2xl font-semibold sm:text-3xl">{t("rw.gauge")}</p>
            <div aria-hidden className="mt-4 flex gap-[3px]">
              {Array.from({ length: 24 }, (_, i) => <span key={i} className={i < 15 ? s.seg : s.segOff} />)}
            </div>
            <p className="mt-3 font-mono text-xs text-muted-foreground">{t("rw.burn")}</p>
          </figure>
          <ul className="m-0 grid list-none gap-px bg-border p-0 lg:col-span-5">
            {(["f1", "f2", "f3"] as const).map((k, i) => (
              <li key={k} className="flex gap-4 bg-background p-5">
                <span aria-hidden className={cn("font-mono text-sm", ["text-live", "text-failover", "text-alert"][i])}>{["◆", "◇", "■"][i]}</span>
                <div>
                  <h3 className="m-0 font-display text-base font-semibold">{t(`rw.${k}t`)}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t(`rw.${k}b`)}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ---------------------------------------------------------------- 04 providers */}
      <section id="providers" aria-labelledby="mk-pv-title" className={cn(s.wrap, "mt-28 scroll-mt-8")}>
        <SectionHead id="mk-pv-title" label={t("pv.label")} t1={t("pv.t1")} t2={t("pv.t2")} sub={t("pv.sub")} />
        <div className="mt-10 border-y border-border-strong">
          {[
            { label: t("pv.sandbox"), items: SANDBOX },
            { label: t("pv.vps"), items: VPS },
          ].map((g) => (
            <div key={g.label} className="grid gap-3 border-t border-border py-5 first:border-t-0 md:grid-cols-[160px_1fr]">
              <p className="lbl m-0 pt-1">{g.label}</p>
              <ul className="m-0 flex list-none flex-wrap gap-2 p-0" translate="no">
                {g.items.map((p) => (
                  <li key={p} className="inline-flex h-9 items-center gap-2 border border-border-strong px-3 font-mono text-ui uppercase tracking-[0.06em]">
                    <span aria-hidden className="size-2 bg-save" />
                    {p}
                    {READY[p] ? <span className="text-xs text-live">{num(READY[p])} s</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="mt-4 font-mono text-xs text-muted-foreground">
          {t("pv.more")} · <span className="text-live">{t("pv.readyNote")}</span>
        </p>
      </section>

      {/* ---------------------------------------------------------------- 05 code */}
      <section id="code" aria-labelledby="mk-code-title" className={cn(s.wrap, "mt-28 scroll-mt-8")}>
        <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <Bracket>{t("code.label")}</Bracket>
            <h2 id="mk-code-title" className={cn(s.poster, s.h2, "mt-5")}>
              <span>{t("code.t1")}</span>
              <span className={s.amber}>{t("code.t2")}</span>
            </h2>
            <p className="mt-6 max-w-[48ch] text-base leading-relaxed text-muted-foreground">{t("code.sub")}</p>
            <a href={docs} className="mt-6 inline-flex items-center gap-2 font-mono text-ui uppercase tracking-[0.08em] text-link hover:underline">
              <span aria-hidden>▸</span> {t("code.docs")}
            </a>
          </div>
          <div className="min-w-0 lg:col-span-7">
            <CodeTabs />
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------------- 06 pricing teaser */}
      <section id="pricing" aria-labelledby="mk-pt-title" className={cn(s.wrap, "mt-28 scroll-mt-8")}>
        <SectionHead id="mk-pt-title" label={t("pt.label")} t1={t("pt.t1")} t2={t("pt.t2")} sub={t("pt.sub")} />
        <PlanStrip />
        <p className="mt-4 font-mono text-xs text-muted-foreground">
          {t("pt.src")}{" "}
          <Link href="/pricing" className="text-link hover:underline">{t("pt.all")} ▸</Link>
        </p>
      </section>

      <FinalCta />
    </main>
  );
}

/** Ba gói, chép từ GET https://gw.boxs.tech/v1/plans (Free $0 + $5 một lần; Pro $20/tháng; Team $99/tháng). */
export async function PlanStrip() {
  const t = await getTranslations("marketing.pt");
  const plans = [
    { id: "free", name: t("free"), price: t("freeP"), desc: t("freeD"), accent: true },
    { id: "pro", name: t("pro"), price: t("proP"), desc: t("proD") },
    { id: "team", name: t("team"), price: t("teamP"), desc: t("teamD") },
  ];
  return (
    <ul className="m-0 mt-10 grid list-none gap-px border border-border bg-border p-0 md:grid-cols-3">
      {plans.map((p) => (
        <li key={p.id} className={cn("relative bg-background p-6", p.accent && "bg-surface")}>
          {p.accent && <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-live-fill" />}
          <p className="lbl m-0" translate="no">{p.name}</p>
          <p className="mt-3 font-display text-3xl font-semibold">{p.price}</p>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{p.desc}</p>
        </li>
      ))}
    </ul>
  );
}

export async function FinalCta() {
  const t = await getTranslations("marketing.cta");
  return (
    <section aria-labelledby="mk-cta-title" className={cn(s.wrap, "mt-32")}>
      <div className="panel ticks flex flex-col gap-8 p-6 sm:p-10 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 id="mk-cta-title" className={cn(s.poster, s.h2)}>
            <span>{t("t1")}</span>
            <span className={s.amber}>{t("t2")}</span>
          </h2>
          <p className="mt-4 text-base text-muted-foreground">{t("sub")}</p>
        </div>
        <PrimaryCta className="self-start lg:self-end">{t("button")}</PrimaryCta>
      </div>
    </section>
  );
}
