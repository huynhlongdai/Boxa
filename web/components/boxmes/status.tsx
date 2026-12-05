"use client";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { BoxStatus, Host, Lifecycle, Offer, Provider } from "@/lib/types";
import { LifecycleGlyph, StatusSquare, squareOf } from "./dispatch";

type Tone = "live" | "green" | "gray" | "blue" | "yellow" | "red" | "violet" | "mint" | "outline" | "default";

const BOX: Record<BoxStatus, Tone> = {
  requested: "blue",
  placing: "blue",
  provisioning: "blue",
  running: "live",
  sleeping: "gray",
  snapshotting: "violet",
  terminated: "outline",
  failed: "red",
};
export const BOX_STATUSES = Object.keys(BOX) as BoxStatus[];

const DOT: Record<Tone, string> = {
  live: "bg-live-fill",
  green: "bg-save",
  gray: "bg-sleep",
  blue: "bg-failover",
  yellow: "bg-live-fill",
  red: "bg-alert",
  violet: "bg-st-snapshot",
  mint: "bg-save",
  outline: "bg-muted-foreground",
  default: "bg-muted-foreground",
};

/** Chấm vuông trạng thái (Dispatch: không dùng chấm tròn). */
export function Dot({ tone, pulse }: { tone: Tone; pulse?: boolean }) {
  return <span aria-hidden className={cn("inline-flex size-1.5 shrink-0", DOT[tone], pulse && "motion-safe:animate-[blink_1.2s_steps(2,start)_infinite]")} />;
}

/** Nhãn trạng thái box theo ngôn ngữ hiện tại. */
export function useBoxStatusLabel() {
  const t = useTranslations("status.box");
  return (s: BoxStatus) => (BOX[s] ? t(s) : s);
}

export function BoxStatusChip({ status, className }: { status: BoxStatus; className?: string }) {
  const label = useBoxStatusLabel();
  const tone = BOX[status] ?? "default";
  return (
    <Badge variant={tone} className={cn("whitespace-nowrap", className)}>
      <StatusSquare state={squareOf(status)} size={8} className={["provisioning", "placing", "requested", "snapshotting"].includes(status) ? "motion-safe:animate-[blink_1.2s_steps(2,start)_infinite]" : undefined} />
      {label(status)}
    </Badge>
  );
}

const HOST: Record<Host["status"], Tone> = { provisioning: "blue", ready: "green", draining: "yellow", down: "red" };
export function HostStatusChip({ status }: { status: Host["status"] }) {
  const t = useTranslations("status.host");
  const tone = HOST[status] ?? "default";
  return (
    <Badge variant={tone} className="whitespace-nowrap">
      <Dot tone={tone} pulse={status === "provisioning"} />
      {HOST[status] ? t(status) : status}
    </Badge>
  );
}

export function ProviderChip({ p }: { p: Provider }) {
  const t = useTranslations("status.provider");
  if (p.error) return <Badge variant="red" className="whitespace-nowrap"><Dot tone="red" />{t("error")}</Badge>;
  if (p.connected) return <Badge variant="mint" className="whitespace-nowrap"><Dot tone="mint" />{t("connected")}</Badge>;
  return <Badge variant="gray" className="whitespace-nowrap"><Dot tone="gray" />{t("disconnected")}</Badge>;
}

const CONF: Record<Offer["confidence"], Tone> = { verified: "green", unverified: "yellow", stock_limited: "blue" };
export function ConfidenceBadge({ c }: { c: Offer["confidence"] }) {
  const t = useTranslations("status.confidence");
  if (!CONF[c]) return <Badge variant="outline">{c}</Badge>;
  return <Badge variant={CONF[c]} title={t(`${c}Hint`)} className="whitespace-nowrap">{t(c)}</Badge>;
}

/** ◇ task · ◆ session · ■ service. */
export function LifecycleBadge({ lc }: { lc: Lifecycle }) {
  return (
    <span translate="no" className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono text-xs text-muted-foreground">
      <LifecycleGlyph lc={lc} />
      {lc}
    </span>
  );
}

/** Mono chỉ cho ID / slug / lệnh / key (DESIGN.md) — không dịch tự động. */
export function Mono({ children, className, title }: { children: React.ReactNode; className?: string; title?: string }) {
  return <span translate="no" title={title} className={cn("font-mono text-xs", className)}>{children}</span>;
}
