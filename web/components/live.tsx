"use client";
// Cập nhật trực tiếp qua SSE /stream (đi qua proxy), tự rơi về polling khi mất kết nối.
import * as React from "react";
import { SWRConfig, useSWRConfig } from "swr";
import { fetcher, PROXY_BASE } from "@/lib/api";
import type { BillingBalanceEvent, BillingView, Overview, SessionInfo } from "@/lib/types";
import { useSession } from "@/lib/session";

type Session = SessionInfo;
interface LiveCtx {
  connected: boolean;
  session: Session | null;
  lastEventAt: number | null;
}
const Ctx = React.createContext<LiveCtx>({ connected: false, session: null, lastEventAt: null });
export const useLive = () => React.useContext(Ctx);

function StreamBridge({ onState }: { onState: (c: boolean, t?: number) => void }) {
  const { mutate } = useSWRConfig();
  React.useEffect(() => {
    if (typeof window === "undefined" || !("EventSource" in window)) return;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    const connect = () => {
      es = new EventSource(`${PROXY_BASE}/stream`);
      es.onopen = () => onState(true);
      es.onerror = () => {
        onState(false);
        es?.close();
        if (!closed) retry = setTimeout(connect, 8000);
      };
      es.addEventListener("overview.updated", (e) => {
        try {
          // Core sends only a signal ({ts} / {reason}), not a full Overview: writing it into the
          // cache wiped cost_7d/… and crashed every page reading /overview once a minute.
          // Use the payload only when it really is a full Overview (mock), otherwise refetch.
          const data = JSON.parse((e as MessageEvent).data) as Partial<Overview> | null;
          if (data && Array.isArray(data.cost_7d) && Array.isArray(data.top_tasks)) mutate("/overview", data as Overview, { revalidate: false });
          else mutate("/overview");
        } catch {
          /* noop */
        }
        onState(true, Date.now());
      });
      es.addEventListener("box.updated", (e) => {
        try {
          const data = JSON.parse((e as MessageEvent).data) as { id: string };
          mutate((k) => typeof k === "string" && (k.startsWith("/boxes?") || k === "/boxes" || k === `/boxes/${data.id}`));
        } catch {
          /* noop */
        }
        onState(true, Date.now());
      });
      es.addEventListener("event.created", (e) => {
        try {
          const data = JSON.parse((e as MessageEvent).data) as { box_id: string | null };
          if (data.box_id) mutate(`/boxes/${data.box_id}/events`);
          mutate((k) => typeof k === "string" && k.startsWith("/admin/audit"));
        } catch {
          /* noop */
        }
        onState(true, Date.now());
      });
      // v2.1: số dư ví sau mỗi nhịp trừ tiền → chip số dư top bar + trang Thanh toán, không cần tải lại.
      es.addEventListener("billing.balance", (e) => {
        try {
          const d = JSON.parse((e as MessageEvent).data) as BillingBalanceEvent;
          mutate(
            "/billing",
            (cur: BillingView | undefined) => {
              if (!cur || (d.workspace_id && cur.workspace_id && d.workspace_id !== cur.workspace_id)) return cur;
              const low = d.balance_credits > 0 && d.balance_credits < cur.low_balance_threshold_credits;
              return { ...cur, balance_credits: d.balance_credits, balance_usd: d.balance_usd, low_balance: low, payment_required: d.balance_credits <= 0 };
            },
            { revalidate: false },
          );
          mutate((k) => typeof k === "string" && k.startsWith("/billing/transactions"));
        } catch {
          /* noop */
        }
        onState(true, Date.now());
      });
      for (const ev of ["billing.payment_required", "billing.restored", "billing.low_balance"]) {
        es.addEventListener(ev, () => {
          mutate("/billing");
          mutate("/approvals");
          onState(true, Date.now());
        });
      }
      es.addEventListener("approval.created", () => {
        mutate("/approvals");
        mutate("/overview");
        onState(true, Date.now());
      });
    };
    connect();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      es?.close();
    };
  }, [mutate, onState]);
  return null;
}

export function LiveProvider({ children }: { children: React.ReactNode }) {
  const [connected, setConnected] = React.useState(false);
  const [lastEventAt, setLast] = React.useState<number | null>(null);
  const { session } = useSession();
  const onState = React.useCallback((c: boolean, t?: number) => {
    setConnected(c);
    if (t) setLast(t);
  }, []);
  return (
    <SWRConfig
      value={{
        fetcher,
        // SSE sống → polling thưa; mất SSE → polling 10s
        refreshInterval: connected ? 60_000 : 10_000,
        revalidateOnFocus: true,
        dedupingInterval: 2000,
        shouldRetryOnError: (err: { status?: number }) => err?.status !== 401 && err?.status !== 404,
      }}
    >
      <Ctx.Provider value={{ connected, session, lastEventAt }}>
        {/* v2.0: đổi workspace → nối lại SSE để luồng sự kiện theo workspace mới */}
        <StreamBridge key={session?.me?.workspace?.id ?? "-"} onState={onState} />
        {children}
      </Ctx.Provider>
    </SWRConfig>
  );
}
