"use client";

import React from "react";
import { Ban, Check, ChevronRight, Loader2, RotateCcw, ShieldCheck } from "lucide-react";
import { GenieFace } from "@/components/GenieFace";
import { Badge, cx } from "@/components/ui";
import { plainError } from "@/lib/errors";
import type { ToolTraceEntry } from "@/lib/types";

const DONE: Record<string, string> = {
  search_restaurants: "Searched restaurants",
  get_menu: "Read the menu",
  add_to_cart: "Added to cart",
  view_cart: "Checked the cart",
  update_cart_item: "Changed the quantity",
  remove_from_cart: "Removed from cart",
  clear_cart: "Emptied the cart",
  preview_order: "Prepared the bill",
  place_order: "Placed the order",
  track_order: "Checked the order",
  cancel_order: "Cancelled the order",
};

function describe(entry: ToolTraceEntry): string {
  return DONE[entry.tool] ?? entry.tool;
}

/** Refusals that protect the user, as opposed to a step that simply did not work out. */
const RULES = new Set([
  "DIET_VIOLATION",
  "ALLERGEN_VIOLATION",
  "AWAITING_USER_CONFIRMATION",
  "HIGH_VALUE_CONFIRMATION_REQUIRED",
  "CANCEL_NOT_REQUESTED",
  "ADDRESS_NOT_FROM_USER",
  "UNTRUSTED_ADDRESS",
]);

/** The stored summary is written for logs: failures carry codes, and some lines carry ids. */
function summary(entry: ToolTraceEntry): string {
  if (entry.is_error) return plainError(entry.error_code) ?? "That didn't work, so Genie tried something else.";
  return entry.summary.replace(/\s?\b(cfm|ord)_[\w-]+/g, "").replace("PLACED", "placed").replace(">₹2,000 re-confirm", "needs a second yes");
}

/** What Genie is doing right now. */
export function LiveSteps({ trace }: { trace: ToolTraceEntry[] }) {
  return (
    <div role="status" className="flex items-end gap-3 text-sm text-muted">
      <GenieFace mood="cooking" className="size-12" />
      <div className="space-y-1.5 rounded-lg rounded-bl-sm bg-surface px-4 py-3">
      {trace.map((entry, i) => (
        <p key={i} className="flex items-center gap-2">
          {entry.is_error ? <RotateCcw className="size-4 text-subtle" aria-hidden /> : <Check className="size-4 text-veg" aria-hidden />}
          {entry.is_error ? "Checking another way" : describe(entry)}
        </p>
      ))}
      <p className="flex items-center gap-2">
        <Loader2 className="size-4 animate-spin text-brand" aria-hidden />
        {trace.length > 0 ? "Almost there" : "Looking in the kitchens"}
      </p>
      </div>
    </div>
  );
}

/** The MCP tools behind a reply. Closed by default, with anything unusual shown on the summary line. */
export function ToolTrace({ trace }: { trace: ToolTraceEntry[] }) {
  if (trace.length === 0) return null;
  const ignoredText = trace.some((entry) => entry.security_flags?.length > 0);
  const blocked = trace.some((entry) => entry.is_error && entry.error_code && RULES.has(entry.error_code));

  return (
    <details className="group/trace text-xs">
      <summary className="flex w-fit list-none flex-wrap items-center gap-2 rounded-sm text-subtle hover:text-ink [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 transition-transform group-open/trace:rotate-90" aria-hidden />
        How Genie did this
        {blocked && <Badge tone="caution">Kept to your rules</Badge>}
        {ignoredText && (
          <Badge tone="caution">
            <ShieldCheck className="size-3" aria-hidden /> Ignored hidden instructions
          </Badge>
        )}
      </summary>
      <ol className="mt-2 divide-y divide-line rounded-md border border-line bg-surface">
        {trace.map((entry, i) => (
          <li key={i}>
            <details className="group/step">
              <summary className="flex list-none items-start gap-2.5 px-3 py-2 hover:bg-canvas [&::-webkit-details-marker]:hidden">
                {entry.is_error ? (
                  <Ban className="mt-0.5 size-3.5 shrink-0 text-nonveg" aria-label="Stopped" />
                ) : (
                  <Check className="mt-0.5 size-3.5 shrink-0 text-veg" aria-label="Done" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-ink">{entry.is_error ? "Didn't go ahead" : describe(entry)}</span>
                  <span className={cx("block break-words", "text-muted")}>{summary(entry)}</span>
                </span>
              </summary>
              <pre className="overflow-x-auto border-t border-line bg-canvas px-3 py-2 font-mono text-[11px] leading-relaxed text-muted">
                {`${entry.tool} · ${entry.latency_ms} ms\n${JSON.stringify(entry.args, null, 2)}`}
              </pre>
            </details>
          </li>
        ))}
      </ol>
    </details>
  );
}
