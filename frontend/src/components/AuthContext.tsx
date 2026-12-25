"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { ApiError, apiFetch } from "@/lib/api";
import type { CartState, UserProfile } from "@/lib/types";

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  cart: CartState | null;
  refreshUser: () => Promise<UserProfile | null>;
  refreshCart: () => Promise<CartState | null>;
  setCart: React.Dispatch<React.SetStateAction<CartState | null>>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [cart, setCart] = useState<CartState | null>(null);
  const [loading, setLoading] = useState(true);
  // The server could not be reached, which is not the same as being signed out.
  const [unreachable, setUnreachable] = useState(false);

  const refreshCart = useCallback(async () => {
    try {
      const data = await apiFetch<CartState>("/api/cart");
      setCart(data);
      return data;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setCart(null);
      return null;
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const data = await apiFetch<{ user: UserProfile }>("/api/auth/me");
      setUser(data.user);
      setUnreachable(false);
      return data.user;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        setCart(null);
        setUnreachable(false);
      } else {
        setUnreachable(true);
      }
      return null;
    }
  }, []);

  const connect = useCallback(async () => {
    setLoading(true);
    if (await refreshUser()) await refreshCart();
    setLoading(false);
  }, [refreshUser, refreshCart]);

  useEffect(() => {
    connect();
  }, [connect]);

  const logout = useCallback(async () => {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setUser(null);
    setCart(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, cart, refreshUser, refreshCart, setCart, logout }}>
      {unreachable && !user ? (
        <div className="min-h-screen flex items-center justify-center bg-[var(--bg)] p-6">
          <div className="card-surface rounded-2xl p-8 max-w-md text-center space-y-3">
            <h1 className="font-display text-2xl">Can&apos;t reach Twiggy</h1>
            <p className="text-[13.5px] text-[var(--ink-muted)]">
              The server isn&apos;t responding. You have not been signed out.
            </p>
            <button
              type="button"
              disabled={loading}
              onClick={connect}
              className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              {loading ? "Reconnecting…" : "Try again"}
            </button>
          </div>
        </div>
      ) : (
        children
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
