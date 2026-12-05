import * as React from "react";
import { cn } from "@/lib/utils";

// Bảng dày cho dashboard (DESIGN.md §3): hàng 36–40px, chữ 13px, tiêu đề nền surface; `sticky` giữ tiêu đề khi cuộn
// trong khung có chiều cao; `numeric` canh phải + số tabular.
export function Table({ className, wrapperClassName, ...p }: React.TableHTMLAttributes<HTMLTableElement> & { wrapperClassName?: string }) {
  return (
    <div className={cn("w-full overflow-x-auto", wrapperClassName)}>
      <table className={cn("w-full caption-bottom text-ui", className)} {...p} />
    </div>
  );
}
export function THead({ className, sticky, ...p }: React.HTMLAttributes<HTMLTableSectionElement> & { sticky?: boolean }) {
  return <thead className={cn("bg-background [&_tr]:border-b [&_tr]:border-border [&_tr:hover]:bg-transparent", sticky && "sticky top-0 z-10", className)} {...p} />;
}
export function TBody({ className, ...p }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn("[&_tr:last-child]:border-0", className)} {...p} />;
}
export function TR({ className, ...p }: React.HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn("border-b border-border transition-colors duration-fast hover:bg-surface-2/50 data-[state=selected]:bg-surface-2", className)} {...p} />;
}
export function TH({ className, numeric, ...p }: React.ThHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) {
  return <th className={cn("h-9 whitespace-nowrap px-3 text-left align-middle font-mono text-2xs font-medium uppercase tracking-[0.12em] text-muted-foreground", numeric && "text-right", className)} {...p} />;
}
export function TD({ className, numeric, ...p }: React.TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) {
  return <td className={cn("px-3 py-2 align-middle", numeric && "tabular text-right", className)} {...p} />;
}
