import React from "react";
import { CheckCircle2, Clock } from "lucide-react";
import { Logo } from "@/components/AppShell";
import { DishArt } from "@/components/DishArt";
import { VegMark } from "@/components/DishInfo";
import { Bill } from "@/components/ui";

// A real dish from the catalogue, priced by the same rules as every order.
const EXAMPLE = { subtotal: 228, delivery_fee: 29, tax: 11, total: 268 };

/** Sign in and sign up: the form, beside an example of the thing it gets you. */
export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <main className="flex flex-col px-5 py-6 sm:px-10">
        <Logo />
        <div className="mx-auto flex w-full max-w-[460px] flex-1 flex-col justify-center py-10">{children}</div>
      </main>

      <aside className="relative hidden overflow-hidden bg-haldi px-12 lg:flex">
        <DishArt name="Masala Dosa" className="absolute -top-14 -right-14 size-64" />
        <DishArt name="Hyderabadi Chicken Biryani" className="absolute -bottom-16 -left-16 size-72" />
        <DishArt name="Pani Puri" className="absolute -right-10 bottom-10 size-44" />
        <DishArt name="Gulab Jamun" className="absolute top-8 -left-12 size-40" />
        <figure className="relative m-auto w-full max-w-[420px] space-y-5 py-12">
          <figcaption className="text-2xl text-balance" style={{ fontWeight: 760, fontStretch: "112%" }}>
            Say what you feel like eating. See the bill. Say yes.
          </figcaption>
          <div className="space-y-4 rounded-lg bg-surface p-5 shadow-overlay" aria-label="Example of an order">
            <p className="ml-auto w-fit max-w-[85%] rounded-lg rounded-br-sm bg-brand text-white px-4 py-2.5 text-sm">
              Something spicy under ₹300, no peanuts. I&apos;m vegetarian.
            </p>
            <p className="text-sm">This fits, and comes to ₹268 with delivery. Shall I order it?</p>
            <div className="rounded-lg border border-line-strong">
              <div className="flex items-start justify-between gap-3 px-4 pt-3.5">
                <div>
                  <p className="text-sm font-semibold">Royal Corner 4</p>
                  <p className="text-xs text-subtle">Biryani, Hyderabad</p>
                </div>
                <span className="inline-flex items-center gap-1 text-sm font-medium">
                  <Clock className="size-4 text-subtle" aria-hidden /> 35 min
                </span>
              </div>
              <p className="flex items-center gap-2 px-4 py-3 text-sm">
                <VegMark type="veg" />
                <span className="flex-1">1 × Veg Dum Biryani (Large)</span>₹228
              </p>
              <div className="border-t border-line px-4 py-3">
                <Bill pricing={EXAMPLE} />
              </div>
            </div>
            <p className="ml-auto w-fit rounded-lg rounded-br-sm bg-brand text-white px-4 py-2.5 text-sm">Yes</p>
            <p className="flex items-center gap-2 text-sm font-semibold text-veg">
              <CheckCircle2 className="size-4" aria-hidden /> Order placed
            </p>
          </div>
        </figure>
      </aside>
    </div>
  );
}
