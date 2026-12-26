"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, ShieldCheck, Users } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { DishArt, cuisineDishes } from "@/components/DishArt";
import { DishRow, Rating, VegMark } from "@/components/DishInfo";
import { useOrdering } from "@/components/OrderingContext";
import {
  Alert,
  Badge,
  Button,
  Chip,
  EmptyState,
  PageHeader,
  Sheet,
  SheetHeader,
  Spinner,
  controlClass,
  cx,
  inputClass,
  rupees,
} from "@/components/ui";
import { ApiError, CITIES, apiFetch, isAbortError } from "@/lib/api";
import type { CartState, DishSummary, RestaurantSummary } from "@/lib/types";

const CUISINES = ["South Indian", "North Indian", "Biryani", "Chinese", "Street Food", "Healthy", "Seafood", "Desserts"];
const PRICE_WORDS = ["", "Low priced", "Mid priced", "High priced"];

const NO_FILTERS = { cuisine: "", sort: "rating", eta: "", price: "", rating: "", openOnly: false };

export default function RestaurantsPage() {
  const router = useRouter();
  const { user, loading } = useAuth();

  const [city, setCity] = useState("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState(""); // `query`, once typing pauses
  const [filters, setFilters] = useState(NO_FILTERS);
  const [restaurants, setRestaurants] = useState<RestaurantSummary[] | null>(null);
  const [fetching, setFetching] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [selected, setSelected] = useState<RestaurantSummary | null>(null);

  const homeCity = user?.city;
  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);
  useEffect(() => {
    if (homeCity) setCity(homeCity);
  }, [homeCity]);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!homeCity || !city) return;
      setFetching(true);
      setLoadError(null);
      const params = new URLSearchParams({ city, limit: "40", sort_by: filters.sort });
      if (search) params.set("query", search);
      if (filters.cuisine) params.set("cuisine", filters.cuisine);
      if (filters.eta) params.set("max_eta_minutes", filters.eta);
      if (filters.price) params.set("max_price", filters.price);
      if (filters.rating) params.set("min_rating", filters.rating);
      if (filters.openOnly) params.set("open_only", "true");
      try {
        const data = await apiFetch<{ restaurants: RestaurantSummary[]; note?: string }>(`/api/restaurants?${params}`, {
          signal,
        });
        setRestaurants(data.restaurants);
        setNote(data.note ?? null);
      } catch (err) {
        if (isAbortError(err)) return; // A newer search replaced this one.
        setLoadError(err instanceof ApiError ? err.message : "Could not load restaurants.");
      }
      setFetching(false);
    },
    [homeCity, city, search, filters]
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  if (!user) return <Spinner />;

  const set = (change: Partial<typeof NO_FILTERS>) => setFilters((prev) => ({ ...prev, ...change }));
  const vegOnly = user.diet === "veg" || user.diet === "jain";
  const filtered = search !== "" || JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
  
  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title={`Restaurants in ${city || user.city}`}
          description="Menus mark every dish your diet or allergies rule out."
        />

        <div role="group" aria-label="Cuisine" className="-mx-4 flex gap-1 overflow-x-auto px-4 sm:mx-0 sm:justify-between sm:px-0">
          {CUISINES.map((cuisine) => {
            const on = filters.cuisine === cuisine;
            return (
              <button
                key={cuisine}
                type="button"
                aria-pressed={on}
                onClick={() => set({ cuisine: on ? "" : cuisine })}
                className={cx("flex w-24 shrink-0 flex-col items-center gap-1.5 rounded-lg px-1 py-2 text-xs font-semibold transition-colors", on ? "bg-haldi" : "hover:bg-brand-soft")}
              >
                <DishArt name={cuisineDishes(cuisine, vegOnly)[0]} className="size-16" />
                {cuisine}
              </button>
            );
          })}
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-[240px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search restaurants and dishes"
                placeholder="Search for a restaurant or dish"
                className={cx(inputClass, "pl-9")}
              />
            </div>
            <select aria-label="City" value={city} onChange={(e) => setCity(e.target.value)} className={controlClass}>
              {CITIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <select aria-label="Sort by" value={filters.sort} onChange={(e) => set({ sort: e.target.value })} className={controlClass}>
              <option value="rating">Best rated first</option>
              <option value="eta">Fastest first</option>
              <option value="price_band">Cheapest first</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Chip selected={filters.openOnly} onClick={() => set({ openOnly: !filters.openOnly })}>
              Open now
            </Chip>
            <Chip selected={filters.eta === "40"} onClick={() => set({ eta: filters.eta ? "" : "40" })}>
              Under 40 min
            </Chip>
            <Chip selected={filters.rating === "4"} onClick={() => set({ rating: filters.rating ? "" : "4" })}>
              Rated 4 and up
            </Chip>
            <Chip selected={filters.price === "250"} onClick={() => set({ price: filters.price ? "" : "250" })}>
              Dishes under ₹250
            </Chip>
            {filtered && (
              <Button
                variant="quiet"
                size="sm"
                onClick={() => {
                  setFilters(NO_FILTERS);
                  setQuery("");
                  setSearch("");
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        </div>

        {loadError ? (
          <Alert tone="error">
            {loadError}{" "}
            <button type="button" onClick={() => load()} className="font-semibold underline underline-offset-2">
              Try again
            </button>
          </Alert>
        ) : restaurants === null ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-label="Loading restaurants">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="skeleton h-36" />
            ))}
          </div>
        ) : restaurants.length === 0 ? (
          <EmptyState title="Nothing matches">
            {note ?? "Try a different search, or clear a filter."}
          </EmptyState>
        ) : (
          <ul className={cx("grid gap-4 transition-opacity sm:grid-cols-2 xl:grid-cols-3", fetching && "opacity-60")} aria-busy={fetching}>
            {restaurants.map((restaurant) => (
              <RestaurantCard
                key={restaurant.id}
                restaurant={restaurant}
                vegOnly={vegOnly}
                showDishes={search !== ""}
                onOpen={() => setSelected(restaurant)}
              />
            ))}
          </ul>
        )}
      </div>

      <Sheet open={selected !== null} onClose={() => setSelected(null)} label={selected ? `Menu of ${selected.name}` : "Menu"} width={600}>
        {selected && <Menu key={selected.id} summary={selected} onClose={() => setSelected(null)} />}
      </Sheet>
    </AppShell>
  );
}

