"use client";
// Dispatch primitives (web/DESIGN.md §4): ô vuông trạng thái, panel thiết bị, ô lật split-flap, đồng hồ đường băng
// credit, sparkline, LIVE pill, thanh trạng thái terminal, phím tắt, làn vùng, drawer phải.
// Mọi số lấy từ API thật (GET /billing, /overview, /boxes, /boxes/locations, /health) — không bịa.
import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { paths } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useFmt } from "@/lib/format";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import { useLive } from "@/components/live";
import type { BillingView, Box, BoxStatus, Health, List, LocationsView, Overview } from "@/lib/types";

// ---------------------------------------------------------------- glyphs

export type SquareState = "run" | "sleep" | "err" | "prov" | "snap" | "off";

export function squareOf(s: BoxStatus | string): SquareState {
  switch (s) {
    case "running":
      return "run";
    case "sleeping":
      return "sleep";
    case "failed":
      return "err";
    case "snapshotting":
      return "snap";
    case "terminated":
      return "off";
    default:
      return "prov";
  }
}

const SQ: Record<SquareState, string> = {
  run: "bg-live-fill shadow-[inset_0_0_0_1px_hsl(var(--link)/0.55),0_0_10px_hsl(var(--live)/0.5)] motion-safe:animate-[sq-pulse_2.4s_ease-in-out_infinite]",
  sleep: "border-[1.5px] border-sleep bg-sleep/10 after:absolute after:inset-x-[22%] after:top-1/2 after:h-[1.5px] after:-translate-y-1/2 after:bg-sleep/80",
  err: "overflow-hidden border-[1.5px] border-alert bg-alert/15 after:absolute after:left-1/2 after:top-1/2 after:h-[1.5px] after:w-[140%] after:-translate-x-1/2 after:-translate-y-1/2 after:-rotate-45 after:bg-alert",
  prov: "border-[1.5px] border-dashed border-failover bg-failover/10",
  snap: "border-[1.5px] border-st-snapshot bg-st-snapshot/15",
  off: "border border-border-strong bg-transparent",
};

/** Ô vuông box (glyph chữ ký): đặc hổ phách = chạy, viền chàm có vạch = ngủ, son gạch chéo = lỗi. */
export function StatusSquare({ state, size = 12, failover, label, className }: { state: SquareState; size?: number; failover?: boolean; label?: string; className?: string }) {
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("relative inline-block shrink-0", SQ[state], failover && "ring-1 ring-failover ring-offset-2 ring-offset-background", className)}
      style={{ width: size, height: size }}
    />
  );
}

export function BoxGlyph({ status, size, failover, className }: { status: BoxStatus | string; size?: number; failover?: boolean; className?: string }) {
  return <StatusSquare state={squareOf(status)} size={size} failover={failover} className={className} />;
}

/** Glyph vòng đời: ◇ task · ◆ session · ■ service. */
export function LifecycleGlyph({ lc, className }: { lc: string; className?: string }) {
  const g = lc === "service" ? "■" : lc === "session" ? "◆" : "◇";
  return <span aria-hidden className={cn("font-mono text-muted-foreground", className)}>{g}</span>;
}

// ---------------------------------------------------------------- panel

/** Panel thiết bị: khung mảnh + 4 góc đánh dấu + tiêu đề nhãn hệ thống. Không lồng panel. */
export function Panel({ title, glyph = "■", right, children, className, bodyClassName, id, as: As = "section" }: {
  title?: React.ReactNode;
  glyph?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
  as?: "section" | "div" | "aside";
}) {
  return (
    <As className={cn("panel ticks flex min-w-0 flex-col", className)} aria-labelledby={title && id ? `${id}-h` : undefined}>
      {title !== undefined && (
        <div className="flex min-h-[38px] flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-3.5 py-1.5">
          <h2 id={id ? `${id}-h` : undefined} className="flex items-center gap-2 font-mono text-2xs font-bold uppercase tracking-[0.16em] text-foreground">
            <span aria-hidden className="text-live">{glyph}</span>
            {title}
          </h2>
          {right && <div className="ml-auto flex min-w-0 flex-wrap items-center gap-3">{right}</div>}
        </div>
      )}
      <div className={cn("min-h-0 flex-1", bodyClassName)}>{children}</div>
    </As>
  );
}

