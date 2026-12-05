import * as React from "react";
import { cn } from "@/lib/utils";

// Dispatch (DESIGN.md §4): Card = mô-đun thiết bị — khung mảnh vuông, nền panel, 4 góc đánh dấu, tiêu đề nhãn mono.
// Chỉ dùng cho đối tượng thật sự riêng (một gói, một endpoint…); vùng của trang dùng Section/Panel.
export function Card({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("ticks relative rounded-sm border border-border bg-card bg-gradient-to-b from-surface to-background/40 text-card-foreground", className)} {...p} />;
}
export function CardHeader({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1 p-4 pb-2", className)} {...p} />;
}
export function CardTitle({ className, ...p }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("flex items-center gap-2 font-mono text-xs font-bold uppercase leading-snug tracking-[0.12em] [&_svg]:size-3.5 [&_svg]:text-live", className)} {...p} />;
}
export function CardDescription({ className, ...p }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-ui text-muted-foreground", className)} {...p} />;
}
export function CardContent({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-4 pt-2", className)} {...p} />;
}
export function CardFooter({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex items-center gap-2 p-4 pt-0", className)} {...p} />;
}
