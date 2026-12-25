"use client";

import React, { useState } from "react";
import { AlertTriangle, Check, Clock, MapPin, ShieldCheck } from "lucide-react";
import { FssaiDot } from "./DietaryBadge";
import type { PreviewOrderData } from "@/lib/types";

export function PreviewConfirmCard({
  preview,
  onConfirm,
  busy = false,
  confirmed = false,
}: {
  preview: PreviewOrderData;
  onConfirm: (confirmationId: string, highValueConfirmed: boolean) => void;
  busy?: boolean;
  confirmed?: boolean;
}) {
  const [hvAcknowledged, setHvAcknowledged] = useState(false);
  const needsSecond = preview.requires_high_value_confirm;

  return (
    <div className="mt-3 max-w-[440px] receipt-shadow rounded-xl overflow-hidden border border-[var(--line)] bg-[var(--surface)]">
      {/* Top accent strip */}
      <div className="flex items-center justify-between border-b border-dashed border-[var(--line-strong)] bg-[#fdfaf5] px-4 py-3">
        <div>
          <p className="font-mono-tech text-[9px] uppercase tracking-[0.16em] text-[var(--ink-subtle)]">
            Order Preview · Confirmation Required
          </p>
          <h4 className="font-display text-[17px] font-semibold text-[var(--ink)] leading-tight mt-0.5">
            {preview.restaurant.name}
          </h4>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--shield-soft)] px-2 py-0.5 font-mono-tech text-[10px] font-medium text-[var(--shield)]">
          <Clock className="h-3 w-3" />
          {preview.eta.eta_minutes}m
        </span>
      </div>

      {/* Items */}
      <div className="px-4 py-3 space-y-2">
        {preview.items.map((item) => (
          <div key={item.dish_id} className="flex items-center justify-between gap-3 text-[13px]">
            <div className="flex items-center gap-2 min-w-0">
              <FssaiDot type={item.veg_type} />
              <span className="truncate font-medium">
                {item.quantity}× {item.name}
              </span>
            </div>
            <span className="font-mono-tech text-[12px] text-[var(--ink-muted)] shrink-0">
              ₹{item.line_total}
            </span>
          </div>
        ))}
      </div>

      {/* Totals */}
      <div className="border-t border-dashed border-[var(--line-strong)] px-4 py-3 space-y-1.5 text-[12px] bg-[#fdfaf5]/60">
        <div className="flex justify-between text-[var(--ink-muted)]">
          <span>Item subtotal</span>
          <span className="font-mono-tech">₹{preview.pricing.subtotal}</span>
        </div>
        <div className="flex justify-between text-[var(--ink-muted)]">
          <span>Delivery fee</span>
          <span className="font-mono-tech">
            {preview.pricing.delivery_fee === 0 ? "FREE" : `₹${preview.pricing.delivery_fee}`}
          </span>
        </div>
        <div className="flex justify-between text-[var(--ink-muted)]">
          <span>GST (5%)</span>
          <span className="font-mono-tech">₹{preview.pricing.tax}</span>
        </div>
        <div className="flex justify-between border-t border-[var(--line)] pt-2 text-[14px] font-semibold text-[var(--ink)]">
          <span>Total payable</span>
          <span className="font-mono-tech">₹{preview.pricing.total}</span>
        </div>
      </div>

      {/* Delivery address + ID */}
      <div className="border-t border-[var(--line)] px-4 py-2.5 flex items-start gap-2 text-[11px] text-[var(--ink-muted)]">
        <MapPin className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[var(--accent)]" />
        <div className="min-w-0">
          <div className="leading-snug">{preview.delivery_address}</div>
          <div className="font-mono-tech text-[10px] text-[var(--ink-subtle)] mt-0.5">
            id: {preview.confirmation_id}
          </div>
        </div>
      </div>

      {/* Warnings */}
      {preview.budget_check.warnings.length > 0 && (
        <div className="mx-4 mb-3 rounded-lg border border-[#b47412]/30 bg-[#fef6e7] px-3 py-2 space-y-1">
          {preview.budget_check.warnings.map((w, i) => (
            <div key={i} className="flex items-start gap-1.5 text-[11.5px] text-[#7c4d07]">
              <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* Action */}
      <div className="px-4 pb-4 space-y-2">
        {confirmed ? (
          <div className="flex items-center justify-center gap-1.5 rounded-xl bg-[var(--veg-soft)] py-2.5 text-[13px] font-semibold text-[var(--veg)]">
            <Check className="h-4 w-4" />
            Order placed
          </div>
        ) : (
          <>
            {needsSecond && (
              <label className="flex items-start gap-2 rounded-lg border border-[var(--accent)]/30 bg-[var(--accent-soft)] p-2.5 text-[11.5px] text-[var(--ink)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={hvAcknowledged}
                  onChange={(e) => setHvAcknowledged(e.target.checked)}
                  className="mt-0.5 accent-[var(--accent)]"
                />
                <span>
                  I explicitly confirm this high-value order of{" "}
                  <strong className="font-mono-tech">₹{preview.pricing.total}</strong> (above ₹2,000).
                </span>
              </label>
            )}
            <button
              type="button"
              disabled={busy || (needsSecond && !hvAcknowledged)}
              onClick={() => onConfirm(preview.confirmation_id, hvAcknowledged)}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] py-2.5 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4" />
              {busy
                ? "Placing order…"
                : needsSecond
                  ? `Confirm & place ₹${preview.pricing.total}`
                  : `Yes, place order · ₹${preview.pricing.total}`}
            </button>
          </>
        )}
      </div>

      {/* Dotted bottom edge */}
      <div className="h-2.5 receipt-edge bg-[var(--surface)]" />
    </div>
  );
}
