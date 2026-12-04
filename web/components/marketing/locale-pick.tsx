"use client";
// Bộ chọn ngôn ngữ cho trang marketing: cùng cookie boxmes_locale với app, render lại phía server.
import { useLocale, useTranslations } from "next-intl";
import { Languages } from "lucide-react";
import { LOCALES, LOCALE_NATIVE, type Locale } from "@/i18n/config";
import { useSwitchLocale } from "@/components/locale-switcher";
import s from "./marketing.module.css";

export function LocalePick({ id }: { id: string }) {
  const locale = useLocale() as Locale;
  const t = useTranslations("marketing.nav");
  const { change, pending } = useSwitchLocale();
  return (
    <label className={s.locale} htmlFor={id}>
      <Languages aria-hidden style={pending ? { opacity: 0.5 } : undefined} />
      <span className={s.sr}>{t("language")}</span>
      <select id={id} aria-label={t("language")} value={locale} onChange={(e) => change(e.target.value as Locale)}>
        {LOCALES.map((l) => (
          <option key={l} value={l} lang={l}>
            {LOCALE_NATIVE[l]}
          </option>
        ))}
      </select>
    </label>
  );
}
