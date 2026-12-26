"use client";

import React, { useEffect, useState } from "react";
import { Bike, Check, ChefHat, PackageCheck, ReceiptText, X } from "lucide-react";
import { DishArt } from "@/components/DishArt";
import { useOrdering } from "@/components/OrderingContext";
import { Alert, Badge, Button, cx, rupees } from "@/components/ui";
import { ApiError } from "@/lib/api";
import type { OrderRecord } from "@/lib/types";

export const STATUS: Record<OrderRecord["status"], { label: string; detail: string; icon: typeof Check }> = {
  PLACED: { label: "Placed", detail: "Waiting for the restaurant to accept.", icon: ReceiptText },
  ACCEPTED: { label: "Accepted", detail: "The restaurant has your order.", icon: Check },
  PREPARING: { label: "Preparing", detail: "Your food is being cooked.", icon: ChefHat },
  OUT_FOR_DELIVERY: { label: "On the way", detail: "Your food has left the restaurant.", icon: Bike },
  DELIVERED: { label: "Delivered", detail: "Enjoy your meal.", icon: PackageCheck },
  CANCELLED: { label: "Cancelled", detail: "This order was cancelled.", icon: X },
};

export function StatusBadge({ status }: { status: OrderRecord["status"] }) {
  const tone = status === "DELIVERED" ? "veg" : status === "CANCELLED" ? "nonveg" : "brand";
  return <Badge tone={tone}>{STATUS[status].label}</Badge>;
}

function Progress({ order }: { order: OrderRecord }) {
  return (
    <ol className="flex">
      {order.timeline.map((step, i) => {
        const status = STATUS[step.stage as OrderRecord["status"]];
        const Icon = status?.icon ?? Check;
        const next = order.timeline[i + 1];
        const running = step.active && step.stage !== "DELIVERED" && step.stage !== "CANCELLED";
        return (
          <li key={step.stage} className="relative flex flex-1 flex-col items-center gap-1.5" aria-current={step.active ? "step" : undefined}>
            {next && (
              <span className={cx("absolute top-[15px] left-1/2 h-0.5 w-full", next.completed ? "bg-brand" : "bg-line")} aria-hidden />
            )}
            <span
              className={cx(
                "relative z-10 flex size-8 items-center justify-center rounded-full",
                step.completed ? (step.stage === "CANCELLED" ? "bg-nonveg text-white" : "bg-brand text-white") : "bg-sunk text-subtle",
                running && "ring-4 ring-haldi"
              )}
            >
              <Icon className="size-4" aria-hidden />
            </span>
            <span className={cx("text-center text-xs", step.completed ? "font-medium text-ink" : "text-subtle")}>
              {status?.label ?? step.stage}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** An order in progress, with its live status and the way to cancel it. */
export function OrderCard({ order, onDismiss }: { order: OrderRecord; onDismiss?: () => void }) {
  const { cancelOrder } = useOrdering();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The kitchen may start while the question is open.
  useEffect(() => {
    if (!order.can_cancel) setAsking(false);
  }, [order.can_cancel]);

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      await cancelOrder(order.order_id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not cancel the order.");
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }

  return (
    <article className="space-y-5 rounded-lg bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-4">
          <DishArt name={order.items[0]?.name ?? ""} className="size-16" />
          <div className="min-w-0">
          <h3 className="text-xl">{STATUS[order.status].label}</h3>
          <p className="text-sm text-muted" aria-live="polite">
            {STATUS[order.status].detail}
          </p>
          </div>
        </div>
        {asking ? (
          <div className="flex items-center gap-2">
            <Button variant="quiet" size="sm" onClick={() => setAsking(false)}>
              Keep it
            </Button>
            <Button variant="danger" size="sm" busy={busy} onClick={cancel}>
              Yes, cancel
            </Button>
          </div>
        ) : order.can_cancel ? (
          <Button variant="secondary" size="sm" onClick={() => setAsking(true)}>
            Cancel order
          </Button>
        ) : (
          onDismiss && (
            <Button variant="quiet" size="sm" onClick={onDismiss}>
              Hide
            </Button>
          )
        )}
      </div>

      {error && <Alert tone="error">{error}</Alert>}
      <Progress order={order} />

      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t border-line pt-4 text-sm">
        <p className="min-w-0">
          <span className="font-medium">{order.restaurant.name}</span>
          <span className="text-muted"> · {order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</span>
        </p>
        <p className="text-muted">
          {rupees(order.total)} · {order.eta_minutes} min estimate · <span className="font-mono text-xs">{order.order_id}</span>
        </p>
      </div>
    </article>
  );
}
