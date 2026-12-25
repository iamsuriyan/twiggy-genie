"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ShieldCheck, Sparkles, Utensils } from "lucide-react";
import { useAuth } from "@/components/AuthContext";
import { ApiError, DEMO_ACCOUNTS, apiFetch } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const { refreshUser, refreshCart } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submitLogin(e?: React.FormEvent, overrideEmail?: string, overridePassword?: string) {
    e?.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: overrideEmail ?? email,
          password: overridePassword ?? password,
        }),
      });
      await refreshUser();
      await refreshCart();
      router.push("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-[1.08fr_1fr] bg-[var(--bg)]">
      {/* Editorial Left Column */}
      <aside className="hidden lg:flex flex-col justify-between border-r border-[var(--line)] bg-[#f4eee4] p-12 editorial-dots">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--accent)] text-white">
            <span className="font-display text-xl font-semibold leading-none">T</span>
          </span>
          <span className="font-display text-xl font-semibold tracking-tight">Twiggy Genie</span>
        </div>

        <div className="max-w-lg space-y-6">
          <p className="font-mono-tech text-[11px] uppercase tracking-[0.16em] text-[var(--accent)]">
            India&apos;s MCP-Native Food Desk
          </p>
          <h1 className="font-display text-[46px] font-medium leading-[1.08] tracking-tight text-[var(--ink)]">
            Order boldly.
            <br />
            Every guardrail runs in{" "}
            <span className="italic text-[var(--accent)]">code</span>.
          </h1>
          <p className="text-[15px] leading-relaxed text-[var(--ink-muted)]">
            120 kitchens and 3,000 dishes across 6 cities — exposed identically over remote MCP and
            Twiggy&apos;s streaming Genie chat. Allergens, diet rules, closed restaurants, and
            orders above ₹2,000 are enforced in Postgres transactions, never just prompts.
          </p>
          <div className="grid grid-cols-3 gap-3 pt-2">
            {[
              { icon: ShieldCheck, label: "Allergen Firewall", sub: "Zero silent leaks" },
              { icon: Sparkles, label: "Two-Phase Confirm", sub: "SHA-256 bound ID" },
              { icon: Utensils, label: "120 Kitchens", sub: "6 Indian cities" },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-[var(--line)] bg-[var(--surface)]/80 p-3.5"
              >
                <item.icon className="h-4 w-4 text-[var(--accent)] mb-2" />
                <div className="text-[12px] font-semibold">{item.label}</div>
                <div className="text-[11px] text-[var(--ink-subtle)]">{item.sub}</div>
              </div>
            ))}
          </div>
        </div>

        <p className="font-mono-tech text-[11px] text-[var(--ink-subtle)]">
          Bengaluru · Mumbai · Delhi · Hyderabad · Pune · Chennai
        </p>
      </aside>

      {/* Right Auth Form */}
      <main className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-[420px] space-y-7">
          <div className="space-y-1.5">
            <div className="lg:hidden flex items-center gap-2 mb-5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-white">
                <span className="font-display text-lg font-semibold leading-none">T</span>
              </span>
              <span className="font-display text-lg font-semibold">Twiggy Genie</span>
            </div>
            <h2 className="font-display text-3xl font-medium tracking-tight">Welcome back</h2>
            <p className="text-[14px] text-[var(--ink-muted)]">
              Sign in with your account or try a seeded demo profile below.
            </p>
          </div>

          <form onSubmit={submitLogin} className="card-surface rounded-2xl p-6 space-y-4">
            {error && (
              <div className="rounded-lg border border-[var(--nonveg)]/25 bg-[var(--nonveg-soft)] px-3.5 py-2.5 text-[13px] text-[var(--nonveg)]">
                {error}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--ink-muted)]">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 text-[14px] outline-none transition focus:border-[var(--accent)] focus:bg-white"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[12px] font-medium text-[var(--ink-muted)]">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 text-[14px] outline-none transition focus:border-[var(--accent)] focus:bg-white"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-[14px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {submitting ? "Signing in…" : "Sign in"}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          {/* One-click demo accounts */}
          <div className="space-y-2.5">
            <p className="font-mono-tech text-[10px] uppercase tracking-[0.14em] text-[var(--ink-subtle)]">
              Instant demo accounts (with past orders)
            </p>
            <div className="space-y-2">
              {DEMO_ACCOUNTS.map((acct) => (
                <button
                  key={acct.email}
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setEmail(acct.email);
                    setPassword(acct.password);
                    submitLogin(undefined, acct.email, acct.password);
                  }}
                  className="w-full flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3 text-left transition hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)]/40 cursor-pointer"
                >
                  <div>
                    <div className="text-[13px] font-semibold text-[var(--ink)]">{acct.name}</div>
                    <div className="font-mono-tech text-[11px] text-[var(--ink-subtle)]">
                      {acct.meta}
                    </div>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 text-[var(--ink-subtle)]" />
                </button>
              ))}
            </div>
          </div>

          <p className="text-center text-[13px] text-[var(--ink-muted)]">
            New to Twiggy Genie?{" "}
            <Link href="/signup" className="font-semibold text-[var(--accent)] hover:underline">
              Create an account
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
