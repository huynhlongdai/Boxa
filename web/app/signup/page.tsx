import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AuthPage } from "@/components/auth-ui";
import { SignupForm, type SignupParams } from "./signup-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("signup") };
}

/** searchParams đọc ở server và truyền xuống: HTML đầu tiên đã có đủ trường (trình đọc màn hình, không JS), không chờ Suspense. */
export default async function SignupPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const params: SignupParams = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  return (
    <AuthPage wide>
      <SignupForm params={params} />
    </AuthPage>
  );
}
