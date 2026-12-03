"use client";
import { LiveProvider } from "./live";
import { EmergencyProvider } from "./boxmes/emergency";
import { CommandPaletteProvider } from "./command-palette";
import { BillingErrorListener } from "./boxmes/billing-dialogs";
import { FeedbackWidget } from "./feedback/widget";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <LiveProvider>
      <EmergencyProvider>
        <CommandPaletteProvider>
          {children}
          <BillingErrorListener />
          <FeedbackWidget />
        </CommandPaletteProvider>
      </EmergencyProvider>
    </LiveProvider>
  );
}
