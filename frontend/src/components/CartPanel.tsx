"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, Clock, Minus, Plus, Trash2 } from "lucide-react";
import { DishArt } from "@/components/DishArt";
import { VegMark } from "@/components/DishInfo";
import { GenieFace } from "@/components/GenieFace";
import { useOrdering } from "@/components/OrderingContext";
import { OrderReview } from "@/components/OrderReview";
import { Alert, Bill, Button, buttonClass, orderWarnings, rupees } from "@/components/ui";
import { isActiveOrder } from "@/lib/useOrderStreams";

const MAX_QUANTITY = 50;

/** Cart, then review, then place: the whole checkout, on whichever page it is opened. */
export function CartPanel({ onNavigate }: { onNavigate?: () => void }) {
  const { cart, busy, error, clearError, setQuantity, clearCart, review, startReview, closeReview, tracked } =
    useOrdering();

  if (review) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
        <button type="button" onClick={closeReview} className="inline-flex items-center gap-1.5 self-start text-sm font-medium text-brand hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> Edit cart
        </button>
        {error && <Alert tone="error">{error}</Alert>}
        <OrderReview preview={review} onReviewCart={startReview} />
      </div>
    );
  }

  if (!cart || cart.items.length === 0) {
    const running = tracked && isActiveOrder(tracked) ? tracked : null;
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
        <GenieFace mood={running ? "cooking" : "happy"} className="size-28" />
        <p className="text-lg font-semibold">{running ? "Your order is in" : "Your cart is empty"}</p>
        <p className="max-w-[240px] text-sm text-muted">
          {running
            ? `${running.restaurant.name} has your order for ${rupees(running.total)}.`
            : "Ask Genie for something, or add dishes from a restaurant's menu."}
        </p>
        <Link href={running ? "/orders" : "/restaurants"} onClick={onNavigate} className={buttonClass("secondary", "md", "mt-2")}>
          {running ? "Track order" : "Browse restaurants"}
        </Link>
      </div>
    );
  }

  const { pricing } = cart;
  const warnings = orderWarnings(cart.budget_check, pricing.total, cart.notices);
  const blocked = cart.items.some((item) => item.is_safe_for_user === false);
  const toFreeDelivery = pricing.free_delivery_threshold - pricing.subtotal;

  return (
    <>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-semibold">{cart.restaurant?.name}</p>
            {cart.eta && (
              <p className="flex items-center gap-1 text-xs text-muted">
                <Clock className="size-3.5" aria-hidden /> {cart.eta.eta_minutes} min to you
              </p>
            )}
          </div>
          <button type="button" disabled={busy} onClick={clearCart} className="text-xs font-medium text-muted underline-offset-2 hover:text-nonveg hover:underline">
            Remove all
          </button>
        </div>

        {error && (
          <Alert tone="error" onDismiss={clearError}>
            {error}
          </Alert>
        )}

        <ul className="divide-y divide-line border-y border-line">
          {cart.items.map((item) => (
            <li key={item.dish_id} className="space-y-1.5 py-3">
              <div className="flex items-center gap-2.5">
                <DishArt name={item.name} className="size-12" />
                <span className="min-w-0 flex-1 text-sm font-medium">
                  <VegMark type={item.veg_type} className="mr-1.5 relative -top-px align-middle" />
                  {item.name}
                </span>
                <span className="text-sm font-medium">{rupees(item.line_total)}</span>
              </div>
              <div className="flex items-center justify-between pl-[58px]">
                <span className="text-xs text-subtle">{rupees(item.unit_price)} each</span>
                <div className="flex items-center rounded-full bg-brand-soft">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setQuantity(item.dish_id, item.quantity - 1)}
                    aria-label={item.quantity > 1 ? `One less ${item.name}` : `Remove ${item.name}`}
                    className="flex size-8 items-center justify-center text-muted hover:text-ink disabled:opacity-40"
                  >
                    {item.quantity > 1 ? <Minus className="size-4" aria-hidden /> : <Trash2 className="size-4" aria-hidden />}
                  </button>
                  <span className="min-w-6 text-center text-sm font-semibold" aria-label={`Quantity ${item.quantity}`}>
                    {item.quantity}
                  </span>
                  <button
                    type="button"
                    disabled={busy || item.quantity >= MAX_QUANTITY}
                    onClick={() => setQuantity(item.dish_id, item.quantity + 1)}
                    aria-label={`One more ${item.name}`}
                    className="flex size-8 items-center justify-center text-muted hover:text-ink disabled:opacity-40"
                  >
                    <Plus className="size-4" aria-hidden />
                  </button>
                </div>
              </div>
              {item.is_safe_for_user === false && (
                <p className="flex items-start gap-1.5 pl-[58px] text-xs text-nonveg">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  {item.blocked_reason} Remove it to check out.
                </p>
              )}
            </li>
          ))}
        </ul>

        {warnings.map((warning) => (
          <Alert key={warning} tone="caution">
            {warning}
          </Alert>
        ))}
      </div>

      <div className="space-y-3 border-t border-line bg-canvas p-5">
        <Bill pricing={pricing} />
        {toFreeDelivery > 0 && (
          <p className="text-xs text-muted">Add {rupees(toFreeDelivery)} more for free delivery.</p>
        )}
        <Button size="lg" className="w-full" busy={busy} disabled={blocked} onClick={startReview}>
          Review order
        </Button>
      </div>
    </>
  );
}
