"use client";
// Boxes — "Trạm điều phối" (DESIGN.md): thanh truy vấn dạng chip → làn theo vùng (site) → hàng có nhịp chi 24 giờ,
// thời gian, chi/ngân sách, một thao tác chính → drawer chi tiết bên phải. Dữ liệu: GET /boxes (lọc theo URL),
// /boxes/locations, /agents, /costs (nhịp chi). Phím: N tạo box, Esc đóng drawer.
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Box as BoxIcon, FilterX, Moon, MoreHorizontal, RotateCcw, Sun, X } from "lucide-react";
import { api, paths, type BoxFilters } from "@/lib/api";
import { startsWith, useAction, useApi } from "@/lib/hooks";
import { PERMS, type Agent, type Box, type List, type LocationsView } from "@/lib/types";
import { Can, useSession } from "@/lib/session";
import { providerName, regionRank, useLocationFmt } from "@/lib/location";
import { siteKey } from "@/lib/geo";
import { useSpendSeries } from "@/lib/spend";
import { cn } from "@/lib/utils";
import { useFmt } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { BOX_STATUSES, useBoxStatusLabel } from "@/components/boxmes/status";
import { CreateBoxDialog } from "@/components/boxmes/create-flow";
import { Empty, ErrorBox, LoadingRows } from "@/components/boxmes/page";
import { BoxDrawer } from "@/components/boxmes/box-drawer";
import { LifecycleGlyph, RegionLane, Sparkline, SpendBar, StatusSquare, squareOf, useHotkeys } from "@/components/boxmes/dispatch";

const PROVIDERS = ["hetzner", "vultr", "contabo", "digitalocean", "netcup", "local", "e2b", "daytona", "novita"];
const GROUPS = ["location", "agent", "status", "none"] as const;
type GroupBy = (typeof GROUPS)[number];

interface Group {
  key: string;
  lane: React.ReactNode;
  boxes: Box[];
}

/** Chip bộ lọc có thể bỏ (×). */
function QChip({ k, v, onClear, label }: { k: string; v: string; onClear: () => void; label: string }) {
  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-1.5 border border-border-strong bg-surface px-2 font-mono text-2xs">
      <span className="text-muted-foreground">{k}:</span>
      <b translate="no" className="font-medium text-foreground">{v}</b>
      <button type="button" onClick={onClear} aria-label={label} className="text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <X className="size-3" aria-hidden />
      </button>
    </span>
  );
}

/** select gọn kiểu terminal trong thanh truy vấn. */
function QSelect({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <label className="relative inline-flex h-6 shrink-0 items-center gap-1 border border-transparent px-1.5 font-mono text-2xs text-muted-foreground hover:border-border-strong focus-within:border-ring">
      <span>{label}:</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className="cursor-pointer appearance-none bg-transparent pr-1 text-foreground outline-none">
        {children}
      </select>
    </label>
  );
}

function PrimaryAction({ b }: { b: Box }) {
  const { run, pending } = useAction();
  const t = useTranslations("boxActions");
  const tb = useTranslations("boxes");
  const reval = [startsWith("/boxes"), "/overview"];
  const base = "h-7 gap-1.5 px-2 text-2xs";
  if (b.status === "running")
    return (
      <Button size="xs" variant="outline" className={cn(base, "border-sleep/50 text-sleep hover:bg-sleep/10")} disabled={!!pending} title={t("sleep")}
        onClick={(e) => { e.stopPropagation(); run("sleep", () => api.sleepBox(b.id), { success: t("slept", { slug: b.slug }), revalidate: reval }); }}>
        <Moon className="!size-3" aria-hidden /> {tb("actSleep")}
      </Button>
    );
  if (b.status === "sleeping" || b.status === "failed")
    return (
      <Button size="xs" variant="outline" className={cn(base, b.status === "failed" ? "border-alert/50 text-alert hover:bg-alert/10" : "border-live/50 text-live hover:bg-live/10")} disabled={!!pending} title={t("wake")}
        onClick={(e) => { e.stopPropagation(); run("wake", () => api.wakeBox(b.id), { success: t("waking", { slug: b.slug }), revalidate: reval }); }}>
        {b.status === "failed" ? <RotateCcw className="!size-3" aria-hidden /> : <Sun className="!size-3" aria-hidden />} {b.status === "failed" ? tb("actRetry") : tb("actWake")}
      </Button>
    );
  return null;
}

