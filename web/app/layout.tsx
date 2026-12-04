import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import "@xterm/xterm/css/xterm.css";
import "./globals.css";
import { THEME_SCRIPT, ThemeProvider, ThemedToaster } from "@/components/theme";

// Direction A (DESIGN.md): Inter cho UI — subset vietnamese để đủ dấu tiếng Việt; JetBrains Mono chỉ cho code/ID.
const inter = Inter({ subsets: ["latin", "latin-ext", "vietnamese"], display: "swap", variable: "--font-inter" });
const mono = JetBrains_Mono({ subsets: ["latin", "latin-ext", "vietnamese"], display: "swap", variable: "--font-mono", weight: ["400", "500"] });

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return {
    title: { default: "Boxmes", template: "%s · Boxmes" },
    description: t("description"),
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFFFFF" },
    { media: "(prefers-color-scheme: dark)", color: "#0E1014" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={`${inter.variable} ${mono.variable}`} suppressHydrationWarning>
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