/** Chú giải ô vuông: chạy / ngủ / lỗi / failover. */
export function SquareLegend({ className, failover = true }: { className?: string; failover?: boolean }) {
  const t = useTranslations("dispatch");
  return (
    <span className={cn("flex flex-wrap items-center gap-3 font-mono text-2xs text-muted-foreground", className)}>
      <span className="flex items-center gap-1.5"><StatusSquare state="run" size={9} />{t("sq.run")}</span>
      <span className="flex items-center gap-1.5"><StatusSquare state="sleep" size={9} />{t("sq.sleep")}</span>
      <span className="flex items-center gap-1.5"><StatusSquare state="err" size={9} />{t("sq.err")}</span>
      {failover && <span className="text-failover">┄ {t("sq.failover")}</span>}
    </span>
  );
}

// ---------------------------------------------------------------- keys

export function Kbd({ children, className, tone }: { children: React.ReactNode; className?: string; tone?: "live" }) {
  return (
    <kbd
      translate="no"
      className={cn(
        "inline-grid min-w-[18px] place-items-center border border-b-2 border-border-strong bg-surface px-1 font-mono text-2xs leading-4 text-muted-foreground",
        tone === "live" && "border-live/60 bg-live/10 text-live",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/** Chip phím: [A] Duyệt. */
export function KeyHint({ k, children, tone, className }: { k: string; children: React.ReactNode; tone?: "live"; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-ui", className)}>
      <Kbd tone={tone}>{k}</Kbd>
      <span>{children}</span>
    </span>
  );
}

// ---------------------------------------------------------------- live

export function LivePill({ className, compact }: { className?: string; compact?: boolean }) {
  const { connected, session } = useLive();
  const t = useTranslations("dispatch");
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-2 border px-2 font-mono text-2xs uppercase tracking-[0.14em]",
        connected ? "border-live/40 bg-live/[0.06] text-live" : "border-border-strong text-muted-foreground",
        className,
      )}
      title={connected ? t("live.title") : t("live.pollingTitle")}
    >
      <span aria-hidden className={cn("size-1.5", connected ? "bg-live shadow-[0_0_8px_hsl(var(--live))] motion-safe:animate-[blink_1.6s_steps(2,start)_infinite]" : "bg-muted-foreground")} />
      <span className={cn(compact && "sr-only")}>{connected ? t("live.on") : t("live.polling")}</span>
      {session?.mock && <span translate="no" className="text-failover">MOCK</span>}
    </span>
  );
}

// ---------------------------------------------------------------- runway gauge

/** Ước tính đường băng (giờ) từ ví: ưu tiên runway_days của core, không thì số dư / tốc độ đốt. */
export function runwayHours(b: Pick<BillingView, "balance_usd" | "burn_usd_per_day" | "runway_days">): number | null {
  if (typeof b.runway_days === "number" && Number.isFinite(b.runway_days)) return b.runway_days * 24;
  if (b.burn_usd_per_day > 0) return (b.balance_usd / b.burn_usd_per_day) * 24;
  return null;
}

/** "3 ngày 4 giờ" (không làm tròn lên phút khi > 1 ngày). */
export function useSpan() {
  const t = useTranslations("dispatch");
  return React.useCallback(
    (hours: number) => {
      const h = Math.max(0, hours);
      if (h < 1) return t("span.m", { m: Math.max(1, Math.round(h * 60)) });
      const d = Math.floor(h / 24);
      const hh = Math.floor(h % 24);
      if (d === 0) return t("span.h", { h: hh, m: Math.round((h % 1) * 60) });
      if (d >= 60) return t("span.dOnly", { d });
      return hh ? t("span.dh", { d, h: hh }) : t("span.dOnly", { d });
    },
    [t],
  );
}

const SEGMENTS = 24;
/** 24 vạch = 7 ngày đường băng. */
function GaugeBars({ hours, tone, className }: { hours: number | null; tone: "ok" | "low" | "crit" | "off"; className?: string }) {
  const filled = hours === null ? 0 : Math.max(hours > 0 ? 1 : 0, Math.min(SEGMENTS, Math.round((hours / (7 * 24)) * SEGMENTS)));
  return (
    <span aria-hidden className={cn("flex h-[18px] items-end gap-[2px]", className)}>
      {Array.from({ length: SEGMENTS }).map((_, i) => (
        <i
          key={i}
          className={cn(
            "h-full w-1",
            i < filled
              ? tone === "crit"
                ? "bg-alert shadow-[0_0_6px_hsl(var(--alert)/0.5)]"
                : tone === "low"
                  ? "bg-live/70"
                  : "bg-live-fill shadow-[0_0_6px_hsl(var(--live)/0.5)]"
              : i === filled && tone !== "off"
                ? "bg-live/25"
                : "bg-border-strong",
          )}
        />
      ))}
    </span>
  );
}

/**
 * Đồng hồ đường băng: "Còn 12,40 $ ≈ 3 ngày 4 giờ" + vạch + tốc độ đốt (GET /billing).
 * Billing tắt → ngân sách ngày còn lại từ GET /overview. compact = bản rút gọn cho mobile.
 */
export function RunwayGauge({ compact, className }: { compact?: boolean; className?: string }) {
  const t = useTranslations("dispatch");
  const { session, me } = useSession();
  const ready = Boolean(session && (me?.workspace || !me));
  const { data: bill } = useApi<BillingView>(ready ? paths.billing : null, { refreshInterval: 60_000, shouldRetryOnError: false });
  const { data: ov } = useApi<Overview>(ready ? paths.overview : null);
  const { usd } = useFmt();
  const span = useSpan();

  // workspace unlimited (billable=false) không có ví → không hiện "Còn 0,00 $ credit" mà rơi về ngân sách ngày
  const billing = bill?.enabled && bill.billable ? bill : null;
  let label: string;
  let value: string;
  let eta: string | null = null;
  let rate: string | null = null;
  let hours: number | null = null;
  let tone: "ok" | "low" | "crit" | "off" = "off";
  let href = "/costs";
  if (billing) {
    hours = runwayHours(billing);
    label = t("runway.label");
    value = t("runway.creditLeft", { usd: usd(billing.balance_usd, 2) });
    eta = hours === null ? t("runway.noBurn") : `≈ ${span(hours)}`;
    rate = billing.burn_usd_per_day > 0 ? `−${usd(billing.burn_usd_per_day / 24, 2)}${t("perHour")}` : null;
    tone = billing.payment_required || (hours !== null && hours < 24) ? "crit" : hours !== null && hours < 72 ? "low" : "ok";
    href = "/settings/billing";
  } else if (ov && !(ov.budget_day > 0)) {
    // review1: chưa đặt ngân sách ngày (tổng ngân sách agent = 0) → nói rõ + lối đặt, không hiện "$0.00 / $0.00"
    label = t("runway.dayLabel");
    value = t("runway.noBudget");
    eta = t("runway.setBudget");
    href = "/agents";
  } else if (ov) {
    const left = Math.max(0, ov.budget_day - ov.spent_today);
    label = t("runway.dayLabel");
    value = t("runway.left", { usd: usd(left, 2) });
    eta = t("runway.ofDay", { budget: usd(ov.budget_day, 2) });
    const p = ov.budget_day ? ov.spent_today / ov.budget_day : 0;
    hours = ov.budget_day ? (1 - Math.min(1, p)) * 7 * 24 : null;
    tone = p >= 1 ? "crit" : p >= 0.8 ? "low" : "ok";
  } else {
    return <span className={cn("h-10 w-56 animate-pulse bg-surface", className)} aria-hidden />;
  }
  const full = `${label}: ${value}${eta ? ` ${eta}` : ""}${rate ? ` · ${t("runway.burn")} ${rate}` : ""}`;
  if (compact) {
    return (
      <Link href={href} aria-label={full} title={full} data-balance-chip={billing ? (tone === "crit" ? "empty" : tone === "low" ? "low" : "ok") : undefined} className={cn("flex h-8 items-center gap-2 border border-live/30 bg-live/[0.05] px-2 font-mono text-2xs", className)}>
        <span className={cn("tabular whitespace-nowrap", tone === "crit" ? "text-alert" : "text-live")}>{billing ? usd(billing.balance_usd, 2) : value}</span>
        <GaugeBars hours={hours} tone={tone} className="h-3 [&_i:nth-child(n+13)]:hidden [&_i]:w-[3px]" />
      </Link>
    );
  }
  return (
    <Link
      href={href}
      aria-label={full}
      data-balance-chip={billing ? (tone === "crit" ? "empty" : tone === "low" ? "low" : "ok") : undefined}
      className={cn(
        "group flex h-10 shrink-0 items-center gap-3.5 border px-3.5 transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        tone === "crit" ? "border-alert/50 bg-alert/[0.06]" : "border-live/30 bg-gradient-to-r from-live/[0.08] to-live/[0.015] hover:border-live/50",
        className,
      )}
    >
      <span className="min-w-0">
        <span className="block font-mono text-2xs uppercase leading-3 tracking-[0.12em] text-muted-foreground">{label}</span>
        <span className="flex items-baseline gap-2 whitespace-nowrap">
          <span className="font-display text-base font-semibold leading-5 tracking-tight">{value}</span>
          {eta && <span className={cn("font-mono text-xs", tone === "crit" ? "text-alert" : "text-live")}>{eta}</span>}
        </span>
      </span>
      <GaugeBars hours={hours} tone={tone} className="hidden xl:flex" />
      {rate && (
        <span className="hidden whitespace-nowrap text-right font-mono text-2xs leading-[13px] text-muted-foreground 2xl:block">
          {t("runway.burn")}
          <br />
          <b className="font-medium text-foreground">{rate}</b>
        </span>
      )}
    </Link>
  );
}

// ---------------------------------------------------------------- sparkline

/** Đường nhỏ SVG theo token. values theo thời gian (trái → phải); markers = chỉ số điểm đánh dấu. */
export function Sparkline({ values, tone = "live", width = 128, height = 22, area, markers, className, label }: {
  values: number[];
  tone?: "live" | "sleep" | "alert" | "failover" | "save" | "muted";
  width?: number;
  height?: number;
  area?: boolean;
  markers?: number[];
  className?: string;
  label?: string;
}) {
  const id = React.useId().replace(/:/g, "");
  const color = tone === "muted" ? "hsl(var(--muted-foreground))" : `hsl(var(--${tone}))`;
  if (!values.length) {
    return <svg width={width} height={height} className={className} aria-hidden><line x1="0" x2={width} y1={height - 1.5} y2={height - 1.5} stroke="hsl(var(--border-strong))" strokeDasharray="2 3" /></svg>;
  }
  const max = Math.max(...values, 1e-9);
  const n = values.length;
  const pts = values.map((v, i) => [n === 1 ? width : (i / (n - 1)) * width, height - 2 - (v / max) * (height - 5)] as const);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const last = pts[pts.length - 1];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={cn("overflow-visible", className)} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {area && (
        <>
          <defs>
            <linearGradient id={`sg${id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity="0.28" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${d}L${width},${height}L0,${height}Z`} fill={`url(#sg${id})`} />
        </>
      )}
      <path d={d} fill="none" stroke={color} strokeWidth="1.4" strokeLinejoin="round" />
      {markers?.map((i) => pts[i] && <rect key={i} x={pts[i][0] - 1} y={0} width="2" height={height} fill={color} opacity="0.35" />)}
      <circle cx={last[0]} cy={last[1]} r="2" fill={color} />
    </svg>
  );
}

