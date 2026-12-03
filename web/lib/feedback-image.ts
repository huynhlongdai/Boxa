"use client";
// v2.4 widget góp ý: chụp màn hình (html-to-image, nạp lười), vẽ chú thích, nén ảnh ≤ ~1.5 MB.

export type Stroke = { kind: "pen"; points: [number, number][] } | { kind: "rect"; x: number; y: number; w: number; h: number };

export const MAX_IMAGE_BYTES = 1_500_000;
export const MAX_IMAGES = 3;
export const MAX_EDGE = 2000;
export const ANNOT_COLOR = "#ef4444";

/** Thuộc tính đánh dấu phần tử bị loại khỏi ảnh chụp (nút widget, toast). */
export const IGNORE_ATTR = "data-feedback-ignore";

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("capture timeout")), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** Chụp phần đang thấy của trang (viewport) thành data URL PNG. null nếu thất bại. */
export async function captureViewport(): Promise<string | null> {
  try {
    const { toCanvas } = await import("html-to-image");
    const el = document.body;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const bg = getComputedStyle(document.body).backgroundColor || getComputedStyle(document.documentElement).backgroundColor || "#0b0d10";
    const canvas = await withTimeout(
      toCanvas(el, {
        width: w,
        height: h,
        canvasWidth: w,
        canvasHeight: h,
        pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
        backgroundColor: bg,
        cacheBust: false,
        imagePlaceholder: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
        style: { transform: `translate(${-window.scrollX}px, ${-window.scrollY}px)`, transformOrigin: "top left" },
        filter: (node) => !(node instanceof Element && (node.hasAttribute(IGNORE_ATTR) || node.hasAttribute("data-sonner-toaster"))),
      }),
      12_000,
    );
    return canvas.toDataURL("image/png");
  } catch (e) {
    console.warn("feedback: screenshot failed", e);
    return null;
  }
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image load failed"));
    img.src = src;
  });
}

export function fileToDataURL(f: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
}

/** Vẽ nét chú thích (toạ độ theo pixel ảnh gốc) lên context đã scale. */
export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], scale: number, baseWidth: number) {
  ctx.save();
  ctx.strokeStyle = ANNOT_COLOR;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(2, Math.round(baseWidth / 400)) * scale;
  for (const s of strokes) {
    ctx.beginPath();
    if (s.kind === "rect") {
      ctx.rect(s.x * scale, s.y * scale, s.w * scale, s.h * scale);
    } else if (s.points.length) {
      ctx.moveTo(s.points[0][0] * scale, s.points[0][1] * scale);
      for (const [x, y] of s.points.slice(1)) ctx.lineTo(x * scale, y * scale);
      if (s.points.length === 1) ctx.lineTo(s.points[0][0] * scale + 0.1, s.points[0][1] * scale);
    }
    ctx.stroke();
  }
  ctx.restore();
}

const b64Bytes = (dataUrl: string) => {
  const i = dataUrl.indexOf(",");
  const b = dataUrl.length - i - 1;
  return Math.floor((b * 3) / 4);
};

/**
 * Ảnh cuối: ảnh gốc + chú thích, cạnh dài ≤ MAX_EDGE, WebP (hoặc JPEG nếu trình duyệt không xuất được WebP),
 * giảm chất lượng / kích thước tới khi ≤ MAX_IMAGE_BYTES. Trả {mime, data(base64 không tiền tố)}.
 */
export async function renderFinal(src: string, strokes: Stroke[]): Promise<{ mime: string; data: string; bytes: number }> {
  const img = await loadImage(src);
  let edge = Math.min(MAX_EDGE, Math.max(img.naturalWidth, img.naturalHeight));
  for (let attempt = 0; attempt < 8; attempt++) {
    const scale = edge / Math.max(img.naturalWidth, img.naturalHeight);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * scale));
    c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    drawStrokes(ctx, strokes, scale, img.naturalWidth);
    for (const q of [0.86, 0.75, 0.62]) {
      let url = c.toDataURL("image/webp", q);
      let mime = "image/webp";
      if (!url.startsWith("data:image/webp")) {
        url = c.toDataURL("image/jpeg", q);
        mime = "image/jpeg";
      }
      const bytes = b64Bytes(url);
      if (bytes <= MAX_IMAGE_BYTES) return { mime, data: url.slice(url.indexOf(",") + 1), bytes };
    }
    edge = Math.round(edge * 0.75);
  }
  throw new Error("image too large");
}
