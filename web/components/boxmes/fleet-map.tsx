"use client";
// Bản đồ đội box (hero của Tổng quan, DESIGN.md §4): bản đồ chấm thế giới (public/fleet-map.svg làm mask, đổi màu theo
// token) + một ghim mỗi site có box (GET /boxes/locations) + thẻ cụm cho các site lớn nhất (ô vuông từng box theo trạng
// thái từ GET /boxes, $/giờ đang chạy). Site không có toạ độ (sandbox không công bố vùng) nằm ở dải dưới.
import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { MAP_H, MAP_W, lonLat, project, siteKey } from "@/lib/geo";
import { providerName, useLocationFmt } from "@/lib/location";
import { useFmt } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Box, LocationRow, LocationsView } from "@/lib/types";
import { StatusSquare, squareOf, type SquareState } from "./dispatch";

interface Site {
  row: LocationRow;
  boxes: Box[];
  squares: SquareState[];
  perHour: number;
  failed: number;
  xy: [number, number] | null;
}

const CARD_W = 214;
const CARD_H = 112;

/** Khung nhìn (đơn vị bản đồ) bao các ghim, giữ tỉ lệ MAP_W:MAP_H. */
function viewport(points: [number, number][]) {
  if (!points.length) return { x: 0, y: 0, w: MAP_W, h: MAP_H };
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const pad = 150;
  let x0 = Math.min(...xs) - pad;
  let x1 = Math.max(...xs) + pad;
  let y0 = Math.min(...ys) - pad * 0.7;
  let y1 = Math.max(...ys) + pad * 0.7;
  let w = Math.max(x1 - x0, 560);
  let h = Math.max(y1 - y0, (w * MAP_H) / MAP_W);
  w = Math.max(w, (h * MAP_W) / MAP_H);
  h = (w * MAP_H) / MAP_W;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  x0 = Math.min(Math.max(0, cx - w / 2), MAP_W - Math.min(w, MAP_W));
  y0 = Math.min(Math.max(0, cy - h / 2), MAP_H - Math.min(h, MAP_H));
  x1 = x0 + w;
  y1 = y0 + h;
  return { x: x0, y: y0, w: Math.min(w, MAP_W), h: Math.min(h, MAP_H) };
}

