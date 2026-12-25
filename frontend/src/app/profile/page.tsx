"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ConnectAssistant } from "@/components/ConnectAssistant";
import { useAuth } from "@/components/AuthContext";
import { ALLERGEN_OPTIONS, ApiError, CITIES, DIET_OPTIONS, apiFetch } from "@/lib/api";

export default function ProfilePage() {
  const router = useRouter();
  const { user, loading, refreshUser } = useAuth();
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState("500");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !user) router.push("/login");
    if (user) {
      setName(user.name);
      setCity(user.city);
      setAddress(user.address);
      setDiet(user.diet);
      setAllergens(user.allergens || []);
      setBudget(String(user.default_budget ?? 500));
    }
  }, [user, loading, router]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      await apiFetch("/api/profile", {
        method: "PATCH",
        body: JSON.stringify({
          name,
          city,
          address,
          diet,
          allergens,
          default_budget: Math.max(0, Number(budget) || 0),
        }),
      });
      await refreshUser();
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-[680px] space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="font-mono-tech text-[10px] uppercase tracking-[0.16em] text-[var(--accent)]">
              Safety &amp; Delivery Settings
            </p>
            <h1 className="font-display text-3xl font-medium tracking-tight">Dining Profile</h1>
            <p className="text-[14px] text-[var(--ink-muted)]">
              Changes apply immediately to both Genie chat and every remote MCP call.
            </p>
          </div>
          <div className="hidden sm:flex items-center gap-1.5 rounded-full border border-[var(--shield)]/20 bg-[var(--shield-soft)] px-3 py-1 text-[11px] font-medium text-[var(--shield)]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Code-enforced
          </div>
        </div>

        <form onSubmit={saveProfile} className="card-surface rounded-2xl p-6 sm:p-7 space-y-5">
          {error && (
            <div className="rounded-lg border border-[var(--nonveg)]/25 bg-[var(--nonveg-soft)] px-3.5 py-2.5 text-[13px] text-[var(--nonveg)]">
              {error}
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--ink-muted)]">Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 text-[14px] outline-none focus:border-[var(--accent)] focus:bg-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--ink-muted)]">Email</label>
              <input
                disabled
                value={user?.email || ""}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface-warm)] px-3.5 py-2.5 text-[14px] text-[var(--ink-subtle)]"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-[1fr_160px] gap-4">
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--ink-muted)]">City</label>
              <select
                value={city}
                onChange={(e) => {
                  setCity(e.target.value);
                  // The saved address is in the old city, so ask for one in the new city.
                  if (user) setAddress(e.target.value === user.city ? user.address : "");
                }}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 text-[14px] outline-none focus:border-[var(--accent)] focus:bg-white"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--ink-muted)]">Default budget (₹)</label>
              <input
                type="number"
                min={0}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 text-[14px] font-mono-tech outline-none focus:border-[var(--accent)] focus:bg-white"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[12px] font-medium text-[var(--ink-muted)]">Delivery address</label>
            <textarea
              rows={2}
              required
              minLength={5}
              maxLength={300}
              placeholder={`Flat, street and area in ${city}`}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 text-[14px] outline-none focus:border-[var(--accent)] focus:bg-white"
            />
          </div>

          <div className="space-y-2">
            <label className="text-[12px] font-medium text-[var(--ink-muted)]">Dietary preference</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {DIET_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDiet(opt.id)}
                  className={`rounded-xl border px-3 py-2 text-[13px] font-medium transition cursor-pointer ${
                    diet === opt.id
                      ? "border-[var(--ink)] bg-[var(--ink)] text-[#faf7f2]"
                      : "border-[var(--line)] bg-[var(--bg)] text-[var(--ink-muted)] hover:border-[var(--line-strong)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-[12px] font-medium text-[var(--ink-muted)]">Avoided allergens</label>
            <div className="flex flex-wrap gap-2">
              {ALLERGEN_OPTIONS.map((opt) => {
                const selected = allergens.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      setAllergens((prev) =>
                        prev.includes(opt.id) ? prev.filter((a) => a !== opt.id) : [...prev, opt.id]
                      )
                    }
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

          {user?.untracked_allergens && user.untracked_allergens.length > 0 && (
            <p className="rounded-lg border border-[#b47412]/30 bg-[#fef6e7] px-3.5 py-2.5 text-[12.5px] text-[#7c4d07]">
              Menus have no ingredient data for {user.untracked_allergens.join(", ").replaceAll("_", " ")}. We can only
              block dishes named after it, so check with the kitchen before ordering.
            </p>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-[var(--line)]">
            <span className="font-mono-tech text-[11px] text-[var(--ink-subtle)]">
              Orders &gt; ₹2,000 always ask twice.
            </span>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60 transition cursor-pointer"
            >
              {saved && <Check className="h-4 w-4" />}
              {saving ? "Saving…" : saved ? "Saved" : "Save changes"}
            </button>
          </div>
        </form>

        {user && <ConnectAssistant />}
      </div>
    </AppShell>
  );
}
