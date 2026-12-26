"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Check, Copy, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { DishRow, VegMark, allergenName, type MenuDish } from "@/components/DishInfo";
import { useOrdering } from "@/components/OrderingContext";
import { AllergenField, DietField } from "@/components/ProfileFields";
import { Alert, Badge, Bill, Button, Chip, EmptyState, Field, PageHeader, Spinner, inputClass, rupees } from "@/components/ui";
import { ApiError, apiFetch, dietLabel } from "@/lib/api";
import type { PricingBreakdown } from "@/lib/types";

interface GroupPayload {
  code: string;
  status: string;
  is_host: boolean;
  host_name: string;
  order_id?: string | null;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
    rating: number;
  };
  menu: MenuDish[];
  items: {
    id: string;
    member_name: string;
    member_diet: string;
    member_allergens: string[] | null;
    can_remove: boolean;
    dish_id: string;
    dish_name: string;
    veg_type: "veg" | "egg" | "nonveg";
    unit_price: number;
    quantity: number;
    line_total: number;
  }[];
  member_totals: { member_name: string; total: number }[];
  pricing: PricingBreakdown;
  eta: { eta_minutes: number };
}

interface GroupPreview {
  confirmation_id: string;
  pricing: PricingBreakdown;
  eta: { eta_minutes: number };
  delivery_address: string;
  requires_high_value_confirm: boolean;
  notices?: string[];
}

const STATUS_WORDS: Record<string, string> = { OPEN: "Open", PLACED: "Ordered", ORDERED: "Ordered", CLOSED: "Closed" };

// Friends join without an account. The server hands back a token for each dish they add, and
// keeping it here is what lets them (and nobody else) remove that dish later.
function readItemTokens(code: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(`twiggy_group_${code}`) || "{}");
  } catch {
    return {};
  }
}

