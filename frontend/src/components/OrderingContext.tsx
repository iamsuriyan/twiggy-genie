"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/AuthContext";
import { ApiError, apiFetch } from "@/lib/api";
import type { CartState, OrderRecord, PreviewOrderData } from "@/lib/types";
import { isActiveOrder, useOrderStreams } from "@/lib/useOrderStreams";

interface OrderingValue {
  cart: CartState | null;
  itemCount: number;
  /** Take a cart the server just returned. */
  setCart: (cart: CartState) => void;
  refreshCart: () => Promise<void>;
  setQuantity: (dishId: string, quantity: number) => Promise<void>;
  clearCart: () => Promise<void>;

  /** The cart sheet, for screens without a cart column. */
  cartOpen: boolean;
  setCartOpen: (open: boolean) => void;
  busy: boolean;
  error: string | null;
  clearError: () => void;

  /** The preview being confirmed inside the cart. */
  review: PreviewOrderData | null;
  startReview: () => Promise<void>;
  closeReview: () => void;
  /** Record a preview made in the chat, so older ones stop being offered. */
  notePreview: (confirmationId: string) => void;
  isOutdated: (confirmationId: string) => boolean;
  isPlaced: (confirmationId: string) => boolean;
  /** Place a previewed order. Throws `ApiError` when the server refuses. */
  confirm: (confirmationId: string, highValueConfirmed: boolean) => Promise<void>;

  orders: OrderRecord[] | null;
  ordersError: string | null;
  loadOrders: () => Promise<void>;
  noteOrder: (order: OrderRecord) => void;
  cancelOrder: (orderId: string) => Promise<void>;
  /** The order to keep in view: the newest one placed or still on its way since the page opened. */
  tracked: OrderRecord | null;
  stopTracking: () => void;
}

const OrderingContext = createContext<OrderingValue | null>(null);

function contents(cart: CartState | null): string {
  return cart ? JSON.stringify(cart.items.map((i) => [i.dish_id, i.quantity])) : "";
}

