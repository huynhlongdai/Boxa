"use client";
// Bộ chọn ngôn ngữ cho trang marketing: cùng cookie boxmes_locale với app, render lại phía server.
import { useLocale, useTranslations } from "next-intl";
import { Languages } from "lucide-react";
import { LOCALES, LOCALE_NATIVE, type Locale } from "@/i18n/config";
import { useSwitchLocale } from "@/components/locale-switcher";

export function LocalePick({ id }: { id: string }) {
  const locale = useLocale() as Locale;
  const t = useTranslations("marketing.nav");
  const { change, pending } = useSwitchLocale();
  return (
    <label htmlFor={id} className="relative inline-flex h-9 items-center gap-1.5 border border-border-strong px-2 font-mono text-xs text-muted-foreground focus-within:ring-2 focus-within:ring-ring">
      <Languages aria-hidden className="size-3.5" style={pending ? { opacity: 0.5 } : undefined} />
      <span className="sr-only">{t("language")}</span>
      <select
        id={id}
        aria-label={t("language")}
        value={locale}
        onChange={(e) => change(e.target.value as Locale)}
        className="cursor-pointer appearance-none bg-transparent pr-1 text-foreground focus:outline-none"
      >
        {LOCALES.map((l) => (
          <option key={l} value={l} lang={l} className="bg-surface text-foreground">
            {LOCALE_NATIVE[l]}
          </option>
        ))}
      </select>
    </label>
  );
}
