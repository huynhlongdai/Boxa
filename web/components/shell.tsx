"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Box as BoxIcon, Command as CmdIcon, Languages, LogOut, MoreHorizontal, Rocket, Search, Wrench } from "lucide-react";
import { NAV, NAV_GROUPS, isActive, visibleNav, type NavItem } from "./nav";
import { usePalette } from "./command-palette";
import { useLive } from "./live";
import { Dot } from "./boxmes/status";
import { ThemeToggle } from "./theme";
import { SheetContent } from "./ui/dialog";
import { LocaleGrid, LocaleSelect } from "./locale-switcher";
import { useApi } from "@/lib/hooks";
import { paths } from "@/lib/api";
import type { LocationsView, Overview, Settings } from "@/lib/types";
import { useSession } from "@/lib/session";
import { regionRank, useLocationFmt } from "@/lib/location";
import { BalanceChip } from "./boxmes/billing";
import { PlanCard, UserMenu, WorkspaceBanners, WorkspaceSwitcher, useLogout } from "./boxmes/workspace";
import { cn } from "@/lib/utils";
import { useFmt } from "@/lib/format";

function Logo({ compact }: { compact?: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
      <span className="grid size-7 place-items-center rounded-md bg-primary text-primary-foreground">
        <BoxIcon className="size-4" aria-hidden />
      </span>
      {compact ? <span className="sr-only">Boxmes</span> : <span className="text-sm" translate="no">Boxmes</span>}
    </Link>
  );
}

function LiveIndicator({ compact }: { compact?: boolean }) {
  const { connected, session } = useLive();
  const t = useTranslations("shell");
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground" title={connected ? t("liveTitle") : t("pollingTitle")}>
      <Dot tone={connected ? "green" : "yellow"} pulse={connected} />
      {!compact && <span className="whitespace-nowrap">{connected ? t("live") : t("polling")}</span>}
      {session?.mock && <span translate="no" className="rounded border border-st-warning/40 px-1 font-mono text-2xs text-st-warning">MOCK</span>}
    </div>
  );
}

function MaintenanceBanner() {
  // /settings là cấu hình toàn hệ thống: chỉ quản trị nền tảng đọc được (v2.0).
  const { platformAdmin, session } = useSession();
  const { data } = useApi<Settings>(session && platformAdmin ? paths.settings : null);
  const t = useTranslations("shell");
  if (!data?.maintenance.enabled) return null;
  return (
    <div className="flex items-center gap-2 border-b border-st-warning/30 bg-st-warning/10 px-4 py-2 text-ui text-st-warning">
      <Wrench className="size-4 shrink-0" />
      <span className="shrink-0 font-medium">{t("maintenance")}</span>
      <span className="text-st-warning/90">{data.maintenance.message}</span>
    </div>
  );
}

function SpendPill() {
  const { session, me } = useSession();
  const { data } = useApi<Overview>(session && (me?.workspace || !me) ? paths.overview : null);
  const t = useTranslations("shell");
  const { usd } = useFmt();
  if (!data) return null;
  const p = data.budget_day ? (data.spent_today / data.budget_day) * 100 : 0;
  return (
    <Link href="/costs" className="tabular hidden h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs transition-colors duration-fast hover:bg-surface-2 sm:flex">
      <span className={cn("font-medium", p >= 100 ? "text-money-over" : p >= 80 ? "text-money-warn" : "text-foreground")}>{usd(data.spent_today)}</span>
      <span className="whitespace-nowrap text-muted-foreground">{t("spentToday", { budget: usd(data.budget_day) })}</span>
    </Link>
  );
}

