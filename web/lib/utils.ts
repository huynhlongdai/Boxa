import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Thang chữ tuỳ biến (tailwind.config.ts: text-2xs, text-ui) phải khai báo, nếu không tailwind-merge coi
// "text-ui" là màu chữ và xoá nhầm khi gặp "text-muted-foreground" trong cùng cn().
const twMerge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: ["2xs", "ui"] }] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function pct(part: number, whole: number): number {
  if (!whole) return 0;
  return Math.max(0, Math.min(999, (part / whole) * 100));
}

// Định dạng theo ngôn ngữ (tiền, ngày, thời lượng…) nằm ở lib/format.ts (hook useFmt).

/** Màu biểu đồ theo token (DESIGN.md §2 — chart-1…7, đổi theo theme). Dùng được trong thuộc tính SVG và style. */
export const AGENT_COLORS = [1, 2, 3, 4, 5, 6, 7].map((i) => `hsl(var(--chart-${i}))`);
export const CHART = {
  grid: "hsl(var(--chart-grid))",
  axis: "hsl(var(--chart-axis))",
  live: "hsl(var(--live))",
  sleep: "hsl(var(--sleep))",
  save: "hsl(var(--save))",
  alert: "hsl(var(--alert))",
  failover: "hsl(var(--failover))",
  snapshot: "hsl(var(--snapshot))",
  cursor: "hsl(var(--foreground) / 0.05)",
} as const;
