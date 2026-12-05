// v2.4 growth (M17): /waitlist công khai — tham gia danh sách chờ (email + ghi chú, kèm ?ref= và UTM của link),
// xem vị trí bằng ?token= (link trong email / lưu trên máy), chia sẻ mã giới thiệu để lên hàng.
import { Suspense } from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { cn } from "@/lib/utils";
import s from "@/components/marketing/landing.module.css";
import { MarketingFooter, MarketingHeader } from "@/components/marketing/chrome";
import { Bracket } from "@/components/marketing/landing";
import { WaitlistClient } from "./waitlist-client";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("growth.waitlist");
  return { title: t("metaTitle"), description: t("metaDescription"), alternates: { canonical: "https://boxs.tech/waitlist" } };
}

export default async function WaitlistPage() {
  const t = await getTranslations("growth.waitlist");
  return (
    <>
      <MarketingHeader home={false} />
      <main id="main" tabIndex={-1} className="outline-none">
        <section aria-labelledby="mk-waitlist-title" className={cn(s.wrap, "pb-24 pt-10 sm:pt-12")}>
          <Bracket extra={t("labelExtra")}>{t("label")}</Bracket>
          <div className="mt-6 grid gap-10 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-6">
              <h1 id="mk-waitlist-title" className={cn(s.poster, s.hPage)}>
                <span>{t("t1")}</span>
                <span className={s.amber}>{t("t2")}</span>
              </h1>
              <p className="m-0 mt-6 max-w-[52ch] text-base leading-relaxed text-muted-foreground">{t("sub")}</p>
              <ol className="m-0 mt-8 flex list-none flex-col gap-4 p-0">
                {(["s1", "s2", "s3"] as const).map((k, i) => (
                  <li key={k} className="flex gap-4 border-t border-border pt-4">
                    <span aria-hidden className="font-mono text-xs font-bold text-live">0{i + 1}</span>
                    <div className="min-w-0">
                      <p className="m-0 font-display text-base font-semibold">{t(`steps.${k}`)}</p>
                      <p className="m-0 mt-1 text-ui text-muted-foreground">{t(`steps.${k}Desc`)}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="lg:col-span-6">
              <Suspense fallback={<div className="panel ticks h-80" />}>
                <WaitlistClient />
              </Suspense>
            </div>
          </div>
        </section>
      </main>
      <MarketingFooter />
    </>
  );
}