/** Sidebar: Boxes xổ ra theo vùng › site (GET /v1/boxes/locations), mở /boxes?region= / ?location=. */
function BoxesSubNav() {
  const sp = useSearchParams();
  const lf = useLocationFmt();
  const { data } = useApi<LocationsView>(paths.boxLocations, { refreshInterval: 60_000 });
  if (!data || !data.items.length) return null;
  const region = sp.get("region") ?? "";
  const location = sp.get("location") ?? "";
  const regions = [...data.regions].sort((a, b) => regionRank(a.region) - regionRank(b.region));
  return (
    <div className="ml-[1.125rem] hidden flex-col gap-0.5 border-l border-border py-1 pl-2 lg:flex">
      {regions.map((r) => (
        <div key={r.region} className="flex flex-col gap-0.5">
          <Link
            href={`/boxes?region=${r.region}`}
            className={cn("flex h-7 items-center justify-between gap-2 rounded px-2 text-ui transition-colors duration-fast", region === r.region && !location ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:text-foreground")}
          >
            <span className="truncate">{lf.region(r.region)}</span>
            <span className="tabular text-2xs">{r.total}</span>
          </Link>
          {data.items
            .filter((l) => l.region === r.region)
            .map((l) => (
              <Link
                key={l.site}
                href={`/boxes?location=${encodeURIComponent(l.site)}`}
                title={lf.place(l)}
                className={cn("ml-2 flex h-6 items-center justify-between gap-2 rounded px-2 text-xs", location === l.site ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                <span className="truncate">› {lf.short(l)}</span>
                <span className="tabular text-2xs">{l.total}</span>
              </Link>
            ))}
        </div>
      ))}
    </div>
  );
}

function SideLink({ n, pathname, pending, label, soonLabel }: { n: NavItem; pathname: string; pending: number; label: string; soonLabel: string }) {
  const active = isActive(pathname, n.href);
  if (n.soon) {
    return (
      <span title={`${label} · ${soonLabel}`} aria-disabled="true" className="flex h-8 cursor-not-allowed items-center justify-center gap-2.5 rounded-md px-2.5 text-ui text-muted-foreground lg:justify-start">
        <n.icon className="size-4 shrink-0 opacity-60" aria-hidden />
        <span className="hidden truncate opacity-80 lg:inline">{label}</span>
        <span className="ml-auto hidden rounded border border-border px-1 text-2xs lg:inline">{soonLabel}</span>
      </span>
    );
  }
  return (
    <Link
      href={n.href}
      title={label}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex h-8 items-center justify-center gap-2.5 rounded-md px-2.5 text-ui transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:justify-start",
        active
          ? "bg-surface-2 font-medium text-foreground before:absolute before:inset-y-1.5 before:-left-2 before:w-0.5 before:rounded-full before:bg-primary lg:before:-left-3"
          : "text-muted-foreground hover:bg-surface-2/60 hover:text-foreground",
      )}
    >
      <n.icon className={cn("size-4 shrink-0", active && "text-primary")} aria-hidden />
      <span className="hidden truncate lg:inline">{label}</span>
      {n.key === "approvals" && pending > 0 && (
        <span className="absolute right-1 top-1 grid min-w-4 place-items-center rounded-full bg-st-warning px-1 text-2xs font-semibold text-st-on-warning lg:static lg:ml-auto">
          {pending}
        </span>
      )}
    </Link>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const palette = usePalette();
  const [moreOpen, setMoreOpen] = React.useState(false);
  const tn = useTranslations("nav");
  const ts = useTranslations("shell");
  const tt = useTranslations("theme");
  const { session, me, can, platformAdmin } = useSession();
  const { data: ov } = useApi<Overview>(session && (me?.workspace || !me) ? paths.overview : null);
  const pending = ov?.approvals_pending ?? 0;
  const show = (n: NavItem) => Boolean(session) && visibleNav(n, can, platformAdmin);
  const moreItems = NAV.filter((n) => !n.mobileTab && !n.soon && show(n));
  const moreActive = moreItems.some((n) => isActive(pathname, n.href));
  const logoutFn = useLogout();
  const logout = () => logoutFn(false);

  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="skip-link">{ts("skipToContent")}</a>
      {/* Sidebar: rail icon ở 768–1023px, đầy đủ từ 1024px */}
      <aside className="sticky top-0 hidden h-dvh w-16 shrink-0 flex-col border-r border-border bg-surface md:flex lg:w-60">
        <div className="flex h-14 items-center justify-center px-4 lg:justify-start">
          <span className="lg:hidden"><Logo compact /></span>
          <span className="hidden lg:block"><Logo /></span>
        </div>
        <div className="px-2 lg:px-3">
          <button
            onClick={palette.open}
            className="flex h-8 w-full items-center justify-center gap-2 rounded-md border border-border bg-background px-2.5 text-ui text-muted-foreground transition-colors duration-fast hover:border-input hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:justify-start"
            aria-label={ts("openPalette")}
          >
            <Search className="size-4" aria-hidden />
            <span className="hidden truncate lg:inline">{ts("searchPlaceholder")}</span>
            <kbd translate="no" className="ml-auto hidden rounded border border-border bg-surface px-1 font-mono text-2xs lg:inline">⌘K</kbd>
          </button>
        </div>
        <nav className="mt-3 flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2 lg:px-3" aria-label={ts("mainNav")}>
          {NAV_GROUPS.map((g, gi) => {
            const items = g.items.filter(show);
            if (!items.length) return null;
            return (
              <div key={g.key ?? `g${gi}`} className={cn("flex flex-col gap-px", gi > 0 && "mt-3")}>
                {g.key ? (
                  <p className="hidden px-2.5 pb-1 text-xs font-medium text-muted-foreground lg:block">{tn(`groups.${g.key}`)}</p>
                ) : gi > 0 ? (
                  <div className="mx-2.5 mb-2 hidden h-px bg-border lg:block" />
                ) : null}
                {items.map((n) => (
                  <React.Fragment key={n.href}>
                    <SideLink n={n} pathname={pathname} pending={pending} label={tn(n.key)} soonLabel={tn("soon")} />
                    {n.key === "boxes" && pathname.startsWith("/boxes") && (
                      <React.Suspense fallback={null}>
                        <BoxesSubNav />
                      </React.Suspense>
                    )}
                  </React.Fragment>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="flex flex-col gap-2 border-t border-border p-3">
          <PlanCard />
          <Link href="/onboarding" className="hidden items-center gap-2 text-ui text-muted-foreground hover:text-foreground lg:flex">
            <Rocket className="size-4" aria-hidden /> {tn("onboarding")}
          </Link>
          <div className="hidden items-center gap-2 lg:flex">
            <span className="min-w-0 flex-1"><LocaleSelect /></span>
            <ThemeToggle />
          </div>
          <span className="flex justify-center lg:hidden"><LocaleSelect compact /></span>
          <span className="flex justify-center lg:hidden"><ThemeToggle compact /></span>
          <div className="flex items-center justify-center lg:justify-between">
            <span className="lg:hidden"><LiveIndicator compact /></span>
            <span className="hidden lg:block"><LiveIndicator /></span>
            <button onClick={logout} className="hidden text-muted-foreground hover:text-foreground lg:block" title={tn("logout")} aria-label={tn("logout")}>
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <MaintenanceBanner />
        <WorkspaceBanners />
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-background/85 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/70 md:px-6">
          <span className="md:hidden"><Logo compact /></span>
          <WorkspaceSwitcher className="max-w-[11rem] sm:max-w-[15rem]" />
          <div className="ml-auto flex items-center gap-2">
            <BalanceChip />
            <SpendPill />
            <span className="md:hidden"><LiveIndicator compact /></span>
            <button
              onClick={palette.open}
              className="grid size-9 place-items-center rounded-md border border-border text-muted-foreground hover:text-foreground md:hidden"
              aria-label={ts("openPalette")}
            >
              <CmdIcon className="size-4" aria-hidden />
            </button>
            <UserMenu />
          </div>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1400px] flex-1 px-4 pb-28 pt-6 focus:outline-none md:px-8 md:pb-12">{children}</main>
      </div>

      {/* Mobile bottom tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {NAV.filter((n) => n.mobileTab && show(n)).slice(0, 4).map((n) => {
          const active = isActive(pathname, n.href);
          return (
            <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined} className={cn("relative flex h-14 flex-col items-center justify-center gap-0.5 text-2xs font-medium", active ? "text-link" : "text-muted-foreground")}>
              {active && <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-primary" aria-hidden />}
              <n.icon className="size-5" aria-hidden />
              <span className="max-w-full truncate px-1">{tn(n.key)}</span>
              {n.key === "approvals" && pending > 0 && (
                <span className="absolute right-[22%] top-1.5 grid min-w-4 place-items-center rounded-full bg-st-warning px-1 text-2xs font-semibold text-st-on-warning">{pending}</span>
              )}
            </Link>
          );
        })}
        <DialogPrimitive.Root open={moreOpen} onOpenChange={setMoreOpen}>
          <DialogPrimitive.Trigger className={cn("relative flex h-14 flex-col items-center justify-center gap-0.5 text-2xs font-medium", moreActive ? "text-link" : "text-muted-foreground")}>
            {moreActive && <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-primary" aria-hidden />}
            <MoreHorizontal className="size-5" aria-hidden />
            <span className="max-w-full truncate px-1">{tn("more")}</span>
          </DialogPrimitive.Trigger>
          <SheetContent side="bottom">
            <DialogPrimitive.Title className="mb-3 text-sm font-semibold">{tn("more")}</DialogPrimitive.Title>
            <div className="grid grid-cols-3 gap-2">
              {[...moreItems.map((n) => ({ href: n.href, label: tn(n.key), icon: n.icon })), { href: "/onboarding", label: tn("onboardingShort"), icon: Rocket }].map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  onClick={() => setMoreOpen(false)}
                  className={cn(
                    "flex flex-col items-center gap-1.5 rounded-lg border border-border p-3 text-xs",
                    isActive(pathname, n.href) ? "border-primary/50 bg-primary/10 text-link" : "bg-background",
                  )}
                >
                  <n.icon className="size-5" />
                  <span className="text-center leading-tight">{n.label}</span>
                </Link>
              ))}
              <button onClick={() => { setMoreOpen(false); palette.open(); }} className="flex flex-col items-center gap-1.5 rounded-lg border border-border bg-background p-3 text-xs">
                <CmdIcon className="size-5" /> <span className="text-center leading-tight">{tn("palette")}</span>
              </button>
              <button onClick={logout} className="flex flex-col items-center gap-1.5 rounded-lg border border-border bg-background p-3 text-xs text-muted-foreground">
                <LogOut className="size-5" /> <span className="text-center leading-tight">{tn("logout")}</span>
              </button>
            </div>
            <p className="mb-2 mt-4 flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Languages className="size-4" aria-hidden /> {ts("language")}</p>
            <LocaleGrid onChanged={() => setMoreOpen(false)} />
            <div className="mt-4 flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-muted-foreground">{tt("label")}</span>
              <ThemeToggle className="w-40" />
            </div>
          </SheetContent>
        </DialogPrimitive.Root>
      </nav>
    </div>
  );
}
