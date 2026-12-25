"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { OrderTimeline } from "@/components/OrderTimeline";
import { ApiError, apiFetch } from "@/lib/api";
import type { OrderRecord } from "@/lib/types";

export default function OrdersPage() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [fetching, setFetching] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ orders: OrderRecord[] }>("/api/orders?limit=30");
      setOrders(data.orders);
    } finally {
      setFetching(false);
    }
  }, []);

  useEffect(() => {
    if (!loading && !user) router.push("/login");
    if (user) load();
  }, [loading, user, router, load]);

  // Poll/refresh active orders gently alongside SSE so simulator transitions update live.
  useEffect(() => {
    const active = orders.find((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED");
    if (!active) return;

    const es = new EventSource(`/api/orders/${active.order_id}/stream`, {
      withCredentials: true,
    });
    es.addEventListener("status", (ev) => {
      try {
        const snap = JSON.parse((ev as MessageEvent).data) as OrderRecord;
        setOrders((prev) => prev.map((o) => (o.order_id === snap.order_id ? snap : o)));
      } catch {
        // ignore
      }
    });
    es.addEventListener("done", () => {
      es.close();
      load();
    });
    es.onerror = () => es.close();
    return () => es.close();
  }, [orders, load]);

  async function cancelOrder(orderId: string) {
    setBusyId(orderId);
    setError(null);
    try {
      const updated = await apiFetch<OrderRecord>(`/api/orders/${orderId}/cancel`, {
        method: "POST",
        body: "{}",
      });
      setOrders((prev) => prev.map((o) => (o.order_id === updated.order_id ? updated : o)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not cancel order.");
    } finally {
      setBusyId(null);
    }
  }

  if (loading || !user) return null;

  return (
    <AppShell>
      <div className="mx-auto max-w-[820px] space-y-6">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="font-mono-tech text-[10px] uppercase tracking-[0.16em] text-[var(--accent)]">
              Live SSE Lifecycle
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-medium tracking-tight">Your Orders</h1>
          </div>
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--ink-muted)] hover:border-[var(--line-strong)] cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-[var(--nonveg)]/30 bg-[var(--nonveg-soft)] px-4 py-2.5 text-[13px] text-[var(--nonveg)]">
            {error}
          </div>
        )}

        {fetching ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
          </div>
        ) : orders.length === 0 ? (
          <div className="card-surface rounded-2xl p-10 text-center space-y-2">
            <p className="font-display text-xl">No orders yet</p>
            <p className="text-[13.5px] text-[var(--ink-muted)]">
              Start a chat with Genie or pick a dish from Explore to place your first order.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {orders.map((order) => (
              <OrderTimeline
                key={order.order_id}
                order={order}
                onCancel={cancelOrder}
                cancelling={busyId === order.order_id}
              />
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
