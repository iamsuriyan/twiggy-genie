"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { useAuth } from "@/components/AuthContext";
import { ALLERGEN_OPTIONS, ApiError, CITIES, DIET_OPTIONS, apiFetch } from "@/lib/api";

export default function SignupPage() {
  const router = useRouter();
  const { refreshUser, refreshCart } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState<string>("Bengaluru");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState<string>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState("500");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function toggleAllergen(id: string) {
    setAllergens((prev) => (prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch("/api/auth/signup", {
        method: "POST",
        body: JSON.stringify({
          name,
          email,
          password,
          city,
          address: address.trim() || undefined,
          diet,
          allergens,
          default_budget: Math.max(0, Number(budget) || 500),
        }),
      });
      await refreshUser();
      await refreshCart();
      router.push("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create account.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg)] p-6">
      <div className="w-full max-w-[560px] space-y-6">
        <div className="flex items-center justify-between">
          <Link href="/login" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-white">
              <span className="font-display text-lg font-semibold leading-none">T</span>
            </span>
            <span className="font-display text-lg font-semibold">Twiggy Genie</span>
          </Link>
          <Link href="/login" className="text-[13px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]">
            Sign in instead
          </Link>
        </div>

        <div className="space-y-1">
          <h1 className="font-display text-3xl font-medium tracking-tight">Set up your dining profile</h1>
          <p className="text-[14px] text-[var(--ink-muted)]">
            Your diet and allergen rules are enforced strictly in server code on every cart &amp; MCP call.
          </p>
        </div>

        <form onSubmit={onSubmit} className="card-surface rounded-2xl p-6 sm:p-7 space-y-5">
          {error && (
            <div className="rounded-lg border border-[var(--nonveg)]/25 bg-[var(--nonveg-soft)] px-3.5 py-2.5 text-[13px] text-[var(--nonveg)]">
              {error}
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--ink-muted)]">Full name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Priya Sharma"
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 text-[14px] outline-none focus:border-[var(--accent)] focus:bg-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--ink-muted)]">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="priya@example.com"
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 text-[14px] outline-none focus:border-[var(--accent)] focus:bg-white"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--ink-muted)]">Password (8+ chars)</label>
              <input
                type="password"
                minLength={8}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 text-[14px] outline-none focus:border-[var(--accent)] focus:bg-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--ink-muted)]">City</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 text-[14px] outline-none focus:border-[var(--accent)] focus:bg-white"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-[1fr_140px] gap-4">
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--ink-muted)]">
                Delivery address <span className="text-[var(--ink-subtle)]">(optional)</span>
              </label>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Default city address if blank"
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 text-[14px] outline-none focus:border-[var(--accent)] focus:bg-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--ink-muted)]">Budget (₹)</label>
              <input
                type="number"
                min={0}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 text-[14px] font-mono-tech outline-none focus:border-[var(--accent)] focus:bg-white"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-[12px] font-medium text-[var(--ink-muted)]">Dietary preference</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {DIET_OPTIONS.map((opt) => {
                const selected = diet === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDiet(opt.id)}
                    className={`rounded-xl border px-3 py-2 text-[13px] font-medium transition cursor-pointer ${
                      selected
                        ? "border-[var(--ink)] bg-[var(--ink)] text-[#faf7f2]"
                        : "border-[var(--line)] bg-[var(--bg)] text-[var(--ink-muted)] hover:border-[var(--line-strong)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-[12px] font-medium text-[var(--ink-muted)]">
              Allergens to block <span className="text-[var(--ink-subtle)]">(hard-enforced in code)</span>
            </label>
            <div className="flex flex-wrap gap-2">
              {ALLERGEN_OPTIONS.map((opt) => {
                const selected = allergens.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => toggleAllergen(opt.id)}
                    className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition cursor-pointer ${
                      selected
                        ? "border-[var(--nonveg)] bg-[var(--nonveg-soft)] text-[var(--nonveg)]"
                        : "border-[var(--line)] bg-[var(--surface)] text-[var(--ink-muted)] hover:border-[var(--line-strong)]"
                    }`}
                  >
                    {selected ? "× " : "+ "}
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3 text-[14px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60 transition cursor-pointer"
          >
            {submitting ? "Creating profile…" : "Create account & open Genie"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
