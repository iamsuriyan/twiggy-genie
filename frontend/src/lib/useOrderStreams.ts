"use client";

import { useEffect, useRef } from "react";
import type { OrderRecord } from "@/lib/types";

// Browsers allow about six connections per host over HTTP/1.1, so leave room for normal requests.
const MAX_STREAMS = 3;
const RETRY_MS = 8000;

/**
 * Follow live orders over SSE, calling `onUpdate` with each new snapshot.
 *
 * The server ends every stream after about 50s to fit serverless limits. EventSource reconnects by
 * itself, so `onerror` must not close it.
 */
export function useOrderStreams(orderIds: string[], onUpdate: (order: OrderRecord) => void): void {
  const key = orderIds.slice(0, MAX_STREAMS).join(",");
  const handler = useRef(onUpdate);

  useEffect(() => {
    handler.current = onUpdate;
  });

  useEffect(() => {
    if (!key) return;
    const sources = new Map<string, EventSource>();
    const timers = new Set<ReturnType<typeof setTimeout>>();

    function open(id: string) {
      const source = new EventSource(`/api/orders/${encodeURIComponent(id)}/stream`, { withCredentials: true });
      source.addEventListener("status", (ev) => {
        try {
          handler.current(JSON.parse((ev as MessageEvent).data) as OrderRecord);
        } catch {
          // Skip a malformed frame; the next one carries the full state again.
        }
      });
      source.addEventListener("done", () => source.close());
      // A dropped connection reconnects by itself, but an HTTP error closes the stream for good.
      source.addEventListener("error", () => {
        if (source.readyState !== EventSource.CLOSED) return;
        const timer = setTimeout(() => {
          timers.delete(timer);
          open(id);
        }, RETRY_MS);
        timers.add(timer);
      });
      sources.set(id, source);
    }

    key.split(",").forEach(open);
    return () => {
      timers.forEach(clearTimeout);
      sources.forEach((source) => source.close());
    };
  }, [key]);
}

export function isActiveOrder(order: OrderRecord): boolean {
  return order.status !== "DELIVERED" && order.status !== "CANCELLED";
}
