"use client";
// Khung app "Trạm điều phối" (web/DESIGN.md §5): rail icon mảnh · top bar (breadcrumb, LIVE, ⌘K, đường băng credit,
// nạp) · thanh trạng thái terminal ở đáy (desktop) · tab dưới + sheet "Thêm" trên mobile · phím tắt g b / g a / g o / ?.
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Command as CmdIcon, Inbox, Languages, LayoutGrid, LogOut, MoreHorizontal, Rocket, Settings as SettingsIcon, Wrench } from "lucide-react";
import { NAV, NAV_GROUPS, PLATFORM_HOME, PLATFORM_NAV, WORKSPACE_NAV, isActive, isPlatformPath, visibleNav, type NavItem, type NavKey } from "./nav";
import { PaMark, PlatformModePill } from "./boxmes/platform";
import { usePalette } from "./command-palette";
import { ThemeToggle } from "./theme";
import { DialogContent, DialogHeader, DialogTitle, SheetContent } from "./ui/dialog";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "./ui/menu";
import { LocaleGrid, LocaleSelect } from "./locale-switcher";
import { useApi } from "@/lib/hooks";
import { paths } from "@/lib/api";
import { PERMS, type BillingView, type Overview, type Settings } from "@/lib/types";
import { useSession } from "@/lib/session";
import { UserMenu, WorkspaceBanners, WorkspaceSwitcher, useLogout } from "./boxmes/workspace";
import { Kbd, LivePill, RunwayGauge, StatusBar, typingTarget } from "./boxmes/dispatch";
import { cn } from "@/lib/utils";
import { BoxmesMark } from "./boxmes/mark";

export { BoxmesMark };

function Logo() {
  return (
    <Link href="/" className="grid size-10 place-items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Boxmes">
      <BoxmesMark className="size-6" />
    </Link>
  );
}

function MaintenanceBanner() {
  // /settings là cấu hình toàn hệ thống: chỉ quản trị nền tảng đọc được (v2.0).
  const { platformAdmin, session } = useSession();
  const { data } = useApi<Settings>(session && platformAdmin ? paths.settings : null);
  const t = useTranslations("shell");
  if (!data?.maintenance.enabled) return null;
  return (
    <div className="flex items-center gap-2 border-b border-live/30 bg-live/10 px-4 py-2 text-ui text-live">
      <Wrench className="size-4 shrink-0" />
      <span className="shrink-0 font-medium">{t("maintenance")}</span>
      <span className="text-live/90">{data.maintenance.message}</span>
    </div>
  );
}

// Rail chính = chỉ tính năng của workspace. Khu quản trị nền tảng có lối vào riêng ở đáy rail (PlatformRailLink).
const RAIL_ORDER: NavKey[] = ["overview", "boxes", "agents", "costs", "approvals", "audit"];

function RailLink({ n, pathname, pending, label }: { n: NavItem; pathname: string; pending: number; label: string }) {
  const tr = useTranslations("nav.rail");
  const active = isActive(pathname, n.href);
  const Icon = n.key === "approvals" ? Inbox : n.icon;
  return (
    <Link
      href={n.href}
      title={label}
      aria-label={pending > 0 && n.key === "approvals" ? `${label} (${pending})` : label}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex h-[52px] w-full flex-col items-center justify-center gap-1 transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        active
          ? "text-live before:absolute before:inset-y-3 before:left-0 before:w-0.5 before:bg-live before:shadow-[0_0_10px_hsl(var(--live))]"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      <Icon className="size-[19px]" strokeWidth={1.5} aria-hidden />
      <span aria-hidden className="max-w-[66px] truncate font-mono text-2xs uppercase leading-3 tracking-[0.02em]">{tr(n.key as "overview")}</span>
      {n.key === "approvals" && pending > 0 && (
        <span aria-hidden className="absolute left-[40px] top-1.5 grid h-4 min-w-4 place-items-center bg-live-fill px-1 font-mono text-2xs font-bold leading-none text-live-foreground">
          {pending}
        </span>
      )}
    </Link>
  );
}

