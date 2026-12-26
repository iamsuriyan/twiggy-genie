"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { DishArt } from "@/components/DishArt";
import { OrderCard, StatusBadge } from "@/components/OrderCard";
import { useOrdering } from "@/components/OrderingContext";
import { Alert, Bill, EmptyState, PageHeader, Spinner, buttonClass, rupees } from "@/components/ui";
import type { OrderRecord } from "@/lib/types";
import { isActiveOrder } from "@/lib/useOrderStreams";

const WHEN = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export default function OrdersPage() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const { orders, ordersError, loadOrders } = useOrdering();

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);

  // Orders can also come from another assistant, so look again on every visit.
  useEffect(() => {
    if (user) loadOrders();
  }, [user, loadOrders]);

  if (!user) return <Spinner />;

  const active = (orders ?? []).filter(isActiveOrder);
  const past = (orders ?? []).filter((order) => !isActiveOrder(order));

  return (
    <AppShell>
      <div className="space-y-8">
        <PageHeader
          title="Orders"
          description="You can cancel until the restaurant starts cooking."
        />

        {ordersError && (
          <Alert tone="error">
            {ordersError}{" "}
            <button type="button" onClick={loadOrders} className="font-semibold underline underline-offset-2">
              Try again
            </button>
          </Alert>
        )}

        {orders === null ? (
          !ordersError && <Spinner label="Loading orders" />
        ) : orders.length === 0 ? (
          <EmptyState
            title="No orders yet"
            action={
              <Link href="/" className={buttonClass()}>
                Ask Genie for something
              </Link>
            }
          >
            Orders you place here, or through another AI assistant, show up on this page.
          </EmptyState>
        ) : (
          <>
            {active.length > 0 && (
              <section aria-label="Orders on their way" className="space-y-4">
                {active.map((order) => (
                  <OrderCard key={order.order_id} order={order} />
                ))}
              </section>
            )}
            {past.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-lg">Past orders</h2>
                <ul className="divide-y divide-line overflow-hidden rounded-lg bg-surface">
                  {past.map((order) => (
                    <PastOrder key={order.order_id} order={order} />
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

function PastOrder({ order }: { order: OrderRecord }) {
  return (
    <li>
      <details className="group">
        <summary className="grid list-none grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-4 gap-y-0.5 px-4 py-3 hover:bg-canvas sm:grid-cols-[auto_minmax(0,1fr)_160px_110px_90px_auto] sm:px-5 [&::-webkit-details-marker]:hidden">
          <DishArt name={order.items[0]?.name ?? ""} className="size-12" />
          <span className="min-w-0">
            <span className="block truncate text-base font-semibold">{order.restaurant.name}</span>
            <span className="block truncate text-xs text-muted">
              {order.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}
            </span>
          </span>
          <span className="hidden text-sm text-muted sm:block">{WHEN.format(new Date(order.placed_at))}</span>
          <span className="hidden sm:block">
            <StatusBadge status={order.status} />
          </span>
          <span className="text-right text-sm font-semibold">{rupees(order.total)}</span>
          <ChevronRight className="size-4 text-subtle transition-transform group-open:rotate-90" aria-hidden />
        </summary>
        <div className="grid gap-6 border-t border-line bg-canvas px-4 py-4 sm:grid-cols-2 sm:px-5">
          <div className="space-y-3 text-sm">
            <ul className="space-y-1">
              {order.items.map((item) => (
                <li key={item.dish_id} className="flex justify-between gap-4">
                  <span>
                    {item.quantity} × {item.name}
                  </span>
                  <span>{rupees(item.line_total)}</span>
                </li>
              ))}
            </ul>
            <p className="text-muted">
              {order.status === "CANCELLED" ? "Address" : "Delivered to"}: {order.delivery_address}
            </p>
            <p className="flex flex-wrap items-center gap-2 text-xs text-subtle">
              <StatusBadge status={order.status} />
              <span className="font-mono">{order.order_id}</span>
              <span className="sm:hidden">{WHEN.format(new Date(order.placed_at))}</span>
            </p>
          </div>
          <Bill pricing={order} totalLabel="Total" />
        </div>
      </details>
    </li>
  );
}
