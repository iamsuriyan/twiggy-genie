"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Clock,
  Compass,
  LogOut,
  MapPin,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  User as UserIcon,
} from "lucide-react";
import { useAuth } from "./AuthContext";

const NAV_ITEMS = [
  { href: "/", label: "Genie", icon: Sparkles },
  { href: "/restaurants", label: "Explore", icon: Compass },
  { href: "/orders", label: "Orders", icon: Clock },
  { href: "/profile", label: "Profile", icon: UserIcon },
];

export function AppShell({
  children,
  fullBleed = false,
}: {
  children: React.ReactNode;
  fullBleed?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, cart, logout } = useAuth();

  const itemCount = cart?.items?.reduce((sum, i) => sum + i.quantity, 0) || 0;

  return (
    // Full-bleed pages fill the screen exactly and scroll inside themselves, never the page.
    <div
      className={`flex flex-col bg-[var(--bg)] text-[var(--ink)] ${fullBleed ? "h-dvh overflow-hidden" : "min-h-screen"}`}
    >
      {/* Slim editorial top bar */}
      <header className="sticky top-0 z-30 h-14 shrink-0 border-b border-[var(--line)] bg-[var(--bg)]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-2.5 group">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-white shadow-xs transition-transform group-hover:scale-105">
                <span className="font-display text-lg font-semibold leading-none">T</span>
              </span>
              <div className="flex flex-col gap-1 leading-none">
                <span className="font-display text-[17px] font-semibold tracking-tight text-[var(--ink)]">
                  Twiggy Genie
                </span>
                <span className="font-mono-tech text-[9px] uppercase tracking-[0.14em] text-[var(--ink-subtle)]">
                  mcp kitchen
                </span>
              </div>
            </Link>

            <nav className="hidden md:flex items-center gap-1">
              {NAV_ITEMS.map((item) => {
                const active =
                  item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                      active
                        ? "bg-[var(--ink)] text-[#faf7f2]"
                        : "text-[var(--ink-muted)] hover:bg-[var(--surface-warm)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            {user && (
              <>
                <div className="hidden lg:flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1 text-[12px]">
                  <MapPin className="h-3.5 w-3.5 text-[var(--accent)]" />
                  <span className="font-medium">{user.city}</span>
                  <span className="text-[var(--line-strong)]">|</span>
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--shield)]" />
                  <span className="uppercase font-mono-tech text-[11px] font-medium text-[var(--shield)]">
                    {user.diet}
                  </span>
                  {user.allergens.length > 0 && (
                    <span className="rounded-full bg-[var(--nonveg-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--nonveg)]">
                      no {user.allergens.join(", ").replaceAll("_", " ")}
                    </span>
                  )}
                </div>

                {itemCount > 0 && (
                  <Link
                    href="/"
                    className="flex items-center gap-1.5 rounded-full border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3 py-1 text-[12px] font-semibold text-[var(--accent)]"
                  >
                    <ShoppingBag className="h-3.5 w-3.5" />
                    <span className="font-mono-tech">{itemCount}</span>
                  </Link>
                )}

                <button
                  onClick={async () => {
                    await logout();
                    router.push("/login");
                  }}
                  title="Sign out"
                  aria-label="Sign out"
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--surface)] text-[var(--ink-muted)] hover:border-[var(--line-strong)] hover:text-[var(--ink)] transition-colors cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </>
            )}

            {!user && (
              <div className="flex items-center gap-2">
                <Link
                  href="/login"
                  className="rounded-full px-3.5 py-1.5 text-[13px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]"
                >
                  Sign in
                </Link>
                <Link
                  href="/signup"
                  className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-[13px] font-medium text-white hover:bg-[var(--accent-hover)] transition-colors"
                >
                  Get started
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className={fullBleed ? "flex-1 min-h-0 flex flex-col" : "flex-1 mx-auto w-full max-w-[1320px] px-4 py-6 sm:px-6 sm:py-8"}>
        {children}
      </main>

      {/* Mobile bottom nav */}
      <nav className="sticky bottom-0 z-30 flex md:hidden items-center justify-around border-t border-[var(--line)] bg-[var(--surface)]/95 py-2 backdrop-blur-sm">
        {NAV_ITEMS.map((item) => {
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center gap-0.5 px-3 py-1 text-[11px] font-medium ${
                active ? "text-[var(--accent)]" : "text-[var(--ink-subtle)]"
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
