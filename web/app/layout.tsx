import type { Metadata, Viewport } from "next";
import { Be_Vietnam_Pro, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import "@xterm/xterm/css/xterm.css";
import "./globals.css";
import { THEME_SCRIPT, ThemeProvider, ThemedToaster } from "@/components/theme";

// Dispatch (DESIGN.md §3): Be Vietnam Pro cho thân bài/UI, Space Grotesk cho tiêu đề app, JetBrains Mono cho dữ liệu.
// Cả ba có subset vietnamese (đủ dấu). Big Shoulders Display chỉ nạp ở layout marketing.
const body = Be_Vietnam_Pro({ subsets: ["latin", "latin-ext", "vietnamese"], display: "swap", variable: "--font-body", weight: ["400", "500", "600"] });
const display = Space_Grotesk({ subsets: ["latin", "latin-ext", "vietnamese"], display: "swap", variable: "--font-display", weight: ["500", "600"] });
const mono = JetBrains_Mono({ subsets: ["latin", "latin-ext", "vietnamese"], display: "swap", variable: "--font-mono", weight: ["400", "500", "700"] });

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return {
    title: { default: "Boxmes", template: "%s · Boxmes" },
    description: t("description"),
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F3EFE6" },
    { media: "(prefers-color-scheme: dark)", color: "#0D0C0A" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={`dark ${body.variable} ${display.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        {/* Áp theme (sáng/tối/hệ thống) trước khi vẽ — tránh nháy */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-dvh font-sans">
        <NextIntlClientProvider>
          <ThemeProvider>
            {children}
            <ThemedToaster />
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
