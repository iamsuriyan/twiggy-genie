"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, MessageSquareText, ReceiptText, Settings2, ShoppingBag, Store } from "lucide-react";
import { useAuth } from "@/components/AuthContext";
import { CartPanel } from "@/components/CartPanel";
import { allergenName } from "@/components/DishInfo";
import { GenieFace } from "@/components/GenieFace";
import { STATUS } from "@/components/OrderCard";
import { useOrdering } from "@/components/OrderingContext";
import { Button, IconButton, Sheet, SheetHeader, buttonClass, cx } from "@/components/ui";
import { dietLabel } from "@/lib/api";
import { isActiveOrder } from "@/lib/useOrderStreams";

const NAV = [
  { href: "/", label: "Genie", icon: MessageSquareText },
  { href: "/restaurants", label: "Restaurants", icon: Store },
  { href: "/orders", label: "Orders", icon: ReceiptText },
  { href: "/profile", label: "Profile", icon: Settings2 },
];

export function Logo() {
  return (
    <Link href="/" className="inline-flex items-center gap-2.5 text-lg font-semibold">
      <GenieFace className="-mt-2 size-10" />
      <span style={{ fontWeight: 760, fontStretch: "112%" }}>Twiggy Genie</span>
    </Link>
  );
}

export function CartButton({ className }: { className?: string }) {
  const { itemCount, setCartOpen } = useOrdering();
  return (
    <Button
      variant={itemCount > 0 ? "primary" : "secondary"}
      onClick={() => setCartOpen(true)}
      className={className}
      aria-label={`Open cart, ${itemCount} ${itemCount === 1 ? "item" : "items"}`}
    >
      <ShoppingBag className="size-4" aria-hidden />
      Cart{itemCount > 0 && ` · ${itemCount}`}
    </Button>
  );
}

/**
 * The frame around every signed-in page. `fill` pages take exactly the screen and scroll inside
 * themselves.
 */
export function AppShell({
  children,
  fill = false,
}: {
  children: React.ReactNode;
  fill?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();
  const { cartOpen, setCartOpen, tracked } = useOrdering();
  const isCurrent = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  if (!user) {
    // Only shared group orders are open to visitors.
    return (
      <div className="min-h-dvh">
        <header className="bg-haldi">
          <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between px-4 sm:px-8">
            <Logo />
            <Link href="/login" className={buttonClass("secondary")}>
              Sign in
            </Link>
          </div>
        </header>
        <main className="mx-auto max-w-[1200px] px-4 py-6 sm:px-8 sm:py-8">{children}</main>
      </div>
    );
  }

  async function signOut() {
    await logout();
    router.push("/login");
  }

  return (
    <div className={cx("flex flex-col", fill ? "h-dvh overflow-hidden" : "min-h-dvh")}>
      <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-4 bg-haldi px-4 sm:px-6">
        <Logo />
        <nav aria-label="Main" className="hidden gap-1 lg:flex">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={isCurrent(href) ? "page" : undefined}
              className={cx(
                "flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors",
                isCurrent(href) ? "bg-surface text-brand" : "text-ink hover:bg-surface/45"
              )}
            >
              <Icon className="size-[18px]" aria-hidden />
              {label}
              {href === "/orders" && tracked && isActiveOrder(tracked) && (
                <span className="rounded-full bg-brand px-2 text-xs text-white">{STATUS[tracked.status].label}</span>
              )}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-1">
          <CartButton />
          <div className="ml-3 hidden max-w-[190px] text-right lg:block">
            <p className="truncate text-sm font-semibold">{user.name}</p>
            <p className="truncate text-xs">
              {dietLabel(user.diet)}
              {user.allergens.length > 0 && `, no ${user.allergens.map(allergenName).join(", ")}`}
            </p>
          </div>
          <IconButton label="Sign out" onClick={signOut} className="text-ink hover:bg-surface/45">
            <LogOut className="size-[18px]" aria-hidden />
          </IconButton>
        </div>
      </header>

        <main className={cx("flex-1", fill ? "flex min-h-0 flex-col" : "mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-8 lg:py-8")}>
          {children}
        </main>

        <nav aria-label="Main" className="sticky bottom-0 z-20 grid shrink-0 grid-cols-4 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={isCurrent(href) ? "page" : undefined}
              className={cx(
                "flex h-14 flex-col items-center justify-center gap-0.5 text-xs font-semibold",
                isCurrent(href) ? "text-brand [&_svg]:h-7 [&_svg]:w-12 [&_svg]:rounded-full [&_svg]:bg-haldi [&_svg]:p-1" : "text-subtle"
              )}
            >
              <Icon className="size-5" aria-hidden />
              {label}
            </Link>
          ))}
        </nav>

      <Sheet open={cartOpen} onClose={() => setCartOpen(false)} label="Cart">
        <SheetHeader onClose={() => setCartOpen(false)}>
          <h2 className="text-lg">Cart</h2>
        </SheetHeader>
        <CartPanel onNavigate={() => setCartOpen(false)} />
      </Sheet>
    </div>
  );
}
