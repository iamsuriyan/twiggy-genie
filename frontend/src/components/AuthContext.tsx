"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { ApiError, apiFetch } from "@/lib/api";
import { Button } from "@/components/ui";
import type { UserProfile } from "@/lib/types";

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  refreshUser: () => Promise<UserProfile | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  // The server could not be reached, which is not the same as being signed out.
  const [unreachable, setUnreachable] = useState(false);

  const refreshUser = useCallback(async () => {
    try {
      const data = await apiFetch<{ user: UserProfile }>("/api/auth/me");
      setUser(data.user);
      setUnreachable(false);
      return data.user;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        setUnreachable(false);
      } else {
        setUnreachable(true);
      }
      return null;
    }
  }, []);

  const connect = useCallback(async () => {
    setLoading(true);
    await refreshUser();
    setLoading(false);
  }, [refreshUser]);

  useEffect(() => {
    connect();
  }, [connect]);

  const logout = useCallback(async () => {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, refreshUser, logout }}>
      {unreachable && !user ? (
        <div className="flex min-h-dvh items-center justify-center p-6">
          <div className="max-w-md space-y-3 text-center">
            <h1 className="text-xl">Can&apos;t reach Twiggy</h1>
            <p className="text-sm text-muted">The server isn&apos;t responding. You are still signed in.</p>
            <Button busy={loading} onClick={connect}>
              {loading ? "Reconnecting" : "Try again"}
            </Button>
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
