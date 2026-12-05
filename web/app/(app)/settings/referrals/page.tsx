"use client";
import * as React from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { SettingsTabs } from "../settings-tabs";

/** /settings/referrals = Cài đặt › Giới thiệu bạn bè (v2.4 M17: link mời, chia sẻ, thưởng lần nạp đầu, người đã mời). */
export default function ReferralsPage() {
  return (
    <React.Suspense fallback={<Skeleton className="h-96" />}>
      <SettingsTabs fixedTab="referrals" />
    </React.Suspense>
  );
}
