"use client";

import React, { useEffect, useRef } from "react";
import { GenieFace } from "@/components/GenieFace";
import { AlertTriangle, CheckCircle2, Info, Loader2, OctagonAlert, X } from "lucide-react";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

const BUTTON = {
  primary: "bg-brand text-white hover:bg-brand-hover",
  secondary: "border border-line-strong bg-surface text-ink hover:border-subtle hover:bg-canvas",
  quiet: "text-muted hover:bg-sunk hover:text-ink",
  danger: "border border-nonveg-line bg-surface text-nonveg hover:bg-nonveg-soft",
} as const;

const BUTTON_SIZE = { sm: "h-8 px-3 text-xs", md: "h-10 px-4 text-sm", lg: "h-11 px-5 text-sm" } as const;

export function buttonClass(
  variant: keyof typeof BUTTON = "primary",
  size: keyof typeof BUTTON_SIZE = "md",
  className?: string
): string {
  return cx(
    "inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap transition-colors disabled:opacity-50",
    BUTTON[variant],
    BUTTON_SIZE[size],
    className
  );
}

export function Button({
  variant = "primary",
  size = "md",
  busy = false,
  className,
  children,
  disabled,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof BUTTON;
  size?: keyof typeof BUTTON_SIZE;
  busy?: boolean;
}) {
  return (
    <button type="button" {...rest} disabled={disabled || busy} className={buttonClass(variant, size, className)}>
      {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={cx(
        "inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-sunk hover:text-ink disabled:opacity-40",
        className
      )}
    >
      {children}
    </button>
  );
}

/** `inputClass` fills its container; `controlClass` is as wide as its content. */
export const controlClass =
  "h-10 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink outline-none transition-colors placeholder:text-subtle hover:border-subtle focus:border-brand focus:ring-1 focus:ring-brand disabled:bg-sunk disabled:text-subtle";
export const inputClass = `w-full ${controlClass}`;

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cx("block cursor-auto space-y-1.5", className)}>
      <span className="block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="block text-xs text-subtle">{hint}</span>}
    </label>
  );
}

/** One choice out of a few. */
export function ChoiceGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: string;
  onChange: (id: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {options.map((option) => {
        const selected = value === option.id;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option.id)}
            className={cx(
              "h-10 rounded-md border px-3 text-sm font-medium transition-colors",
              selected
                ? "border-brand bg-brand-soft text-brand ring-1 ring-brand"
                : "border-line-strong bg-surface text-muted hover:border-subtle hover:text-ink"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function Chip({
  selected,
  onClick,
  children,
  tone = "brand",
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
  tone?: "brand" | "block";
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cx(
        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors",
        selected
          ? tone === "block"
            ? "border-nonveg bg-nonveg-soft text-nonveg"
            : "border-brand bg-brand-soft text-brand"
          : "border-line-strong bg-surface text-muted hover:border-subtle hover:text-ink"
      )}
    >
      {children}
    </button>
  );
}

const ALERT = {
  error: { box: "border-nonveg-line bg-nonveg-soft text-nonveg", icon: OctagonAlert },
  caution: { box: "border-caution-line bg-caution-soft text-caution", icon: AlertTriangle },
  success: { box: "border-veg-line bg-veg-soft text-veg", icon: CheckCircle2 },
  info: { box: "border-line bg-canvas text-muted", icon: Info },
} as const;

export function Alert({
  tone,
  children,
  onDismiss,
  className,
}: {
  tone: keyof typeof ALERT;
  children: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
}) {
  const { box, icon: Icon } = ALERT[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cx("flex items-start gap-2 rounded-md border px-3 py-2 text-sm", box, className)}
    >
      <Icon className="mt-[3px] size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
      {onDismiss && (
        <button type="button" onClick={onDismiss} aria-label="Dismiss" className="-m-1 rounded-sm p-1 hover:opacity-70">
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "brand" | "veg" | "nonveg" | "caution";
  children: React.ReactNode;
}) {
  const tones = {
    neutral: "bg-sunk text-muted",
    brand: "bg-brand-soft text-brand",
    veg: "bg-veg-soft text-veg",
    nonveg: "bg-nonveg-soft text-nonveg",
    caution: "bg-caution-soft text-caution",
  };
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs font-medium whitespace-nowrap",
        tones[tone]
      )}
    >
      {children}
    </span>
  );
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg bg-surface px-6 py-12 text-center">
      <GenieFace mood="sorry" className="size-24" />
      <h2 className="text-lg">{title}</h2>
      <p className="max-w-sm text-sm text-muted">{children}</p>
      {action}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="space-y-1">
        <h1 className="text-2xl">{title}</h1>
        {description && <p className="text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex justify-center py-20" role="status" aria-label={label}>
      <Loader2 className="size-6 animate-spin text-brand" aria-hidden />
    </div>
  );
}

export function Sheet({
  open,
  onClose,
  label,
  side = "right",
  width,
  children,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  side?: "left" | "right";
  width?: number;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      data-side={side}
      className="sheet"
      style={width ? ({ "--sheet-width": `${width}px` } as React.CSSProperties) : undefined}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      {open && <div className="flex h-full flex-col">{children}</div>}
    </dialog>
  );
}

export function SheetHeader({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
      <div className="min-w-0 flex-1">{children}</div>
      <IconButton label="Close" onClick={onClose} className="-mt-1 -mr-2">
        <X className="size-5" aria-hidden />
      </IconButton>
    </div>
  );
}

/** Budget and delivery warnings. The large-order one is left out where a checkbox already asks about it. */
export function orderWarnings(
  budget: { budget: number | null; over_by: number },
  total: number,
  notices: string[] | undefined
): string[] {
  const over =
    budget.over_by > 0 && budget.budget !== null
      ? [`${rupees(total)} is ${rupees(budget.over_by)} over your usual budget of ${rupees(budget.budget)}.`]
      : [];
  return [...over, ...(notices ?? [])];
}

export function rupees(amount: number): string {
  return `₹${amount.toLocaleString("en-IN")}`;
}

export function Bill({
  pricing,
  totalLabel = "To pay",
}: {
  pricing: { subtotal: number; delivery_fee: number; tax: number; total: number };
  totalLabel?: string;
}) {
  const row = "flex justify-between gap-4";
  return (
    <dl className="space-y-1.5 text-sm text-muted">
      <div className={row}>
        <dt>Items</dt>
        <dd>{rupees(pricing.subtotal)}</dd>
      </div>
      <div className={row}>
        <dt>Delivery</dt>
        <dd>{pricing.delivery_fee === 0 ? "Free" : rupees(pricing.delivery_fee)}</dd>
      </div>
      <div className={row}>
        <dt>GST (5%)</dt>
        <dd>{rupees(pricing.tax)}</dd>
      </div>
      <div className={cx(row, "border-t border-line pt-2 text-base font-semibold text-ink")}>
        <dt>{totalLabel}</dt>
        <dd>{rupees(pricing.total)}</dd>
      </div>
    </dl>
  );
}
