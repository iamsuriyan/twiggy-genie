"use client";

import Link from "next/link";
import { buttonClass } from "@/components/ui";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <div className="max-w-md space-y-3 text-center">
        <h1 className="text-xl">There&apos;s nothing at this address</h1>
        <p className="text-sm text-muted">The link may be old or mistyped.</p>
        <Link href="/" className={buttonClass()}>
          Go to Genie
        </Link>
      </div>
    </div>
  );
}
