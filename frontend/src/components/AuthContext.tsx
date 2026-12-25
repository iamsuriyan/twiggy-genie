"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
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

  const refreshCart = useCallback(async () => {
    try {
      const data = await apiFetch<CartState>("/api/cart");
      setCart(data);
      return data;
    } catch {
      setCart(null);
      return null;
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const data = await apiFetch<{ user: UserProfile }>("/api/auth/me");
      setUser(data.user);
      return data.user;
    } catch {
      setUser(null);
      setCart(null);
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const u = await refreshUser();
      if (active && u) {
        await refreshCart();
      }
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [refreshUser, refreshCart]);

  const logout = useCallback(async () => {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setUser(null);
    setCart(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, cart, refreshUser, refreshCart, setCart, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
