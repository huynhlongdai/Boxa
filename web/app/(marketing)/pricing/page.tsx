import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { cn } from "@/lib/utils";
import s from "@/components/marketing/landing.module.css";
import { MarketingFooter, MarketingHeader } from "@/components/marketing/chrome";
import { Bracket, FinalCta, PlanStrip } from "@/components/marketing/landing";
import { PricingTable } from "@/components/marketing/pricing-table";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("marketing.meta");
  return { title: t("pricingTitle"), description: t("pricingDescription"), alternates: { canonical: "https://boxs.tech/pricing" } };
}

export default async function PricingPage() {
  const t = await getTranslations("marketing.pricingPage");
  const f = await getTranslations("marketing.faq");
  return (
    <>
      <MarketingHeader home={false} />
      <main id="main" tabIndex={-1} className="outline-none">
        <section aria-labelledby="mk-pricing-title" className={cn(s.wrap, "pt-10 sm:pt-12")}>
          <Bracket>{t("label")}</Bracket>
          <div className="mt-6 grid gap-6 lg:grid-cols-12 lg:items-end">
            <h1 id="mk-pricing-title" className={cn(s.poster, s.hPage, "lg:col-span-8")}>
              <span>{t("t1")}</span>
              <span className={s.amber}>{t("t2")}</span>
            </h1>
            <p className="m-0 max-w-[52ch] text-base leading-relaxed text-muted-foreground lg:col-span-4 lg:pb-3">{t("sub")}</p>
          </div>
          <PlanStrip />
          <div className="mt-10">
            <PricingTable />
          </div>
          <p className="mt-4 font-mono text-xs text-muted-foreground">{t("source")}</p>
        </section>

        <section aria-labelledby="mk-packs-title" className={cn(s.wrap, "mt-24")}>
          <div className="grid gap-6 border-t border-border-strong pt-10 lg:grid-cols-12">
            <h2 id="mk-packs-title" className={cn(s.poster, s.h2, "lg:col-span-5")}>{t("packsTitle")}</h2>
            <div className="lg:col-span-7">
              <p className="m-0 text-base leading-relaxed text-muted-foreground">{t("packsBody")}</p>
              <ul className="m-0 mt-6 flex list-none flex-wrap gap-2 p-0" aria-label={t("packsTitle")}>
                {[5, 20, 50, 100, 500].map((v) => (
                  <li key={v} className="inline-flex h-10 items-center border border-border-strong px-4 font-mono text-ui">${v}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section id="faq" aria-labelledby="mk-faq-title" className={cn(s.wrap, "mt-24")}>
          <div className="grid gap-6 border-t border-border-strong pt-10 lg:grid-cols-12">
            <h2 id="mk-faq-title" className={cn(s.poster, s.h2, "lg:col-span-5")}>{f("title")}</h2>
            <div className="divide-y divide-border border-y border-border lg:col-span-7">
              {([1, 2, 3, 4, 5, 6] as const).map((i) => (
                <details key={i} className="group py-4">
                  <summary className="flex cursor-pointer list-none items-start gap-3 font-display text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                    <span aria-hidden className="mt-0.5 font-mono text-sm text-live group-open:rotate-90">▸</span>
                    <span>{f(`q${i}`)}</span>
                  </summary>
                  <p className="m-0 mt-2 pl-6 text-sm leading-relaxed text-muted-foreground">{f(`a${i}`)}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
        <FinalCta />
      </main>
      <MarketingFooter />
    </>
  );
}