/** Mục "Thêm" trên rail: các trang không nằm trên rail, theo nhóm. */
function RailMore({ show, pathname }: { show: (n: NavItem) => boolean; pathname: string }) {
  const tn = useTranslations("nav");
  const router = useRouter();
  const groups = NAV_GROUPS.filter((g) => !g.platform).map((g) => ({ ...g, items: g.items.filter((n) => !n.rail && !n.soon && n.key !== "settings" && show(n)) })).filter((g) => g.items.length);
  const active = groups.some((g) => g.items.some((n) => isActive(pathname, n.href)));
  return (
    <Menu
      label={tn("more")}
      className="bottom-auto left-full top-0 ml-2 mt-0 w-64"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className={cn(
            "relative flex h-[52px] w-full flex-col items-center justify-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            active || open ? "text-live" : "text-muted-foreground hover:text-foreground",
          )}
        >
          <LayoutGrid className="size-[19px]" strokeWidth={1.5} aria-hidden />
          <span className="font-mono text-2xs uppercase leading-3 tracking-[0.02em]">{tn("rail.more")}</span>
        </button>
      )}
    >
      {groups.map((g, i) => (
        <React.Fragment key={g.key ?? i}>
          {i > 0 && <MenuSeparator />}
          {g.key && <MenuLabel>{tn(`groups.${g.key}`)}</MenuLabel>}
          {g.items.map((n) => (
            <MenuItem key={n.href} active={isActive(pathname, n.href)} onSelect={() => router.push(n.href)}>
              <n.icon aria-hidden /> {tn(n.key)}
            </MenuItem>
          ))}
        </React.Fragment>
      ))}
      <MenuSeparator />
      <MenuItem onSelect={() => router.push("/onboarding")}><Rocket aria-hidden /> {tn("onboarding")}</MenuItem>
    </Menu>
  );
}

