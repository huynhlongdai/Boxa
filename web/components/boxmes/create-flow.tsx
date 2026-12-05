"use client";
// v2.4 Tạo box theo từng bước (góp ý chủ dự án 2026-12-04: hộp thoại cũ rối — 2 chế độ, phải chọn agent, profile/isolation/
// vCPU/RAM cùng lúc, không chọn được provider, không thấy giá trước khi xếp hạng).
// Bước 1 loại (Sandbox nhanh / VPS) → 2 ở đâu (Tự chọn tốt nhất + chỉ provider có key tốt, lọc vùng) → 3 cỡ + template kèm giá
// giờ/tháng → 4 tóm tắt (tên, tự xoá sau, ước tính chi phí, key sẽ dùng theo xoay vòng) + Tạo. Tuỳ chọn khác nằm trong "Nâng cao".
// Hợp đồng API giữ nguyên: POST /boxes {profile, template, lifecycle, ttl_seconds, requirements{isolation, provider?, region?, cpu, ram_mb, disk_gb…}}.
// `requirements.provider` (core v2.4) ghim đúng provider người dùng chọn — E2B / Prized / boxd.sh cùng region "global".
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowLeft, ArrowRight, Check, ChevronRight, Cpu, KeyRound, MapPin, Plus, Rocket, Server, Sparkles, Zap } from "lucide-react";
import { api, paths } from "@/lib/api";
import { startsWith, useAction, useApi } from "@/lib/hooks";
import { useFmt } from "@/lib/format";
import { useSession } from "@/lib/session";
import type { AdminProvidersView, Agent, Catalog, CatalogItem, Lifecycle, List, Provider, RecommendOption, RecommendResult, Requirements, SandboxProvider, Template } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Mono } from "./status";
import { Kbd } from "./dispatch";
import { ProviderLogo } from "./sandbox";
import { PublicUrlToggle } from "./create-box";

export type BoxKind = "sandbox" | "vps";
export type Area = "all" | "us" | "eu" | "asia" | "global";
export const AREAS: Area[] = ["all", "us", "eu", "asia", "global"];
export type TtlChoice = "15m" | "1h" | "4h" | "12h" | "keep";
export const TTLS: { id: TtlChoice; s: number; h: number }[] = [
  { id: "15m", s: 900, h: 0.25 }, { id: "1h", s: 3600, h: 1 }, { id: "4h", s: 14400, h: 4 }, { id: "12h", s: 43200, h: 12 }, { id: "keep", s: 0, h: 8 },
];
/** Cỡ khi "Tự chọn tốt nhất": Boxmes lấy phương án rẻ nhất/đủ tốt ≥ cỡ này. Đĩa nhỏ để không loại sandbox đĩa nhỏ (Daytona small 3 GB). */
export const AUTO_SIZES = [
  { id: "s", cpu: 1, ram_mb: 1024, disk_gb: 3 },
  { id: "m", cpu: 2, ram_mb: 4096, disk_gb: 8 },
  { id: "l", cpu: 4, ram_mb: 8192, disk_gb: 10 },
] as const;
const HOURS_MONTH = 730;

/** Vùng của một region id/tên (ước lượng theo tên, đủ cho bộ lọc). */
export function areaOf(id: string, name = ""): Exclude<Area, "all"> {
  const s = `${id} ${name}`.toLowerCase();
  if (/global|auto|boxd|e2b cloud|any/.test(s)) return "global";
  if (/sin|sgp|asia|tokyo|nrt|hkg|syd|ap-|jpn|ind|blr|seoul|icn|aus/.test(s)) return "asia";
  if (/eu|fsn|nbg|nue|hel|fra|ams|lon|par|vie|europe|frankfurt|uk|de-|waw|mad|mil|sto/.test(s)) return "eu";
  if (/us|virginia|ohio|oregon|iad|pdx|phx|ash|hil|ewr|nyc|sfo|lax|dfw|ord|sea|mia|atl|america|ca-|tor|mon/.test(s)) return "us";
  return "global";
}
const AREA_LOCATION: Record<Area, string | undefined> = { all: undefined, us: "US", eu: "DE", asia: "SG", global: undefined };

