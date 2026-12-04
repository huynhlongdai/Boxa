import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MarketingFooter, MarketingHeader } from "@/components/marketing/chrome";
import { Landing } from "@/components/marketing/landing";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("marketing.meta");
  return {
    title: { absolute: t("title") },
    description: t("description"),
    alternates: { canonical: "https://boxs.tech/" },
    openGraph: { title: t("title"), description: t("description"), url: "https://boxs.tech/", siteName: "Boxmes", type: "website" },
  };
}

// Trang chủ công khai. Khách chưa đăng nhập vào "/" sẽ thấy trang này (middleware.ts rewrite, URL giữ nguyên).
export default function WelcomePage() {
  return (
    <>
      <MarketingHeader />
      <Landing />
      <MarketingFooter />
    </>
  );
}
