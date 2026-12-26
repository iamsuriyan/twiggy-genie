import React from "react";

/** A settings group: what it is about on the left, its fields on the right. */
export function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-x-10 gap-y-5 rounded-lg bg-surface p-5 sm:p-7 lg:grid-cols-[260px_minmax(0,600px)]">
      <div className="space-y-1">
        <h2 className="text-lg">{title}</h2>
        <p className="text-sm text-muted">{description}</p>
      </div>
      <div className="space-y-5">{children}</div>
    </section>
  );
}