function BoxesInner() {
  const router = useRouter();
  const sp = useSearchParams();
  const t = useTranslations("boxes");
  const tc = useTranslations("common");
  const tf = useTranslations("fleet");
  const statusLabel = useBoxStatusLabel();
  const { since, usd, num } = useFmt();
  const lf = useLocationFmt();
  const { can } = useSession();
  const f: BoxFilters = {
    status: sp.get("status") ?? "",
    agent: sp.get("agent") ?? "",
    provider: sp.get("provider") ?? "",
    lifecycle: sp.get("lifecycle") ?? "",
    region: sp.get("region") ?? "",
    location: sp.get("location") ?? "",
  };
  const groupBy: GroupBy = GROUPS.includes(sp.get("group") as GroupBy) ? (sp.get("group") as GroupBy) : "location";
  const setMany = (kv: Record<string, string>) => {
    const n = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(kv)) {
      if (v) n.set(k, v);
      else n.delete(k);
    }
    router.replace(`/boxes${n.toString() ? `?${n}` : ""}`);
  };
  const set = (k: keyof BoxFilters | "group", v: string) => setMany({ [k]: v });
  const { data, error, isLoading, mutate } = useApi<List<Box>>(paths.boxes(f));
  const { data: agents } = useApi<List<Agent>>(paths.agents);
  const { data: locs } = useApi<LocationsView>(paths.boxLocations, { refreshInterval: 60_000 });
  const { series } = useSpendSeries(24 * 3_600_000, 24);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const any = Object.values(f).some(Boolean);
  const items = (data?.items ?? []).filter((b) => b.status !== "terminated" || f.status === "terminated");
  const perHour = items.filter((b) => b.status === "running").reduce((a, b) => a + (b.cost_per_hour || 0), 0);
  const open = items.find((b) => b.id === openId) ?? null;

  useHotkeys({ n: () => { if (can(PERMS.boxesWrite)) document.querySelector<HTMLButtonElement>("[data-create-trigger]")?.click(); } });

  const groups: Group[] = (() => {
    if (groupBy === "none") return [{ key: "all", lane: null, boxes: items }];
    const m = new Map<string, Box[]>();
    for (const b of items) {
      const key = groupBy === "location" ? (b.location?.site ?? "_unplaced") : groupBy === "agent" ? b.agent_id || "_none" : b.status;
      m.set(key, [...(m.get(key) ?? []), b]);
    }
    const out: Group[] = [...m.entries()].map(([key, bs]) => {
      const run = bs.filter((b) => b.status === "running").length;
      const slp = bs.filter((b) => b.status === "sleeping").length;
      const err = bs.filter((b) => b.status === "failed").length;
      const ph = bs.filter((b) => b.status === "running").reduce((a, b) => a + (b.cost_per_hour || 0), 0);
      const provs = new Map<string, number>();
      for (const b of bs) provs.set(b.provider, (provs.get(b.provider) ?? 0) + 1);
      const loc = bs[0]?.location;
      const code = groupBy === "location" ? (loc ? siteKey(loc).toUpperCase() : t("unplaced")) : groupBy === "agent" ? bs[0]?.agent_name || "—" : statusLabel(key as Box["status"]);
      const place = groupBy === "location" && loc ? [loc.city, lf.country(loc.country)].filter(Boolean).join(", ") || lf.region(loc.region) : undefined;
      return {
        key,
        boxes: bs,
        lane: (
          <RegionLane
            code={code}
            place={place}
            providers={[...provs.entries()].map(([name, n]) => ({ name: providerName(name), n }))}
            counts={<>{t("laneCount", { n: bs.length })} · {tf("counts", { run, sleep: slp })}{err > 0 && <span className="text-alert"> · {tf("failed", { n: err })}</span>}</>}
            squares={bs.map((b) => squareOf(b.status))}
            perHour={`${usd(ph, 2)}${t("perHour")}`}
          />
        ),
      };
    });
    if (groupBy === "location") {
      out.sort((a, b) => regionRank(a.boxes[0]?.location?.region ?? "zz") - regionRank(b.boxes[0]?.location?.region ?? "zz") || b.boxes.length - a.boxes.length || a.key.localeCompare(b.key));
    } else out.sort((a, b) => a.key.localeCompare(b.key));
    return out;
  })();

  const timeCell = (b: Box) => {
    if (b.status === "running") return <span className="text-foreground">{since(b.created_at)}</span>;
    if (b.status === "sleeping") return <span className="text-sleep">{t("asleep", { span: since(b.last_active_at ?? b.created_at) })}</span>;
    if (b.status === "failed") return <span className="text-alert" title={b.error}>{t("failedShort")}</span>;
    return <span className="text-failover">{statusLabel(b.status)}</span>;
  };
  const spark = (b: Box) => series?.byBox.get(b.id) ?? (series ? new Array(24).fill(0) : []);
  const tone = (b: Box) => (b.status === "running" ? "live" : b.status === "sleeping" ? "sleep" : b.status === "failed" ? "alert" : "failover") as "live";

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end">
        <h1 className="flex items-baseline gap-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">
          {t("title")} {data && <sup className="tabular font-mono text-sm font-normal text-muted-foreground">{items.length}</sup>}
        </h1>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <span role="radiogroup" aria-label={t("groupBy")} className="flex border border-border-strong font-mono text-2xs">
            {GROUPS.map((g) => (
              <button key={g} type="button" role="radio" aria-checked={groupBy === g} onClick={() => set("group", g === "location" ? "" : g)} className={cn("px-2.5 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", groupBy === g ? "bg-raised text-foreground" : "text-muted-foreground hover:text-foreground")}>
                {t(`group.${g}` as "group.none")}
              </button>
            ))}
          </span>
          <Can perm={PERMS.boxesWrite}><CreateBoxDialog /></Can>
        </div>
      </div>

      {/* Thanh truy vấn */}
      <div className="mb-3 flex flex-wrap items-center gap-2 border border-border bg-surface/50 px-3 py-2">
        <span aria-hidden className="font-mono text-xs text-live">&gt;_</span>
        {f.location && <QChip k={t("qSite")} v={locs?.items.find((l) => l.site === f.location) ? siteKey(locs!.items.find((l) => l.site === f.location)!).toUpperCase() : f.location} label={tc("clearFilters")} onClear={() => set("location", "")} />}
        {f.region && <QChip k={t("qRegion")} v={lf.region(f.region)} label={tc("clearFilters")} onClear={() => set("region", "")} />}
        {f.agent && <QChip k={tc("agent")} v={agents?.items.find((a) => a.id === f.agent)?.name ?? f.agent} label={tc("clearFilters")} onClear={() => set("agent", "")} />}
        {f.provider && <QChip k={t("qProvider")} v={providerName(f.provider)} label={tc("clearFilters")} onClear={() => set("provider", "")} />}
        {f.lifecycle && <QChip k={t("qLifecycle")} v={f.lifecycle} label={tc("clearFilters")} onClear={() => set("lifecycle", "")} />}
        <span className="flex items-center gap-1 font-mono text-2xs">
          <span className="text-foreground">{t("qStatus")}:</span>
          {(["running", "sleeping", "failed"] as const).map((s, i) => (
            <React.Fragment key={s}>
              {i > 0 && <span aria-hidden className="text-border-strong">·</span>}
              <button type="button" aria-pressed={f.status === s} onClick={() => set("status", f.status === s ? "" : s)} className={cn("px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", f.status === s ? (s === "running" ? "text-live" : s === "sleeping" ? "text-sleep" : "text-alert") : "text-muted-foreground hover:text-foreground")}>
                {statusLabel(s)}
              </button>
            </React.Fragment>
          ))}
        </span>
        <QSelect label={tc("agent")} value={f.agent ?? ""} onChange={(v) => set("agent", v)}>
          <option value="">{tc("anyAgent")}</option>
          {agents?.items.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </QSelect>
        <QSelect label={t("qProvider")} value={f.provider ?? ""} onChange={(v) => set("provider", v)}>
          <option value="">{tc("anyProvider")}</option>
          {PROVIDERS.map((p) => <option key={p} value={p}>{providerName(p)}</option>)}
        </QSelect>
        <QSelect label={t("qLifecycle")} value={f.lifecycle ?? ""} onChange={(v) => set("lifecycle", v)}>
          <option value="">{t("anyLifecycle")}</option>
          <option value="task">task</option>
          <option value="session">session</option>
          <option value="service">service</option>
        </QSelect>
        <QSelect label={tc("status")} value={["running", "sleeping", "failed"].includes(f.status ?? "") ? "" : (f.status ?? "")} onChange={(v) => set("status", v)}>
          <option value="">—</option>
          {BOX_STATUSES.filter((k) => !["running", "sleeping", "failed"].includes(k)).map((k) => <option key={k} value={k}>{statusLabel(k)}</option>)}
        </QSelect>
        {any && <Button variant="ghost" size="xs" className="h-6" onClick={() => router.replace(groupBy === "location" ? "/boxes" : `/boxes?group=${groupBy}`)}><FilterX /> {tc("clearFilters")}</Button>}
        <span className="ml-auto whitespace-nowrap font-mono text-2xs text-muted-foreground">{t("summary", { n: items.length, usd: usd(perHour, 2) })}</span>
      </div>

      {error ? <ErrorBox error={error} retry={() => mutate()} /> : isLoading || !data ? <LoadingRows rows={6} /> : !items.length ? (
        <Empty icon={<BoxIcon />} title={t("empty")} desc={t("emptyDesc")} snippet={any ? undefined : "box create --template base"} action={any ? <Button size="sm" variant="outline" onClick={() => router.replace("/boxes")}><FilterX /> {tc("clearFilters")}</Button> : <Can perm={PERMS.boxesWrite}><CreateBoxDialog /></Can>} />
      ) : (
        <div className="border-x border-b border-border">
          {/* tiêu đề cột (desktop) */}
          <div className="hidden grid-cols-[minmax(200px,1.6fr)_minmax(110px,1fr)_96px_150px_110px_minmax(150px,1fr)_100px] items-center gap-3 border-t border-border bg-background px-3 py-2 lg:grid">
            <span className="lbl pl-6">{t("colBox")}</span>
            <span className="lbl">{tc("agent")}</span>
            <span className="lbl">{t("colLifecycle")}</span>
            <span className="lbl">{t("colPulse")}</span>
            <span className="lbl">{t("colTime")}</span>
            <span className="lbl">{tc("spentOfBudget")}</span>
            <span className="sr-only">{tc("actions")}</span>
          </div>
          {groups.map((g) => (
            <section key={g.key} aria-label={typeof g.key === "string" ? g.key : undefined} data-group={g.key}>
              {g.lane && <div className="sticky top-14 z-10">{g.lane}</div>}
              <ul className="divide-y divide-border">
                {g.boxes.map((b) => {
                  const pct = b.budget_usd ? (b.spent_usd / b.budget_usd) * 100 : null;
                  return (
                    <li
                      key={b.id}
                      className={cn(
                        "group relative grid cursor-pointer grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 px-3 py-2.5 transition-colors duration-fast hover:bg-surface-2/50 lg:grid-cols-[minmax(200px,1.6fr)_minmax(110px,1fr)_96px_150px_110px_minmax(150px,1fr)_100px]",
                        openId === b.id && "bg-live/[0.05] before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-live",
                      )}
                      onClick={() => setOpenId(b.id)}
                    >
                      <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-3 lg:row-start-auto">
                        <StatusSquare state={squareOf(b.status)} size={13} label={statusLabel(b.status)} />
                        <div className="min-w-0">
                          <button type="button" onClick={(e) => { e.stopPropagation(); setOpenId(b.id); }} translate="no" className="block max-w-full truncate text-left font-mono text-ui font-medium hover:text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            {b.slug}
                          </button>
                          <span translate="no" className="block truncate font-mono text-2xs text-muted-foreground">{b.id} · {providerName(b.provider)}{b.region ? ` ${b.region}` : ""}</span>
                        </div>
                      </div>
                      <span className="hidden truncate font-mono text-xs lg:block" translate="no">{b.agent_name || "—"}</span>
                      <span className="hidden items-center gap-1.5 font-mono text-xs text-muted-foreground lg:flex" translate="no"><LifecycleGlyph lc={b.lifecycle} />{b.lifecycle}</span>
                      <span className="hidden lg:block"><Sparkline values={spark(b)} tone={tone(b)} width={140} height={22} label={t("pulseAria", { slug: b.slug })} /></span>
                      <span className="tabular hidden whitespace-nowrap font-mono text-xs lg:block">{timeCell(b)}</span>
                      <span className="col-span-2 flex min-w-0 flex-col gap-1 lg:col-span-1">
                        <span className="flex items-baseline justify-between gap-2 font-mono text-xs">
                          <span>
                            <span className={pct !== null && pct >= 100 ? "text-alert" : "text-foreground"}>{usd(b.spent_usd, 2)}</span>
                            <span className="text-muted-foreground"> / {b.budget_usd ? usd(b.budget_usd, 2) : "∞"}</span>
                          </span>
                          {pct !== null && <span className={pct >= 80 ? "text-live" : "text-muted-foreground"}>{num(pct, 0)}%</span>}
                        </span>
                        <SpendBar spent={b.spent_usd} budget={b.budget_usd} className={cn(b.status === "sleeping" && "[&>span]:bg-sleep")} />
                        <span className="flex items-center gap-2 font-mono text-2xs text-muted-foreground lg:hidden">
                          <LifecycleGlyph lc={b.lifecycle} /> {b.lifecycle} · {timeCell(b)} · <span translate="no">{b.agent_name}</span>
                        </span>
                      </span>
                      <span className="col-start-2 row-start-1 flex items-center justify-end gap-1 lg:col-start-7 lg:row-start-auto">
                        <Can perm={PERMS.boxesWrite}><PrimaryAction b={b} /></Can>
                        <button type="button" onClick={(e) => { e.stopPropagation(); setOpenId(b.id); }} aria-label={t("more", { slug: b.slug })} className="grid size-7 place-items-center text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          <MoreHorizontal className="size-4" aria-hidden />
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
      <p className="mt-3 font-mono text-2xs text-muted-foreground">
        {t("pulseNote")} <Link href="/costs" className="text-link hover:underline">{t("pulseLink")}</Link>
      </p>
      <BoxDrawer box={open} spend={open ? spark(open) : undefined} open={Boolean(open)} onOpenChange={(o) => !o && setOpenId(null)} />
    </>
  );
}

export default function BoxesPage() {
  return (
    <React.Suspense fallback={<LoadingRows rows={6} />}>
      <BoxesInner />
    </React.Suspense>
  );
}