function RestaurantCard({
  restaurant: r,
  vegOnly,
  showDishes,
  onOpen,
}: {
  restaurant: RestaurantSummary;
  vegOnly: boolean;
  showDishes: boolean;
  onOpen: () => void;
}) {
  const dishes = showDishes ? (r.matching_dishes ?? []).slice(0, 2) : [];
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="group flex h-full w-full flex-col gap-3 overflow-hidden rounded-lg bg-surface p-4 text-left transition-shadow hover:shadow-raised"
      >
        <span className={cx("-mx-4 -mt-4 flex h-28 items-center justify-center overflow-hidden", r.is_open ? "bg-haldi" : "bg-sunk grayscale")} aria-hidden>
          {cuisineDishes(r.cuisine, vegOnly).map((name, i) => (
            <DishArt key={name} name={name} className={cx("transition-transform duration-300 group-hover:rotate-6", i === 0 ? "z-10 order-2 size-28" : "size-20 translate-y-3", i === 1 ? "order-1 -mr-3" : i === 2 && "order-3 -ml-3")} />
          ))}
        </span>
        <span className="flex w-full items-start justify-between gap-3">
          <span className="min-w-0">
            <span className={cx("block truncate text-lg font-semibold", !r.is_open && "text-muted")}>{r.name}</span>
            <span className="block text-sm text-muted">{r.cuisine}</span>
          </span>
          <span className="text-sm">
            <Rating value={r.rating} />
          </span>
        </span>
        {dishes.length > 0 && (
          <span className="w-full space-y-1 border-t border-line pt-3 text-sm">
            {dishes.map((dish) => (
              <span key={dish.id} className="flex items-center gap-2">
                <VegMark type={dish.veg_type} />
                <span className="min-w-0 flex-1 truncate">{dish.name}</span>
                <span className="text-muted">{rupees(dish.price)}</span>
              </span>
            ))}
          </span>
        )}
        <span className="mt-auto flex w-full flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-xs text-muted">
          {r.is_open ? <span className="font-medium text-ink">from {r.eta_minutes} min</span> : <Badge>Closed now</Badge>}
          <span>{r.distance_km.toFixed(1)} km away</span>
          <span>{PRICE_WORDS[r.price_band] ?? ""}</span>
        </span>
      </button>
    </li>
  );
}

