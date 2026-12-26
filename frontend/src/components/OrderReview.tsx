"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2, Clock, MapPin } from "lucide-react";
import { DishArt } from "@/components/DishArt";
import { VegMark } from "@/components/DishInfo";
import { useOrdering } from "@/components/OrderingContext";
import { Alert, Bill, Button, orderWarnings, rupees } from "@/components/ui";
import { ApiError, serverNow } from "@/lib/api";
import type { PreviewOrderData } from "@/lib/types";

/** A previewed order and the only button that places it. Used in the chat and in the cart. */
export function OrderReview({ preview, onReviewCart }: { preview: PreviewOrderData; onReviewCart: () => void }) {
  const { busy, confirm, isOutdated, isPlaced } = useOrdering();
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(() => Date.parse(preview.expires_at) <= serverNow());

  const id = preview.confirmation_id;
  const placed = isPlaced(id);
  const outdated = isOutdated(id);
  const isLarge = preview.requires_high_value_confirm;
  const warnings = orderWarnings(preview.budget_check, preview.pricing.total, preview.notices);

  useEffect(() => {
    const left = Date.parse(preview.expires_at) - serverNow();
    setExpired(left <= 0);
    if (left <= 0) return;
    const timer = setTimeout(() => setExpired(true), left);
    return () => clearTimeout(timer);
  }, [preview.expires_at]);

  async function place() {
    setError(null);
    try {
      await confirm(id, agreed);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not place the order. Please try again.");
    }
  }

  return (
    <section aria-label="Order preview" className="overflow-hidden rounded-lg border-2 border-haldi bg-surface">
      <div className="flex items-start justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <h3 className="text-base">{preview.restaurant.name}</h3>
          <p className="text-xs text-subtle">
            {preview.restaurant.cuisine}, {preview.restaurant.city}
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-sm font-medium">
          <Clock className="size-4 text-subtle" aria-hidden />
          {preview.eta.eta_minutes} min
        </span>
      </div>

      <ul className="space-y-2 px-4 py-3 text-sm">
        {preview.items.map((item) => (
          <li key={item.dish_id} className="flex items-center gap-2.5">
            <DishArt name={item.name} className="size-10" />
            <span className="min-w-0 flex-1">
              <VegMark type={item.veg_type} className="mr-1.5 relative -top-px align-middle" />
              {item.quantity} × {item.name}
            </span>
            <span className="shrink-0">{rupees(item.line_total)}</span>
          </li>
        ))}
      </ul>

      <div className="border-t border-line px-4 py-3">
        <Bill pricing={preview.pricing} />
      </div>

      <p className="flex items-start gap-2 border-t border-line px-4 py-3 text-sm text-muted">
        <MapPin className="mt-0.5 size-4 shrink-0 text-subtle" aria-hidden />
        <span className="min-w-0 break-words">Deliver to {preview.delivery_address}</span>
      </p>

      <div className="space-y-3 border-t border-line bg-canvas px-4 py-4">
        {placed ? (
          <p className="flex items-center gap-2 text-sm font-semibold text-veg">
            <CheckCircle2 className="size-4" aria-hidden /> Order placed
          </p>
        ) : outdated || expired ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted">{outdated ? "Your cart changed after this." : "This preview has expired."}</p>
            <Button variant="secondary" size="sm" busy={busy} onClick={onReviewCart}>
              Review current cart
            </Button>
          </div>
        ) : (
          <>
            {warnings.map((warning) => (
              <Alert key={warning} tone="caution">
                {warning}
              </Alert>
            ))}
            {isLarge && (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={(e) => setAgreed(e.target.checked)}
                  className="mt-0.5 size-4 accent-brand"
                />
                Yes, I want to spend {rupees(preview.pricing.total)}. Orders above {rupees(2000)} need this second check.
              </label>
            )}
            {error && <Alert tone="error">{error}</Alert>}
            <Button size="lg" className="w-full" busy={busy} disabled={isLarge && !agreed} onClick={place}>
              Place order · {rupees(preview.pricing.total)}
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
