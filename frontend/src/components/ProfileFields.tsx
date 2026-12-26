"use client";

import React from "react";
import { Chip, ChoiceGroup } from "@/components/ui";
import { ALLERGEN_OPTIONS, DIET_OPTIONS } from "@/lib/api";

export function DietField({ value, onChange }: { value: string; onChange: (diet: string) => void }) {
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">Diet</p>
      <ChoiceGroup label="Diet" options={DIET_OPTIONS} value={value} onChange={onChange} />
    </div>
  );
}

export function AllergenField({ value, onChange }: { value: string[]; onChange: (allergens: string[]) => void }) {
  // Keep anything saved elsewhere (for example "sesame") visible, so it can be removed here too.
  const extra = value.filter((id) => !ALLERGEN_OPTIONS.some((option) => option.id === id));
  const options = [...ALLERGEN_OPTIONS, ...extra.map((id) => ({ id, label: id.replaceAll("_", " ") }))];
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">Allergies</p>
      <div role="group" aria-label="Allergies" className="flex flex-wrap gap-2">
        {options.map((option) => (
          <Chip
            key={option.id}
            tone="block"
            selected={value.includes(option.id)}
            onClick={() =>
              onChange(value.includes(option.id) ? value.filter((id) => id !== option.id) : [...value, option.id])
            }
          >
            {option.label}
          </Chip>
        ))}
      </div>
      <p className="text-xs text-subtle">Dishes containing these can never be added to your cart.</p>
    </div>
  );
}