function messageOf(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export function OrderingProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id;

  const [cart, setCartState] = useState<CartState | null>(null);
  const cartRef = useRef<CartState | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<PreviewOrderData | null>(null);
  // null: nothing previewed since the page opened. "": the cart changed after the last preview.
  const [latestPreview, setLatestPreview] = useState<string | null>(null);
  const [orders, setOrders] = useState<OrderRecord[] | null>(null);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [placedIds, setPlacedIds] = useState<ReadonlySet<string>>(new Set());
  const [trackedId, setTrackedId] = useState<string | null>(null);

  const setCart = useCallback((next: CartState) => {
    if (cartRef.current && contents(cartRef.current) !== contents(next)) {
      setLatestPreview("");
      setReview(null);
    }
    cartRef.current = next;
    setCartState(next);
  }, []);

  const refreshCart = useCallback(async () => {
    try {
      setCart(await apiFetch<CartState>("/api/cart"));
    } catch {
      // Keep the last known cart; the next change brings a fresh one.
    }
  }, [setCart]);

  const noteOrder = useCallback((order: OrderRecord) => {
    setOrders((prev) => [order, ...(prev ?? []).filter((o) => o.order_id !== order.order_id)]);
    setPlacedIds((prev) => new Set(prev).add(order.confirmation_id));
    setTrackedId(order.order_id);
  }, []);

  const loadOrders = useCallback(async () => {
    try {
      const data = await apiFetch<{ orders: OrderRecord[] }>("/api/orders?limit=30");
      setOrders(data.orders);
      setOrdersError(null);
      // Previews in reopened chats that already became orders must not offer to order again.
      setPlacedIds((prev) => new Set([...prev, ...data.orders.map((o) => o.confirmation_id)]));
      setTrackedId((prev) => prev ?? data.orders.find(isActiveOrder)?.order_id ?? null);
    } catch (err) {
      setOrdersError(messageOf(err, "Could not load your orders."));
    }
  }, []);

  useEffect(() => {
    // Nothing may carry over from one account to the next.
    cartRef.current = null;
    setCartState(null);
    setCartOpen(false);
    setError(null);
    setReview(null);
    setLatestPreview(null);
    setOrders(null);
    setOrdersError(null);
    setPlacedIds(new Set());
    setTrackedId(null);
    if (userId) {
      refreshCart();
      loadOrders();
    }
  }, [userId, refreshCart, loadOrders]);

  const replaceOrder = useCallback((updated: OrderRecord) => {
    setOrders((prev) => prev?.map((o) => (o.order_id === updated.order_id ? updated : o)) ?? prev);
  }, []);
  useOrderStreams((orders ?? []).filter(isActiveOrder).map((o) => o.order_id), replaceOrder);

  const run = useCallback(async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(messageOf(err, fallback));
    } finally {
      setBusy(false);
    }
  }, []);

  const setQuantity = useCallback(
    (dishId: string, quantity: number) =>
      run(async () => {
        const path = `/api/cart/items/${dishId}`;
        setCart(
          await apiFetch<CartState>(
            path,
            quantity > 0 ? { method: "PATCH", body: JSON.stringify({ quantity }) } : { method: "DELETE" }
          )
        );
      }, "Could not update your cart."),
    [run, setCart]
  );

  const clearCart = useCallback(
    () =>
      run(async () => setCart(await apiFetch<CartState>("/api/cart", { method: "DELETE" })), "Could not empty your cart."),
    [run, setCart]
  );

  const startReview = useCallback(
    () =>
      run(async () => {
        const preview = await apiFetch<PreviewOrderData>("/api/orders/preview", { method: "POST", body: "{}" });
        setLatestPreview(preview.confirmation_id);
        setReview(preview);
      }, "Could not prepare your order."),
    [run]
  );

  const confirm = useCallback(
    async (confirmationId: string, highValueConfirmed: boolean) => {
      setBusy(true);
      try {
        noteOrder(
          await apiFetch<OrderRecord>("/api/orders", {
            method: "POST",
            body: JSON.stringify({ confirmation_id: confirmationId, high_value_confirmed: highValueConfirmed }),
          })
        );
      } catch (err) {
        // An earlier tap went through even though its response was lost.
        if (!(err instanceof ApiError && err.code === "CONFIRMATION_ALREADY_USED" && err.details?.order_id)) throw err;
        await loadOrders();
      } finally {
        setBusy(false);
      }
      setReview(null);
      await refreshCart();
    },
    [noteOrder, loadOrders, refreshCart]
  );

  const cancelOrder = useCallback(
    async (orderId: string) => {
      replaceOrder(await apiFetch<OrderRecord>(`/api/orders/${orderId}/cancel`, { method: "POST", body: "{}" }));
    },
    [replaceOrder]
  );

  const value = useMemo<OrderingValue>(
    () => ({
      cart,
      itemCount: cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0,
      setCart,
      refreshCart,
      setQuantity,
      clearCart,
      cartOpen,
      setCartOpen,
      busy,
      error,
      clearError: () => setError(null),
      review,
      startReview,
      closeReview: () => setReview(null),
      notePreview: setLatestPreview,
      isOutdated: (id) => latestPreview !== null && latestPreview !== id,
      isPlaced: (id) => placedIds.has(id),
      confirm,
      orders,
      ordersError,
      loadOrders,
      noteOrder,
      cancelOrder,
      tracked: orders?.find((o) => o.order_id === trackedId) ?? null,
      stopTracking: () => setTrackedId(null),
    }),
    [
      cart, setCart, refreshCart, setQuantity, clearCart, cartOpen, busy, error, review, startReview, latestPreview,
      placedIds, confirm, orders, ordersError, loadOrders, noteOrder, cancelOrder, trackedId,
    ]
  );

  return <OrderingContext.Provider value={value}>{children}</OrderingContext.Provider>;
}

export function useOrdering(): OrderingValue {
  const ctx = useContext(OrderingContext);
  if (!ctx) throw new Error("useOrdering must be used inside OrderingProvider");
  return ctx;
}
