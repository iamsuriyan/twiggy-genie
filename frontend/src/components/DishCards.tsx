"use client";

import React, { useState } from "react";
import { Check, Plus } from "lucide-react";
import { DishArt } from "@/components/DishArt";
import { Rating, VegMark } from "@/components/DishInfo";
import { useOrdering } from "@/components/OrderingContext";
import { Alert, Button, rupees } from "@/components/ui";
import { ApiError, apiFetch } from "@/lib/api";
import type { CartState, SuggestedDish } from "@/lib/types";

/** The dishes a reply suggested, to add with one tap. */
export function DishCards({ dishes }: { dishes: SuggestedDish[] }) {
  const { cart, setCart } = useOrdering();
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<{ dish: SuggestedDish; from: string } | null>(null);

  async function add(dish: SuggestedDish, replaceCart = false) {
    setAdding(dish.id);
    setError(null);
    setReplacing(null);
    try {
      setCart(
        await apiFetch<CartState>("/api/cart/items", {
          method: "POST",
          body: JSON.stringify({ dish_id: dish.id, quantity: 1, replace_cart: replaceCart }),
        })
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === "DIFFERENT_RESTAURANT") {
        setReplacing({ dish, from: String(err.details?.current_restaurant_name ?? "another restaurant") });
      } else {
        setError(err instanceof ApiError ? err.message : "Could not add that dish.");
      }
    } finally {
      setAdding(null);
    }
  }

  return (
    <div className="space-y-3">
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {dishes.map((dish) => {
          const inCart = cart?.items.find((item) => item.dish_id === dish.id)?.quantity ?? 0;
          return (
            <li key={dish.id} className="flex flex-col overflow-hidden rounded-lg bg-surface">
              <div className="flex justify-center bg-haldi py-3">
                <DishArt name={dish.name} className="size-24" />
              </div>
              <div className="flex flex-1 flex-col gap-1 p-3">
                <p className="text-sm leading-snug font-semibold">
                  <VegMark type={dish.veg_type} className="mr-1.5 relative -top-px align-middle" />
                  {dish.name}
                </p>
                <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                  {dish.restaurant_name} <Rating value={dish.rating} />
                </p>
                <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                  <span className="font-semibold">{rupees(dish.price)}</span>
                  <Button size="sm" busy={adding === dish.id} disabled={adding !== null} onClick={() => add(dish)} aria-label={`Add ${dish.name}`}>
                    {adding !== dish.id && (inCart > 0 ? <Check className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />)}
                    {inCart > 0 ? inCart : "Add"}
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {error && <Alert tone="error">{error}</Alert>}
      {replacing && (
        <Alert tone="caution">
          <p>Your cart has dishes from {replacing.from}. One order can only come from one restaurant.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => add(replacing.dish, true)}>
              Replace cart
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setReplacing(null)}>
              Keep my cart
            </Button>
          </div>
        </Alert>
      )}
    </div>
  );
}
