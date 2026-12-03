"use client";
// v2.4 widget góp ý / báo lỗi (công cụ tạm cho dev): nút nổi góc phải dưới + phím tắt Alt+Shift+F.
// Chỉ hiện khi core bật cho người dùng (GET /auth/me → feedback; BOXMES_FEEDBACK: mặc định chỉ admin nền tảng).
// Bấm → chụp màn hình phía client (ẩn chính nút khi chụp) → mở bảng chú thích + form (nạp lười, không làm nặng bundle).
import * as React from "react";
import dynamic from "next/dynamic";
import { MessageSquareWarning, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSession } from "@/lib/session";
import "@/lib/feedback-capture";
import { IGNORE_ATTR } from "@/lib/feedback-image";
import { cn } from "@/lib/utils";

const FeedbackPanel = dynamic(() => import("./panel").then((m) => m.FeedbackPanel), { ssr: false });

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

export function FeedbackWidget() {
  const { me, session } = useSession();
  const t = useTranslations("feedback");
  const enabled = Boolean(session?.authed && me?.feedback);
  const [state, setState] = React.useState<"idle" | "capturing" | "open">("idle");
  const [shot, setShot] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);

  const start = React.useCallback(async () => {
    if (state !== "idle") return;
    setState("capturing");
    await nextFrame(); // nút đã ẩn trước khi chụp
    const { captureViewport } = await import("@/lib/feedback-image");
    const url = await captureViewport();
    setShot(url);
    setFailed(!url);
    setState("open");
  }, [state]);

  React.useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyF" || e.key.toLowerCase() === "f")) {
        e.preventDefault();
        void start();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, start]);

  if (!enabled) return null;
  return (
    <>
      <button
        type="button"
        data-feedback-button
        {...{ [IGNORE_ATTR]: "" }}
        onClick={() => void start()}
        title={`${t("button")} (Alt+Shift+F)`}
        aria-label={t("button")}
        className={cn(
          "fixed bottom-20 right-3 z-40 grid size-10 place-items-center rounded-full border border-border bg-surface/95 text-muted-foreground shadow-lg backdrop-blur transition hover:text-primary md:bottom-4 md:right-4",
          state === "capturing" && "invisible",
          state === "open" && "hidden",
        )}
      >
        {state === "capturing" ? <Loader2 className="size-4 animate-spin" /> : <MessageSquareWarning className="size-[18px]" />}
      </button>
      {state === "open" && (
        <FeedbackPanel
          initialShot={shot}
          captureFailed={failed}
          onClose={() => {
            setState("idle");
            setShot(null);
          }}
        />
      )}
    </>
  );
}
