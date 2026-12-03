"use client";
// v2.4 bảng góp ý (nạp lười từ widget.tsx): ảnh chụp + chú thích (bút / khung đỏ, hoàn tác, xoá), dán (Ctrl+V)
// hoặc tải ảnh lên (tối đa 3, nén ≤ ~1.5 MB), loại / tiêu đề / mô tả, ngữ cảnh tự đính kèm → POST /v1/feedback.
import * as React from "react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { ImagePlus, Pencil, RectangleHorizontal, Send, Trash2, Undo2, Eraser, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastError } from "@/lib/error-toast";
import { useSession } from "@/lib/session";
import { feedbackBuffers } from "@/lib/feedback-capture";
import { MAX_IMAGES, drawStrokes, fileToDataURL, loadImage, renderFinal, type Stroke } from "@/lib/feedback-image";
import { FEEDBACK_KINDS, type FeedbackContext, type FeedbackKind } from "@/lib/types";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface Shot {
  id: number;
  src: string;
  strokes: Stroke[];
}
let seq = 0;

function Annotator({ shot, tool, onChange }: { shot: Shot; tool: "pen" | "rect"; onChange: (s: Stroke[]) => void }) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  const [img, setImg] = React.useState<HTMLImageElement | null>(null);
  const draft = React.useRef<Stroke | null>(null);
  const [, force] = React.useReducer((x: number) => x + 1, 0);

  React.useEffect(() => {
    let alive = true;
    loadImage(shot.src).then((i) => alive && setImg(i), () => undefined);
    return () => {
      alive = false;
    };
  }, [shot.src]);

  React.useEffect(() => {
    const c = ref.current;
    if (!c || !img) return;
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    drawStrokes(ctx, draft.current ? [...shot.strokes, draft.current] : shot.strokes, 1, img.naturalWidth);
  });

  const pt = (e: React.PointerEvent): [number, number] => {
    const c = ref.current!;
    const r = c.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height];
  };
  const down = (e: React.PointerEvent) => {
    if (!img) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const [x, y] = pt(e);
    draft.current = tool === "pen" ? { kind: "pen", points: [[x, y]] } : { kind: "rect", x, y, w: 0, h: 0 };
    force();
  };
  const move = (e: React.PointerEvent) => {
    const d = draft.current;
    if (!d) return;
    const [x, y] = pt(e);
    if (d.kind === "pen") d.points.push([x, y]);
    else {
      d.w = x - d.x;
      d.h = y - d.y;
    }
    force();
  };
  const up = () => {
    const d = draft.current;
    draft.current = null;
    if (!d) return;
    if (d.kind === "rect") {
      if (Math.abs(d.w) < 4 || Math.abs(d.h) < 4) return force();
      const n = { kind: "rect" as const, x: Math.min(d.x, d.x + d.w), y: Math.min(d.y, d.y + d.h), w: Math.abs(d.w), h: Math.abs(d.h) };
      onChange([...shot.strokes, n]);
    } else onChange([...shot.strokes, d]);
  };

  return (
    <div className="flex max-h-[48dvh] justify-center overflow-auto rounded-md border border-border bg-black/40">
      <canvas
        ref={ref}
        data-feedback-canvas
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        className="h-auto max-h-[48dvh] w-auto max-w-full cursor-crosshair touch-none select-none object-contain"
      />
    </div>
  );
}

