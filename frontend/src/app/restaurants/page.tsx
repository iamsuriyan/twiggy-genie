"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, Plus, Search, ShieldAlert, Users, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { AllergenTags, FssaiDot, JainPill, SpiceMeter } from "@/components/DietaryBadge";
import { RestaurantCard } from "@/components/RestaurantCard";
import { ApiError, CITIES, apiFetch, isAbortError } from "@/lib/api";
import type { CartState, DishSummary, RestaurantSummary } from "@/lib/types";

const CUISINES = ["All", "South Indian", "North Indian", "Biryani", "Chinese", "Street Food", "Healthy", "Seafood", "Desserts"];

export default function RestaurantsPage() {
  const router = useRouter();
  const { user, loading, setCart } = useAuth();
  const [city, setCity] = useState<string>("");
  const [cuisine, setCuisine] = useState("All");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");  // `query`, once typing pauses
  const [openOnly, setOpenOnly] = useState(false);
  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [fetching, setFetching] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [blockedNote, setBlockedNote] = useState<string | null>(null);

  const [selected, setSelected] = useState<RestaurantSummary | null>(null);
  const [menu, setMenu] = useState<DishSummary[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  // A dish from another restaurant, waiting for the user to agree to replace their cart.
  const [replaceWith, setReplaceWith] = useState<DishSummary | null>(null);

  useEffect(() => {
    if (!loading && !user) router.push("/login");
    if (user && !city) setCity(user.city);
  }, [loading, user, city, router]);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const loadRestaurants = useCallback(async (signal?: AbortSignal) => {
    if (!user || !city) return;
    setFetching(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({ city, limit: "30" });
      if (cuisine !== "All") params.set("cuisine", cuisine);
      if (search) params.set("query", search);
      if (openOnly) params.set("open_only", "true");
      const data = await apiFetch<{ restaurants: RestaurantSummary[]; note?: string }>(
        `/api/restaurants?${params.toString()}`,
        { signal }
      );
      setRestaurants(data.restaurants);
      setBlockedNote(data.note ?? null);
    } catch (err) {
      if (isAbortError(err)) return; // A newer search replaced this one.
      setLoadError(err instanceof ApiError ? err.message : "Could not load restaurants.");
    }
    setFetching(false);
  }, [user, city, cuisine, search, openOnly]);

  useEffect(() => {
    const controller = new AbortController();
    loadRestaurants(controller.signal);
    return () => controller.abort();
  }, [loadRestaurants]);

  const closeMenu = useCallback(() => {
    setSelected(null);
    setToast(null);
    setReplaceWith(null);
  }, []);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeMenu();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, closeMenu]);

  async function openMenu(rest: RestaurantSummary) {
    setSelected(rest);
    setMenu([]);
    setMenuLoading(true);
    try {
      const data = await apiFetch<{ restaurant: RestaurantSummary; dishes: DishSummary[] }>(
        `/api/restaurants/${rest.id}/menu`
      );
      setSelected(data.restaurant);
      setMenu(data.dishes);
    } catch (err) {
      setToast({ kind: "err", msg: err instanceof ApiError ? err.message : "Could not load this menu." });
    } finally {
      setMenuLoading(false);
    }
  }

  async function addDish(dish: DishSummary, replaceCart = false) {
    setToast(null);
    setReplaceWith(null);
    try {
      const updated = await apiFetch<CartState>("/api/cart/items", {
        method: "POST",
        body: JSON.stringify({ dish_id: dish.id, quantity: 1, replace_cart: replaceCart }),
      });
      setCart(updated);
      setToast({ kind: "ok", msg: `Added ${dish.name} to cart.` });
    } catch (err) {
      if (err instanceof ApiError && err.code === "DIFFERENT_RESTAURANT") {
        const current = err.details?.current_restaurant_name;
        setReplaceWith(dish);
        setToast({ kind: "err", msg: `Your cart has dishes from ${current ?? "another restaurant"}.` });
        return;
      }
      setToast({
        kind: "err",
        msg: err instanceof ApiError ? err.message : "Could not add dish.",
      });
    }
  }

  if (loading || !user) return null;

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="font-mono-tech text-[10px] uppercase tracking-[0.16em] text-[var(--accent)]">
              120 Kitchens · 3,000 Dishes
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-medium tracking-tight">
              Explore kitchens in {city || user.city}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-[13px] outline-none"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-[12.5px] cursor-pointer">
              <input
                type="checkbox"
                checked={openOnly}
                onChange={(e) => setOpenOnly(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              Open only
            </label>
          </div>
        </div>

        {/* Search + Cuisine chips */}
        <div className="space-y-3">
          <div className="relative max-w-md">
            <Search className="h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--ink-subtle)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search restaurant or dish (e.g. biryani, dosa)…"
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] pl-10 pr-4 py-2.5 text-[13.5px] outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CUISINES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCuisine(c)}
                className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium transition cursor-pointer ${
                  cuisine === c
                    ? "bg-[var(--ink)] text-[#faf7f2]"
                    : "border border-[var(--line)] bg-[var(--surface)] text-[var(--ink-muted)] hover:border-[var(--line-strong)]"
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        {/* Grid */}
        {fetching ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
          </div>
        ) : loadError ? (
          <div className="card-surface rounded-2xl p-10 text-center text-[14px] text-[var(--ink-muted)] space-y-3">
            <p>{loadError}</p>
            <button
              type="button"
              onClick={() => loadRestaurants()}
              className="rounded-xl border border-[var(--line-strong)] px-4 py-2 text-[13px] font-medium hover:border-[var(--accent)] cursor-pointer"
            >
              Try again
            </button>
          </div>
        ) : restaurants.length === 0 ? (
          <div className="card-surface rounded-2xl p-10 text-center text-[14px] text-[var(--ink-muted)]">
            {blockedNote ?? "No kitchens matched your filters. Try clearing your search or switching cuisine."}
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {restaurants.map((r) => (
              <RestaurantCard key={r.id} restaurant={r} onSelect={openMenu} />
            ))}
          </div>
        )}
      </div>

      {/* Menu slide-over drawer */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30 backdrop-blur-[1px]">
          <div className="w-full max-w-[520px] h-full bg-[var(--bg)] border-l border-[var(--line)] flex flex-col shadow-2xl">
            <div className="flex items-start justify-between border-b border-[var(--line)] bg-[var(--surface)] px-5 py-4 gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono-tech text-[10px] text-[var(--ink-subtle)]">{selected.id}</span>
                  {!selected.is_open && (
                    <span className="rounded-full bg-[var(--ink)] px-2 py-0.5 font-mono-tech text-[9.5px] text-white">
                      CLOSED
                    </span>
                  )}
                </div>
                <h2 className="font-display text-2xl font-semibold leading-tight mt-0.5">
                  {selected.name}
                </h2>
                <p className="text-[12.5px] text-[var(--ink-muted)]">
                  {selected.cuisine} · {selected.city} · ETA {selected.eta_minutes}m
                </p>
                {selected.is_open && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const g = await apiFetch<{ code: string }>("/api/group", {
                          method: "POST",
                          body: JSON.stringify({ restaurant_id: selected.id }),
                        });
                        router.push(`/group/${g.code}`);
                      } catch (err) {
                        setToast({
                          kind: "err",
                          msg: err instanceof ApiError ? err.message : "Could not start group order.",
                        });
                      }
                    }}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3 py-1 text-[11.5px] font-medium text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer"
                  >
                    <Users className="h-3 w-3" />
                    Start group order link
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={closeMenu}
                aria-label="Close menu"
                className="rounded-full p-2 hover:bg-[var(--surface-warm)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {selected.security_flags?.length > 0 && (
              <div className="mx-5 mt-3 rounded-xl border border-[#b47412]/30 bg-[#fef6e7] px-3.5 py-2.5 flex items-start gap-2 text-[11.5px] text-[#7c4d07]">
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  This restaurant&apos;s raw description contains untrusted instruction-like text (
                  <strong className="font-mono-tech">{selected.security_flags.join(", ")}</strong>).
                  Twiggy treats it strictly as data — guardrails remain active.
                </span>
              </div>
            )}

            {toast && (
              <div
                className={`mx-5 mt-3 rounded-xl px-3.5 py-2 text-[12.5px] ${
                  toast.kind === "ok"
                    ? "bg-[var(--veg-soft)] text-[var(--veg)] border border-[var(--veg)]/25"
                    : "bg-[var(--nonveg-soft)] text-[var(--nonveg)] border border-[var(--nonveg)]/25"
                }`}
              >
                {toast.msg}
                {replaceWith && (
                  <button
                    type="button"
                    onClick={() => addDish(replaceWith, true)}
                    className="ml-2 font-semibold underline underline-offset-2 cursor-pointer"
                  >
                    Clear it and add {replaceWith.name}
                  </button>
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2.5">
              {menuLoading ? (
                <div className="flex justify-center py-16">
                  <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
                </div>
              ) : (
                menu.map((dish) => {
                  const safe = dish.is_safe_for_user !== false;
                  return (
                    <div
                      key={dish.id}
                      className={`card-surface rounded-xl p-3.5 flex items-start justify-between gap-3 ${
                        !safe ? "opacity-70 bg-[#faf5f4]" : ""
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <FssaiDot type={dish.veg_type} />
                          <span className="font-medium text-[13.5px]">{dish.name}</span>
                          {dish.jain_friendly && <JainPill />}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-tech text-[var(--ink-subtle)]">
                          <span>₹{dish.price}</span>
                          <span>·</span>
                          <span>{dish.prep_minutes}m prep</span>
                          <span>·</span>
                          <SpiceMeter level={dish.spice_level} />
                        </div>
                        <AllergenTags
                          allergens={dish.allergens}
                          conflicts={dish.allergen_conflicts || []}
                        />
                        {!safe && dish.blocked_reason && (
                          <p className="flex items-center gap-1 text-[11px] text-[var(--nonveg)] pt-0.5">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            {dish.blocked_reason}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => addDish(dish)}
                        className={`shrink-0 inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[12px] font-semibold transition cursor-pointer ${
                          !selected.is_open || !safe
                            ? "border border-[var(--line)] bg-[var(--surface-warm)] text-[var(--ink-muted)]"
                            : "bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]"
                        }`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