/** Lối vào DUY NHẤT của khu quản trị nền tảng trên rail: đáy rail, trên Cài đặt, có vạch ngăn + dấu PA. Chỉ PA thấy. */
function PlatformRailLink({ pathname }: { pathname: string }) {
  const tn = useTranslations("nav");
  const active = isPlatformPath(pathname);
  return (
    <>
      <span aria-hidden className="mx-auto mb-1 h-px w-9 bg-border-strong" />
      <Link
        href={PLATFORM_HOME}
        title={tn("platformArea")}
        aria-label={tn("platformArea")}
        aria-current={active ? "page" : undefined}
        data-platform-rail
        className={cn(
          "relative flex h-[52px] w-full flex-col items-center justify-center gap-1 transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          active
            ? "bg-alert/[0.06] text-alert before:absolute before:inset-y-3 before:left-0 before:w-0.5 before:bg-alert before:shadow-[0_0_10px_hsl(var(--alert))]"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <PaMark className="h-[19px] min-w-[26px]" />
        <span aria-hidden className="max-w-[66px] truncate font-mono text-2xs uppercase leading-3 tracking-[0.02em]">{tn("rail.platform")}</span>
      </Link>
    </>
  );
}

/** Bảng phím tắt (?). */
function ShortcutSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations("shortcuts");
  const rows: [string[], string][] = [
    [["⌘", "K"], t("palette")],
    [["g", "o"], t("goOverview")],
    [["g", "b"], t("goBoxes")],
    [["g", "a"], t("goApprovals")],
    [["J", "K"], t("move")],
    [["A"], t("approve")],
    [["R"], t("reject")],
    [["↵"], t("open")],
    [["N"], t("newBox")],
    [["Esc"], t("close")],
    [["?"], t("help")],
  ];
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">{t("title")}</DialogTitle>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-5 gap-y-2.5">
          {rows.map(([keys, label]) => (
            <React.Fragment key={label}>
              <dt className="flex gap-1">{keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</dt>
              <dd className="text-ui text-muted-foreground">{label}</dd>
            </React.Fragment>
          ))}
        </dl>
      </DialogContent>
    </DialogPrimitive.Root>
  );
}

/** Phím tắt toàn cục: g b / g a / g o, ? (bỏ qua khi đang gõ). */
function useGlobalShortcuts(openHelp: () => void) {
  const router = useRouter();
  React.useEffect(() => {
    let g = 0;
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typingTarget(e)) return;
      if (document.querySelector("[role=dialog][data-state=open]")) return;
      if (e.key === "?") {
        e.preventDefault();
        openHelp();
        return;
      }
      if (e.key === "g") {
        g = Date.now();
        return;
      }
      if (Date.now() - g < 1200) {
        const to = { b: "/boxes", a: "/approvals", o: "/", c: "/costs" }[e.key];
        g = 0;
        if (to) {
          e.preventDefault();
          router.push(to);
        }
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [router, openHelp]);
}

/** Ô lệnh ⌘K kiểu terminal (mở bảng lệnh). */
function CommandField({ className }: { className?: string }) {
  const palette = usePalette();
  const ts = useTranslations("shell");
  return (
    <button
      type="button"
      onClick={palette.open}
      aria-label={ts("openPalette")}
      className={cn(
        "flex h-[34px] min-w-0 items-center gap-2.5 border border-border-strong bg-surface/60 pl-3 pr-2 font-mono text-xs text-muted-foreground transition-colors duration-fast hover:border-input hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <span className="text-live" aria-hidden>&gt;_</span>
      <span aria-hidden className="-ml-1.5 h-[15px] w-[7px] bg-live/85 motion-safe:animate-[blink_1.1s_steps(2,start)_infinite]" />
      <span className="min-w-0 truncate">{ts("commandHint")}</span>
      <Kbd className="ml-auto">⌘K</Kbd>
    </button>
  );
}

function Crumb({ pathname, platformAdmin }: { pathname: string; platformAdmin: boolean }) {
  const tn = useTranslations("nav");
  const platform = platformAdmin && isPlatformPath(pathname);
  const cur = (platform ? PLATFORM_NAV : NAV).find((n) => isActive(pathname, n.href));
  return (
    <nav aria-label={tn("breadcrumb")} className="hidden min-w-0 items-center gap-2 whitespace-nowrap font-mono text-xs text-muted-foreground lg:flex">
      <span aria-hidden className="text-border-strong">/</span>
      {platform ? <Link href={PLATFORM_HOME} className="text-alert hover:underline">{tn("platformArea")}</Link> : <span>fleet</span>}
      {cur && (
        <>
          <span aria-hidden className="text-border-strong">/</span>
          <b className="truncate font-medium text-foreground">{tn(cur.key)}</b>
        </>
      )}
    </nav>
  );
}

function TopUp() {
  const { can } = useSession();
  const t = useTranslations("dispatch");
  const { session, me } = useSession();
  const { data } = useApi<BillingView>(session && (me?.workspace || !me) ? paths.billing : null, { shouldRetryOnError: false });
  if (!data?.enabled || !data.billable || !can(PERMS.billingWrite)) return null;
  return (
    <Link
      href="/settings/billing"
      className="hidden h-[34px] shrink-0 items-center bg-primary px-3 font-mono text-xs font-bold uppercase tracking-[0.06em] text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background md:flex"
    >
      + {t("topUp")}
    </Link>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const palette = usePalette();
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [helpOpen, setHelpOpen] = React.useState(false);
  const openHelp = React.useCallback(() => setHelpOpen(true), []);
  useGlobalShortcuts(openHelp);
  const tn = useTranslations("nav");
  const ts = useTranslations("shell");
  const tt = useTranslations("theme");
  const { session, me, can, platformAdmin } = useSession();
  const { data: ov } = useApi<Overview>(session && (me?.workspace || !me) ? paths.overview : null);
  const pending = ov?.approvals_pending ?? 0;
  const show = (n: NavItem) => Boolean(session) && visibleNav(n, can, platformAdmin);
  const rail = RAIL_ORDER.map((k) => NAV.find((n) => n.key === k)).filter((n): n is NavItem => Boolean(n && show(n)));
  const moreItems = WORKSPACE_NAV.filter((n) => !n.mobileTab && !n.soon && show(n));
  const platformItems = PLATFORM_NAV.filter(show);
  const inPlatform = isPlatformPath(pathname);
  const moreActive = moreItems.some((n) => isActive(pathname, n.href)) || inPlatform;
  const logoutFn = useLogout();
  const logout = () => logoutFn(false);
  const settingsActive = isActive(pathname, "/settings");

  return (
    <div className="min-h-dvh">
      <a href="#main" className="skip-link">{ts("skipToContent")}</a>

      {/* Rail icon (≥ 768px) */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[72px] flex-col items-center border-r border-border bg-background pt-2.5 md:flex md:bottom-7">
        <Logo />
        <nav className="mt-3 flex w-full flex-1 flex-col items-center" aria-label={ts("mainNav")}>
          {rail.map((n) => <RailLink key={n.href} n={n} pathname={pathname} pending={pending} label={tn(n.key)} />)}
          <RailMore show={show} pathname={pathname} />
        </nav>
        <div className="flex w-full flex-col items-center gap-1 pb-3">
          {platformAdmin && session && <PlatformRailLink pathname={pathname} />}
          <Link
            href="/settings"
            title={tn("settings")}
            aria-current={settingsActive ? "page" : undefined}
            className={cn("flex h-[52px] w-full flex-col items-center justify-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", settingsActive ? "text-live" : "text-muted-foreground hover:text-foreground")}
          >
            <SettingsIcon className="size-[19px]" strokeWidth={1.5} aria-hidden />
            <span className="font-mono text-2xs uppercase leading-3 tracking-[0.02em]">{tn("rail.settings")}</span>
          </Link>
          <span className="relative flex justify-center"><LocaleSelect compact className="size-8 justify-center" /></span>
          <ThemeToggle compact />
          <UserMenu menuClassName="bottom-0 left-full top-auto ml-2 mt-0" />
        </div>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-col md:pb-7 md:pl-[72px]">
        <MaintenanceBanner />
        <WorkspaceBanners />
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-background/90 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/80 md:gap-4 md:px-5">
          <span className="md:hidden"><Logo /></span>
          <div className="flex min-w-0 items-center gap-2 lg:shrink-0">
            <WorkspaceSwitcher className="max-w-[9.5rem] sm:max-w-[13rem]" />
            <Crumb pathname={pathname} platformAdmin={platformAdmin} />
          </div>
          {inPlatform && platformAdmin ? <PlatformModePill className="hidden sm:inline-flex" /> : <LivePill className="hidden sm:inline-flex" />}
          <CommandField className="hidden w-[min(380px,30vw)] lg:flex" />
          <div className="ml-auto flex items-center gap-2 md:gap-3">
            <RunwayGauge className="hidden md:flex" />
            <RunwayGauge compact className="md:hidden" />
            <TopUp />
            <button
              onClick={palette.open}
              className="grid size-9 place-items-center border border-border-strong text-muted-foreground hover:text-foreground lg:hidden"
              aria-label={ts("openPalette")}
            >
              <CmdIcon className="size-4" aria-hidden />
            </button>
            <span className="md:hidden"><UserMenu /></span>
          </div>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1680px] flex-1 px-4 pb-28 pt-5 focus:outline-none md:px-6 md:pb-10">{children}</main>
      </div>

      <StatusBar />
      <ShortcutSheet open={helpOpen} onOpenChange={setHelpOpen} />

      {/* Mobile bottom tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden" aria-label={ts("mainNav")}>
        {NAV.filter((n) => n.mobileTab && show(n)).slice(0, 4).map((n) => {
          const active = isActive(pathname, n.href);
          const Icon = n.key === "approvals" ? Inbox : n.icon;
          return (
            <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined} className={cn("relative flex h-14 flex-col items-center justify-center gap-0.5 font-mono text-2xs uppercase", active ? "text-live" : "text-muted-foreground")}>
              {active && <span className="absolute inset-x-5 top-0 h-0.5 bg-live shadow-[0_0_8px_hsl(var(--live))]" aria-hidden />}
              <Icon className="size-5" strokeWidth={1.5} aria-hidden />
              <span className="max-w-full truncate px-1">{tn(`rail.${n.key}` as "rail.overview")}</span>
              {n.key === "approvals" && pending > 0 && (
                <span className="absolute right-[22%] top-1.5 grid min-w-4 place-items-center bg-live-fill px-1 font-mono text-2xs font-bold text-live-foreground">{pending}</span>
              )}
            </Link>
          );
        })}
        <DialogPrimitive.Root open={moreOpen} onOpenChange={setMoreOpen}>
          <DialogPrimitive.Trigger className={cn("relative flex h-14 flex-col items-center justify-center gap-0.5 font-mono text-2xs uppercase", moreActive ? "text-live" : "text-muted-foreground")}>
            {moreActive && <span className="absolute inset-x-5 top-0 h-0.5 bg-live" aria-hidden />}
            <MoreHorizontal className="size-5" aria-hidden />
            <span className="max-w-full truncate px-1">{tn("rail.more")}</span>
          </DialogPrimitive.Trigger>
          <SheetContent side="bottom">
            <DialogPrimitive.Title className="lbl mb-3">{tn("more")}</DialogPrimitive.Title>
            <div className="grid grid-cols-3 gap-2">
              {[...moreItems.map((n) => ({ href: n.href, label: tn(n.key), icon: n.icon })), { href: "/onboarding", label: tn("onboardingShort"), icon: Rocket }].map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  onClick={() => setMoreOpen(false)}
                  className={cn(
                    "flex flex-col items-center gap-1.5 border border-border p-3 text-xs",
                    isActive(pathname, n.href) ? "border-live/50 bg-live/10 text-live" : "bg-surface",
                  )}
                >
                  <n.icon className="size-5" strokeWidth={1.5} />
                  <span className="text-center leading-tight">{n.label}</span>
                </Link>
              ))}
              <button onClick={() => { setMoreOpen(false); palette.open(); }} className="flex flex-col items-center gap-1.5 border border-border bg-surface p-3 text-xs">
                <CmdIcon className="size-5" strokeWidth={1.5} /> <span className="text-center leading-tight">{tn("palette")}</span>
              </button>
              <button onClick={logout} className="flex flex-col items-center gap-1.5 border border-border bg-surface p-3 text-xs text-muted-foreground">
                <LogOut className="size-5" strokeWidth={1.5} /> <span className="text-center leading-tight">{tn("logout")}</span>
              </button>
            </div>
            {platformItems.length > 0 && (
              <div className="mt-4 border-t border-alert/25 pt-3" data-platform-more>
                <p className="lbl mb-2 flex items-center gap-2 text-alert"><PaMark /> {tn("platformArea")}</p>
                <div className="grid grid-cols-3 gap-2">
                  {platformItems.map((n) => (
                    <Link
                      key={n.href}
                      href={n.href}
                      onClick={() => setMoreOpen(false)}
                      className={cn(
                        "flex flex-col items-center gap-1.5 border p-3 text-xs",
                        isActive(pathname, n.href) ? "border-alert/50 bg-alert/10 text-alert" : "border-alert/20 bg-surface",
                      )}
                    >
                      <n.icon className="size-5" strokeWidth={1.5} />
                      <span className="text-center leading-tight">{tn(n.key)}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
            <p className="lbl mb-2 mt-4 flex items-center gap-1.5"><Languages className="size-4" aria-hidden /> {ts("language")}</p>
            <LocaleGrid onChanged={() => setMoreOpen(false)} />
            <div className="mt-4 flex items-center justify-between gap-3">
              <span className="lbl">{tt("label")}</span>
              <ThemeToggle className="w-40" />
            </div>
          </SheetContent>
        </DialogPrimitive.Root>
      </nav>
    </div>
  );
}
