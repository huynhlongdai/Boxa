import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import s from "@/components/marketing/marketing.module.css";
import { MarketingFooter, MarketingHeader } from "@/components/marketing/chrome";
import { FinalCta, PlanPair } from "@/components/marketing/landing";
import { PricingTable } from "@/components/marketing/pricing-table";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("marketing.meta");
  return { title: t("pricingTitle"), description: t("pricingDescription"), alternates: { canonical: "https://boxs.tech/pricing" } };
}

export default async function PricingPage() {
  const t = await getTranslations("marketing.pricingPage");
  return (
    <>
      <MarketingHeader home={false} />
      <main id="main" tabIndex={-1} style={{ outline: "none" }}>
        <section className={s.pageHead} aria-labelledby="mk-pricing-title">
          <div className={s.wrap}>
            <h1 id="mk-pricing-title" className={s.h1} style={{ maxWidth: "none" }}>{t("title")}</h1>
            <p className={s.lead}>{t("sub")}</p>
            <PlanPair />
            <PricingTable />
            <p className={s.plansNote}>{t("source")}</p>
          </div>
        </section>
        <section className={s.section} aria-labelledby="mk-packs-title" style={{ marginTop: 72 }}>
          <div className={s.wrap}>
            <h2 id="mk-packs-title" className={s.h2}>{t("packsTitle")}</h2>
            <p className={s.sub}>{t("packsBody")}</p>
            <p className={s.plansNote}><Link href="/" className={s.link}>{t("back")}</Link></p>
          </div>
        </section>
        <FinalCta />
      </main>
      <MarketingFooter />
    </>
  );
}