export function FeedbackPanel({ initialShot, captureFailed, onClose }: { initialShot: string | null; captureFailed: boolean; onClose: () => void }) {
  const t = useTranslations("feedback");
  const locale = useLocale();
  const pathname = usePathname();
  const { me } = useSession();
  const [shots, setShots] = React.useState<Shot[]>(() => (initialShot ? [{ id: ++seq, src: initialShot, strokes: [] }] : []));
  const [active, setActive] = React.useState(0);
  const [tool, setTool] = React.useState<"pen" | "rect">("rect");
  const [kind, setKind] = React.useState<FeedbackKind>("bug");
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  // Ngữ cảnh chốt lúc mở bảng (trước khi người dùng thao tác trong bảng).
  const context = React.useMemo<FeedbackContext>(() => {
    const b = feedbackBuffers();
    return {
      url: window.location.href,
      route: pathname,
      title: document.title,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      screen: `${window.screen.width}x${window.screen.height}`,
      dpr: window.devicePixelRatio,
      user_agent: navigator.userAgent,
      locale,
      workspace_id: me?.workspace?.id,
      commit: process.env.NEXT_PUBLIC_BOXMES_COMMIT || undefined,
      captured_at: new Date().toISOString(),
      screenshot: initialShot ? "auto" : captureFailed ? "failed" : "none",
      ...b,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addFiles = React.useCallback(
    async (files: Blob[]) => {
      const imgs = files.filter((f) => f.type.startsWith("image/"));
      if (files.length && !imgs.length) return toast.error(t("notImage"));
      const room = MAX_IMAGES - shots.length;
      if (room <= 0) return toast.error(t("tooMany", { max: MAX_IMAGES }));
      if (imgs.length > room) toast.error(t("tooMany", { max: MAX_IMAGES }));
      const add: Shot[] = [];
      for (const f of imgs.slice(0, room)) add.push({ id: ++seq, src: await fileToDataURL(f), strokes: [] });
      setShots((s) => {
        const next = [...s, ...add].slice(0, MAX_IMAGES);
        setActive(Math.max(0, next.length - 1));
        return next;
      });
    },
    [shots.length, t],
  );

  React.useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.items ?? [])
        .filter((i) => i.kind === "file" && i.type.startsWith("image/"))
        .map((i) => i.getAsFile())
        .filter((f): f is File => Boolean(f));
      if (files.length) {
        e.preventDefault();
        void addFiles(files);
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [addFiles]);

  const cur = shots[active];
  const setStrokes = (st: Stroke[]) => setShots((s) => s.map((x, i) => (i === active ? { ...x, strokes: st } : x)));
  const remove = (i: number) => {
    setShots((s) => s.filter((_, j) => j !== i));
    setActive((a) => Math.max(0, a >= i ? a - 1 : a));
  };

  const submit = async () => {
    if (!title.trim() && !body.trim()) return toast.error(t("titleRequired"));
    setSending(true);
    try {
      const images = [];
      for (const s of shots) {
        const r = await renderFinal(s.src, s.strokes).catch(() => null);
        if (!r) throw new Error(t("imageTooLarge"));
        images.push({ mime: r.mime, data: r.data });
      }
      const rec = await api.submitFeedback({ kind, title: title.trim(), body: body.trim(), context, images });
      toast.success(t("sent", { id: rec.id }));
      onClose();
    } catch (e) {
      toastError(e);
    } finally {
      setSending(false);
    }
  };

  const nErr = context.console_errors?.length ?? 0;
  const nFail = context.failed_fetches?.length ?? 0;

  return (
    <Dialog open onOpenChange={(o) => !o && !sending && onClose()}>
      <DialogContent className="max-w-3xl" data-feedback-panel onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{captureFailed ? t("captureFailed") : t("desc")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          {cur ? (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" variant={tool === "rect" ? "default" : "outline"} onClick={() => setTool("rect")} data-feedback-tool="rect">
                  <RectangleHorizontal className="size-4" /> {t("rect")}
                </Button>
                <Button size="sm" variant={tool === "pen" ? "default" : "outline"} onClick={() => setTool("pen")} data-feedback-tool="pen">
                  <Pencil className="size-4" /> {t("pen")}
                </Button>
                <Button size="sm" variant="outline" disabled={!cur.strokes.length} onClick={() => setStrokes(cur.strokes.slice(0, -1))}>
                  <Undo2 className="size-4" /> {t("undo")}
                </Button>
                <Button size="sm" variant="outline" disabled={!cur.strokes.length} onClick={() => setStrokes([])}>
                  <Eraser className="size-4" /> {t("clear")}
                </Button>
                <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" onClick={() => remove(active)}>
                  <Trash2 className="size-4" /> {t("remove")}
                </Button>
              </div>
              <Annotator key={cur.id} shot={cur} tool={tool} onChange={setStrokes} />
            </>
          ) : (
            <div className="grid h-28 place-items-center rounded-md border border-dashed border-border text-[13px] text-muted-foreground">{t("noImages")}</div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {shots.map((s, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={s.id}
                src={s.src}
                alt=""
                onClick={() => setActive(i)}
                className={cn("h-12 w-20 cursor-pointer rounded border object-cover", i === active ? "border-primary" : "border-border opacity-70")}
              />
            ))}
            {shots.length < MAX_IMAGES && (
              <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()} data-feedback-add>
                <ImagePlus className="size-4" /> {t("addImage")}
              </Button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              data-feedback-file
              onChange={(e) => {
                void addFiles(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            <span className="text-[12px] text-muted-foreground">{t("pasteHint", { n: shots.length, max: MAX_IMAGES })}</span>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <Field label={t("kind")}>
            <Select value={kind} onChange={(e) => setKind(e.target.value as FeedbackKind)} data-feedback-kind>
              {FEEDBACK_KINDS.map((k) => (
                <option key={k} value={k}>{t(`kinds.${k}`)}</option>
              ))}
            </Select>
          </Field>
          <Field label={t("titleLabel")}>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("titlePh")} maxLength={200} data-feedback-title autoFocus />
          </Field>
        </div>
        <Field label={t("body")}>
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder={t("bodyPh")} rows={4} maxLength={10000} data-feedback-body />
        </Field>
        <details className="rounded-md border border-border px-3 py-2 text-[12.5px] text-muted-foreground">
          <summary className="cursor-pointer select-none">
            {t("context")} · {t("contextSummary", { route: context.route ?? "", viewport: context.viewport ?? "", errors: nErr, fetches: nFail })}
          </summary>
          <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px]">{JSON.stringify(context, null, 2)}</pre>
        </details>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={sending}>{t("cancel")}</Button>
          <Button onClick={() => void submit()} disabled={sending} data-feedback-send>
            {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {sending ? t("sending") : t("send")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
