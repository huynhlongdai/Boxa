import * as React from "react";
import { cn } from "@/lib/utils";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "flex h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 py-1 text-sm transition-colors duration-fast placeholder:text-muted-foreground hover:border-muted-foreground/40 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-st-error aria-[invalid=true]:focus-visible:ring-st-error/30",
      className,
    )}
    {...props}
  />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      "flex min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm transition-colors duration-fast placeholder:text-muted-foreground hover:border-muted-foreground/40 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-st-error",
      className,
    )}
    {...props}
  />
));
Textarea.displayName = "Textarea";

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      "h-9 rounded-md border border-input bg-background px-2.5 text-sm transition-colors duration-fast hover:border-muted-foreground/40 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-st-error",
      className,
    )}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = "Select";

export function Label({ className, ...p }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("text-ui font-medium text-foreground", className)} {...p} />;
}

const CONTROL = "input:not([type=hidden]),select,textarea,[role=combobox],[role=switch],button[role=checkbox]";

/**
 * Field: nhãn + một control + gợi ý + lỗi, nối đúng cho trình đọc màn hình (DESIGN.md §3).
 * - Một phần tử con: nhận `id` (tự sinh nếu chưa có), `aria-describedby` (hint + lỗi), `aria-invalid`.
 * - Con phức tạp (wrapper, nhiều phần tử): control đầu tiên bên trong được nối `aria-labelledby` sau khi mount.
 */
export function Field({
  label,
  hint,
  error,
  children,
  className,
  required,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  required?: boolean;
}) {
  const auto = React.useId();
  const ref = React.useRef<HTMLDivElement>(null);
  const only = React.Children.count(children) === 1 && React.isValidElement(children) ? (children as React.ReactElement<Record<string, unknown>>) : null;
  // Nối trực tiếp khi con là control gốc (input/select/textarea) hoặc component (Input, Select, Textarea, Switch…);
  // wrapper gốc như <div> thì dùng nhánh aria-labelledby bên dưới.
  const direct = only && (typeof only.type === "function" || (typeof only.type === "object" && only.type !== null) || ["input", "select", "textarea"].includes(only.type as string)) ? only : null;
  const id = (direct?.props.id as string | undefined) ?? `f${auto}`;
  const labelId = `${id}-label`;
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [direct?.props["aria-describedby"] as string | undefined, hintId, errId].filter(Boolean).join(" ") || undefined;
  const child = direct
    ? React.cloneElement(direct, { id, "aria-describedby": describedBy, "aria-invalid": error ? true : direct.props["aria-invalid"] })
    : children;
  React.useEffect(() => {
    if (!ref.current) return;
    // component con đã nhận id → đã nối qua <label htmlFor>; nếu nó không chuyển id xuống DOM thì nối bằng aria-labelledby
    if (direct && ref.current.querySelector(`#${CSS.escape(id)}`)?.matches(CONTROL)) return;
    const el = ref.current.querySelector<HTMLElement>(CONTROL);
    if (!el) return;
    if (!el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby") && !(el.id && ref.current.querySelector(`label[for="${CSS.escape(el.id)}"]`))) {
      el.setAttribute("aria-labelledby", labelId);
    }
    if (describedBy && !el.getAttribute("aria-describedby")) el.setAttribute("aria-describedby", describedBy);
    if (error) el.setAttribute("aria-invalid", "true");
    else el.removeAttribute("aria-invalid");
  });
  return (
    <div ref={ref} className={cn("flex flex-col gap-1.5", className)} data-invalid={error ? "" : undefined}>
      <Label id={labelId} htmlFor={direct ? id : undefined}>
        {label}
        {required ? <span className="ml-0.5 text-st-error" aria-hidden>*</span> : null}
      </Label>
      {child}
      {hint ? <p id={hintId} className="text-xs text-muted-foreground">{hint}</p> : null}
      {error ? <p id={errId} role="alert" className="text-xs font-medium text-st-error">{error}</p> : null}
    </div>
  );
}
