"use client";
// Khu "Quản trị nền tảng" (PA): /infra, /infra/providers/[id], /infra/adapters, /admin, /admin/growth, /admin/feedback.
// Đây là công cụ của người vận hành Boxmes, không phải tính năng của workspace khách: một lối vào riêng ở đáy rail,
// dải tiêu đề + tab con dùng chung, breadcrumb "Quản trị nền tảng / …" và dấu "Chế độ quản trị nền tảng" trên top bar.
// Người không phải quản trị nền tảng vào thẳng URL → trang 403 rõ ràng (Core cũng từ chối mọi API /admin/*).
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { PLATFORM_NAV, isActive } from "../nav";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

/** Dấu "PA" (platform admin): ô vuông viền vermilion, chữ mono. Luôn đi kèm nhãn chữ hoặc aria-label ở chỗ dùng. */
export function PaMark({ className }: { className?: string }) {
  const t = useTranslations("platformArea");
  return (
    <span
      aria-hidden
      translate="no"
      className={cn("inline-grid h-4 min-w-[22px] place-items-center border border-alert/70 bg-alert/10 px-0.5 font-mono text-2xs font-bold leading-none text-alert", className)}
    >
      {t("badge")}
    </span>
  );
}

/** Dấu trên top bar khi đang ở khu quản trị nền tảng. */
export function PlatformModePill({ className }: { className?: string }) {
  const t = useTranslations("platformArea");
  return (
    <span
      className={cn("inline-flex h-[26px] shrink-0 items-center gap-1.5 border border-alert/50 bg-alert/10 px-2 font-mono text-2xs font-bold uppercase tracking-[0.08em] text-alert", className)}
      data-platform-mode
    >
      <span aria-hidden>▲</span>
      <span className="hidden xl:inline">{t("mode")}</span>
      <span className="xl:hidden"><span aria-hidden>{t("badge")}</span><span className="sr-only">{t("mode")}</span></span>
    </span>
  );
}

/** Dải tiêu đề + tab con dùng chung của khu quản trị nền tảng. */
export function PlatformSubNav() {
  const pathname = usePathname();
  const t = useTranslations("platformArea");
  const tn = useTranslations("nav");
  return (
    <div className="-mx-4 -mt-5 mb-6 border-b border-alert/25 bg-alert/[0.04] px-4 pt-3 md:-mx-6 md:px-6" data-platform-subnav>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <PaMark />
        <span className="lbl text-alert">{t("title")}</span>
        <span className="hidden text-xs text-muted-foreground sm:inline">{t("hint")}</span>
        <Link href="/" className="ml-auto inline-flex items-center gap-1 font-mono text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ArrowLeft className="size-3.5" aria-hidden /> {t("back")}
        </Link>
      </div>
      <nav aria-label={t("subnav")} className="mt-2 flex gap-1 overflow-x-auto">
        {PLATFORM_NAV.map((n) => {
          const active = isActive(pathname, n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex h-10 shrink-0 items-center gap-2 px-3 font-mono text-ui transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                active
                  ? "text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:bg-live after:shadow-[0_0_8px_hsl(var(--live))]"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <n.icon className={cn("size-4", active ? "text-live" : "")} strokeWidth={1.5} aria-hidden />
              {tn(n.key)}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

/** 403 cho người không phải quản trị nền tảng. */
export function PlatformForbidden() {
  const t = useTranslations("platformArea");
  return (
    <div className="mx-auto mt-10 max-w-lg border border-dashed border-border-strong px-6 py-12 text-center" role="alert" data-platform-forbidden>
      <ShieldAlert className="mx-auto size-7 text-alert" aria-hidden />
      <p className="mt-3 font-mono text-2xs font-bold uppercase tracking-[0.14em] text-alert">{t("forbiddenCode")}</p>
      <h1 className="mt-1 font-display text-xl font-semibold">{t("forbiddenTitle")}</h1>
      <p className="mx-auto mt-2 max-w-sm text-ui text-muted-foreground">{t("forbiddenBody")}</p>
      <Link
        href="/"
        className="mt-5 inline-flex h-9 items-center bg-primary px-4 font-mono text-xs font-bold uppercase tracking-[0.06em] text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        {t("forbiddenHome")}
      </Link>
    </div>
  );
}

/** Bọc mọi trang của khu: chưa có phiên → không hiện gì; không phải PA → 403; PA → tab con + nội dung. */
export function PlatformArea({ children }: { children: React.ReactNode }) {
  const { session, platformAdmin } = useSession();
  if (!session) return null;
  if (!platformAdmin) return <PlatformForbidden />;
  return (
    <>
      <PlatformSubNav />
      {children}
    </>
  );
}
