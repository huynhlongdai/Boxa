import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

const hsl = (v: string) => `hsl(var(--${v}) / <alpha-value>)`;

// "Trạm điều phối" / Dispatch — xem web/DESIGN.md. Màu là biến CSS (giấy ấm / đen ấm) ở app/globals.css.
const config: Config = {
  darkMode: "class",
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        // Be Vietnam Pro (next/font, subset vietnamese) cho UI/thân bài; CJK rơi về font hệ thống
        sans: ["var(--font-body)", '"Be Vietnam Pro"', "ui-sans-serif", "system-ui", '"PingFang SC"', '"Hiragino Sans"', '"Hiragino Kaku Gothic ProN"', '"Noto Sans CJK SC"', '"Noto Sans JP"', '"Microsoft YaHei"', "Meiryo", "sans-serif"],
        // Space Grotesk: tiêu đề app + số lớn
        display: ["var(--font-display)", '"Space Grotesk"', "var(--font-body)", "ui-sans-serif", "system-ui", '"PingFang SC"', '"Hiragino Sans"', '"Noto Sans CJK SC"', "sans-serif"],
        // Big Shoulders Display: tiêu đề landing (chỉ nạp ở layout marketing)
        poster: ["var(--font-poster)", '"Big Shoulders Display"', "var(--font-display)", "Impact", "sans-serif"],
        // JetBrains Mono: dữ liệu — ID, số, tiền, vùng, nhãn hệ thống, thanh trạng thái
        mono: ["var(--font-mono)", '"JetBrains Mono"', "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      // Thang chữ cố định (không dùng text-[Npx]); sàn 11px.
      fontSize: {
        "2xs": ["11px", { lineHeight: "16px" }],
        xs: ["12px", { lineHeight: "16px" }],
        ui: ["13px", { lineHeight: "18px" }],
        sm: ["14px", { lineHeight: "20px" }],
        base: ["16px", { lineHeight: "24px" }],
        lg: ["18px", { lineHeight: "26px" }],
        xl: ["20px", { lineHeight: "28px" }],
        "2xl": ["24px", { lineHeight: "32px" }],
        "3xl": ["30px", { lineHeight: "36px" }],
      },
      colors: {
        border: hsl("border"),
        input: hsl("input"),
        ring: hsl("ring"),
        background: hsl("background"),
        raised: hsl("raised"),
        "border-strong": hsl("border-strong"),
        foreground: hsl("foreground"),
        overlay: hsl("overlay"),
        link: hsl("link"),
        surface: { DEFAULT: hsl("surface"), 2: hsl("surface-2") },
        primary: { DEFAULT: hsl("primary"), foreground: hsl("primary-foreground") },
        muted: { DEFAULT: hsl("muted"), foreground: hsl("muted-foreground") },
        accent: { DEFAULT: hsl("accent"), foreground: hsl("accent-foreground") },
        destructive: { DEFAULT: hsl("destructive"), foreground: hsl("destructive-foreground") },
        card: { DEFAULT: hsl("card"), foreground: hsl("card-foreground") },
        popover: { DEFAULT: hsl("popover"), foreground: hsl("popover-foreground") },
        // Năm tín hiệu Dispatch: hổ phách (chạy/trực tiếp), chàm (ngủ/Reaper), bạc hà (tiết kiệm), son (lỗi), lam (failover).
        live: { DEFAULT: hsl("live"), fill: hsl("live-fill"), foreground: hsl("on-live") },
        sleep: hsl("sleep"),
        save: hsl("save"),
        alert: hsl("alert"),
        failover: hsl("failover"),
        // Trạng thái theo vai trò (bí danh cũ, trỏ vào tín hiệu); không bao giờ là tín hiệu duy nhất — luôn kèm glyph/nhãn.
        st: {
          running: hsl("live"),
          sleeping: hsl("sleep"),
          provisioning: hsl("failover"),
          warning: hsl("live"),
          error: hsl("alert"),
          snapshot: hsl("snapshot"),
          "on-warning": hsl("on-live"),
        },
        // Tiền: trong ngân sách (hổ phách) / ≥80% (hổ phách) / ≥100% (son) / tiết kiệm (bạc hà)
        money: { ok: hsl("live"), warn: hsl("live"), over: hsl("alert"), save: hsl("save") },
        chart: { 1: hsl("chart-1"), 2: hsl("chart-2"), 3: hsl("chart-3"), 4: hsl("chart-4"), 5: hsl("chart-5"), 6: hsl("chart-6"), 7: hsl("chart-7"), grid: hsl("chart-grid"), axis: hsl("chart-axis") },
      },
      // Góc gần vuông — thiết bị, không phải bong bóng
      borderRadius: { xl: "6px", "2xl": "8px", lg: "4px", md: "3px", sm: "2px" },
      transitionTimingFunction: {
        out: "var(--ease-out)",
        "in-out": "var(--ease-in-out)",
        drawer: "var(--ease-drawer)",
      },
      transitionDuration: { fast: "120ms", base: "180ms", slow: "280ms" },
    },
  },
  plugins: [animate],
};
export default config;
