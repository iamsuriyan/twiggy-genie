"use client";

import { GenieFace } from "@/components/GenieFace";
import { Button } from "@/components/ui";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <div className="max-w-md space-y-3 text-center">
        <GenieFace mood="sorry" className="mx-auto size-32" />
        <h1 className="text-xl">Oops, something spilled</h1>
        <p className="text-sm text-muted">Your cart and orders are safe.</p>
        <Button onClick={reset}>Try again</Button>
      </div>
    </div>
  );
}
