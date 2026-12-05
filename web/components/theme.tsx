"use client";
// Theme tối (mặc định) / giấy ấm / theo hệ thống (DESIGN.md §5). Lưu ở localStorage["boxmes-theme"]; script THEME_SCRIPT trong
// app/layout.tsx áp class trước khi vẽ để không nháy. Provider giữ đồng bộ khi đổi và khi hệ thống đổi.
import * as React from "react";
import { useTranslations } from "next-intl";
import { Monitor, Moon, Sun } from "lucide-react";
import { Toaster } from "sonner";
import { cn } from "@/lib/utils";

export type ThemePref = "light" | "dark" | "system";
export const THEME_KEY = "boxmes-theme";
const META = { light: "#F3EFE6", dark: "#0D0C0A" } as const;

/** Chạy inline trong <head> trước khi vẽ: đặt class + color-scheme + meta theme-color. */
export const THEME_SCRIPT = `(function(){try{var p=localStorage.getItem("${THEME_KEY}");if(p!=="light"&&p!=="dark"&&p!=="system")p="dark";var d=p==="dark"||(p==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);var e=document.documentElement;e.classList.toggle("dark",d);e.classList.toggle("light",!d);e.style.colorScheme=d?"dark":"light";document.querySelectorAll('meta[name="theme-color"]').forEach(function(m){m.setAttribute("content",d?"${META.dark}":"${META.light}")})}catch(_){}})();`;

interface Ctx {
  pref: ThemePref;
  resolved: "light" | "dark";
  setPref: (p: ThemePref) => void;
}
const ThemeCtx = React.createContext<Ctx>({ pref: "dark", resolved: "dark", setPref: () => {} });

function apply(resolved: "light" | "dark") {
  const e = document.documentElement;
  e.classList.toggle("dark", resolved === "dark");
  e.classList.toggle("light", resolved === "light");
  e.style.colorScheme = resolved;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", META[resolved]));
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [pref, setPrefState] = React.useState<ThemePref>("dark");
  const [sysDark, setSysDark] = React.useState(true);
  React.useEffect(() => {
    const v = localStorage.getItem(THEME_KEY);
    if (v === "light" || v === "dark" || v === "system") setPrefState(v);
    const mq = matchMedia("(prefers-color-scheme: dark)");
    setSysDark(mq.matches);
    const on = (e: MediaQueryListEvent) => setSysDark(e.matches);
    mq.addEventListener("change", on);
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_KEY) setPrefState(e.newValue === "light" || e.newValue === "dark" || e.newValue === "system" ? e.newValue : "dark");
    };
    window.addEventListener("storage", onStorage);
    return () => {
      mq.removeEventListener("change", on);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  const resolved: "light" | "dark" = pref === "system" ? (sysDark ? "dark" : "light") : pref;
  React.useEffect(() => apply(resolved), [resolved]);
  const setPref = React.useCallback((p: ThemePref) => {
    setPrefState(p);
    try {
      if (p === "dark") localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, p);
    } catch {}
  }, []);
  return <ThemeCtx.Provider value={{ pref, resolved, setPref }}>{children}</ThemeCtx.Provider>;
}

export const useTheme = () => React.useContext(ThemeCtx);

const OPTS: { k: ThemePref; icon: typeof Sun }[] = [
  { k: "light", icon: Sun },
  { k: "dark", icon: Moon },
  { k: "system", icon: Monitor },
];

/** Công tắc ba trạng thái (nhóm radio). compact = chỉ một nút xoay vòng. */
export function ThemeToggle({ compact, className }: { compact?: boolean; className?: string }) {
  const { pref, setPref } = useTheme();
  const t = useTranslations("theme");
  if (compact) {
    const i = OPTS.findIndex((o) => o.k === pref);
    const next = OPTS[(i + 1) % OPTS.length];
    const Cur = OPTS[i]?.icon ?? Monitor;
    return (
      <button
        type="button"
        onClick={() => setPref(next.k)}
        className={cn("grid size-9 place-items-center rounded-md text-muted-foreground transition-colors duration-fast hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
        aria-label={`${t("label")}: ${t(pref)}`}
        title={`${t("label")}: ${t(pref)}`}
      >
        <Cur className="size-4" aria-hidden />
      </button>
    );
  }
  return (
    <div role="radiogroup" aria-label={t("label")} className={cn("inline-flex items-center gap-0.5 rounded-md border border-border bg-background p-0.5", className)}>
      {OPTS.map(({ k, icon: Icon }) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={pref === k}
          aria-label={t(k)}
          title={t(k)}
          onClick={() => setPref(k)}
          className={cn(
            "grid h-7 flex-1 place-items-center rounded-[5px] px-2 text-muted-foreground transition-colors duration-fast hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            pref === k && "bg-surface-2 text-foreground",
          )}
        >
          <Icon className="size-3.5" aria-hidden />
        </button>
      ))}
    </div>
  );
}

/** Toaster theo theme hiện tại (thông báo nằm trong vùng aria-live của sonner). */
export function ThemedToaster() {
  const { resolved } = useTheme();
  return <Toaster theme={resolved} position="top-center" richColors closeButton />;
}
