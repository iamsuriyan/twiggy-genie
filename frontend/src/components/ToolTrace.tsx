"use client";

import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, ShieldAlert, Wrench } from "lucide-react";
import type { ToolTraceEntry } from "@/lib/types";

export function ToolTrace({ trace }: { trace: ToolTraceEntry[] }) {
  const [open, setOpen] = useState(false);
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  if (!trace || trace.length === 0) return null;

  const hasInjection = trace.some((t) => t.security_flags && t.security_flags.length > 0);
  const hasBlocked = trace.some((t) => t.is_error);
  const totalMs = trace.reduce((sum, t) => sum + (t.latency_ms || 0), 0);

  return (
    <div className="mt-2.5 rounded-xl border border-[var(--line)] bg-[var(--surface-warm)]/65 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[var(--surface-warm)] transition-colors cursor-pointer"
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--ink-subtle)]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--ink-subtle)]" />
          )}
          <Wrench className="h-3 w-3 shrink-0 text-[var(--ink-subtle)]" />
          <span className="font-mono-tech text-[11px] font-medium text-[var(--ink-muted)]">
            {trace.length} MCP call{trace.length > 1 ? "s" : ""} · {totalMs}ms
          </span>
          {hasInjection && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#fef3e0] border border-[#b47412]/30 px-2 py-0.5 font-mono-tech text-[10px] font-medium text-[#8a5708]">
              <ShieldAlert className="h-3 w-3" />
              Untrusted text ignored
            </span>
          )}
          {hasBlocked && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--nonveg-soft)] px-2 py-0.5 font-mono-tech text-[10px] font-medium text-[var(--nonveg)]">
              <AlertTriangle className="h-3 w-3" />
              Guardrail blocked
            </span>
          )}
        </div>
        <span className="font-mono-tech text-[10px] text-[var(--ink-subtle)] shrink-0">
          {open ? "hide" : "trace"}
        </span>
      </button>

      {open && (
        <div className="divide-y divide-[var(--line)] border-t border-[var(--line)] bg-[var(--surface)]/80">
          {trace.map((entry, idx) => {
            const isExp = expandedIdx === idx;
            return (
              <div key={`${entry.tool}-${idx}`} className="px-3 py-2 text-[12px]">
                <button
                  type="button"
                  onClick={() => setExpandedIdx(isExp ? null : idx)}
                  className="w-full flex items-start justify-between gap-2 text-left cursor-pointer"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    {entry.is_error ? (
                      <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[var(--nonveg)]" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[var(--veg)]" />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono-tech text-[11px] font-semibold text-[var(--ink)]">
                          {entry.tool}
                        </span>
                        {entry.security_flags?.length > 0 && (
                          <span className="rounded bg-[#fef3e0] px-1.5 py-0.5 font-mono-tech text-[9px] text-[#8a5708]">
                            {entry.security_flags.join(", ")}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--ink-muted)] truncate">{entry.summary}</p>
                    </div>
                  </div>
                  <span className="font-mono-tech text-[10px] text-[var(--ink-subtle)] shrink-0">
                    {entry.latency_ms}ms
                  </span>
                </button>
                {isExp && (
                  <pre className="mt-2 overflow-x-auto rounded-lg bg-[#1c1814] p-2.5 font-mono-tech text-[10.5px] leading-relaxed text-[#f2ece2]">
                    {JSON.stringify(entry.args, null, 2)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
