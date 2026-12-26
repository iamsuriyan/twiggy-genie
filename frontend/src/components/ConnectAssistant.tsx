"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound } from "lucide-react";
import { Section } from "@/components/Section";
import { Alert, Button } from "@/components/ui";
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
    <Section
      title="Other AI assistants"
      description="Order from Claude, Cursor or any assistant that supports MCP. Your food rules and the bill check still apply."
    >
      {error && <Alert tone="error">{error}</Alert>}

      {config && (
        <div className="space-y-3 rounded-lg border border-brand-line bg-brand-soft p-4">
          <p className="text-sm font-medium">Copy this into your assistant&apos;s MCP settings now. It is shown only once.</p>
          <pre className="overflow-x-auto rounded-md bg-surface p-3 font-mono text-xs leading-relaxed">{config}</pre>
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              navigator.clipboard
                .writeText(config)
                .then(() => setCopied(true))
                .catch(() => setError("Could not copy. Select the text above instead."))
            }
          >
            {copied ? <Check className="size-4 text-veg" aria-hidden /> : <Copy className="size-4" aria-hidden />}
            {copied ? "Copied" : "Copy settings"}
          </Button>
        </div>
      )}

      {tokens.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <span>
                Added {formatDate(t.created_at)}
                {t.expires_at && <span className="text-muted">, works until {formatDate(t.expires_at)}</span>}
              </span>
              <Button
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await apiFetch(`/api/mcp-tokens/${t.id}`, { method: "DELETE" });
                    setNewToken(null);
                  })
                }
              >
                Disconnect
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Button
        variant="secondary"
        disabled={busy}
        onClick={() =>
          run(async () => {
            const created = await apiFetch<{ token: string }>("/api/mcp-tokens", { method: "POST" });
            setNewToken(created.token);
            setCopied(false);
          })
        }
      >
        <KeyRound className="size-4" aria-hidden />
        Connect an assistant
      </Button>
    </Section>
  );
}
