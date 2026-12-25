"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, Trash2 } from "lucide-react";
import { ApiError, apiFetch } from "@/lib/api";

interface McpToken {
  id: string;
  created_at: string;
  expires_at: string | null;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** Create and revoke the tokens that let Claude, Cursor and similar apps order as this user. */
export function ConnectAssistant() {
  const [tokens, setTokens] = useState<McpToken[]>([]);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setTokens((await apiFetch<{ tokens: McpToken[] }>("/api/mcp-tokens")).tokens);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    run(async () => {});
  }, [run]);

  const config =
    newToken &&
    JSON.stringify(
      {
        mcpServers: {
          twiggy: {
            type: "http",
            url: `${window.location.origin}/mcp`,
            headers: { Authorization: `Bearer ${newToken}` },
          },
        },
      },
      null,
      2
    );

  return (
    <section className="card-surface rounded-2xl p-6 sm:p-7 space-y-4">
      <div className="space-y-1">
        <h2 className="font-display text-xl font-medium">Connect an AI assistant</h2>
        <p className="text-[13px] text-[var(--ink-muted)]">
          Order from Claude, Cursor or any MCP client. It gets your diet, allergen and confirmation rules, and cannot
          change them.
        </p>
      </div>

      {error && (
        <p className="rounded-lg border border-[var(--nonveg)]/25 bg-[var(--nonveg-soft)] px-3.5 py-2.5 text-[13px] text-[var(--nonveg)]">
          {error}
        </p>
      )}

      {config && (
        <div className="space-y-2 rounded-xl border border-[var(--shield)]/25 bg-[var(--shield-soft)] p-3.5">
          <p className="text-[12.5px] font-medium">
            Copy this into your assistant&apos;s MCP settings now. The token is not shown again.
          </p>
          <pre className="overflow-x-auto rounded-lg bg-[var(--surface)] p-3 font-mono-tech text-[11px]">{config}</pre>
          <button
            type="button"
            onClick={() =>
              navigator.clipboard
                ?.writeText(config)
                .then(() => setCopied(true))
                .catch(() => setError("Couldn't copy. Select the text above instead."))
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-1.5 text-[12px] font-medium cursor-pointer"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[var(--veg)]" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy settings"}
          </button>
        </div>
      )}

      {tokens.map((t) => (
        <div key={t.id} className="flex items-center justify-between border-b border-[var(--line)] pb-2 text-[12.5px]">
          <span className="text-[var(--ink-muted)]">
            Created {formatDate(t.created_at)}
            {t.expires_at && ` · expires ${formatDate(t.expires_at)}`}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await apiFetch(`/api/mcp-tokens/${t.id}`, { method: "DELETE" });
                setNewToken(null);
              })
            }
            className="inline-flex items-center gap-1 text-[var(--nonveg)] disabled:opacity-50 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Revoke
          </button>
        </div>
      ))}

      <button
        type="button"
        disabled={busy}
        onClick={() =>
          run(async () => {
            const created = await apiFetch<{ token: string }>("/api/mcp-tokens", { method: "POST" });
            setNewToken(created.token);
            setCopied(false);
          })
        }
        className="inline-flex items-center gap-2 rounded-xl bg-[var(--ink)] px-4 py-2.5 text-[13px] font-semibold text-[#faf7f2] hover:bg-[var(--accent)] disabled:opacity-50 cursor-pointer"
      >
        <KeyRound className="h-4 w-4" />
        Create connection
      </button>
    </section>
  );
}
