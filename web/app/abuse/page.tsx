import { Suspense } from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AuthPage } from "@/components/auth-ui";
import { AbuseReportForm } from "@/components/abuse-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("abuse") };
}

// v2.2 (M18): trang công khai báo cáo lạm dụng — không cần đăng nhập.
export default function Page() {
  return (
    <AuthPage>
      <Suspense>
        <AbuseReportForm />
      </Suspense>
    </AuthPage>
  );
}
