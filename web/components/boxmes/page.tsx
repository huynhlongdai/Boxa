"use client";
import { useTranslations } from "next-intl";
import { AlertTriangle, Inbox } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function PageHeader({ title, desc, actions, className }: { title: React.ReactNode; desc?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {desc && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{desc}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SectionTitle({ children, right, className }: { children: React.ReactNode; right?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("mb-3 flex flex-wrap items-center justify-between gap-2", className)}>
      <h2 className="text-sm font-semibold">{children}</h2>
      {right}
    </div>
  );
}

/** Một vùng của trang: tiêu đề + đường kẻ mảnh + nội dung — thay cho Card khi không phải một đối tượng riêng (DESIGN.md §3). */
export function Section({ title, desc, right, children, className, id }: { title: React.ReactNode; desc?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section className={cn("min-w-0", className)} aria-labelledby={id ? `${id}-h` : undefined}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2 border-b border-border pb-2">
        <div className="min-w-0">
          <h2 id={id ? `${id}-h` : undefined} className="flex items-center gap-2 text-sm font-semibold">{title}</h2>
          {desc && <p className="mt-0.5 text-ui text-muted-foreground">{desc}</p>}
        </div>
        {right && <div className="flex shrink-0 flex-wrap items-center gap-2">{right}</div>}
      </div>
      {children}
    </section>
  );
}

/**
 * Trạng thái rỗng: lần đầu (cái gì sẽ ở đây, vì sao, bắt đầu thế nào + đoạn lệnh) hoặc không có kết quả (lối ra).
 */
export function Empty({ title, desc, action, icon, snippet, className, compact }: { title: string; desc?: React.ReactNode; action?: React.ReactNode; icon?: React.ReactNode; snippet?: string; className?: string; compact?: boolean }) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border px-6 text-center", compact ? "py-6" : "py-10", className)}>
      <span className="grid size-9 place-items-center rounded-md bg-surface-2 text-muted-foreground [&_svg]:size-4" aria-hidden>{icon ?? <Inbox />}</span>
      <p className="text-sm font-medium">{title}</p>
      {desc && <p className="max-w-sm text-ui text-muted-foreground">{desc}</p>}
      {snippet && <code translate="no" className="mt-1 max-w-full truncate rounded-md border border-border bg-surface px-2.5 py-1.5 font-mono text-xs text-muted-foreground">{snippet}</code>}
      {action && <div className="mt-1 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}

export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  const t = useTranslations("common");
  const msg = error instanceof Error ? error.message : String(error);
  const hint = (error as { hint?: string })?.hint;
  return (
    <div role="alert" className="flex items-start gap-3 rounded-lg border border-st-error/30 bg-st-error/5 p-4 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-st-error" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-st-error">{t("loadError")}</p>
        <p className="mt-0.5 break-words text-muted-foreground">{msg}</p>
        {hint && <p className="mt-0.5 break-words text-ui text-muted-foreground/80">{hint}</p>}
      </div>
      {retry && (
        <button type="button" className="shrink-0 rounded-sm text-ui text-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={retry}>
          {t("reload")}
        </button>
      )}
    </div>
  );
}

export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}
