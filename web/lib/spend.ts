"use client";
// Chuỗi chi theo thời gian từ sổ cái thật (GET /costs?from=…&limit=…, mới nhất trước). Sổ cái ghi một dòng mỗi box mỗi
// nhịp meter nên một lần gọi có thể bị cắt bởi `limit`: `coveredFrom` là mốc cũ nhất thật sự có dữ liệu — phần trước đó
// không vẽ (không bịa số 0).
import * as React from "react";
import { paths } from "./api";
import { useApi } from "./hooks";
import type { CostsResponse } from "./types";

export const SPEND_LIMIT = 5000;

export interface SpendSeries {
  /** Mốc bắt đầu từng bucket (ms). */
  starts: number[];
  bucketMs: number;
  /** Tổng chi theo bucket (toàn workspace). */
  total: number[];
  /** Chi theo box × bucket. */
  byBox: Map<string, number[]>;
  /** Mốc cũ nhất có dữ liệu (ms), hoặc null khi trống. */
  coveredFrom: number | null;
  /** true khi kết quả chạm limit (dữ liệu cũ hơn bị cắt). */
  truncated: boolean;
}

/** Từ mốc `from` (ms) tới hiện tại, chia `buckets` khoảng đều. Làm tròn `from` theo phút để khoá SWR ổn định. */
export function useSpendSeries(windowMs: number, buckets: number, enabled = true): { series: SpendSeries | null; error: unknown } {
  const [anchor] = React.useState(() => Math.floor(Date.now() / 60_000) * 60_000);
  const from = anchor - windowMs;
  const key = enabled ? paths.costs({ from: new Date(from).toISOString() }) + `&limit=${SPEND_LIMIT}` : null;
  const { data, error } = useApi<CostsResponse>(key, { refreshInterval: 120_000 });
  const series = React.useMemo(() => {
    if (!data) return null;
    const bucketMs = windowMs / buckets;
    const starts = Array.from({ length: buckets }, (_, i) => from + i * bucketMs);
    const total = new Array<number>(buckets).fill(0);
    const byBox = new Map<string, number[]>();
    let oldest: number | null = null;
    for (const e of data.items ?? []) {
      const ts = Date.parse(e.ts);
      if (!Number.isFinite(ts) || ts < from) continue;
      const i = Math.min(buckets - 1, Math.floor((ts - from) / bucketMs));
      total[i] += e.amount_usd;
      let row = byBox.get(e.box_id);
      if (!row) {
        row = new Array<number>(buckets).fill(0);
        byBox.set(e.box_id, row);
      }
      row[i] += e.amount_usd;
      if (oldest === null || ts < oldest) oldest = ts;
    }
    const truncated = (data.items?.length ?? 0) >= SPEND_LIMIT;
    return { starts, bucketMs, total, byBox, coveredFrom: truncated ? oldest : oldest === null ? null : from, truncated };
  }, [data, from, windowMs, buckets]);
  return { series, error };
}