function Menu({ summary, onClose }: { summary: RestaurantSummary; onClose: () => void }) {
  const router = useRouter();
  const { setCart, cart, itemCount, setCartOpen } = useOrdering();
  const [restaurant, setRestaurant] = useState(summary);
  const [dishes, setDishes] = useState<DishSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [onlyMine, setOnlyMine] = useState(true);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [startingGroup, setStartingGroup] = useState(false);
  // A dish from another restaurant, waiting for the user to agree to replace their cart.
  const [replacing, setReplacing] = useState<{ dish: DishSummary; from: string } | null>(null);
  const top = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await apiFetch<{ restaurant: RestaurantSummary; dishes: DishSummary[] }>(
        `/api/restaurants/${summary.id}/menu`
      );
      setRestaurant(data.restaurant);
      setDishes(data.dishes);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this menu.");
    }
  }, [summary.id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (error || replacing) top.current?.scrollIntoView({ block: "nearest" });
  }, [error, replacing]);

  const shown = useMemo(() => {
    const words = find.trim().toLowerCase();
    return (dishes ?? []).filter(
      (d) => (!onlyMine || d.is_safe_for_user !== false) && (!words || d.name.toLowerCase().includes(words))
    );
  }, [dishes, find, onlyMine]);
  const hidden = (dishes ?? []).filter((d) => d.is_safe_for_user === false).length;

  async function add(dish: DishSummary, replaceCart = false) {
    setAddingId(dish.id);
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
      setAddingId(null);
    }
  }

  async function startGroup() {
    setStartingGroup(true);
    setError(null);
    try {
      const group = await apiFetch<{ code: string }>("/api/group", {
        method: "POST",
        body: JSON.stringify({ restaurant_id: restaurant.id }),
      });
      router.push(`/group/${group.code}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not start a group order.");
      setStartingGroup(false);
    }
  }

  const cartIsHere = itemCount > 0 && cart?.restaurant?.id === restaurant.id;

  return (
    <>
      <SheetHeader onClose={onClose}>
        <h2 className="text-xl">{restaurant.name}</h2>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          <Rating value={restaurant.rating} />
          <span>{restaurant.cuisine}</span>
          <span>from {restaurant.eta_minutes} min</span>
          <span>Open {restaurant.open_hours}</span>
        </p>
      </SheetHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div ref={top} className="space-y-3 px-5 pt-4">
          {!restaurant.is_open && <Alert tone="caution">This restaurant is closed now, so it can&apos;t take orders.</Alert>}
          {restaurant.security_flags?.length > 0 && (
            <Alert tone="info">
              <span className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
                This restaurant&apos;s description contains text written to trick AI assistants. Genie ignores it.
              </span>
            </Alert>
          )}
          {replacing && (
            <Alert tone="caution">
              <p>Your cart has dishes from {replacing.from}. One order can only come from one restaurant.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => add(replacing.dish, true)}>
                  Replace cart with {replacing.dish.name}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setReplacing(null)}>
                  Keep my cart
                </Button>
              </div>
            </Alert>
          )}
          {error && (
            <Alert tone="error">
              {error}
              {dishes === null && (
                <button type="button" onClick={load} className="ml-1 font-semibold underline underline-offset-2">
                  Try again
                </button>
              )}
            </Alert>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={find}
              onChange={(e) => setFind(e.target.value)}
              aria-label="Find a dish on this menu"
              placeholder="Find a dish"
              className={cx(inputClass, "min-w-[160px] flex-1")}
            />
            {hidden > 0 && (
              <Chip selected={onlyMine} onClick={() => setOnlyMine((v) => !v)}>
                Only what I can eat
              </Chip>
            )}
          </div>
        </div>

        {dishes === null && !error ? (
          <Spinner label="Loading menu" />
        ) : (
          <ul className="divide-y divide-line px-5 pb-4">
            {shown.map((dish) => (
              <DishRow
                key={dish.id}
                dish={dish}
                conflicts={dish.allergen_conflicts}
                blockedReason={dish.is_safe_for_user === false ? (dish.blocked_reason ?? "This doesn't fit your profile.") : null}
                adding={addingId === dish.id}
                disabled={!restaurant.is_open || addingId !== null}
                onAdd={() => add(dish)}
              />
            ))}
            {dishes !== null && shown.length === 0 && (
              <li className="py-10 text-center text-sm text-muted">
                {find.trim() ? `No dish here matches “${find.trim()}”.` : "Nothing on this menu fits your diet and allergies."}
              </li>
            )}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-canvas px-5 py-3">
        <Button variant="quiet" busy={startingGroup} disabled={!restaurant.is_open} onClick={startGroup}>
          {!startingGroup && <Users className="size-4" aria-hidden />} Order as a group
        </Button>
        {cartIsHere && (
          <Button
            onClick={() => {
              onClose();
              setCartOpen(true);
            }}
          >
            View cart · {rupees(cart.pricing.subtotal)}
          </Button>
        )}
      </div>
    </>
  );
}
