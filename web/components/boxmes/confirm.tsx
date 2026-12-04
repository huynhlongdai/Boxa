"use client";
import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // http hoặc trình duyệt chặn Clipboard API → thử execCommand cũ
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

/**
 * Ô "gõ lại từ khoá để xác nhận" dùng chung cho mọi hộp thoại nguy hiểm.
 * Từ khoá hiện font-mono, chọn cả cụm một lần nhấp (select-all), có nút chép một chạm
 * ("Đã chép") và ô nhập không chặn dán — người dùng chép rồi dán là xong.
 */
export function TypeToConfirm({
  text,
  value,
  onChange,
  onEnter,
  placeholder,
  inputClassName,
  autoFocus = true,
}: {
  text: string;
  value: string;
  onChange: (v: string) => void;
  onEnter?: () => void;
  placeholder?: string;
  inputClassName?: string;
  autoFocus?: boolean;
}) {
  const t = useTranslations("common");
  const [copied, setCopied] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const id = React.useId();
  React.useEffect(() => {
    if (!copied) return;
    const h = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(h);
  }, [copied]);
  const matches = value.trim() === text;
  return (
    <div className="flex flex-col gap-1.5" data-type-to-confirm>
      <div className="flex items-start justify-between gap-2">
        <label htmlFor={id} className="min-w-0 text-[13px] text-muted-foreground">
          {t.rich("typeToConfirm", {
            text,
            mono: (c) => (
              <span data-confirm-word className="select-all break-all rounded bg-muted px-1 py-0.5 font-mono text-foreground">{c}</span>
            ),
          })}
        </label>
        <Button
          type="button"
          size="xs"
          variant="secondary"
          className="shrink-0"
          data-confirm-copy
          aria-label={t("copyConfirmWord", { text })}
          title={t("copyConfirmWord", { text })}
          onClick={async () => {
            if (await writeClipboard(text)) {
              setCopied(true);
              inputRef.current?.focus();
            } else {
              toast.error(t("copyFailed"));
            }
          }}
        >
          {copied ? <Check /> : <Copy />}
          <span aria-live="polite">{copied ? t("copiedShort") : t("copy")}</span>
        </Button>
      </div>
      <Input
        id={id}
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && matches && onEnter) { e.preventDefault(); onEnter(); } }}
        placeholder={placeholder ?? text}
        className={cn("font-mono", inputClassName)}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        autoFocus={autoFocus}
        data-confirm-input
        aria-invalid={value.length > 0 && !matches ? true : undefined}
      />
    </div>
  );
}

/** Nút có hộp xác nhận. typeToConfirm: bắt gõ đúng chuỗi mới cho bấm. */
export function ConfirmButton({
  title,
  desc,
  confirmLabel,
  onConfirm,
  destructive,
  typeToConfirm,
  children,
  ...btn
}: ButtonProps & {
  title: string;
  desc?: React.ReactNode;
  confirmLabel?: string;
  onConfirm: () => Promise<unknown> | void;
  destructive?: boolean;
  typeToConfirm?: string;
}) {
  const t = useTranslations("common");
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [typed, setTyped] = React.useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setTyped(""); }}>
      <DialogTrigger asChild>
        <Button {...btn}>{children}</Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="break-words">{title}</DialogTitle>
          {desc && <DialogDescription asChild><div>{desc}</div></DialogDescription>}
        </DialogHeader>
        {typeToConfirm && <TypeToConfirm text={typeToConfirm} value={typed} onChange={setTyped} />}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>{t("cancel")}</Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={busy || (typeToConfirm ? typed.trim() !== typeToConfirm : false)}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                setOpen(false);
                setTyped("");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? t("processing") : confirmLabel ?? t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
