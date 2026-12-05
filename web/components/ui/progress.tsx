import { cn } from "@/lib/utils";

/** Thanh tiến độ vuông; hổ phách, son khi ≥ dangerAt (warnAt giữ cho tương thích). */
export function Progress({ value, className, warnAt = 80, dangerAt = 100, tone }: { value: number; className?: string; warnAt?: number; dangerAt?: number; tone?: "auto" | "blue" }) {
  const v = Math.max(0, Math.min(100, value));
  const color = tone === "blue" ? "bg-failover" : value >= dangerAt ? "bg-alert" : value >= warnAt ? "bg-live-fill" : "bg-live-fill";
  return (
    <div className={cn("h-1.5 w-full overflow-hidden bg-border-strong", className)} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn("h-full transition-[width] duration-slow ease-out", color)} style={{ width: `${v}%` }} />
    </div>
  );
}
