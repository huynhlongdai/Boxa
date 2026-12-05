import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// Dispatch: thẻ trạng thái vuông, chữ mono hoa giãn (DESIGN.md §4) — luôn kèm glyph/nhãn, không chỉ màu.
const badgeVariants = cva("inline-flex items-center gap-1.5 rounded-sm border px-1.5 py-0.5 font-mono text-2xs font-medium uppercase leading-4 tracking-[0.08em] whitespace-nowrap [&_svg]:size-3 [&_svg]:shrink-0", {
  variants: {
    variant: {
      default: "border-border bg-surface-2 text-foreground",
      outline: "border-border text-muted-foreground",
      green: "border-save/40 bg-save/10 text-save",
      live: "border-live/40 bg-live/10 text-live",
      gray: "border-sleep/40 bg-sleep/10 text-sleep",
      blue: "border-failover/40 bg-failover/10 text-failover",
      yellow: "border-live/40 bg-live/10 text-live",
      red: "border-alert/40 bg-alert/10 text-alert",
      violet: "border-st-snapshot/40 bg-st-snapshot/10 text-st-snapshot",
      mint: "border-save/40 bg-save/10 text-save",
    },
  },
  defaultVariants: { variant: "default" },
});

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
