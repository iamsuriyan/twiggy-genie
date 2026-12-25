"use client";

import React from "react";
import { Minus, Plus, ShoppingBag, Trash2, Clock, AlertTriangle } from "lucide-react";
import { FssaiDot } from "./DietaryBadge";
import type { CartState } from "@/lib/types";

export function LiveCartDrawer({
  cart,
  onUpdateQty,
  onRemove,
  onClear,
  onPreview,
  busy = false,
}: {
  cart: CartState | null;
  onUpdateQty: (dishId: string, qty: number) => void;
  onRemove: (dishId: string) => void;
  onClear: () => void;
  onPreview: () => void;
  busy?: boolean;
}) {
  const empty = !cart || cart.empty || cart.items.length === 0;
  const warnings = cart ? [...cart.budget_check.warnings, ...(cart.notices ?? [])] : [];
  const freeGap = cart ? Math.max(0, cart.pricing.free_delivery_threshold - cart.pricing.subtotal) : 499;
  const progressPct = cart
    ? Math.min(100, Math.round((cart.pricing.subtotal / cart.pricing.free_delivery_threshold) * 100))
    : 0;

  return (
    <div className="flex h-full flex-col bg-[var(--surface)] border-l border-[var(--line)]">
      <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-4">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-[var(--accent)]" />
          <h3 className="font-display text-[17px] font-semibold">Live Cart</h3>
        </div>
        {!empty && (
          <button
            type="button"
            disabled={busy}
            onClick={onClear}
            className="text-[11px] font-medium text-[var(--ink-subtle)] hover:text-[var(--nonveg)] transition-colors cursor-pointer"
          >
            Clear
          </button>
        )}
      </div>

      {empty ? (
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center space-y-2">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--surface-warm)] text-[var(--ink-subtle)]">
            <ShoppingBag className="h-5 w-5" />
          </div>
          <p className="font-display text-[16px] text-[var(--ink)]">Your plate is empty</p>
          <p className="text-[12.5px] text-[var(--ink-subtle)] max-w-[220px]">
            Ask Genie for something spicy, Jain, under ₹300, or browse restaurants to add dishes.
          </p>
        </div>
      ) : (
        <>
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {/* Restaurant header */}
            {cart.restaurant && (
              <div className="rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-display text-[15px] font-semibold truncate">
                      {cart.restaurant.name}
                    </p>
                    <p className="text-[11px] text-[var(--ink-subtle)]">
                      {cart.restaurant.cuisine} · {cart.restaurant.city}
                    </p>
                  </div>
                  {cart.eta && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface)] border border-[var(--line)] px-2 py-0.5 font-mono-tech text-[10px] text-[var(--ink-muted)] shrink-0">
                      <Clock className="h-3 w-3 text-[var(--accent)]" />
                      {cart.eta.eta_minutes}m
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Free delivery meter */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] text-[var(--ink-muted)]">
                <span>
                  {freeGap === 0 ? "Free delivery unlocked" : `Add ₹${freeGap} for free delivery`}
                </span>
                <span className="font-mono-tech">{progressPct}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--surface-warm)] overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${progressPct}%`,
                    backgroundColor: freeGap === 0 ? "var(--veg)" : "var(--accent)",
                  }}
                />
              </div>
            </div>

            {/* Line items */}
            <div className="space-y-3">
              {cart.items.map((item) => (
                <div
                  key={item.dish_id}
                  className="flex items-start justify-between gap-3 border-b border-[var(--line)] pb-3 last:border-0"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <div className="mt-1">
                      <FssaiDot type={item.veg_type} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium leading-snug">{item.name}</p>
                      <p className="font-mono-tech text-[11px] text-[var(--ink-subtle)]">
                        ₹{item.unit_price} each
                      </p>
                      {item.is_safe_for_user === false && (
                        <p className="flex items-start gap-1 text-[11px] text-[var(--nonveg)] pt-0.5">
                          <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />
                          <span>{item.blocked_reason} Remove it to check out.</span>
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <div className="inline-flex items-center rounded-lg border border-[var(--line)] bg-[var(--bg)]">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          item.quantity <= 1
                            ? onRemove(item.dish_id)
                            : onUpdateQty(item.dish_id, item.quantity - 1)
                        }
                        className="p-1.5 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                        aria-label="Decrease quantity"
                      >
                        {item.quantity <= 1 ? (
                          <Trash2 className="h-3 w-3 text-[var(--nonveg)]" />
                        ) : (
                          <Minus className="h-3 w-3" />
                        )}
                      </button>
                      <span className="px-2 font-mono-tech text-[12px] font-semibold">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={busy || item.quantity >= 50}
                        onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)}
                        className="p-1.5 text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                        aria-label="Increase quantity"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                    <span className="font-mono-tech text-[11.5px] font-medium">
                      ₹{item.line_total}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Budget, delivery-range and allergen-data warnings */}
            {warnings.length > 0 && (
              <div className="rounded-xl border border-[#b47412]/30 bg-[#fef6e7] p-3 space-y-1">
                {warnings.map((w, i) => (
                  <p key={i} className="flex items-start gap-1.5 text-[11px] text-[#7c4d07]">
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          {/* Sticky bill & action */}
          <div className="border-t border-[var(--line)] bg-[#fdfaf5] p-5 space-y-3">
            <div className="space-y-1 text-[12px]">
              <div className="flex justify-between text-[var(--ink-muted)]">
                <span>Subtotal</span>
                <span className="font-mono-tech">₹{cart.pricing.subtotal}</span>
              </div>
              <div className="flex justify-between text-[var(--ink-muted)]">
                <span>Delivery</span>
                <span className="font-mono-tech">
                  {cart.pricing.delivery_fee === 0 ? "FREE" : `₹${cart.pricing.delivery_fee}`}
                </span>
              </div>
              <div className="flex justify-between text-[var(--ink-muted)]">
                <span>GST (5%)</span>
                <span className="font-mono-tech">₹{cart.pricing.tax}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-[var(--line)] text-[14px] font-semibold">
                <span>Total</span>
                <span className="font-mono-tech">₹{cart.pricing.total}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={onPreview}
              className="w-full rounded-xl bg-[var(--ink)] py-2.5 text-[13px] font-semibold text-[#faf7f2] hover:bg-[var(--accent)] disabled:opacity-50 transition-colors cursor-pointer"
            >
              Preview order to confirm
            </button>
          </div>
        </>
      )}
    </div>
  );
}
