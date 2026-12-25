"use client";

import React, { useEffect, useState } from "react";
import { Check, ChefHat, Bike, PackageCheck, ReceiptText, XCircle } from "lucide-react";
import type { OrderRecord } from "@/lib/types";

const STAGE_META: Record<string, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  PLACED: { label: "Placed", icon: ReceiptText },
  ACCEPTED: { label: "Accepted", icon: Check },
  PREPARING: { label: "Preparing", icon: ChefHat },
  OUT_FOR_DELIVERY: { label: "On the way", icon: Bike },
  DELIVERED: { label: "Delivered", icon: PackageCheck },
  CANCELLED: { label: "Cancelled", icon: XCircle },
};

export function OrderTimeline({
  order,
  onCancel,
  cancelling = false,
  compact = false,
}: {
  order: OrderRecord;
  onCancel?: (orderId: string) => void;
  cancelling?: boolean;
  compact?: boolean;
}) {
  const isCancelled = order.status === "CANCELLED";
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  // Cancelling cannot be undone, so it takes two taps. Step back if the second never comes.
  useEffect(() => {
    if (!confirmingCancel) return;
    const timer = setTimeout(() => setConfirmingCancel(false), 5000);
    return () => clearTimeout(timer);
  }, [confirmingCancel]);

  return (
    <div className="card-surface rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-display text-[17px] font-semibold leading-tight">
              {order.restaurant.name}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 font-mono-tech text-[10px] font-semibold uppercase ${
                isCancelled
                  ? "bg-[var(--nonveg-soft)] text-[var(--nonveg)]"
                  : order.status === "DELIVERED"
                    ? "bg-[var(--veg-soft)] text-[var(--veg)]"
                    : "bg-[var(--accent-soft)] text-[var(--accent)]"
              }`}
            >
              {order.status.replaceAll("_", " ")}
            </span>
          </div>
          <p className="font-mono-tech text-[11px] text-[var(--ink-subtle)] mt-0.5">
            {order.order_id} · ₹{order.total} · ETA {order.eta_minutes} min
          </p>
        </div>

        {onCancel && order.can_cancel && (
          <button
            type="button"
            disabled={cancelling}
            onClick={() => {
              if (confirmingCancel) onCancel(order.order_id);
              setConfirmingCancel(!confirmingCancel);
            }}
            className="rounded-lg border border-[var(--nonveg)]/30 bg-[var(--nonveg-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--nonveg)] hover:bg-[var(--nonveg)] hover:text-white disabled:opacity-50 transition-colors cursor-pointer"
          >
            {cancelling ? "Cancelling…" : confirmingCancel ? "Tap again to cancel" : "Cancel order"}
          </button>
        )}
      </div>

      {/* Stage progress bar */}
      <div className="flex items-center justify-between gap-1 overflow-x-auto pb-1">
        {order.timeline.map((step, i) => {
          const meta = STAGE_META[step.stage] || { label: step.stage, icon: Check };
          const Icon = meta.icon;
          const activeColor = isCancelled && step.stage === "CANCELLED" ? "var(--nonveg)" : "var(--accent)";
          return (
            <React.Fragment key={step.stage}>
              <div className="flex flex-col items-center gap-1 min-w-[60px]">
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-full border transition-all ${
                    step.completed
                      ? "text-white border-transparent"
                      : "bg-[var(--bg)] text-[var(--ink-subtle)] border-[var(--line)]"
                  } ${step.active && !isCancelled && step.stage !== "DELIVERED" ? "ring-4 ring-[#d94b28]/15" : ""}`}
                  style={step.completed ? { backgroundColor: step.stage === "DELIVERED" ? "var(--veg)" : activeColor } : undefined}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <span
                  className={`text-[10.5px] font-medium whitespace-nowrap ${
                    step.completed ? "text-[var(--ink)]" : "text-[var(--ink-subtle)]"
                  }`}
                >
                  {meta.label}
                </span>
              </div>
              {i < order.timeline.length - 1 && (
                <div
                  className="h-[2px] flex-1 min-w-[16px] -mt-4 rounded-full transition-colors"
                  style={{
                    backgroundColor: order.timeline[i + 1].completed
                      ? isCancelled
                        ? "var(--nonveg)"
                        : "var(--accent)"
                      : "var(--line)",
                  }}
                />
              )}
            </React.Fragment>
          );
        })}
      </div>

      {!compact && (
        <div className="border-t border-[var(--line)] pt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[var(--ink-muted)]">
          {order.items.map((it) => (
            <span key={it.dish_id}>
              {it.quantity}× {it.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