/** Thanh chi / ngân sách 3px: hổ phách, son khi ≥ 100 %. */
export function SpendBar({ spent, budget, className }: { spent: number; budget: number | null | undefined; className?: string }) {
  const p = budget ? (spent / budget) * 100 : 0;
  return (
    <span aria-hidden className={cn("block h-[3px] w-full bg-border-strong", className)}>
      {budget ? <span className={cn("block h-full", p >= 100 ? "bg-alert" : "bg-live-fill")} style={{ width: `${Math.min(100, p)}%` }} /> : null}
    </span>
  );
}

// ---------------------------------------------------------------- split-flap

const FLAP_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
export type FlapTone = "text" | "muted" | "live" | "sleep" | "save" | "alert" | "failover" | "strike";
export type FlapSeg = [string, FlapTone?];

const FLAP_TONE: Record<FlapTone, string> = {
  text: "text-foreground",
  muted: "text-muted-foreground",
  live: "text-live [text-shadow:0_0_8px_hsl(var(--live)/0.45)]",
  sleep: "text-sleep [text-shadow:0_0_8px_hsl(var(--sleep)/0.4)]",
  save: "text-save [text-shadow:0_0_8px_hsl(var(--save)/0.4)]",
  alert: "text-alert [text-shadow:0_0_8px_hsl(var(--alert)/0.4)]",
  failover: "text-failover [text-shadow:0_0_8px_hsl(var(--failover)/0.4)]",
  strike: "text-muted-foreground line-through decoration-alert decoration-2",
};