export interface FlowChoice { kind: BoxKind; provider: string; area: Area; region: string; sizeKey: string; template: string }

/** Một dòng cỡ máy ở bước 3: giá giờ/tháng thật từ catalog (provider cụ thể) hoặc "từ" (tự chọn). */
export interface SizeRow { key: string; sku?: string; cpu: number; ram_mb: number; disk_gb: number; price_hour?: number; price_month?: number; from?: boolean }

export function sizeRows(kind: BoxKind, provider: string, region: string, offers: CatalogItem[], candidates: string[]): SizeRow[] {
  const group = (o: CatalogItem) => (o.group ? o.group === kind : kind === "sandbox" ? o.tier === "T2" || o.tier === "T3" : o.tier === "T1" || !o.tier);
  if (provider) {
    const by = new Map<string, SizeRow>();
    for (const o of offers) {
      if (o.provider !== provider || (region && o.region !== region) || !group(o)) continue;
      const cur = by.get(o.sku);
      if (!cur || o.price_hour < (cur.price_hour ?? Infinity)) by.set(o.sku, { key: o.sku, sku: o.sku, cpu: o.cpu, ram_mb: o.ram_mb, disk_gb: o.disk_gb, price_hour: o.price_hour, price_month: o.price_month || o.price_hour * HOURS_MONTH });
    }
    return [...by.values()].sort((a, b) => (a.price_hour ?? 0) - (b.price_hour ?? 0) || a.cpu - b.cpu).slice(0, 8);
  }
  return AUTO_SIZES.map((z) => {
    const fit = offers.filter((o) => group(o) && candidates.includes(o.provider) && o.cpu >= z.cpu && o.ram_mb >= z.ram_mb && (!o.disk_gb || o.disk_gb >= z.disk_gb));
    const min = fit.length ? Math.min(...fit.map((o) => o.price_hour)) : undefined;
    return { key: z.id, cpu: z.cpu, ram_mb: z.ram_mb, disk_gb: z.disk_gb, price_hour: min, price_month: min !== undefined ? min * HOURS_MONTH : undefined, from: true };
  });
}

/**
 * Cỡ box thật của một phương án /recommend (review1 2026-12-05: bước 3 "Nhỏ 1 GB" nhưng bước 4 hiện 2 GB của host/SKU).
 * Một nguồn sự thật: box_* của core (sandbox = cỡ sandbox; pool/warm/VPS = giới hạn container theo yêu cầu);
 * core cũ chưa có box_* → sandbox lấy cỡ SKU, còn lại lấy cỡ đã chọn ở bước 3.
 */
export function boxSizeOf(pick: Pick<RecommendOption, "kind" | "cpu" | "ram_mb" | "disk_gb" | "box_cpu" | "box_ram_mb" | "box_disk_gb">, asked: { cpu?: number; ram_mb?: number; disk_gb?: number } | undefined): { cpu: number; ram_mb: number; disk_gb: number } {
  if (pick.box_ram_mb && pick.box_cpu) return { cpu: pick.box_cpu, ram_mb: pick.box_ram_mb, disk_gb: pick.box_disk_gb ?? 0 };
  if (pick.kind === "sandbox" || !asked?.ram_mb) return { cpu: pick.cpu, ram_mb: pick.ram_mb, disk_gb: pick.disk_gb };
  return { cpu: asked.cpu ?? pick.cpu, ram_mb: asked.ram_mb, disk_gb: asked.disk_gb ?? 0 };
}

/** Body POST /recommend và POST /boxes từ lựa chọn của luồng (giữ hợp đồng API cũ). */
export function buildRequirements(c: FlowChoice, size: SizeRow | undefined, ttl: TtlChoice, vmIsolation: boolean, optimize: string): Requirements {
  const t = TTLS.find((x) => x.id === ttl) ?? TTLS[1];
  const r: Requirements = {
    isolation: c.kind === "sandbox" ? "sandbox" : vmIsolation ? "vm" : "container",
    cpu: size?.cpu, ram_mb: size?.ram_mb, disk_gb: size?.disk_gb,
    lifetime: ttl === "keep" ? "persistent" : "ephemeral", duration_hours: t.h,
    optimize: optimize || "balanced",
  };
  if (c.provider) r.provider = c.provider;
  if (c.provider && c.region) r.region = c.region;
  if (!c.region && AREA_LOCATION[c.area]) r.location = AREA_LOCATION[c.area];
  return Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined && v !== "")) as Requirements;
}

