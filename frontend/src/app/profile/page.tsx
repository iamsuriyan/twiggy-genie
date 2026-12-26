"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { ConnectAssistant } from "@/components/ConnectAssistant";
import { allergenName } from "@/components/DishInfo";
import { useOrdering } from "@/components/OrderingContext";
import { AllergenField, DietField } from "@/components/ProfileFields";
import { Section } from "@/components/Section";
import { Alert, Button, Field, PageHeader, Spinner, cx, inputClass } from "@/components/ui";
import { ApiError, CITIES, apiFetch } from "@/lib/api";
import type { UserProfile } from "@/lib/types";

export default function ProfilePage() {
  const router = useRouter();
  const { user, loading, logout } = useAuth();

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);

  if (!user) return <Spinner />;

  return (
    <AppShell>
      <div className="space-y-8">
        <PageHeader
          title="Profile"
          description="These rules apply everywhere you order, including from other AI assistants."
        />
        <ProfileForm key={user.id} user={user} />
        <ConnectAssistant />
        <div className="border-t border-line pt-6 lg:hidden">
          <Button
            variant="secondary"
            onClick={async () => {
              await logout();
              router.push("/login");
            }}
          >
            Sign out
          </Button>
        </div>
      </div>
    </AppShell>
  );
}

function ProfileForm({ user }: { user: UserProfile }) {
  const { refreshUser } = useAuth();
  const { refreshCart } = useOrdering();
  const saved = {
    name: user.name,
    city: user.city,
    address: user.address,
    diet: user.diet as string,
    allergens: user.allergens ?? [],
    budget: String(user.default_budget ?? 500),
  };
  const [draft, setDraft] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const comparable = (values: typeof saved) => JSON.stringify({ ...values, allergens: [...values.allergens].sort() });
  const changed = comparable(draft) !== comparable(saved);

  function edit(change: Partial<typeof saved>) {
    setDraft((prev) => ({ ...prev, ...change }));
    setResult(null);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setResult(null);
    try {
      const { budget, ...rest } = draft;
      await apiFetch("/api/profile", {
        method: "PATCH",
        body: JSON.stringify({ ...rest, name: rest.name.trim(), address: rest.address.trim(), default_budget: Number(budget) }),
      });
      const fresh = await refreshUser();
      if (fresh) setDraft((prev) => ({ ...prev, name: fresh.name, address: fresh.address, allergens: fresh.allergens }));
      await refreshCart(); // The new rules may block something already in the cart.
      setResult({ tone: "success", text: "Saved." });
    } catch (err) {
      setResult({ tone: "error", text: err instanceof ApiError ? err.message : "Could not save your profile." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-8">
      <Section title="Food rules" description="Checked on every dish, every time. Genie cannot override them.">
        <DietField value={draft.diet} onChange={(diet) => edit({ diet })} />
        <AllergenField value={draft.allergens} onChange={(allergens) => edit({ allergens })} />
        {user.untracked_allergens && user.untracked_allergens.length > 0 && (
          <Alert tone="caution">
            Menus don&apos;t list {user.untracked_allergens.map(allergenName).join(" or ")}. We can only block dishes with it
            in the name, so check with the restaurant.
          </Alert>
        )}
        <Field label="Usual budget per order (₹)" hint="Going over it shows a warning. It doesn't stop you.">
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={50000}
            required
            value={draft.budget}
            onChange={(e) => edit({ budget: e.target.value })}
            className={cx(inputClass, "max-w-[160px]")}
          />
        </Field>
      </Section>

      <Section title="Delivery" description="Where your food goes unless you say otherwise in an order.">
        <Field label="City">
          <select
            value={draft.city}
            onChange={(e) =>
              // The saved address is in the old city, so ask for one in the new city.
              edit({ city: e.target.value, address: e.target.value === user.city ? user.address : "" })
            }
            className={cx(inputClass, "max-w-[240px]")}
          >
            {CITIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Address">
          <textarea
            rows={2}
            required
            minLength={5}
            maxLength={300}
            value={draft.address}
            onChange={(e) => edit({ address: e.target.value })}
            placeholder={`Flat, street and area in ${draft.city}`}
            className={cx(inputClass, "h-auto py-2")}
          />
        </Field>
      </Section>

      <Section title="Account" description="Your name is shown to friends in group orders.">
        <Field label="Name">
          <input required maxLength={80} value={draft.name} onChange={(e) => edit({ name: e.target.value })} className={inputClass} />
        </Field>
        <Field label="Email" hint="Your email can't be changed.">
          <input disabled value={user.email} className={inputClass} />
        </Field>
      </Section>

      <div
        className={cx(
          "flex flex-wrap items-center gap-3 border-t border-line bg-canvas py-4",
          changed && "sticky bottom-14 z-10 lg:bottom-0"
        )}
      >
        <Button type="submit" busy={saving} disabled={!changed}>
          Save changes
        </Button>
        {changed && !saving && (
          <Button variant="quiet" onClick={() => edit(saved)}>
            Undo
          </Button>
        )}
        {result && <Alert tone={result.tone}>{result.text}</Alert>}
      </div>
    </form>
  );
}
