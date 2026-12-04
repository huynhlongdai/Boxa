import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

const hsl = (v: string) => `hsl(var(--${v}) / <alpha-value>)`;

// Direction A "Control plane" — xem web/DESIGN.md. Màu là biến CSS (sáng/tối) ở app/globals.css.
const config: Config = {
  darkMode: "class",
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        // Inter (next/font, có subset vietnamese) cho UI; CJK rơi về font hệ thống (PingFang/Hiragino/Noto/YaHei/Meiryo)
        sans: ["var(--font-inter)", "Inter", "ui-sans-serif", "system-ui", '"PingFang SC"', '"Hiragino Sans"', '"Hiragino Kaku Gothic ProN"', '"Noto Sans CJK SC"', '"Noto Sans JP"', '"Microsoft YaHei"', "Meiryo", "sans-serif"],
        // JetBrains Mono chỉ cho code / ID / lệnh / key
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
        // Trạng thái theo vai trò (đổi theo theme); không bao giờ là tín hiệu duy nhất — luôn kèm icon/nhãn.
        st: {
          running: hsl("st-running"),
          sleeping: hsl("st-sleeping"),
          provisioning: hsl("st-provisioning"),
          warning: hsl("st-warning"),
          error: hsl("st-error"),
          snapshot: hsl("st-snapshot"),
          "on-warning": hsl("st-on-warning"),
        },
        // Tiền theo vai trò: trong ngân sách / ≥80% / ≥100%
        money: { ok: hsl("st-running"), warn: hsl("st-warning"), over: hsl("st-error") },
      },
      borderRadius: { lg: "10px", md: "8px", sm: "6px" },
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