export function FleetMap({ locs, boxes, className }: { locs: LocationsView; boxes: Box[]; className?: string }) {
  const t = useTranslations("fleet");
  const lf = useLocationFmt();
  const { usd } = useFmt();
  const ref = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  const [boxH, setBoxH] = React.useState(0);
  React.useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => {
      setWidth(e.contentRect.width);
      setBoxH(e.contentRect.height);
    });
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);

  const sites: Site[] = locs.items
    .filter((r) => r.total > 0)
    .map((row) => {
      const bs = boxes.filter((b) => b.location?.site === row.site && b.status !== "terminated");
      const ll = lonLat(row);
      return {
        row,
        boxes: bs,
        squares: bs.length ? bs.map((b) => squareOf(b.status)) : [...Array(row.running).fill("run"), ...Array(row.sleeping).fill("sleep")],
        perHour: bs.filter((b) => b.status === "running").reduce((a, b) => a + (b.cost_per_hour || 0), 0),
        failed: bs.filter((b) => b.status === "failed").length,
        xy: ll ? project(ll[0], ll[1]) : null,
      };
    });
  const placed = sites.filter((s) => s.xy);
  const loose = sites.filter((s) => !s.xy);
  const vp = viewport(placed.map((s) => s.xy!));
  // Khung có thể cao hơn tỉ lệ bản đồ (panel kéo theo cột "Cần anh"): phủ kín và căn giữa.
  const minH = width * (MAP_H / MAP_W);
  const height = Math.max(minH, boxH);
  const scale = width ? Math.max(width / vp.w, height / vp.h) : 0;
  const ox = (width - vp.w * scale) / 2;
  const oy = (height - vp.h * scale) / 2;
  const toPx = (xy: [number, number]) => [(xy[0] - vp.x) * scale + ox, (xy[1] - vp.y) * scale + oy] as const;

  // Đặt thẻ tham lam: thử 4 góc quanh ghim, bỏ thẻ nếu không còn chỗ (ghim vẫn còn, có tooltip).
  const cards: { s: Site; x: number; y: number; px: number; py: number }[] = [];
  if (width >= 560) {
    const taken: { x: number; y: number }[] = [];
    const hit = (x: number, y: number) =>
      x < 4 || y < 4 || x + CARD_W > width - 4 || y + CARD_H > height - 30 ||
      taken.some((r) => x < r.x + CARD_W + 8 && x + CARD_W + 8 > r.x && y < r.y + CARD_H + 8 && y + CARD_H + 8 > r.y);
    for (const s of [...placed].sort((a, b) => b.row.total - a.row.total).slice(0, 5)) {
      const [px, py] = toPx(s.xy!);
      const opts: [number, number][] = [
        [px + 36, py - CARD_H - 24], [px - CARD_W - 36, py - CARD_H - 24], [px + 36, py + 28], [px - CARD_W - 36, py + 28],
        [px + 60, py - CARD_H / 2], [px - CARD_W - 60, py - CARD_H / 2],
      ];
      const pos = opts.find(([x, y]) => !hit(x, y));
      if (!pos) continue;
      taken.push({ x: pos[0], y: pos[1] });
      cards.push({ s, x: pos[0], y: pos[1], px, py });
    }
  }
  const nProv = new Set(sites.map((s) => s.row.provider)).size;
  const nRegions = new Set(sites.map((s) => s.row.region)).size;
  const total = sites.reduce((a, s) => a + s.row.total, 0);

  return (
    <div className={cn("relative flex h-full flex-col", className)}>
      <div ref={ref} className="relative w-full flex-1 overflow-hidden" style={{ minHeight: width ? minH : 240 }}>
        {/* graticule mờ */}
        <div aria-hidden className="absolute inset-0 bg-[linear-gradient(hsl(var(--foreground)/0.035)_1px,transparent_1px),linear-gradient(90deg,hsl(var(--foreground)/0.035)_1px,transparent_1px)] [background-size:120px_74px]" />
        {width > 0 && (
          <div
            aria-hidden
            className="absolute inset-0 bg-muted-foreground/60"
            style={{
              WebkitMaskImage: "url(/fleet-map.svg)",
              maskImage: "url(/fleet-map.svg)",
              WebkitMaskSize: `${MAP_W * scale}px ${MAP_H * scale}px`,
              maskSize: `${MAP_W * scale}px ${MAP_H * scale}px`,
              WebkitMaskPosition: `${-vp.x * scale + ox}px ${-vp.y * scale + oy}px`,
              maskPosition: `${-vp.x * scale + ox}px ${-vp.y * scale + oy}px`,
              WebkitMaskRepeat: "no-repeat",
              maskRepeat: "no-repeat",
            }}
          />
        )}
        <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_60%,hsl(var(--surface)/0.75)_100%)]" />

        {/* đường dẫn ghim → thẻ */}
        {width > 0 && (
          <svg aria-hidden className="pointer-events-none absolute inset-0" width={width} height={height}>
            {cards.map(({ s, x, y, px, py }) => {
              const cx = x > px ? x : x + CARD_W;
              const cy = y > py ? y : y + CARD_H;
              return <polyline key={s.row.site} points={`${px},${py} ${cx},${cy}`} fill="none" stroke="hsl(var(--muted-foreground))" strokeOpacity="0.7" strokeWidth="1" strokeDasharray="2 3" />;
            })}
          </svg>
        )}

        {/* ghim */}
        {width > 0 &&
          placed.map((s) => {
            const [px, py] = toPx(s.xy!);
            const tone = s.failed ? "alert" : s.row.running ? "live" : "sleep";
            const label = `${siteKey(s.row).toUpperCase()} · ${lf.place(s.row)} · ${t("counts", { run: s.row.running, sleep: s.row.sleeping })}`;
            return (
              <Link
                key={s.row.site}
                href={`/boxes?location=${encodeURIComponent(s.row.site)}`}
                title={label}
                aria-label={label}
                className="absolute grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                style={{ left: px, top: py }}
              >
                <span aria-hidden className={cn("absolute inset-0 rounded-full border", tone === "live" ? "border-live/70 bg-live/15 motion-safe:animate-[sq-pulse_2.4s_ease-in-out_infinite]" : tone === "alert" ? "border-alert/70 bg-alert/15" : "border-sleep/70 bg-sleep/15")} />
                <span aria-hidden className={cn("size-2", tone === "live" ? "bg-live-fill shadow-[0_0_8px_hsl(var(--live))]" : tone === "alert" ? "bg-alert" : "bg-sleep")} />
              </Link>
            );
          })}

        {/* thẻ cụm */}
        {cards.map(({ s, x, y }) => {
          const providerTag = `${providerName(s.row.provider).toUpperCase()} ×${s.row.total}`;
          return (
            <Link
              key={s.row.site}
              href={`/boxes?location=${encodeURIComponent(s.row.site)}`}
              className="absolute flex flex-col gap-2 border border-border-strong bg-background/90 p-2.5 shadow-[0_12px_30px_-10px_hsl(var(--overlay)/0.8)] backdrop-blur-[2px] transition-colors duration-fast before:absolute before:-left-px before:-top-px before:h-0.5 before:w-3 before:bg-live hover:border-live/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              style={{ left: x, top: y, width: CARD_W }}
            >
              <span className="flex min-w-0 items-baseline gap-2">
                <b translate="no" className="font-mono text-ui font-bold tracking-[0.06em]">{siteKey(s.row).toUpperCase()}</b>
                <span className="truncate text-xs text-muted-foreground">{[s.row.city, lf.country(s.row.country)].filter(Boolean).join(", ") || lf.region(s.row.region)}</span>
              </span>
              <span translate="no" className="w-fit border border-border-strong px-1.5 font-mono text-2xs tracking-[0.08em] text-muted-foreground">{providerTag}</span>
              <span className="flex flex-wrap gap-1.5" aria-hidden>
                {s.squares.slice(0, 10).map((q, i) => <StatusSquare key={i} state={q} size={13} />)}
                {s.squares.length > 10 && <span className="font-mono text-2xs text-muted-foreground">+{s.squares.length - 10}</span>}
              </span>
              <span className="flex items-center justify-between border-t border-border pt-1.5 font-mono text-2xs text-muted-foreground">
                <span>
                  {t("counts", { run: s.row.running, sleep: s.row.sleeping })}
                  {s.failed > 0 && <span className="text-alert"> · {t("failed", { n: s.failed })}</span>}
                </span>
                <b className="font-medium text-foreground">{usd(s.perHour, 2)}{t("perHour")}</b>
              </span>
            </Link>
          );
        })}

        {total === 0 && (
          <div className="absolute inset-0 grid place-items-center p-6">
            <div className="flex max-w-sm flex-col items-center gap-2 border border-dashed border-border-strong bg-background/85 px-6 py-5 text-center">
              <StatusSquare state="off" size={14} />
              <p className="font-display text-sm font-semibold">{t("emptyTitle")}</p>
              <p className="text-ui text-muted-foreground">{t("emptyDesc")}</p>
              <Link href="/boxes" className="mt-1 inline-flex h-8 items-center gap-1.5 bg-primary px-3 font-mono text-xs font-bold uppercase tracking-[0.06em] text-primary-foreground"><Plus className="size-3.5" aria-hidden /> {t("create")}</Link>
            </div>
          </div>
        )}

        <p aria-hidden className="absolute bottom-2 left-3 right-3 truncate font-mono text-2xs uppercase tracking-[0.14em] text-muted-foreground/80">
          {t("caption", { boxes: total, regions: nRegions, providers: nProv })}
        </p>
      </div>

      {/* site không có toạ độ: dải dưới */}
      {loose.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
          <span className="lbl">{t("unmapped")}</span>
          {loose.map((s) => (
            <Link key={s.row.site} href={`/boxes?location=${encodeURIComponent(s.row.site)}`} className="flex items-center gap-2 border border-border-strong px-2 py-1 font-mono text-2xs hover:border-live/50">
              <span translate="no" className="uppercase tracking-[0.08em]">{providerName(s.row.provider)}</span>
              <span className="flex gap-1" aria-hidden>{s.squares.slice(0, 8).map((q, i) => <StatusSquare key={i} state={q} size={9} />)}</span>
              <span className="text-muted-foreground">{t("counts", { run: s.row.running, sleep: s.row.sleeping })}</span>
            </Link>
          ))}
        </div>
      )}

      {/* danh sách site cho màn hẹp (thẻ không vừa bản đồ) */}
      {width > 0 && width < 560 && placed.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {placed.map((s) => (
            <li key={s.row.site}>
              <Link href={`/boxes?location=${encodeURIComponent(s.row.site)}`} className="flex items-center gap-3 px-3 py-2.5">
                <b translate="no" className="min-w-[4.5rem] whitespace-nowrap font-mono text-ui font-bold">{siteKey(s.row).toUpperCase()}</b>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{providerName(s.row.provider)} · {s.row.city || lf.region(s.row.region)}</span>
                <span className="flex gap-1" aria-hidden>{s.squares.slice(0, 6).map((q, i) => <StatusSquare key={i} state={q} size={9} />)}</span>
                <span className="font-mono text-2xs">{usd(s.perHour, 2)}{t("perHour")}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
