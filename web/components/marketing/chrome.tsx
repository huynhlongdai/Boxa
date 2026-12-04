// Khung chung của trang marketing: skip link, header dính, footer.
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import s from "./marketing.module.css";
import { LocalePick } from "./locale-pick";
import { GW_URL } from "./snippets";

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden focusable="false">
      <path d="M16 4.5l10 5.6v11.8l-10 5.6-10-5.6V10.1z" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M6 10.1l10 5.6 10-5.6M16 15.7v11.8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" />
    </svg>
  );
}

export async function docsUrl() {
  const locale = await getLocale();
  return `${GW_URL}/llms.txt?lang=${locale}`;
}

export async function MarketingHeader({ home = true }: { home?: boolean }) {
  const t = await getTranslations("marketing.nav");
  const docs = await docsUrl();
  const a = (hash: string) => (home ? `#${hash}` : `/#${hash}`);
  return (
    <>
      <a href="#main" className={s.skip}>
        {t("skip")}
      </a>
      <header className={s.header}>
        <div className={`${s.wrap} ${s.headerRow}`}>
          <Link href="/" className={s.brand} aria-label={t("home")}>
            <BrandMark className={s.brandMark} />
            <span translate="no">Boxmes</span>
          </Link>
          <nav aria-label={t("label")}>
            <ul className={s.navLinks}>
              <li><a href={a("how")}>{t("how")}</a></li>
              <li><a href={a("providers")}>{t("providers")}</a></li>
              <li><a href={a("features")}>{t("features")}</a></li>
              <li><Link href="/pricing">{t("pricing")}</Link></li>
              <li><a href={a("faq")}>{t("faq")}</a></li>
              <li><a href={docs}>{t("docs")}</a></li>
            </ul>
          </nav>
          <div className={s.headerEnd}>
            <span className={s.hideSm}>
              <LocalePick id="mk-locale-top" />
            </span>
            <Link href="/login" className={`${s.btn} ${s.btnSm} ${s.btnQuiet}`}>
              {t("login")}
            </Link>
            <Link href="/signup" className={`${s.btn} ${s.btnSm} ${s.btnPrimary}`}>
              {t("start")}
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
  return (
    <footer className={s.footer}>
      <div className={s.wrap}>
        <div className={s.footGrid}>
          <div>
            <Link href="/" className={s.brand} style={{ color: "var(--m-text)" }}>
              <BrandMark className={s.brandMark} />
              <span translate="no">Boxmes</span>
            </Link>
            <p style={{ margin: "8px 0 0", maxWidth: "32ch" }}>{t("tagline")}</p>
          </div>
          <div>
            <h2 className={s.footHead}>{t("product")}</h2>
            <ul className={s.footList}>
              <li><Link href="/pricing">{n("pricing")}</Link></li>
              <li><Link href="/signup">{t("signup")}</Link></li>
              <li><Link href="/login">{n("login")}</Link></li>
            </ul>
          </div>
          <div>
            <h2 className={s.footHead}>{t("developers")}</h2>
            <ul className={s.footList}>
              <li><a href={docs}>{t("llms")}</a></li>
              <li><a href={`${GW_URL}/v1/openapi.json`}>{t("openapi")}</a></li>
              <li><a href={`${GW_URL}/v1/health`}>{t("status")}</a></li>
            </ul>
          </div>
          <div>
            <h2 className={s.footHead}>{t("trust")}</h2>
            <ul className={s.footList}>
              <li><Link href="/abuse">{t("abuse")}</Link></li>
            </ul>
          </div>
        </div>
        <div className={s.footBottom}>
          <span>{t("rights")}</span>
          <LocalePick id="mk-locale-foot" />
        </div>
      </div>
    </footer>
  );
}
