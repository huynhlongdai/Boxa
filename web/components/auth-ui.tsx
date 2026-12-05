"use client";
// v2.0: mảnh giao diện dùng chung cho /login, /signup, /invite/[token].
import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { LocaleSelect } from "@/components/locale-switcher";
import { BoxmesMark } from "@/components/boxmes/mark";
import { FlapBoard, FlapText } from "@/components/boxmes/dispatch";
import { poster } from "@/lib/poster-font";
import { cn } from "@/lib/utils";

/** Chỉ cho quay lại đường dẫn nội bộ (chặn open redirect kiểu //evil.com). */
export function safeNext(v: string | null, fallback = "/") {
  return v && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v : fallback;
}

export function AuthCardHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-6">
      <p className="lbl m-0 flex items-center gap-2"><BoxmesMark className="size-4" /> <span translate="no">BOXMES</span></p>
      <h1 className="mt-3 font-display text-2xl font-semibold leading-tight">{title}</h1>
      {subtitle && <p className="mt-1 text-ui text-muted-foreground">{subtitle}</p>}
    </div>
  );
}

export function FormError({ children }: { children: React.ReactNode }) {
  return <p role="alert" className="break-words border-l-2 border-alert bg-alert/10 px-3 py-2 text-ui text-alert">{children}</p>;
}

/** Cột poster bên trái (Dispatch): logo, khẩu hiệu chữ poster, bảng lật trang trí. Ẩn trên màn hẹp. */
function AuthPoster({ wide }: { wide?: boolean }) {
  const t = useTranslations("authShell");
  const rows: [string, "live" | "failover" | "text" | "save"][] = [
    [t("r1"), "text"],
    [t("r2"), "live"],
    [t("r3"), "failover"],
    [t("r4"), "save"],
  ];
  return (
    <aside
      className={cn(
        poster.variable,
        "relative hidden shrink-0 flex-col justify-between overflow-hidden border-r border-border-strong bg-surface p-10",
        wide ? "xl:flex xl:w-[460px]" : "lg:flex lg:w-[440px] xl:w-[520px]",
      )}
    >
      <span aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(520px_360px_at_20%_10%,hsl(var(--live)/0.12),transparent_70%)]" />
      <Link href="/" className="relative flex items-center gap-3 self-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={t("home")}>
        <BoxmesMark className="size-[26px]" />
        <span translate="no" className="font-poster text-[27px] font-extrabold leading-none tracking-[0.06em]">BOXMES</span>
      </Link>
      <div className="relative">
        <p className="m-0 font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground">[ <b className="font-medium text-live">{t("label")}</b> ]</p>
        <p className="mt-4 font-poster text-[clamp(44px,3.8vw,64px)] font-extrabold uppercase leading-[1.08]">
          <span className="block">{t("t1")}</span>
          <span className="block text-live [text-shadow:0_0_50px_hsl(var(--live)/0.25)]">{t("t2")}</span>
        </p>
        <div aria-hidden className="mt-8 border border-[#2a261e] bg-[#121009] p-4 shadow-[0_0_0_4px_#0f0e0b]">
          <FlapBoard>
            <div className="space-y-1.5">
              {rows.map(([txt, tone], i) => (
                <FlapText key={i} segs={[[txt, tone]]} width={22} size="sm" offset={i * 3} />
              ))}
            </div>
          </FlapBoard>
        </div>
      </div>
      <p className="relative m-0 font-mono text-2xs uppercase tracking-[0.14em] text-muted-foreground">{t("foot")}</p>
    </aside>
  );
}

/** Khung trang công khai (đăng nhập, đăng ký, quên mật khẩu…): cột poster trái + form giữa phần còn lại. */
export function AuthPage({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-dvh">
      <AuthPoster wide={wide} />
      <div className="relative flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-4 px-4 pt-4 sm:px-6">
          <Link href="/" className={cn("flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", wide ? "xl:invisible" : "lg:invisible")} aria-label="Boxmes">
            <BoxmesMark className="size-6" />
            <span translate="no" className="font-mono text-xs font-bold tracking-[0.14em]">BOXMES</span>
          </Link>
          <LocaleSelect />
        </div>
        <div className="grid flex-1 place-items-center px-4 py-10">
          <div className={wide ? "w-full min-w-0 max-w-4xl" : "w-full min-w-0 max-w-sm"}>{children}</div>
        </div>
      </div>
    </div>
  );
}