export default function GroupOrderPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const code = (params.code || "").toUpperCase();

  const [group, setGroup] = useState<GroupPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [itemTokens, setItemTokens] = useState<Record<string, string>>({});
  const prefilled = useRef(false);
  const [copied, setCopied] = useState(false);

  const [memberName, setMemberName] = useState("");
  const [memberDiet, setMemberDiet] = useState("veg");
  const [memberAllergens, setMemberAllergens] = useState<string[]>([]);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  const { loadOrders } = useOrdering();
  const [onlyMine, setOnlyMine] = useState(true);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<GroupPreview | null>(null);
  const [hvAck, setHvAck] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Once only: refilling whenever the name is empty would undo what the visitor is typing.
    if (user && !prefilled.current) {
      prefilled.current = true;
      setMemberName(user.name);
      setMemberDiet(user.diet);
      setMemberAllergens(user.allergens || []);
    }
  }, [user]);

  useEffect(() => setItemTokens(readItemTokens(code)), [code]);

  const load = useCallback(async () => {
    if (!code) return;
    try {
      const data = await apiFetch<GroupPayload>(`/api/group/${code}`);
      setGroup(data);
      setLoadError(null);
    } catch (err) {
      // Keep showing the last good state; one dropped poll does not mean the group is gone.
      setLoadError(err instanceof ApiError ? err : new ApiError(0, "UNKNOWN", "Could not load this group order."));
    } finally {
      setLoading(false);
    }
  }, [code]);

  useEffect(() => {
    load();
  }, [load]);

  const finished = (group && group.status !== "OPEN") || loadError?.status === 404;
  useEffect(() => {
    if (finished) return;
    const timer = setInterval(load, 6000);
    return () => clearInterval(timer);
  }, [load, finished]);

  // The server checks this again when a dish is added.
  const blockedReason = useCallback(
    (dish: MenuDish): string | null => {
      const allergens = dish.allergens.filter((a) => memberAllergens.includes(a));
      if (allergens.length > 0) return `Contains ${allergens.map(allergenName).join(", ")}, which you avoid.`;
      if (memberDiet === "jain" && !(dish.veg_type === "veg" && dish.jain_friendly)) return "Not Jain-friendly.";
      if (memberDiet === "veg" && dish.veg_type !== "veg") return "Not vegetarian.";
      if (memberDiet === "eggetarian" && dish.veg_type === "nonveg") return "Not vegetarian.";
      return null;
    },
    [memberAllergens, memberDiet]
  );
  const menu = useMemo(
    () => (group?.menu ?? []).filter((dish) => !onlyMine || !blockedReason(dish)),
    [group?.menu, onlyMine, blockedReason]
  );

  async function addItem(dishId: string) {
    setToast(null);
    if (!memberName.trim()) {
      setToast({ kind: "err", msg: "Enter your name first, so everyone knows whose dish it is." });
      return;
    }
    setAddingId(dishId);
    try {
      const updated = await apiFetch<GroupPayload & { added_item: { id: string; token: string } }>(`/api/group/${code}/items`, {
        method: "POST",
        body: JSON.stringify({
          member_name: memberName.trim(),
          member_diet: memberDiet,
          member_allergens: memberAllergens,
          dish_id: dishId,
          quantity: 1,
        }),
      });
      setGroup(updated);
      setPreview(null);
      const tokens = { ...readItemTokens(code), [updated.added_item.id]: updated.added_item.token };
      setItemTokens(tokens);
      try {
        localStorage.setItem(`twiggy_group_${code}`, JSON.stringify(tokens));
      } catch {
        // Storage is off (private mode). Removal still works until the page is closed.
      }
      setToast({ kind: "ok", msg: "Added to the group order." });
    } catch (err) {
      setToast({
        kind: "err",
        msg: err instanceof ApiError ? err.message : "Could not add that dish.",
      });
    } finally {
      setAddingId(null);
    }
  }

  async function removeItem(itemId: string) {
    setToast(null);
    try {
      const updated = await apiFetch<GroupPayload>(`/api/group/${code}/items/${itemId}`, {
        method: "DELETE",
        headers: itemTokens[itemId] ? { "X-Item-Token": itemTokens[itemId] } : undefined,
      });
      setGroup(updated);
      setPreview(null);
    } catch (err) {
      setToast({ kind: "err", msg: err instanceof ApiError ? err.message : "Could not remove that dish." });
    }
  }

  async function hostPreview() {
    setBusy(true);
    setToast(null);
    try {
      const data = await apiFetch<GroupPreview>(`/api/group/${code}/preview`, { method: "POST", body: "{}" });
      setPreview(data);
      setHvAck(false);
    } catch (err) {
      setToast({ kind: "err", msg: err instanceof ApiError ? err.message : "Preview failed." });
    } finally {
      setBusy(false);
    }
  }

  async function hostPlace() {
    if (!preview) return;
    setBusy(true);
    setToast(null);
    try {
      await apiFetch(`/api/group/${code}/place`, {
        method: "POST",
        body: JSON.stringify({
          confirmation_id: preview.confirmation_id,
          high_value_confirmed: hvAck,
        }),
      });
      await loadOrders();
      router.push("/orders");
    } catch (err) {
      // Most often a friend changed the table after the preview, so make the host look again.
      setPreview(null);
      setToast({ kind: "err", msg: err instanceof ApiError ? err.message : "Order failed." });
      load();
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <AppShell>
        <Spinner label="Loading group order" />
      </AppShell>
    );
  }

  if (!group) {
    const missing = loadError?.status === 404;
    return (
      <AppShell>
        <EmptyState title={missing ? "This group order doesn't exist" : "Can't load this group order"}>
          {missing ? "Check the link, or ask your friend for a new one." : `${loadError?.message ?? ""} Trying again.`}
        </EmptyState>
      </AppShell>
    );
  }

  const isOpen = group.status === "OPEN";
  const people = group.member_totals.length;

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title={`Group order from ${group.restaurant.name}`}
          description={
            <span className="flex flex-wrap items-center gap-2">
              <Badge tone={isOpen ? "brand" : "neutral"}>{STATUS_WORDS[group.status] ?? group.status}</Badge>
              Started by {group.host_name}. {group.restaurant.cuisine}, {group.restaurant.city}.
            </span>
          }
          actions={
            isOpen && (
              <Button
                variant="secondary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(window.location.href);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  } catch {
                    setToast({ kind: "err", msg: "Could not copy. Copy the link from the address bar." });
                  }
                }}
              >
                {copied ? <Check className="size-4 text-veg" aria-hidden /> : <Copy className="size-4" aria-hidden />}
                {copied ? "Link copied" : "Copy invite link"}
              </Button>
            )
          }
        />

        {!isOpen && (
          <Alert tone="success">{group.host_name} has placed this order. No more dishes can be added.</Alert>
        )}

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-6">
            {isOpen && (
              <section className="space-y-5 rounded-lg border border-line bg-surface p-5">
                <h2 className="text-lg">You</h2>
                <Field label="Your name">
                  <input
                    value={memberName}
                    maxLength={40}
                    onChange={(e) => setMemberName(e.target.value)}
                    className={inputClass}
                  />
                </Field>
                <DietField value={memberDiet} onChange={setMemberDiet} />
                <AllergenField value={memberAllergens} onChange={setMemberAllergens} />
              </section>
            )}

            <section className="rounded-lg border border-line bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                <h2 className="text-lg">Menu</h2>
                <Chip selected={onlyMine} onClick={() => setOnlyMine((v) => !v)}>
                  Only what I can eat
                </Chip>
              </div>
              <ul className="divide-y divide-line">
                {menu.map((dish) => (
                  <DishRow
                    key={dish.id}
                    dish={dish}
                    conflicts={memberAllergens}
                    blockedReason={blockedReason(dish)}
                    adding={addingId === dish.id}
                    disabled={!isOpen || addingId !== null}
                    onAdd={() => addItem(dish.id)}
                  />
                ))}
                {menu.length === 0 && (
                  <li className="py-8 text-center text-sm text-muted">Nothing here fits your diet and allergies.</li>
                )}
              </ul>
            </section>
          </div>

          <aside className="space-y-4 rounded-lg border border-line bg-surface p-5 lg:sticky lg:top-8">
            <h2 className="text-lg">
              Everyone&apos;s dishes{people > 0 && <span className="font-normal text-muted"> · {people} {people === 1 ? "person" : "people"}</span>}
            </h2>
            {toast && (
              <Alert tone={toast.kind === "ok" ? "success" : "error"} onDismiss={() => setToast(null)}>
                {toast.msg}
              </Alert>
            )}

            {group.items.length === 0 ? (
              <p className="text-sm text-muted">Nothing yet. Add a dish, or send your friends the link.</p>
            ) : (
              <>
                {group.member_totals.map((member) => (
                  <div key={member.member_name} className="space-y-2 border-t border-line pt-3">
                    <p className="flex justify-between gap-3 text-sm font-medium">
                      <span className="min-w-0 truncate">{member.member_name}</span>
                      {rupees(member.total)}
                    </p>
                    <ul className="space-y-1.5">
                      {group.items
                        .filter((item) => item.member_name === member.member_name)
                        .map((item) => (
                          <li key={item.id} className="flex items-start gap-2 text-sm text-muted">
                            <VegMark type={item.veg_type} className="mt-1" />
                            <span className="min-w-0 flex-1" title={`${dietLabel(item.member_diet)} diet`}>
                              {item.quantity} × {item.dish_name}
                            </span>
                            {isOpen && (item.can_remove || itemTokens[item.id]) && (
                              <button
                                type="button"
                                aria-label={`Remove ${item.dish_name}`}
                                onClick={() => removeItem(item.id)}
                                className="-my-1 flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-sunk hover:text-nonveg"
                              >
                                <Trash2 className="size-4" aria-hidden />
                              </button>
                            )}
                          </li>
                        ))}
                    </ul>
                  </div>
                ))}
                <div className="border-t border-line pt-3">
                  <Bill pricing={group.pricing} />
                </div>
              </>
            )}

            {isOpen && group.items.length > 0 && !group.is_host && (
              <p className="text-sm text-muted">{group.host_name} places and pays for the order.</p>
            )}

            {isOpen && group.items.length > 0 && group.is_host && !preview && (
              <Button size="lg" className="w-full" busy={busy} onClick={hostPreview}>
                Review order
              </Button>
            )}
            {isOpen && group.is_host && preview && (
              <div className="space-y-3 border-t border-line pt-4">
                <p className="text-sm text-muted">
                  Deliver to {preview.delivery_address}, in about {preview.eta.eta_minutes} minutes.
                </p>
                {preview.notices?.map((notice) => (
                  <Alert key={notice} tone="caution">
                    {notice}
                  </Alert>
                ))}
                {preview.requires_high_value_confirm && (
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={hvAck}
                      onChange={(e) => setHvAck(e.target.checked)}
                      className="mt-0.5 size-4 accent-brand"
                    />
                    Yes, I want to spend {rupees(preview.pricing.total)}. Orders above {rupees(2000)} need this second check.
                  </label>
                )}
                <Button
                  size="lg"
                  className="w-full"
                  busy={busy}
                  disabled={preview.requires_high_value_confirm && !hvAck}
                  onClick={hostPlace}
                >
                  Place order · {rupees(preview.pricing.total)}
                </Button>
              </div>
            )}
          </aside>
        </div>
      </div>
    </AppShell>
  );
}
