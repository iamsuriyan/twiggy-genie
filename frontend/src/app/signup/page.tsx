"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthContext";
import { AuthFrame } from "@/components/AuthFrame";
import { AllergenField, DietField } from "@/components/ProfileFields";
import { Alert, Button, Field, inputClass } from "@/components/ui";
import { ApiError, CITIES, apiFetch } from "@/lib/api";
import { useReady } from "@/lib/useReady";

export default function SignupPage() {
  const router = useRouter();
  const ready = useReady();
  const { user, refreshUser } = useAuth();
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    city: "Bengaluru",
    address: "",
    diet: "veg",
    allergens: [] as string[],
    budget: "500",
  });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (user) router.replace("/");
  }, [user, router]);

  const edit = (change: Partial<typeof form>) => setForm((prev) => ({ ...prev, ...change }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const { budget, address, ...rest } = form;
      await apiFetch("/api/auth/signup", {
        method: "POST",
        body: JSON.stringify({ ...rest, address: address.trim() || undefined, default_budget: Number(budget) }),
      });
      await refreshUser();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create your account.");
      setSubmitting(false);
    }
  }

  return (
    <AuthFrame>
      <div className="space-y-8">
        <div className="space-y-1">
          <h1 className="text-2xl">Create an account</h1>
          <p className="text-sm text-muted">
            Already have one?{" "}
            <Link href="/login" className="font-semibold text-brand hover:underline">
              Sign in
            </Link>
          </p>
        </div>

        <form onSubmit={submit} className="space-y-5">
          <Field label="Name">
            <input required maxLength={80} autoComplete="name" value={form.name} onChange={(e) => edit({ name: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Email">
            <input type="email" required autoComplete="email" value={form.email} onChange={(e) => edit({ email: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Password" hint="At least 8 characters.">
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={form.password}
              onChange={(e) => edit({ password: e.target.value })}
              className={inputClass}
            />
          </Field>

          <DietField value={form.diet} onChange={(diet) => edit({ diet })} />
          <AllergenField value={form.allergens} onChange={(allergens) => edit({ allergens })} />

          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="City">
              <select value={form.city} onChange={(e) => edit({ city: e.target.value })} className={inputClass}>
                {CITIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Usual budget per order (₹)">
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={50000}
                required
                value={form.budget}
                onChange={(e) => edit({ budget: e.target.value })}
                className={inputClass}
              />
            </Field>
          </div>
          <Field label="Delivery address (optional)" hint="You can add it later. Until then we use a sample address in your city.">
            <input
              maxLength={300}
              autoComplete="street-address"
              value={form.address}
              onChange={(e) => edit({ address: e.target.value })}
              className={inputClass}
            />
          </Field>

          {error && <Alert tone="error">{error}</Alert>}
          <Button type="submit" size="lg" className="w-full" busy={submitting} disabled={!ready}>
            Create account
          </Button>
        </form>
      </div>
    </AuthFrame>
  );
}
