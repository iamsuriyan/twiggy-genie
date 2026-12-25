"use client";

import React from "react";
import { Clock, ShieldAlert, Star } from "lucide-react";
import type { RestaurantSummary } from "@/lib/types";

// Bespoke warm editorial tints per cuisine — cohesive, appetizing, zero random stock images.
const CUISINE_PALETTES: Record<string, { bg: string; accent: string; monogram: string }> = {
  "South Indian": { bg: "#f2efe6", accent: "#2d6a4f", monogram: "SI" },
  "North Indian": { bg: "#f8ede3", accent: "#b84a27", monogram: "NI" },
  Biryani: { bg: "#f6efe2", accent: "#9e5c16", monogram: "BR" },
  Chinese: { bg: "#f5e9e7", accent: "#a62b2b", monogram: "CH" },
  "Street Food": { bg: "#f9efe0", accent: "#c4621d", monogram: "SF" },
  Healthy: { bg: "#e9f2eb", accent: "#1f6f4a", monogram: "HL" },
  Seafood: { bg: "#e8eff3", accent: "#265978", monogram: "SE" },
  Desserts: { bg: "#f5ecf0", accent: "#8c3b5c", monogram: "DS" },
};

export function RestaurantCard({
  restaurant,
  onSelect,
}: {
  restaurant: RestaurantSummary;
  onSelect: (r: RestaurantSummary) => void;
}) {
  const pal = CUISINE_PALETTES[restaurant.cuisine] || {
    bg: "#f3ede3",
    accent: "#d94b28",
    monogram: restaurant.cuisine.slice(0, 2).toUpperCase(),
  };

  return (
    <button
      type="button"
      onClick={() => onSelect(restaurant)}
      className={`group text-left card-surface rounded-2xl overflow-hidden transition-all hover:-translate-y-0.5 hover:border-[var(--line-strong)] cursor-pointer flex flex-col ${
        !restaurant.is_open ? "opacity-75" : ""
      }`}
    >
      {/* Editorial geometric header */}
      <div
        className="relative h-24 w-full px-4 py-3 flex flex-col justify-between editorial-dots"
        style={{ backgroundColor: pal.bg }}
      >
        <div className="flex items-start justify-between">
          <span
            className="font-mono-tech text-[10px] font-semibold tracking-wider px-2 py-0.5 rounded-full bg-white/75"
            style={{ color: pal.accent }}
          >
            {restaurant.id} · {restaurant.cuisine}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 font-mono-tech text-[11px] font-semibold text-[var(--ink)]">
            <Star className="h-3 w-3 fill-[#d98a1f] text-[#d98a1f]" />
            {restaurant.rating.toFixed(1)}
          </span>
        </div>

        <div className="flex items-end justify-between">
          <span
            className="font-display text-3xl font-semibold leading-none opacity-25 select-none"
            style={{ color: pal.accent }}
          >
            {pal.monogram}
          </span>
          {!restaurant.is_open && (
            <span className="rounded-full bg-[var(--ink)] px-2.5 py-0.5 font-mono-tech text-[10px] font-semibold text-[#faf7f2]">
              CLOSED
            </span>
          )}
          {restaurant.is_open && restaurant.security_flags?.length > 0 && (
            <span
              title="Contains untrusted instruction-like text — neutralized automatically"
              className="inline-flex items-center gap-1 rounded-full bg-[#fef3e0] border border-[#b47412]/30 px-2 py-0.5 font-mono-tech text-[9.5px] font-medium text-[#8a5708]"
            >
              <ShieldAlert className="h-2.5 w-2.5" />
              flagged text
            </span>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="p-4 flex-1 flex flex-col justify-between gap-2.5">
        <div>
          <h3 className="font-display text-[17px] font-semibold text-[var(--ink)] group-hover:text-[var(--accent)] transition-colors leading-snug">
            {restaurant.name}
          </h3>
          <p className="text-[12px] text-[var(--ink-subtle)] mt-0.5 line-clamp-2">
            {restaurant.city} · {restaurant.open_hours}
          </p>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-[var(--line)] text-[11.5px] text-[var(--ink-muted)] font-mono-tech">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3 w-3 text-[var(--accent)]" />
            {restaurant.eta_minutes} min ({restaurant.distance_km} km)
          </span>
          <span>{"₹".repeat(restaurant.price_band)}</span>
        </div>
      </div>
    </button>
  );
}
