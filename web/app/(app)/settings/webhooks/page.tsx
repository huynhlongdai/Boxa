"use client";
import * as React from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { SettingsTabs } from "../settings-tabs";

/** /settings/webhooks = Cài đặt › Webhooks (v2.2 M19: endpoint, sự kiện, secret, gửi thử, lịch sử gửi). */
export default function WebhooksPage() {
  return (
    <React.Suspense fallback={<Skeleton className="h-96" />}>
      <SettingsTabs fixedTab="webhooks" />
    </React.Suspense>
  );
}