function StepDots({ step, labels, onJump }: { step: number; labels: string[]; onJump: (n: number) => void }) {
  return (
    <ol className="flex items-center gap-1.5 text-xs" data-create-steps>
      {labels.map((l, i) => {
        const n = i + 1;
        const done = n < step;
        return (
          <li key={l} className="flex min-w-0 items-center gap-1.5">
            <button type="button" disabled={n > step} onClick={() => onJump(n)} aria-current={n === step ? "step" : undefined}
              className={cn("flex min-w-0 items-center gap-1 rounded-full border px-2 py-0.5", n === step ? "border-primary/50 bg-primary/10 font-medium text-link" : done ? "border-border text-foreground hover:bg-surface-2" : "border-border text-muted-foreground")}>
              <span className={cn("grid size-4 shrink-0 place-items-center rounded-full text-2xs", n === step ? "bg-primary text-primary-foreground" : done ? "bg-st-running/20 text-st-running" : "bg-surface-2")}>{done ? <Check className="size-2.5" aria-hidden /> : n}</span>
              <span className={cn("truncate", n !== step && "hidden sm:inline")}>{l}</span>
            </button>
            {n < labels.length && <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}

function Choice({ on, onClick, children, className, ...rest }: { on: boolean; onClick: () => void; children: React.ReactNode; className?: string } & Record<`data-${string}`, string>) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} {...rest}
      className={cn("min-w-0 rounded-lg border p-3 text-left transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border hover:border-input hover:bg-surface-2/60", className)}>
      {children}
    </button>
  );
}

/** v2.5: `preset` mở sẵn bước "Ở đâu" với một provider (vd. từ tab Màn hình: provider có desktop); `trigger` thay nút mặc định. */
export function CreateBoxDialog({ preset, trigger }: { preset?: { provider: string }; trigger?: React.ReactNode } = {}) {
  const t = useTranslations("createFlow");
  const tc = useTranslations("common");
  const te = useTranslations("estimate");
  const { usd, num, mb } = useFmt();
  const router = useRouter();
  const { platformAdmin } = useSession();
  const [open, setOpen] = React.useState(false);
  const [step, setStep] = React.useState(1);
  const [c, setC] = React.useState<FlowChoice>({ kind: "sandbox", provider: "", area: "all", region: "", sizeKey: "s", template: "base" });
  const [name, setName] = React.useState("");
  const [ttl, setTtl] = React.useState<TtlChoice>("1h");
  // Nâng cao
  const [agentId, setAgent] = React.useState("");
  const [ports, setPorts] = React.useState("");
  const [setup, setSetup] = React.useState("");
  const [secrets, setSecrets] = React.useState("");
  const [isPublic, setPublic] = React.useState(false);
  const [vm, setVm] = React.useState(false);
  const [optimize, setOptimize] = React.useState("balanced");
  const [budget, setBudget] = React.useState("");
  const [preview, setPreview] = React.useState<{ sig: string; res?: RecommendResult; err?: string } | null>(null);
  const { run, pending } = useAction();
  const idem = React.useMemo(() => (open ? crypto.randomUUID() : ""), [open]);

  const { data: sbx } = useApi<List<SandboxProvider>>(open ? paths.sandboxProviders : null, { refreshInterval: 0 });
  const { data: provs } = useApi<List<Provider>>(open ? paths.providers : null, { refreshInterval: 0 });
  const { data: cat } = useApi<Catalog>(open ? paths.catalog() : null, { refreshInterval: 0 });
  const { data: templates } = useApi<List<Template>>(open ? paths.templates : null, { refreshInterval: 0 });
  const { data: agents } = useApi<List<Agent>>(open ? paths.agents : null, { refreshInterval: 0 });
  const { data: admin } = useApi<AdminProvidersView>(open && platformAdmin ? paths.adminProviders : null, { refreshInterval: 0, shouldRetryOnError: false });

  const set = (p: Partial<FlowChoice>) => { setC((x) => ({ ...x, ...p })); };
  // preset: provider sandbox hay VPS chỉ biết khi danh sách sandbox đã tải → đặt loại + provider rồi nhảy tới bước 2.
  const presetDone = React.useRef(false);
  React.useEffect(() => {
    if (!open) { presetDone.current = false; return; }
    if (!preset?.provider || presetDone.current || !sbx) return;
    presetDone.current = true;
    const k: BoxKind = sbx.items.some((p) => p.id === preset.provider) ? "sandbox" : "vps";
    setC((x) => ({ ...x, kind: k, provider: preset.provider, region: "", sizeKey: k === "sandbox" ? "s" : "m" }));
    setStep(2);
  }, [open, preset?.provider, sbx]);
  const reset = () => { setStep(1); setC({ kind: "sandbox", provider: "", area: "all", region: "", sizeKey: "s", template: "base" }); setName(""); setTtl("1h"); setPreview(null); };

  const adminRow = (id: string) => admin?.items?.find((r) => r.id === id);
  // Chỉ provider có key tốt: sandbox = connected + usable (+ admin: ít nhất một key tốt); VPS = connected + có adapter.
  const offers = React.useMemo(() => cat?.items ?? [], [cat]);
  const healthyKey = React.useCallback((id: string) => { const r = admin?.items?.find((x) => x.id === id); return !r || r.accounts_total === 0 || r.accounts_healthy + r.accounts_degraded > 0; }, [admin]);
  type PRow = { id: string; name: string; regions: { id: string; name: string }[]; fromH?: number; bootS?: number; note?: string; info?: SandboxProvider };
  const sandboxRows: PRow[] = React.useMemo(() => (sbx?.items ?? [])
    .filter((p) => p.connected && p.usable && p.health !== "down" && healthyKey(p.id))
    .map((p) => ({ id: p.id, name: p.name, regions: p.regions ?? [], fromH: p.from_usd_h || undefined, bootS: p.capabilities?.boot_ms ? p.capabilities.boot_ms / 1000 : undefined, info: p }))
    .sort((a, b) => (a.fromH ?? 9) - (b.fromH ?? 9)), [sbx, healthyKey]);
  const vpsRows: PRow[] = React.useMemo(() => (provs?.items ?? [])
    .filter((p) => (p.group ?? "vps") === "vps" && p.connected && p.implemented !== false && p.id !== "local" && healthyKey(p.id))
    .map((p) => {
      const mine = offers.filter((o) => o.provider === p.id);
      const regions = [...new Map(mine.map((o) => [o.region, { id: o.region, name: o.region }])).values()];
      return { id: p.id, name: p.name, regions, fromH: mine.length ? Math.min(...mine.map((o) => o.price_hour)) : undefined };
    })
    .sort((a, b) => (a.fromH ?? 9) - (b.fromH ?? 9)), [provs, offers, healthyKey]);
  const hiddenSandbox = (sbx?.items ?? []).length - sandboxRows.length;
  const rows = c.kind === "sandbox" ? sandboxRows : vpsRows;
  const inArea = (p: PRow) => c.area === "all" || p.regions.some((r) => areaOf(r.id, r.name) === c.area);
  const shown = rows.filter(inArea);
  const chosen = rows.find((p) => p.id === c.provider);
  const regionsOfChosen = (chosen?.regions ?? []).filter((r) => c.area === "all" || areaOf(r.id, r.name) === c.area);
  const candidates = (c.provider ? [c.provider] : shown.map((p) => p.id));
  const sizes = sizeRows(c.kind, c.provider, c.region, offers, candidates);
  const size = sizes.find((z) => z.key === c.sizeKey) ?? sizes[0];
  const tplList = templates?.items?.length ? templates.items : ([{ name: "base", description: "" }] as Template[]);
  const ttlRow = TTLS.find((x) => x.id === ttl)!;
  const req = buildRequirements(c, size, ttl, vm, optimize);
  const lifecycle: Lifecycle = ttl === "keep" ? "session" : "task";
  const sig = JSON.stringify([req, c.template, lifecycle, agentId]);

  // Bước 4: hỏi core nơi sẽ đặt (POST /recommend cùng requirements) — giá, ETA, provider/region thật.
  React.useEffect(() => {
    if (!open || step !== 4 || preview?.sig === sig) return;
    let alive = true;
    setPreview({ sig });
    api.recommend({ requirements: req, profile: "general", template: c.template, lifecycle, agent_id: agentId || undefined, limit: 3 })
      .then((res) => { if (alive) setPreview({ sig, res }); })
      .catch((e: unknown) => { if (alive) setPreview({ sig, err: e instanceof Error ? e.message : String(e) }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, step, sig]);

  const pick = preview?.sig === sig ? preview.res?.pick ?? null : null;
  const pickSize = pick ? boxSizeOf(pick, size) : null;
  const bigger = Boolean(pickSize && size && (pickSize.ram_mb > size.ram_mb || pickSize.cpu > size.cpu));
  const pickRow = pick ? adminRow(pick.provider) : undefined;
  const hourly = pick?.cost_per_hour ?? size?.price_hour;
  const canNext = step === 1 || (step === 2 && (c.provider === "" ? shown.length > 0 || c.kind === "vps" : !!chosen)) || (step === 3 && !!size);
  const labels = [t("step1"), t("step2"), t("step3"), t("step4")];

  const create = async () => {
    const list = (s: string) => s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
    const portList = list(ports).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 65536);
    const b = await run("create", () => api.createBox({
      agent_id: agentId || undefined, slug: name || undefined, template: c.template, lifecycle, profile: "general", requirements: req,
      ...(ttl !== "keep" ? { ttl_seconds: ttlRow.s } : {}),
      ...(portList.length ? { ports: portList } : {}), ...(setup.trim() ? { setup: setup.split("\n").map((x) => x.trim()).filter(Boolean) } : {}),
      ...(secrets.trim() ? { secrets: list(secrets) } : {}), ...(isPublic ? { public: true } : {}), ...(Number(budget) > 0 ? { budget_usd: Number(budget) } : {}),
    }, idem), {
      success: (x) => (x.estimate ? `${t("creating", { slug: x.slug })} · ${te("toast", { eta: num(x.estimate.eta_seconds, 1), hour: usd(x.estimate.cost_per_hour), total: usd(x.estimate.expected_total_usd) })}` : t("creating", { slug: x.slug })),
      revalidate: [startsWith("/boxes"), "/overview"],
    });
    if (b) { setOpen(false); reset(); router.push(`/boxes/${b.id}`); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <DialogTrigger asChild>
        {trigger ?? <Button size="sm" data-create-trigger><Plus /> {t("trigger")} <Kbd className="hidden border-primary-foreground/30 bg-transparent text-primary-foreground/80 md:inline-grid">N</Kbd></Button>}
      </DialogTrigger>
      <DialogContent className="max-w-2xl gap-3 sm:p-6" data-create-box data-create-step={step}>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("desc")}</DialogDescription>
        </DialogHeader>
        <StepDots step={step} labels={labels} onJump={(n) => setStep(n)} />

        {step === 1 && (
          <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label={t("step1")}>
            {(["sandbox", "vps"] as const).map((k) => (
              <Choice key={k} on={c.kind === k} onClick={() => set({ kind: k, provider: "", region: "", sizeKey: k === "sandbox" ? "s" : "m" })} data-kind={k} className="p-4">
                <span className="flex items-center gap-2 text-sm font-medium">{k === "sandbox" ? <Zap className="size-4 text-primary" /> : <Server className="size-4 text-primary" />}{t(`kind.${k}`)}</span>
                <span className="mt-1 block text-ui text-muted-foreground">{t(`kind.${k}Desc`)}</span>
                <span className="mt-2 flex flex-wrap gap-1">
                  {(k === "sandbox" ? ["sb1", "sb2", "sb3"] : ["vp1", "vp2", "vp3"]).map((f) => <Badge key={f} variant="outline" className="font-normal">{t(`kind.${f}`)}</Badge>)}
                </span>
              </Choice>
            ))}
          </div>
        )}

        {step === 2 && (
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={t("area")} data-area-filter>
              <MapPin className="size-3.5 text-muted-foreground" />
              {AREAS.map((a) => (
                <button key={a} type="button" role="radio" aria-checked={c.area === a} onClick={() => set({ area: a, region: "" })}
                  className={cn("rounded-full border px-2.5 py-0.5 text-xs", c.area === a ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-surface-2")}>{t(`areas.${a}`)}</button>
              ))}
            </div>
            <div className="grid gap-2" role="radiogroup" aria-label={t("step2")}>
              <Choice on={c.provider === ""} onClick={() => set({ provider: "", region: "" })} data-provider-choice="auto">
                <span className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-medium"><Sparkles className="size-4 text-primary" />{t("auto")}</span>
                  <Badge variant="blue">{t("recommended")}</Badge>
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{t("autoDesc", { n: shown.length })}</span>
              </Choice>
              {shown.map((p) => {
                const r = adminRow(p.id);
                return (
                  <Choice key={p.id} on={c.provider === p.id} onClick={() => set({ provider: p.id, region: "" })} data-provider-choice={p.id}>
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <ProviderLogo id={p.id} info={p.info} className="size-6 shrink-0 rounded text-2xs" letters={2} />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{p.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {p.regions.length === 1 ? p.regions[0].name : t("regions", { n: p.regions.length })}
                            {p.bootS !== undefined ? ` · ${t("boot", { s: num(p.bootS, 1) })}` : ""}
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        {p.fromH !== undefined && <Mono className="block text-xs">{t("fromHour", { price: usd(p.fromH) })}</Mono>}
                        {r && r.accounts_total > 0 && <span className="flex items-center justify-end gap-1 text-2xs text-muted-foreground"><KeyRound className="size-3" />{t("keys", { ok: r.accounts_healthy + r.accounts_degraded, n: r.accounts_total })}</span>}
                      </span>
                    </span>
                  </Choice>
                );
              })}
            </div>
            {shown.length === 0 && (
              <p className="rounded-md border border-dashed border-border p-3 text-ui text-muted-foreground" data-no-provider>
                {rows.length ? t("noneInArea") : c.kind === "vps" ? t("noVps") : t("noSandbox")}
                {platformAdmin && <> <Link className="text-primary hover:underline" href={c.kind === "vps" ? "/infra?s=providers" : "/infra?s=sandbox"}>{t("connectKeys")}</Link></>}
              </p>
            )}
            {c.kind === "sandbox" && hiddenSandbox > 0 && <p className="text-xs text-muted-foreground">{t("hidden", { n: hiddenSandbox })}</p>}
            {chosen && regionsOfChosen.length > 1 && (
              <Field label={t("region")}>
                <Select value={c.region} onChange={(e) => set({ region: e.target.value })} data-region-select>
                  <option value="">{t("regionAuto")}</option>
                  {regionsOfChosen.map((r) => <option key={r.id} value={r.id}>{r.name}{r.name !== r.id ? ` (${r.id})` : ""}</option>)}
                </Select>
              </Field>
            )}
          </div>
        )}

        {step === 3 && (
          <div className="flex min-w-0 flex-col gap-3">
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-ui font-medium"><Cpu className="size-3.5" />{t("size")}</p>
              {sizes.length === 0 ? <p className="text-ui text-muted-foreground">{t("noSizes")}</p> : (
                <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t("size")}>
                  {sizes.map((z) => (
                    <Choice key={z.key} on={size?.key === z.key} onClick={() => set({ sizeKey: z.key })} data-size={z.key}>
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="text-sm font-medium">{z.from ? t(`sizes.${z.key as "s"}`) : z.sku}</span>
                        <Mono className="text-xs">{z.price_hour !== undefined ? `${z.from ? t("from") + " " : ""}${usd(z.price_hour)}${t("perH")}` : "—"}</Mono>
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-2 text-xs text-muted-foreground">
                        <Mono className="whitespace-nowrap">{z.from && <span title={t("atLeast")}><span aria-hidden>≥ </span><span className="sr-only">{t("atLeast")} </span></span>}{num(z.cpu, 1)} vCPU · {mb(z.ram_mb)}{z.disk_gb ? ` · ${z.disk_gb} GB` : ""}</Mono>
                        {z.price_month !== undefined && <Mono className="whitespace-nowrap">≈ {usd(z.price_month, 2)}{t("perMo")}</Mono>}
                      </span>
                    </Choice>
                  ))}
                </div>
              )}
              <p className="mt-1.5 text-xs text-muted-foreground">{c.kind === "sandbox" ? t("sizeHintSandbox") : t("sizeHintVps")}</p>
            </div>
            <div>
              <p className="mb-1.5 text-ui font-medium">{t("template")}</p>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t("template")}>
                {tplList.map((tp) => (
                  <Choice key={tp.name} on={c.template === tp.name} onClick={() => set({ template: tp.name })} data-template={tp.name} className="p-2.5">
                    <Mono className="text-ui">{tp.name}</Mono>
                    {tp.description && <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{tp.description}</span>}
                  </Choice>
                ))}
              </div>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="flex min-w-0 flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("name")} hint={t("nameHint")}>
                <Input value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} placeholder={t("namePh")} className="font-mono" spellCheck={false} autoComplete="off" autoCapitalize="none" data-box-name />
              </Field>
              <Field label={t("ttl")}>
                <Select value={ttl} onChange={(e) => setTtl(e.target.value as TtlChoice)} data-ttl>
                  {TTLS.map((x) => <option key={x.id} value={x.id}>{t(`ttls.${x.id}`)}</option>)}
                </Select>
              </Field>
            </div>
            <div className="rounded-lg border border-border bg-surface p-4 text-ui" data-create-summary>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                <dt className="text-muted-foreground">{t("sumKind")}</dt><dd>{t(`kind.${c.kind}`)}</dd>
                <dt className="text-muted-foreground">{t("sumWhere")}</dt>
                <dd className="min-w-0" data-summary-where>
                  {!preview || preview.sig !== sig || (!preview.res && !preview.err) ? <span className="text-muted-foreground">{t("placing")}</span>
                    : pick ? <span className="flex min-w-0 flex-wrap items-center gap-1.5"><ProviderLogo id={pick.provider} className="size-4 rounded text-2xs" letters={1} /><Mono className="break-all">{pick.provider}/{pick.region}{pick.sku ? ` · ${pick.sku}` : ""}</Mono>{!c.provider && <Badge variant="blue">{t("autoPicked")}</Badge>}</span>
                    : <span className="text-st-error" data-no-placement>{preview.err ?? t("noPlacement")}</span>}
                </dd>
                <dt className="text-muted-foreground">{t("sumSize")}</dt>
                <dd data-summary-size>
                  <span className="tabular">{pickSize ? `${num(pickSize.cpu, 1)} vCPU · ${mb(pickSize.ram_mb)}${pickSize.disk_gb ? ` · ${pickSize.disk_gb} GB` : ""}` : size ? `${num(size.cpu, 1)} vCPU · ${mb(size.ram_mb)}${size.disk_gb ? ` · ${size.disk_gb} GB` : ""}` : "—"}</span> · <Mono>{c.template}</Mono>
                  {bigger && size && <span className="block text-xs text-muted-foreground" data-summary-bigger>{t("sumSizeBigger", { asked: `${num(size.cpu, 1)} vCPU · ${mb(size.ram_mb)}` })}</span>}
                </dd>
                <dt className="text-muted-foreground">{t("sumCost")}</dt>
                <dd data-summary-cost>
                  {hourly !== undefined ? (
                    <span className="tabular"><span className="font-medium">{usd(hourly)}{t("perH")}</span>{ttl !== "keep" ? <> · <span className="font-medium">{t("costFor", { total: usd(hourly * ttlRow.h), ttl: t(`ttls.${ttl}`) })}</span></> : <> · ≈ {usd(hourly * 24, 2)}{t("perDay")}</>}</span>
                  ) : "—"}
                  {pick?.eta_seconds ? <span className="text-muted-foreground"> · {t("eta", { s: num(pick.eta_seconds, 1) })}</span> : null}
                </dd>
                {pickRow && (
                  <>
                    <dt className="text-muted-foreground">{t("sumKey")}</dt>
                    <dd className="min-w-0" data-summary-key>
                      <span className="flex flex-wrap items-center gap-1.5"><KeyRound className="size-3.5" aria-hidden />{pickRow.primary_account ? <span className="font-medium">{pickRow.primary_account.label}</span> : t("keyDefault")}
                        <span className="text-muted-foreground">{t("rotation", { ok: pickRow.accounts_healthy + pickRow.accounts_degraded, n: pickRow.accounts_total, strategy: t(`strategy.${(["priority", "weighted", "round_robin", "least_used", "drain_first"].includes(pickRow.strategy) ? pickRow.strategy : "priority") as "priority"}`) })}</span>
                      </span>
                    </dd>
                  </>
                )}
              </dl>
              {preview?.res && !pick && preview.res.rejected.length > 0 && (
                <ul className="mt-2 list-disc pl-4 text-xs text-muted-foreground">{preview.res.rejected.slice(0, 3).map((r, i) => <li key={i} className="break-words">{[r.provider, r.region].filter(Boolean).join("/")}: {r.reason}</li>)}</ul>
              )}
            </div>
          </div>
        )}

        {step >= 2 && (
          <details className="rounded-lg border border-border px-3 py-2 text-ui" data-advanced>
            <summary className="cursor-pointer select-none rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("advanced")}</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label={tc("agent")} hint={t("agentHint")}>
                <Select value={agentId} onChange={(e) => setAgent(e.target.value)}>
                  <option value="">{t("agentAuto")}</option>
                  {agents?.items.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
              </Field>
              <Field label={t("optimize")}>
                <Select value={optimize} onChange={(e) => setOptimize(e.target.value)}>
                  {["balanced", "cost", "speed", "reliability", "latency"].map((o) => <option key={o} value={o}>{t(`opt.${o as "balanced"}`)}</option>)}
                </Select>
              </Field>
              <Field label={t("ports")} hint={t("portsHint")}><Input value={ports} onChange={(e) => setPorts(e.target.value)} placeholder="3000, 8000" className="font-mono" inputMode="numeric" /></Field>
              <Field label={t("secrets")} hint={t("secretsHint")}><Input value={secrets} onChange={(e) => setSecrets(e.target.value.toUpperCase())} placeholder="OPENAI_API_KEY" className="font-mono" /></Field>
              <Field label={t("setup")} hint={t("setupHint")} className="sm:col-span-2"><Textarea value={setup} onChange={(e) => setSetup(e.target.value)} rows={2} placeholder="pip install requests" className="font-mono text-xs" /></Field>
              <Field label={t("budget")} hint={t("budgetHint")}><Input value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="1" inputMode="decimal" className="font-mono" /></Field>
              {c.kind === "vps" && (
                <label className="flex items-center justify-between gap-3 self-end rounded-md border border-border px-3 py-2"><span>{t("vm")}</span><Switch checked={vm} onCheckedChange={setVm} aria-label={t("vm")} /></label>
              )}
              <div className="sm:col-span-2"><PublicUrlToggle checked={isPublic} onChange={setPublic} enabled={open} /></div>
              <p className="text-xs text-muted-foreground sm:col-span-2">{t("moreRank")} <Link href="/recommend" className="text-link hover:underline">{t("moreRankLink")}</Link></p>
            </div>
          </details>
        )}

        <div className="sticky -bottom-5 -mx-5 flex flex-col-reverse gap-2 border-t border-border bg-popover px-5 pb-1 pt-3 sm:-bottom-6 sm:-mx-6 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <Button variant="ghost" onClick={() => (step === 1 ? setOpen(false) : setStep(step - 1))}>{step === 1 ? tc("cancel") : <><ArrowLeft /> {t("back")}</>}</Button>
          {step < 4 ? (
            <Button onClick={() => setStep(step + 1)} disabled={!canNext} data-next>{t("next")} <ArrowRight /></Button>
          ) : (
            <Button onClick={create} disabled={!!pending || !pick} data-create>{pending ? tc("creating") : <><Rocket /> {t("create")}{hourly !== undefined ? ` · ${usd(hourly)}${t("perH")}` : ""}</>}</Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
