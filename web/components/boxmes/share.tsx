"use client";
// v2.4 growth (M17): ô link chia sẻ (mono + nút chép) và hàng nút chia sẻ (X, Facebook, LinkedIn, Telegram, email, chia sẻ hệ thống).
// Dùng ở /waitlist (công khai) và Cài đặt › Giới thiệu bạn bè. Không gọi SDK mạng xã hội nào — chỉ mở URL chia sẻ chuẩn.
import * as React from "react";
import { useTranslations } from "next-intl";
import { Check, Copy, Mail, Share2 } from "lucide-react";
import { useCopy } from "@/components/boxmes/code-block";
import { cn } from "@/lib/utils";

const btn =
  "inline-flex h-9 items-center gap-1.5 border border-border-strong bg-transparent px-3 font-mono text-xs text-foreground transition-colors duration-fast hover:border-live hover:text-live focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Link chia sẻ: mono, chọn được, nút chép rõ ràng. */
export function ShareLink({ url, label, className, testId }: { url: string; label: string; className?: string; testId?: string }) {
  const t = useTranslations("growth.share");
  const copy = useCopy();
  const [done, setDone] = React.useState(false);
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <span className="lbl">{label}</span>
      <div className="flex min-w-0 items-stretch">
        <input
          readOnly
          value={url}
          aria-label={label}
          translate="no"
          onFocus={(e) => e.currentTarget.select()}
          className="h-10 min-w-0 flex-1 border border-r-0 border-input bg-background px-3 font-mono text-ui text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          data-share-url={testId}
        />
        <button
          type="button"
          className="inline-flex h-10 shrink-0 items-center gap-1.5 bg-primary px-3.5 font-mono text-xs font-bold uppercase tracking-[0.06em] text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          onClick={async () => {
            if (await copy(url)) {
              setDone(true);
              setTimeout(() => setDone(false), 1500);
            }
          }}
        >
          {done ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          {done ? t("copied") : t("copy")}
        </button>
      </div>
    </div>
  );
}

/** Hàng nút chia sẻ ra mạng xã hội cho một URL + câu mời. */
export function ShareButtons({ url, text, className }: { url: string; text: string; className?: string }) {
  const t = useTranslations("growth.share");
  const [native, setNative] = React.useState(false);
  React.useEffect(() => setNative(typeof navigator !== "undefined" && typeof navigator.share === "function"), []);
  const u = encodeURIComponent(url);
  const x = encodeURIComponent(text);
  const links: [string, string][] = [
    ["X", `https://x.com/intent/post?text=${x}&url=${u}`],
    ["Facebook", `https://www.facebook.com/sharer/sharer.php?u=${u}`],
    ["LinkedIn", `https://www.linkedin.com/sharing/share-offsite/?url=${u}`],
    ["Telegram", `https://t.me/share/url?url=${u}&text=${x}`],
  ];
  return (
    <div className={cn("flex flex-wrap gap-2", className)} role="group" aria-label={t("group")} data-share-buttons>
      {links.map(([name, href]) => (
        <a key={name} href={href} target="_blank" rel="noopener noreferrer" className={btn} translate="no">
          {name}
          <span className="sr-only"> — {t("opensNew")}</span>
        </a>
      ))}
      <a href={`mailto:?subject=${encodeURIComponent(t("mailSubject"))}&body=${x}%0A%0A${u}`} className={btn}>
        <Mail className="size-3.5" aria-hidden /> {t("email")}
      </a>
      {native && (
        <button type="button" className={btn} onClick={() => void navigator.share({ title: "Boxmes", text, url }).catch(() => undefined)}>
          <Share2 className="size-3.5" aria-hidden /> {t("more")}
        </button>
      )}
    </div>
  );
}
