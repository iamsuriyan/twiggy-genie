import React from "react";
import { AlertTriangle, Flame, Plus, Star } from "lucide-react";
import { DishArt } from "@/components/DishArt";
import { Button, cx, rupees } from "@/components/ui";
import type { DishSummary } from "@/lib/types";

const VEG = {
  veg: { color: "border-veg text-veg", label: "Vegetarian" },
  egg: { color: "border-egg text-egg", label: "Contains egg" },
  nonveg: { color: "border-nonveg text-nonveg", label: "Non-vegetarian" },
} as const;

/** India's food mark: a dot in a square, as printed on every menu and packet. */
export function VegMark({ type, className }: { type: keyof typeof VEG; className?: string }) {
  const { color, label } = VEG[type];
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cx("inline-flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border-[1.5px]", color, className)}
    >
      <span className="size-1.5 rounded-full bg-current" />
    </span>
  );
}

const SPICE_WORDS = ["Not spicy", "Mild", "Mild", "Medium spicy", "Spicy", "Very spicy"];

export function Spice({ level }: { level: number }) {
  const clamped = Math.max(0, Math.min(5, Math.round(level)));
  return (
    <span className="inline-flex items-center gap-1" title={`Spice ${clamped} out of 5`}>
      <Flame className={cx("size-3.5", clamped >= 3 ? "text-brand" : "text-subtle")} aria-hidden />
      {SPICE_WORDS[clamped]}
    </span>
  );
}

export function Rating({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-1 font-medium text-ink" title={`Rated ${value.toFixed(1)} out of 5`}>
      <Star className="size-3.5 fill-star text-star" aria-hidden />
      {value.toFixed(1)}
    </span>
  );
}

export function allergenName(id: string): string {
  return id.replaceAll("_", " ");
}

export type MenuDish = Pick<
  DishSummary,
  "id" | "name" | "veg_type" | "jain_friendly" | "spice_level" | "allergens" | "price" | "prep_minutes" | "rating"
>;

/** One menu line. `blockedReason` explains why this person cannot have it. */
export function DishRow({
  dish,
  blockedReason,
  conflicts = [],
  onAdd,
  adding = false,
  disabled = false,
}: {
  dish: MenuDish;
  blockedReason?: string | null;
  conflicts?: string[];
  onAdd: () => void;
  adding?: boolean;
  disabled?: boolean;
}) {
  return (
    <li className="flex items-start gap-3 py-3.5">
      <DishArt name={dish.name} className={cx("size-[72px]", blockedReason && "opacity-45 grayscale")} />
      <div className="min-w-0 flex-1 space-y-1">
        <p className={cx("text-base font-semibold", blockedReason && "text-muted")}>
          <VegMark type={dish.veg_type} className="mr-2 relative -top-px align-middle" />
          {dish.name}
        </p>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
          <Rating value={dish.rating} />
          <Spice level={dish.spice_level} />
          <span>{dish.prep_minutes} min to cook</span>
          {dish.jain_friendly && <span className="font-medium text-veg">Jain</span>}
        </p>
        {dish.allergens.length > 0 && (
          <p className="text-xs text-subtle">
            Contains{" "}
            {dish.allergens.map((allergen, i) => (
              <React.Fragment key={allergen}>
                {i > 0 && ", "}
                <span className={conflicts.includes(allergen) ? "font-semibold text-nonveg" : undefined}>
                  {allergenName(allergen)}
                </span>
              </React.Fragment>
            ))}
          </p>
        )}
        {blockedReason && (
          <p className="flex items-start gap-1.5 text-xs text-nonveg">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {blockedReason}
          </p>
        )}
      </div>
      <div className="flex flex-col items-end gap-2">
        <span className="text-base font-semibold">{rupees(dish.price)}</span>
        {!blockedReason && (
          <Button variant="secondary" size="sm" busy={adding} disabled={disabled} onClick={onAdd} aria-label={`Add ${dish.name}`}>
            {!adding && <Plus className="size-4" aria-hidden />}
            Add
          </Button>
        )}
      </div>
    </li>
  );
}