function usePrefersReducedMotion() {
  const [r, setR] = React.useState(false);
  React.useEffect(() => {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    setR(mq.matches);
    const on = () => setR(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return r;
}

/** Đồng hồ lật dùng chung cho cả bảng: mỗi ô dừng ở nhịp `settle` của nó. */
const FlapClock = React.createContext<{ tick: number; running: boolean }>({ tick: 1e9, running: false });

/** Bao quanh bảng lật: chạy hiệu ứng lật một lần khi hiện ra (tắt khi prefers-reduced-motion). */
export function FlapBoard({ children, frames = 26, interval = 55, delay = 250 }: { children: React.ReactNode; frames?: number; interval?: number; delay?: number }) {
  const reduced = usePrefersReducedMotion();
  const [tick, setTick] = React.useState(0);
  const [running, setRunning] = React.useState(true);
  React.useEffect(() => {
    if (reduced) {
      setRunning(false);
      setTick(1e9);
      return;
    }
    let n = 0;
    let iv: ReturnType<typeof setInterval> | null = null;
    const st = setTimeout(() => {
      iv = setInterval(() => {
        n += 1;
        setTick(n);
        if (n > frames + 40) {
          if (iv) clearInterval(iv);
          setRunning(false);
        }
      }, interval);
    }, delay);
    return () => {
      clearTimeout(st);
      if (iv) clearInterval(iv);
    };
  }, [reduced, frames, interval, delay]);
  return <FlapClock.Provider value={{ tick, running }}>{children}</FlapClock.Provider>;
}

/** Một ô lật. */
function Tile({ ch, tone = "text", settle, seed, size }: { ch: string; tone?: FlapTone; settle: number; seed: number; size: "sm" | "md" }) {
  const { tick, running } = React.useContext(FlapClock);
  const blank = ch === " ";
  const spinning = running && tick < settle && !blank;
  const shown = spinning ? FLAP_CHARS[(seed * 7 + tick * 13) % FLAP_CHARS.length] : ch;
  return (
    <span
      className={cn(
        "flap-tile",
        size === "md" ? "flap-md" : "flap-sm",
        blank ? "text-transparent" : spinning ? "text-muted-foreground" : FLAP_TONE[tone],
      )}
    >
      {blank ? "·" : shown}
      {spinning && <i aria-hidden className="flap-leaf" />}
    </span>
  );
}

/** Dãy ô lật cố định `width` ô; segs = [text, tone][]. Chữ thật cho trình đọc màn hình ở aria-label. */
export function FlapText({ segs, width, size = "md", offset = 0, className }: { segs: FlapSeg[]; width: number; size?: "sm" | "md"; offset?: number; className?: string }) {
  const chars: { ch: string; tone?: FlapTone }[] = [];
  for (const [txt, tone] of segs) for (const ch of Array.from(txt.toUpperCase())) chars.push({ ch, tone });
  const text = segs.map((s) => s[0]).join("");
  const cells = Array.from({ length: width }, (_, i) => chars[i] ?? { ch: " " });
  return (
    <span className={cn("flex gap-[2px]", className)} aria-label={text} role="text">
      {cells.map((c, i) => (
        <Tile key={i} ch={c.ch} tone={c.tone} settle={offset + 6 + ((i * 5 + offset * 3) % 22)} seed={i + offset * 31} size={size} />
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- region lane

/** Đầu làn vùng (nhóm theo vùng): mã vùng, nơi chốn, nhãn provider, đếm, ô vuông, $/giờ. */
export function RegionLane({ code, place, providers, counts, squares, perHour, className }: {
  code: string;
  place?: string;
  providers: { name: string; n: number }[];
  counts: React.ReactNode;
  squares: SquareState[];
  perHour: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-border bg-surface px-3 py-2", className)}>
      <b translate="no" className="font-mono text-ui font-bold tracking-[0.06em]">{code}</b>
      {place && <span className="text-ui text-muted-foreground">{place}</span>}
      <span className="flex flex-wrap gap-1.5">
        {providers.map((p) => (
          <span key={p.name} translate="no" className="border border-border-strong px-1.5 font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground">
            {p.name} ×{p.n}
          </span>
        ))}
      </span>
      <span className="font-mono text-2xs text-muted-foreground">{counts}</span>
      <span className="ml-auto flex items-center gap-3">
        <span aria-hidden className="hidden items-center gap-[3px] sm:flex">
          {squares.slice(0, 12).map((s, i) => <StatusSquare key={i} state={s} size={9} />)}
        </span>
        <span className="tabular font-mono text-ui">{perHour}</span>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------- drawer

/** Drawer chi tiết bên phải (480px), toàn màn hình trên mobile. Esc đóng. */
export function Drawer({ open, onOpenChange, title, crumb, children, className }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: React.ReactNode;
  crumb?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const tc = useTranslations("common");
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay/40 data-[state=open]:animate-in data-[state=open]:fade-in-0 lg:bg-overlay/20" />
        <DialogPrimitive.Content
          className={cn(
            "fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-border bg-background shadow-2xl duration-300 ease-drawer focus:outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-right sm:max-w-[480px]",
            className,
          )}
        >
          <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
            <span className="min-w-0 truncate font-mono text-2xs uppercase tracking-[0.14em] text-muted-foreground">{crumb}</span>
            <DialogPrimitive.Close className="ml-auto inline-flex items-center gap-1.5 p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={tc("close")}>
              <Kbd className="hidden sm:inline-grid">Esc</Kbd>
              <X className="size-4 sm:hidden" aria-hidden />
            </DialogPrimitive.Close>
          </div>
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// ---------------------------------------------------------------- status bar

function Clock() {
  const [now, setNow] = React.useState<Date | null>(null);
  React.useEffect(() => {
    setNow(new Date());
    const iv = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(iv);
  }, []);
  if (!now) return null;
  const off = -now.getTimezoneOffset() / 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    <span className="tabular" translate="no">
      UTC{off >= 0 ? "+" : "−"}
      {Math.abs(off)} {pad(now.getHours())}:{pad(now.getMinutes())}:{pad(now.getSeconds())}
    </span>
  );
}

const Sep = () => <span aria-hidden className="text-border-strong">·</span>;

/** Thanh trạng thái terminal 28px (desktop): prompt, reaper, số box, vùng, chạy/ngủ/lỗi, $/giờ, sức khoẻ core, giờ. */
export function StatusBar() {
  const t = useTranslations("dispatch");
  const { session, me } = useSession();
  const ready = Boolean(session && (me?.workspace || !me));
  const { data: boxes } = useApi<List<Box>>(ready ? paths.boxes() : null, { refreshInterval: 60_000 });
  const { data: locs } = useApi<LocationsView>(ready ? paths.boxLocations : null, { refreshInterval: 60_000 });
  const { data: health } = useApi<Health>(ready ? paths.health : null, { refreshInterval: 60_000, shouldRetryOnError: false });
  const { usd } = useFmt();
  const items = (boxes?.items ?? []).filter((b) => b.status !== "terminated");
  const run = items.filter((b) => b.status === "running").length;
  const sleep = items.filter((b) => b.status === "sleeping").length;
  const fail = items.filter((b) => b.status === "failed").length;
  const perHour = items.filter((b) => b.status === "running").reduce((a, b) => a + (b.cost_per_hour || 0), 0);
  const regions = locs?.regions.filter((r) => r.total > 0).length ?? 0;
  const reaper = health?.components?.reaper;
  const reaperOk = reaper === "ok" || reaper === "running";
  const comps = health ? Object.values(health.components ?? {}) : [];
  const bad = comps.filter((c) => c !== "ok" && c !== "running" && c !== "disabled" && c !== "off").length;
  const who = (me?.user?.email ?? "anh").split("@")[0] || "anh";
  return (
    <footer className="fixed inset-x-0 bottom-0 z-30 hidden h-7 items-center gap-3.5 overflow-hidden whitespace-nowrap border-t border-border bg-background px-4 font-mono text-2xs text-muted-foreground md:flex" aria-label={t("bar.label")}>
      <span className="text-live">
        &gt;_ <b translate="no" className="font-medium text-foreground">{who}@boxmes</b>:fleet
        <span aria-hidden className="ml-0.5 inline-block h-[13px] w-[7px] translate-y-[2px] bg-live/85 motion-safe:animate-[blink_1.1s_steps(2,start)_infinite]" />
      </span>
      <span aria-hidden className="text-border-strong">│</span>
      {health && (
        <span>
          reaper <span className={reaperOk ? "text-sleep" : "text-alert"}>● {reaperOk ? t("bar.armed") : (reaper ?? "?")}</span>
        </span>
      )}
      {boxes && (
        <>
          <Sep />
          <span>{t("bar.boxes", { n: items.length })}</span>
          <Sep />
          <span>{t("bar.regions", { n: regions })}</span>
          <Sep />
          <span>
            <span className="text-live">{t("bar.run", { n: run })}</span> / <span className="text-sleep">{t("bar.sleep", { n: sleep })}</span>
            {fail > 0 && <> / <span className="text-alert">{t("bar.fail", { n: fail })}</span></>}
          </span>
          <Sep />
          <span className="hidden lg:inline">{t("bar.rate", { usd: usd(perHour, 2) })}</span>
        </>
      )}
      <span className="ml-auto flex items-center gap-3.5">
        {health && <span className={bad ? "text-alert" : "text-save"}>● {bad ? t("bar.degraded", { n: bad }) : t("bar.healthy")}</span>}
        <span aria-hidden className="text-border-strong">│</span>
        <Clock />
      </span>
    </footer>
  );
}

// ---------------------------------------------------------------- keyboard

/** true khi đang gõ trong ô nhập (phím tắt không được bắn). */
export function typingTarget(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || Boolean(el.closest("[role=dialog] input, .xterm"));
}

/** Phím tắt một phím trên trang (bỏ qua khi đang gõ hoặc có modifier). */
export function useHotkeys(map: Record<string, (e: KeyboardEvent) => void>, enabled = true) {
  const ref = React.useRef(map);
  ref.current = map;
  React.useEffect(() => {
    if (!enabled) return;
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typingTarget(e)) return;
      if (document.querySelector("[role=dialog][data-state=open]")) return;
      const fn = ref.current[e.key] ?? ref.current[e.key.toLowerCase()];
      if (fn) fn(e);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [enabled]);
}
