"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { AllergenTags, FssaiDot, JainPill, SpiceMeter } from "@/components/DietaryBadge";
import { ALLERGEN_OPTIONS, ApiError, DIET_OPTIONS, apiFetch } from "@/lib/api";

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
  menu: {
    id: string;
    name: string;
    veg_type: "veg" | "egg" | "nonveg";
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    price: number;
    prep_minutes: number;
    rating: number;
  }[];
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
  pricing: { subtotal: number; delivery_fee: number; tax: number; total: number };
  eta: { eta_minutes: number };
}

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

  const [preview, setPreview] = useState<{
    confirmation_id: string;
    pricing: { total: number };
    requires_high_value_confirm: boolean;
    notices?: string[];
  } | null>(null);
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

  function isSafeForMe(dish: GroupPayload["menu"][number]): boolean {
    if (memberDiet === "jain" && !(dish.veg_type === "veg" && dish.jain_friendly)) return false;
    if (memberDiet === "veg" && dish.veg_type !== "veg") return false;
    if (memberDiet === "eggetarian" && dish.veg_type === "nonveg") return false;
    if (dish.allergens.some((a) => memberAllergens.includes(a))) return false;
    return true;
  }

  async function addItem(dishId: string) {
    setToast(null);
    if (!memberName.trim()) {
      setToast({ kind: "err", msg: "Enter your name first so the group knows whose dish it is." });
      return;
    }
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
      setToast({ kind: "ok", msg: "Added to the shared table!" });
    } catch (err) {
      setToast({
        kind: "err",
        msg: err instanceof ApiError ? err.message : "Could not add item.",
      });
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
      const data = await apiFetch<{
        confirmation_id: string;
        pricing: { total: number };
        requires_high_value_confirm: boolean;
      }>(`/api/group/${code}/preview`, { method: "POST", body: "{}" });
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
      await load();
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
        <div className="flex justify-center py-24">
          <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
        </div>
      </AppShell>
    );
  }

  if (!group) {
    return (
      <AppShell>
        <div className="card-surface rounded-2xl p-10 text-center max-w-md mx-auto">
          <p className="font-display text-2xl">
            {loadError?.status === 404 ? "Group order not found" : "Can't load this group order"}
          </p>
          <p className="text-[13px] text-[var(--ink-muted)] mt-1">
            {loadError?.status === 404
              ? "Check the invite code or ask the host for a fresh link."
              : `${loadError?.message ?? "Please try again."} Retrying…`}
          </p>
        </div>
      </AppShell>
    );
  }

  const isHost = group.is_host;

  return (
    <AppShell>
      <div className="space-y-6">
        {/* Header */}
        <div className="card-surface rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 font-mono-tech text-[10.5px] font-semibold text-[var(--accent)]">
                <Users className="h-3 w-3" />
                GROUP · {group.code}
              </span>
              <span className="rounded-full bg-[var(--surface-warm)] px-2.5 py-0.5 font-mono-tech text-[10px]">
                {group.status}
              </span>
            </div>
            <h1 className="font-display text-3xl font-medium mt-1">{group.restaurant.name}</h1>
            <p className="text-[13px] text-[var(--ink-muted)]">
              Hosted by {group.host_name} · {group.restaurant.cuisine} · {group.restaurant.city}
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              navigator.clipboard
                ?.writeText(window.location.href)
                .then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                })
                .catch(() => setToast({ kind: "err", msg: "Couldn't copy. Copy the link from the address bar." }));
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-4 py-2 text-[13px] font-medium hover:border-[var(--accent)] cursor-pointer self-start sm:self-center"
          >
            {copied ? <Check className="h-4 w-4 text-[var(--veg)]" /> : <Copy className="h-4 w-4" />}
            {copied ? "Link copied!" : "Copy invite link"}
          </button>
        </div>

        <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start">
          {/* Left: Friend Safety Profile + Menu */}
          <div className="space-y-5">
            <div className="card-surface rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[var(--shield)]" />
                <h2 className="font-display text-lg font-semibold">Your safety profile for this table</h2>
              </div>
              <div className="grid sm:grid-cols-[1fr_180px] gap-3">
                <input
                  value={memberName}
                  onChange={(e) => setMemberName(e.target.value)}
                  placeholder="Your name (e.g. Rohan)"
                  className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-[13.5px] outline-none focus:border-[var(--accent)]"
                />
                <select
                  value={memberDiet}
                  onChange={(e) => setMemberDiet(e.target.value)}
                  className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-[13.5px] outline-none"
                >
                  {DIET_OPTIONS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ALLERGEN_OPTIONS.map((a) => {
                  const sel = memberAllergens.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() =>
                        setMemberAllergens((p) =>
                          p.includes(a.id) ? p.filter((x) => x !== a.id) : [...p, a.id]
                        )
                      }
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                        sel
                          ? "border-[var(--nonveg)] bg-[var(--nonveg-soft)] text-[var(--nonveg)]"
                          : "border-[var(--line)] text-[var(--ink-muted)]"
                      }`}
                    >
                      {sel ? "× " : "+ "}
                      {a.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {toast && (
              <div
                className={`rounded-xl px-4 py-2.5 text-[13px] ${
                  toast.kind === "ok"
                    ? "bg-[var(--veg-soft)] text-[var(--veg)] border border-[var(--veg)]/25"
                    : "bg-[var(--nonveg-soft)] text-[var(--nonveg)] border border-[var(--nonveg)]/25"
                }`}
              >
                {toast.msg}
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-3">
              {group.menu.map((dish) => {
                const safe = isSafeForMe(dish);
                return (
                  <div
                    key={dish.id}
                    className={`card-surface rounded-xl p-3.5 flex items-start justify-between gap-2 ${
                      !safe ? "opacity-65 bg-[#faf5f4]" : ""
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <FssaiDot type={dish.veg_type} />
                        <span className="text-[13px] font-medium">{dish.name}</span>
                        {dish.jain_friendly && <JainPill />}
                      </div>
                      <div className="flex items-center gap-2 font-mono-tech text-[11px] text-[var(--ink-subtle)]">
                        <span>₹{dish.price}</span>
                        <SpiceMeter level={dish.spice_level} />
                      </div>
                      <AllergenTags allergens={dish.allergens} conflicts={memberAllergens} />
                    </div>
                    <button
                      type="button"
                      disabled={group.status !== "OPEN"}
                      onClick={() => addItem(dish.id)}
                      className={`shrink-0 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold cursor-pointer disabled:opacity-40 ${
                        safe
                          ? "bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]"
                          : "bg-[var(--surface-warm)] text-[var(--ink-muted)] border border-[var(--line)]"
                      }`}
                    >
                      <Plus className="h-3 w-3" />
                      Add
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Shared Cart & Host Checkout */}
          <aside className="card-surface rounded-2xl p-5 space-y-4 sticky top-20">
            <h3 className="font-display text-lg font-semibold">Shared Table</h3>

            {group.items.length === 0 ? (
              <p className="text-[13px] text-[var(--ink-subtle)]">
                No dishes added yet. Share the link above with friends!
              </p>
            ) : (
              <div className="space-y-2.5">
                {group.items.map((it) => (
                  <div key={it.id} className="flex items-start justify-between gap-2 border-b border-[var(--line)] pb-2 text-[12.5px]">
                    <div className="min-w-0">
                      <div className="font-medium truncate">
                        {it.quantity}× {it.dish_name}
                      </div>
                      <div className="font-mono-tech text-[10px] text-[var(--ink-subtle)]">
                        {it.member_name} ({it.member_diet})
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-tech">₹{it.line_total}</span>
                      {group.status === "OPEN" && (it.can_remove || itemTokens[it.id]) && (
                        <button
                          type="button"
                          aria-label={`Remove ${it.dish_name}`}
                          onClick={() => removeItem(it.id)}
                          className="text-[var(--ink-subtle)] hover:text-[var(--nonveg)] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}

                {group.member_totals.length > 0 && (
                  <div className="rounded-xl bg-[var(--bg)] p-3 space-y-1 text-[11.5px]">
                    <div className="font-mono-tech text-[9.5px] uppercase tracking-wider text-[var(--ink-subtle)]">
                      Per-person split (before tax/fee)
                    </div>
                    {group.member_totals.map((m) => (
                      <div key={m.member_name} className="flex justify-between">
                        <span>{m.member_name}</span>
                        <span className="font-mono-tech">₹{m.total}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-1 text-[12.5px] pt-1">
                  <div className="flex justify-between text-[var(--ink-muted)]">
                    <span>Subtotal</span>
                    <span className="font-mono-tech">₹{group.pricing.subtotal}</span>
                  </div>
                  <div className="flex justify-between text-[var(--ink-muted)]">
                    <span>Delivery</span>
                    <span className="font-mono-tech">
                      {group.pricing.delivery_fee === 0 ? "FREE" : `₹${group.pricing.delivery_fee}`}
                    </span>
                  </div>
                  <div className="flex justify-between text-[var(--ink-muted)]">
                    <span>GST (5%)</span>
                    <span className="font-mono-tech">₹{group.pricing.tax}</span>
                  </div>
                  <div className="flex justify-between text-[15px] font-semibold pt-2 border-t border-[var(--line)]">
                    <span>Total</span>
                    <span className="font-mono-tech">₹{group.pricing.total}</span>
                  </div>
                </div>
              </div>
            )}

            {isHost && group.status === "OPEN" && group.items.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[var(--line)]">
                {!preview ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={hostPreview}
                    className="w-full rounded-xl bg-[var(--ink)] py-2.5 text-[13px] font-semibold text-[#faf7f2] hover:bg-[var(--accent)] transition cursor-pointer"
                  >
                    {busy ? "Preparing preview…" : "Preview group order"}
                  </button>
                ) : (
                  <div className="space-y-2">
                    {preview.notices?.map((notice) => (
                      <p key={notice} className="rounded-lg border border-[#b47412]/30 bg-[#fef6e7] p-2.5 text-[11px] text-[#7c4d07]">
                        {notice}
                      </p>
                    ))}
                    {preview.requires_high_value_confirm && (
                      <label className="flex items-start gap-2 rounded-lg border border-[#b47412]/30 bg-[#fef6e7] p-2.5 text-[11px] text-[#7c4d07] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={hvAck}
                          onChange={(e) => setHvAck(e.target.checked)}
                          className="mt-0.5 accent-[var(--accent)]"
                        />
                        <span className="flex items-start gap-1">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          Confirm high-value group order ₹{preview.pricing.total} (&gt; ₹2,000)
                        </span>
                      </label>
                    )}
                    <button
                      type="button"
                      disabled={busy || (preview.requires_high_value_confirm && !hvAck)}
                      onClick={hostPlace}
                      className="w-full rounded-xl bg-[var(--accent)] py-2.5 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
                    >
                      {busy ? "Placing…" : `Confirm & place ₹${preview.pricing.total}`}
                    </button>
                  </div>
                )}
              </div>
            )}
          </aside>
        </div>
      </div>
    </AppShell>
  );
}
