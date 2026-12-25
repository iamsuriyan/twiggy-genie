import React from "react";
import { Flame } from "lucide-react";

export function FssaiDot({ type }: { type: "veg" | "egg" | "nonveg" }) {
  const color =
    type === "veg"
      ? "var(--veg)"
      : type === "egg"
        ? "var(--egg)"
        : "var(--nonveg)";
  const label = type === "veg" ? "Vegetarian" : type === "egg" ? "Contains egg" : "Non-veg";

  return (
    <span
      title={label}
      aria-label={label}
      className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border-[1.5px]"
      style={{ borderColor: color }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
    </span>
  );
}

export function JainPill() {
  return (
    <span className="inline-flex items-center rounded-full bg-[var(--veg-soft)] px-2 py-0.5 font-mono-tech text-[10px] font-medium text-[var(--veg)]">
      JAIN
    </span>
  );
}

export function SpiceMeter({ level }: { level: number }) {
  const clamped = Math.max(0, Math.min(5, Math.round(level)));
  if (clamped === 0) {
    return <span className="font-mono-tech text-[10px] text-[var(--ink-subtle)]">mild</span>;
  }
  return (
    <span className="inline-flex items-center gap-[1px]" title={`Spice level ${clamped}/5`}>
      {Array.from({ length: clamped }).map((_, i) => (
        <Flame
          key={i}
          className="h-3 w-3 fill-[var(--accent)] text-[var(--accent)]"
          strokeWidth={1.75}
        />
      ))}
    </span>
  );
}

export function AllergenTags({
  allergens,
  conflicts = [],
}: {
  allergens: string[];
  conflicts?: string[];
}) {
  if (!allergens.length) return null;
  const conflictSet = new Set(conflicts);
  return (
    <div className="flex flex-wrap gap-1">
      {allergens.map((a) => {
        const hit = conflictSet.has(a);
        return (
          <span
            key={a}
            className={`rounded-full px-2 py-0.5 font-mono-tech text-[10px] ${
              hit
                ? "bg-[var(--nonveg-soft)] text-[var(--nonveg)] font-semibold border border-[var(--nonveg)]/30"
                : "bg-[var(--surface-warm)] text-[var(--ink-muted)]"
            }`}
          >
            {a.replace("_", " ")}
          </span>
        );
      })}
    </div>
  );
}
