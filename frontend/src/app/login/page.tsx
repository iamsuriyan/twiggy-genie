"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Loader2 } from "lucide-react";
import { useAuth } from "@/components/AuthContext";
import { AuthFrame } from "@/components/AuthFrame";
import { Alert, Button, Field, inputClass } from "@/components/ui";
import { ApiError, DEMO_ACCOUNTS, apiFetch } from "@/lib/api";
import { useReady } from "@/lib/useReady";

export default function LoginPage() {
  const router = useRouter();
  const ready = useReady();
  const { user, refreshUser } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<string | null>(null);

  useEffect(() => {
    if (user) router.replace("/");
  }, [user, router]);

  async function signIn(credentials: { email: string; password: string }) {
    setError(null);
    setSubmitting(credentials.email);
    try {
      await apiFetch("/api/auth/login", { method: "POST", body: JSON.stringify(credentials) });
      await refreshUser();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in.");
      setSubmitting(null);
    }
  }

  return (
    <AuthFrame>
      <div className="space-y-8">
        <div className="space-y-1">
          <h1 className="text-2xl">Sign in</h1>
          <p className="text-sm text-muted">
            New here?{" "}
            <Link href="/signup" className="font-semibold text-brand hover:underline">
              Create an account
            </Link>
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            signIn({ email, password });
          }}
          className="space-y-4"
        >
          {error && <Alert tone="error">{error}</Alert>}
          <Field label="Email">
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label="Password">
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Button type="submit" size="lg" className="w-full" busy={submitting !== null && submitting === email} disabled={!ready || submitting !== null}>
            Sign in
          </Button>
        </form>

        <section className="space-y-3">
          <h2 className="text-base">Or look around with a demo account</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {DEMO_ACCOUNTS.map((account) => (
              <li key={account.email}>
                <button
                  type="button"
                  disabled={!ready || submitting !== null}
                  onClick={() => signIn({ email: account.email, password: account.password })}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-brand-soft disabled:opacity-60"
                >
                  <span>
                    <span className="block text-sm font-medium">{account.name}</span>
                    <span className="block text-xs text-muted">{account.meta}</span>
                  </span>
                  {submitting === account.email ? (
                    <Loader2 className="size-4 animate-spin text-brand" aria-hidden />
                  ) : (
                    <ChevronRight className="size-4 text-subtle" aria-hidden />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </AuthFrame>
  );
}
