"use client";

import "./globals.css";
import { GenieFace } from "@/components/GenieFace";
import { Button } from "@/components/ui";

/** Shown when even the page frame fails, in place of the framework's own error screen. */
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>Twiggy Genie</title>
        <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
          <GenieFace mood="sorry" className="size-32" />
          <h1 className="text-xl">Oops, something spilled</h1>
          <p className="text-sm text-muted">Your cart and orders are safe.</p>
          <Button onClick={reset}>Try again</Button>
        </main>
      </body>
    </html>
  );
}
