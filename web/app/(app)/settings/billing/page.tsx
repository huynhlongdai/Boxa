"use client";
import * as React from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { SettingsTabs } from "../settings-tabs";

/** /settings/billing = Cài đặt › Thanh toán (v2.1: ví credit, nạp, tự nạp, giao dịch, hoá đơn). Đích của billing_url trong PAYMENT_REQUIRED và mục "Thanh toán" ở sidebar. */
export default function BillingPage() {
  return (
    <React.Suspense fallback={<Skeleton className="h-96" />}>
      <SettingsTabs fixedTab="billing" />
    </React.Suspense>
  );
}
