// Khung chung của trang marketing ("Trạm điều phối"): skip link, header mono chữ hoa, footer.
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { BoxmesMark } from "@/components/boxmes/mark";
import s from "./landing.module.css";
import { LocalePick } from "./locale-pick";
import { GW_URL } from "./snippets";

export async function docsUrl() {
  const locale = await getLocale();
  return `${GW_URL}/llms.txt?lang=${locale}`;
}
export const STATUS_URL = `${GW_URL}/v1/health`;

export function Brand({ label }: { label: string }) {
  return (
    <Link href="/" aria-label={label} className="flex items-center gap-3 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <BoxmesMark className="size-[26px] shrink-0" />
      <span translate="no" className={s.logoWord}>BOXMES</span>
    </Link>
  );
}

const navLink = "font-mono text-xs uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export async function MarketingHeader({ home = true }: { home?: boolean }) {
  const t = await getTranslations("marketing.nav");
  const docs = await docsUrl();
  const a = (hash: string) => (home ? `#${hash}` : `/#${hash}`);
  return (
    <>
      <a href="#main" className="sr-only z-50 bg-primary px-3 py-2 font-mono text-ui text-primary-foreground focus:not-sr-only focus:absolute focus:left-4 focus:top-3">
        {t("skip")}
      </a>
      <header className={s.wrap}>
        <div className="flex h-[68px] items-center gap-6 border-b border-border-strong">
          <Brand label={t("home")} />
          <nav aria-label={t("label")} className="ml-6 hidden lg:block xl:ml-12">
            <ul className="flex items-center gap-7">
              <li><a href={a("failover")} className={navLink}>{t("failover")}</a></li>
              <li><a href={a("reaper")} className={navLink}>{t("reaper")}</a></li>
              <li><a href={a("providers")} className={navLink}>{t("providers")}</a></li>
              <li><Link href="/pricing" className={navLink} aria-current={home ? undefined : "page"}>{t("pricing")}</Link></li>
              <li><a href={docs} className={navLink}>{t("docs")}</a></li>
              <li><a href={STATUS_URL} className={navLink}>{t("status")}</a></li>
            </ul>
          </nav>
          <div className="ml-auto flex items-center gap-3 sm:gap-5">
            <span className="hidden sm:block"><LocalePick id="mk-locale-top" /></span>
            <Link href="/login" className={`${navLink} hidden py-2 min-[420px]:block`}>{t("login")}</Link>
            <Link
              href="/signup"
              className="inline-flex h-9 items-center gap-2 whitespace-nowrap border border-live px-3 font-mono text-xs font-bold uppercase tracking-[0.1em] text-live transition-colors hover:bg-live/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden>▸</span> {t("start")}
            </Link>
          </div>
        </div>
      </header>
    </>
  );
}

export async function MarketingFooter() {
  const t = await getTranslations("marketing.footer");
  const n = await getTranslations("marketing.nav");
  const docs = await docsUrl();
  const head = "lbl mb-3";
  const li = "text-ui text-muted-foreground transition-colors hover:text-foreground";
  return (
    <footer className={`${s.wrap} mt-24`}>
      <div className="grid gap-10 border-t border-border-strong py-12 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div>
          <Brand label={n("home")} />
          <p className="mt-3 max-w-[34ch] text-sm text-muted-foreground">{t("tagline")}</p>
        </div>
        <div>
          <h2 className={head}>{t("product")}</h2>
          <ul className="space-y-2">
            <li><Link href="/pricing" className={li}>{n("pricing")}</Link></li>
            <li><Link href="/signup" className={li}>{t("signup")}</Link></li>
            <li><Link href="/login" className={li}>{n("login")}</Link></li>
          </ul>
        </div>
        <div>
          <h2 className={head}>{t("developers")}</h2>
          <ul className="space-y-2">
            <li><a href={docs} className={li}>{t("llms")}</a></li>
            <li><a href={`${GW_URL}/v1/openapi.json`} className={li}>{t("openapi")}</a></li>
            <li><a href={STATUS_URL} className={li}>{t("status")}</a></li>
          </ul>
        </div>
        <div>
          <h2 className={head}>{t("trust")}</h2>
          <ul className="space-y-2">
            <li><Link href="/abuse" className={li}>{t("abuse")}</Link></li>
          </ul>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border py-5 font-mono text-xs text-muted-foreground">
        <span>{t("rights")}</span>
        <LocalePick id="mk-locale-foot" />
      </div>
    </footer>
  );
}
