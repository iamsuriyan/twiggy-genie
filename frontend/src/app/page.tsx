"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CloudSun,
  History,
  Loader2,
  Plus,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { LiveCartDrawer } from "@/components/LiveCartDrawer";
import { OrderTimeline } from "@/components/OrderTimeline";
import { PreviewConfirmCard } from "@/components/PreviewConfirmCard";
import { SafeMessageText } from "@/components/SafeMessageText";
import { ToolTrace } from "@/components/ToolTrace";
import { VoiceButtons, speakText } from "@/components/VoiceControls";
import { ApiError, apiFetch, isAbortError, streamPostSSE } from "@/lib/api";
import type {
  CartState,
  ChatMessageItem,
  OrderRecord,
  PastPreferences,
  PreviewOrderData,
  ToolTraceEntry,
} from "@/lib/types";
import { isActiveOrder, useOrderStreams } from "@/lib/useOrderStreams";

const QUICK_PROMPTS = [
  "Order something spicy under ₹300 that arrives in 35 min",
  "Suggest a light dinner within my budget",
  "Kuch veg aur kam teekha, bina peanut ke batao",
  "Show me top rated restaurants near me",
];

export default function GenieWorkspacePage() {
  const router = useRouter();
  const { user, loading, cart, setCart, refreshCart } = useAuth();

  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<{ id: string; title: string; updated_at: string }[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [cartSheetOpen, setCartSheetOpen] = useState(false);

  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [liveTrace, setLiveTrace] = useState<ToolTraceEntry[]>([]);
  const [liveText, setLiveText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [confirmedIds, setConfirmedIds] = useState<Set<string>>(new Set());

  const [prefs, setPrefs] = useState<PastPreferences | null>(null);
  const [contextual, setContextual] = useState<{
    headline: string;
    reason: string;
    prompt: string;
    weather?: { temp_c: number | null; condition: string } | null;
  } | null>(null);
  const [activeOrder, setActiveOrder] = useState<OrderRecord | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  // The turn being streamed. Leaving the conversation aborts it, so its events cannot land in another.
  const turnRef = useRef<AbortController | null>(null);

  useEffect(() => () => turnRef.current?.abort(), []);

  useEffect(() => {
    if (!loading && !user) router.push("/login");
  }, [loading, user, router]);

  useEffect(() => {
    if (!user) return;
    apiFetch<{ sessions: { id: string; title: string; updated_at: string }[] }>("/api/chat/sessions")
      .then((d) => setSessions(d.sessions))
      .catch(() => {});
    apiFetch<{
      headline: string;
      reason: string;
      prompt: string;
      weather?: { temp_c: number | null; condition: string } | null;
      preferences: PastPreferences;
    }>("/api/suggestions")
      .then((d) => {
        setContextual({ headline: d.headline, reason: d.reason, prompt: d.prompt, weather: d.weather });
        setPrefs(d.preferences);
      })
      .catch(() => {
        apiFetch<PastPreferences>("/api/preferences")
          .then((d) => setPrefs(d))
          .catch(() => {});
      });
    apiFetch<{ orders: OrderRecord[] }>("/api/orders?limit=30")
      .then((d) => {
        const running = d.orders.find(isActiveOrder);
        if (running) setActiveOrder(running);
        // Previews in reopened chats that already became orders must not offer to order again.
        setConfirmedIds((prev) => new Set([...prev, ...d.orders.map((o) => o.confirmation_id)]));
      })
      .catch(() => {});
  }, [user]);

  // G3: Live SSE order tracking pushed directly into chat workspace
  useOrderStreams(activeOrder && isActiveOrder(activeOrder) ? [activeOrder.order_id] : [], setActiveOrder);

  useEffect(() => {
    const box = scrollRef.current;
    if (messages.length || sending) box?.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
  }, [messages, liveTrace, sending, activeOrder?.order_id]);

  // Follow a reply as it is written, unless the reader has scrolled up.
  useEffect(() => {
    const box = scrollRef.current;
    if (box && liveText && box.scrollHeight - box.scrollTop - box.clientHeight < 160) box.scrollTop = box.scrollHeight;
  }, [liveText]);

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || sending) return;
      setError(null);
      setInput("");
      setSending(true);
      setLiveTrace([]);
      setLiveText("");
      const turn = new AbortController();
      turnRef.current = turn;

      const userItem: ChatMessageItem = {
        id: `u-${Date.now()}`,
        role: "user",
        content: trimmed,
      };
      setMessages((prev) => [...prev, userItem]);

      try {
        await streamPostSSE(
          "/api/chat",
          { message: trimmed, session_id: sessionId || undefined },
          ({ event, data }) => {
            if (turn.signal.aborted) return;
            if (event === "session") {
              const payload = data as { session_id: string };
              setSessionId(payload.session_id);
            } else if (event === "trace") {
              setLiveTrace((prev) => [...prev, data as ToolTraceEntry]);
            } else if (event === "token") {
              setLiveText((prev) => prev + (data as { text: string }).text);
            } else if (event === "token_reset") {
              setLiveText("");
            } else if (event === "cart_updated") {
              const c = data as CartState;
              if (c.empty) refreshCart();
              else setCart(c);
            } else if (event === "order_placed") {
              const order = data as OrderRecord;
              setActiveOrder(order);
              setConfirmedIds((prev) => new Set(prev).add(order.confirmation_id));
              refreshCart();
            } else if (event === "done") {
              const done = data as {
                reply: string;
                tool_trace: ToolTraceEntry[];
                preview_data?: PreviewOrderData | null;
                placed_order?: OrderRecord | null;
              };
              setMessages((prev) => [
                ...prev,
                {
                  id: `a-${Date.now()}`,
                  role: "assistant",
                  content: done.reply,
                  tool_trace: done.tool_trace || [],
                  preview_data: done.preview_data || null,
                },
              ]);
              setLiveTrace([]);
              setLiveText("");
              if (ttsEnabled && done.reply) speakText(done.reply);
              if (done.placed_order) setActiveOrder(done.placed_order);
              apiFetch<{ sessions: { id: string; title: string; updated_at: string }[] }>(
                "/api/chat/sessions"
              )
                .then((d) => setSessions(d.sessions))
                .catch(() => {});
            } else if (event === "error") {
              const err = data as { message?: string };
              setError(err.message || "Genie encountered an error. Please try again.");
            }
          },
          turn.signal
        );
      } catch (err) {
        if (isAbortError(err)) return;
        setError(err instanceof ApiError ? err.message : "Connection lost. Check your cart before sending that again.");
        refreshCart();
      } finally {
        // A newer turn may already own this state.
        if (turnRef.current === turn) {
          turnRef.current = null;
          setSending(false);
          setLiveTrace([]);
          setLiveText("");
        }
      }
    },
    [sending, sessionId, setCart, refreshCart, ttsEnabled]
  );

  function leaveTurn() {
    turnRef.current?.abort();
    turnRef.current = null;
    setSending(false);
    setLiveTrace([]);
    setLiveText("");
  }

  async function loadSession(id: string) {
    leaveTurn();
    setError(null);
    try {
      const data = await apiFetch<{ messages: ChatMessageItem[] }>(`/api/chat/sessions/${id}`);
      leaveTurn(); // A message may have been sent while this chat was loading.
      setSessionId(id);
      setMessages(data.messages);
      setHistoryOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not open that chat.");
    }
  }

  function startNewChat() {
    leaveTurn();
    setSessionId(null);
    setMessages([]);
    setError(null);
    setHistoryOpen(false);
  }

  async function handleConfirmOrder(confirmationId: string, highValueConfirmed: boolean) {
    setBusyAction(true);
    setError(null);
    try {
      const order = await apiFetch<OrderRecord>("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          confirmation_id: confirmationId,
          high_value_confirmed: highValueConfirmed,
        }),
      });
      setConfirmedIds((prev) => new Set(prev).add(confirmationId));
      setActiveOrder(order);
      await refreshCart();
      setMessages((prev) => [
        ...prev,
        {
          id: `sys-${Date.now()}`,
          role: "assistant",
          content: `Order **${order.order_id}** placed from **${order.restaurant.name}** for **₹${order.total}**. Estimated arrival in **${order.eta_minutes} min**. Tracking live below!`,
        },
      ]);
    } catch (err) {
      if (err instanceof ApiError && err.code === "CONFIRMATION_ALREADY_USED" && err.details?.order_id) {
        // The first tap went through even though its response was lost.
        setConfirmedIds((prev) => new Set(prev).add(confirmationId));
        await refreshCart();
        return;
      }
      setError(err instanceof ApiError ? err.message : "Could not place order.");
    } finally {
      setBusyAction(false);
    }
  }

  async function handleCartUpdate(dishId: string, qty: number) {
    setBusyAction(true);
    try {
      const updated = await apiFetch<CartState>(`/api/cart/items/${dishId}`, {
        method: "PATCH",
        body: JSON.stringify({ quantity: qty }),
      });
      setCart(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update cart.");
    } finally {
      setBusyAction(false);
    }
  }

  async function handleCartRemove(dishId: string) {
    setBusyAction(true);
    try {
      const updated = await apiFetch<CartState>(`/api/cart/items/${dishId}`, { method: "DELETE" });
      setCart(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not remove that dish.");
    } finally {
      setBusyAction(false);
    }
  }

  async function handleCartClear() {
    setBusyAction(true);
    try {
      const updated = await apiFetch<CartState>("/api/cart", { method: "DELETE" });
      setCart(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not clear the cart.");
    } finally {
      setBusyAction(false);
    }
  }

  async function handleManualPreview() {
    setBusyAction(true);
    setError(null);
    try {
      const preview = await apiFetch<PreviewOrderData>("/api/orders/preview", { method: "POST", body: "{}" });
      setCartSheetOpen(false);
      setMessages((prev) => [
        ...prev,
        {
          id: `prev-${Date.now()}`,
          role: "assistant",
          content: "Here's your receipt preview. Please confirm below when you're ready to place the order.",
          preview_data: preview,
        },
      ]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not preview order.");
    } finally {
      setBusyAction(false);
    }
  }

  async function handleCancelActive(orderId: string) {
    setBusyAction(true);
    try {
      const updated = await apiFetch<OrderRecord>(`/api/orders/${orderId}/cancel`, {
        method: "POST",
        body: "{}",
      });
      setActiveOrder(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not cancel order.");
    } finally {
      setBusyAction(false);
    }
  }

  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg)]">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
      </div>
    );
  }

  const latestPreviewId = messages.findLast((m) => m.preview_data)?.preview_data?.confirmation_id;
  const cartCount = cart?.items?.reduce((s, i) => s + i.quantity, 0) || 0;

  return (
    <AppShell fullBleed>
      <div className="flex-1 min-h-0 grid grid-rows-[minmax(0,1fr)] lg:grid-cols-[1fr_360px] relative">
        {/* Main Genie Chat Column */}
        <section className="flex flex-col min-w-0 h-full">
          {/* Sub-bar */}
          <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--bg)]/90 px-4 sm:px-6 py-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setHistoryOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1 text-[12px] font-medium text-[var(--ink-muted)] hover:border-[var(--line-strong)] cursor-pointer"
              >
                <History className="h-3.5 w-3.5" />
                Chats
              </button>
              <button
                type="button"
                onClick={startNewChat}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1 text-[12px] font-medium text-[var(--ink-muted)] hover:border-[var(--line-strong)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                New
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="hidden sm:inline-flex items-center gap-1 font-mono-tech text-[10.5px] text-[var(--shield)]">
                <ShieldCheck className="h-3.5 w-3.5" />
                {user.city} · {user.diet.toUpperCase()} · ₹{user.default_budget}
              </span>
              <button
                type="button"
                onClick={() => setCartSheetOpen(true)}
                className="lg:hidden inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-3 py-1 text-[12px] font-medium text-[#faf7f2]"
              >
                <ShoppingBag className="h-3.5 w-3.5" />
                Cart {cartCount > 0 ? `(${cartCount})` : ""}
              </button>
            </div>
          </div>

          {/* Slide-out history popover */}
          {historyOpen && (
            <div className="border-b border-[var(--line)] bg-[var(--surface)] px-4 sm:px-6 py-3 max-h-56 overflow-y-auto space-y-1.5">
              {sessions.length === 0 ? (
                <p className="text-[12px] text-[var(--ink-subtle)]">No past chats yet.</p>
              ) : (
                sessions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => loadSession(s.id)}
                    className={`w-full text-left rounded-lg px-3 py-2 text-[13px] transition cursor-pointer ${
                      sessionId === s.id
                        ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                        : "hover:bg-[var(--surface-warm)] text-[var(--ink-muted)]"
                    }`}
                  >
                    {s.title}
                  </button>
                ))
              )}
            </div>
          )}

          {/* Message stream */}
          <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-6">
            <div className="mx-auto max-w-[760px] space-y-5">
              {messages.length === 0 && (
                <div className="pt-6 sm:pt-12 space-y-6">
                  <div className="space-y-2">
                    <p className="font-mono-tech text-[10.5px] uppercase tracking-[0.16em] text-[var(--accent)]">
                      Genie Desk · Connected to /mcp
                    </p>
                    <h1 className="font-display text-3xl sm:text-4xl font-medium tracking-tight leading-[1.12]">
                      What sounds good in {user.city}, {user.name.split(" ")[0]}?
                    </h1>
                    <p className="text-[14.5px] text-[var(--ink-muted)] max-w-xl">
                      Ask in English or Hinglish. I filter by your{" "}
                      <strong className="font-medium text-[var(--ink)]">{user.diet}</strong> diet
                      {user.allergens.length > 0
                        ? `, block ${user.allergens.join(", ").replaceAll("_", " ")} in code,`
                        : ","}{" "}
                      and always preview your bill before ordering.
                    </p>
                  </div>

                  {/* Bonus: Weather & IST time-of-day contextual suggestion */}
                  {contextual && (
                    <button
                      type="button"
                      onClick={() => sendMessage(contextual.prompt)}
                      className="w-full flex items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[#f4eee4]/80 px-4 py-3 text-left hover:border-[var(--accent)]/50 transition cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white border border-[var(--line)] text-[var(--accent)]">
                          <CloudSun className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-[var(--ink)] truncate">
                            {contextual.headline}
                          </div>
                          <div className="text-[12px] text-[var(--ink-muted)] truncate">
                            {contextual.reason}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono-tech text-[10px] uppercase tracking-wider text-[var(--accent)] shrink-0">
                        Try →
                      </span>
                    </button>
                  )}

                  {/* G2 Past order memory quick chip */}
                  {prefs?.has_history && prefs.usual && (
                    <button
                      type="button"
                      onClick={() =>
                        sendMessage(
                          `Order my usual: ${prefs.usual!.name} from ${prefs.usual!.restaurant_name}`
                        )
                      }
                      className="inline-flex items-center gap-2.5 rounded-2xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-4 py-2.5 text-left transition hover:border-[var(--accent)] cursor-pointer"
                    >
                      <Sparkles className="h-4 w-4 text-[var(--accent)] shrink-0" />
                      <div>
                        <div className="font-mono-tech text-[10px] uppercase tracking-wider text-[var(--accent)]">
                          Your usual from past orders
                        </div>
                        <div className="text-[13px] font-medium text-[var(--ink)]">
                          {prefs.usual.name} · {prefs.usual.restaurant_name} · ₹{prefs.usual.price}
                        </div>
                      </div>
                    </button>
                  )}

                  <div className="grid sm:grid-cols-2 gap-2.5">
                    {QUICK_PROMPTS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => sendMessage(q)}
                        className="card-surface rounded-xl px-4 py-3 text-left text-[13px] text-[var(--ink-muted)] hover:border-[var(--accent)]/50 hover:text-[var(--ink)] transition cursor-pointer"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  {m.role === "user" ? (
                    <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-[var(--ink)] px-4 py-2.5 text-[14px] text-[#faf7f2] leading-relaxed">
                      {m.content}
                    </div>
                  ) : (
                    <div className="max-w-[92%] sm:max-w-[86%] space-y-1">
                      <div className="flex items-center gap-1.5 px-1">
                        <span className="h-5 w-5 rounded-md bg-[var(--accent)] flex items-center justify-center text-white font-display text-[11px] font-semibold">
                          G
                        </span>
                        <span className="font-mono-tech text-[10px] uppercase tracking-wider text-[var(--ink-subtle)]">
                          Genie
                        </span>
                      </div>
                      <div className="card-surface rounded-2xl rounded-tl-sm px-4 py-3">
                        <SafeMessageText text={m.content} />
                      </div>
                      {m.tool_trace && m.tool_trace.length > 0 && <ToolTrace trace={m.tool_trace} />}
                      {m.preview_data && (
                        <PreviewConfirmCard
                          preview={m.preview_data}
                          onConfirm={handleConfirmOrder}
                          onRefresh={handleManualPreview}
                          busy={busyAction}
                          confirmed={confirmedIds.has(m.preview_data.confirmation_id)}
                          superseded={m.preview_data.confirmation_id !== latestPreviewId}
                        />
                      )}
                    </div>
                  )}
                </div>
              ))}

              {/* Reply text as it is written */}
              {sending && liveText && (
                <div className="max-w-[92%] sm:max-w-[86%] card-surface rounded-2xl rounded-tl-sm px-4 py-3" aria-live="polite">
                  <SafeMessageText text={liveText} />
                </div>
              )}

              {/* Streaming live tool-call indicator */}
              {sending && !liveText && (
                <div className="max-w-[86%] space-y-2">
                  <div className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-[12.5px] text-[var(--ink-muted)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                    <span>
                      {liveTrace.length > 0
                        ? `Running ${liveTrace[liveTrace.length - 1].tool}…`
                        : "Genie is thinking…"}
                    </span>
                  </div>
                  {liveTrace.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {liveTrace.map((t, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-warm)] px-2.5 py-0.5 font-mono-tech text-[10.5px] text-[var(--ink-muted)]"
                        >
                          <Wrench className="h-2.5 w-2.5" />
                          {t.tool} ({t.latency_ms}ms)
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* G3: Live order tracking card pushed right into the chat */}
              {activeOrder && (
                <div className="pt-2">
                  <p className="font-mono-tech text-[10px] uppercase tracking-[0.14em] text-[var(--accent)] mb-1.5">
                    Live Order Tracker (SSE)
                  </p>
                  <OrderTimeline
                    order={activeOrder}
                    onCancel={handleCancelActive}
                    cancelling={busyAction}
                    compact
                  />
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-[var(--nonveg)]/30 bg-[var(--nonveg-soft)] px-4 py-2.5 text-[13px] text-[var(--nonveg)]">
                  {error}
                </div>
              )}

            </div>
          </div>

          {/* Composer */}
          <div className="border-t border-[var(--line)] bg-[var(--bg)] px-4 sm:px-6 py-3.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
              className="mx-auto flex max-w-[760px] items-center gap-2 rounded-2xl border border-[var(--line-strong)] bg-[var(--surface)] px-3 py-2 shadow-xs focus-within:border-[var(--accent)]"
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={sending}
                placeholder='Ask Genie… e.g. "make it two", "swap paneer for something milder"'
                className="flex-1 bg-transparent px-1.5 text-[14px] outline-none placeholder:text-[var(--ink-subtle)]"
              />
              <VoiceButtons
                disabled={sending}
                ttsEnabled={ttsEnabled}
                onToggleTts={() => setTtsEnabled((v) => !v)}
                onTranscript={(text) => {
                  setInput(text);
                  sendMessage(text);
                }}
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-40 transition-colors cursor-pointer"
                aria-label="Send message"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </section>

        {/* Desktop Live Cart Sidebar */}
        <aside className="hidden lg:block h-full overflow-hidden">
          <LiveCartDrawer
            cart={cart}
            onUpdateQty={handleCartUpdate}
            onRemove={handleCartRemove}
            onClear={handleCartClear}
            onPreview={handleManualPreview}
            busy={busyAction}
          />
        </aside>

        {/* Mobile Cart Drawer */}
        {cartSheetOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex justify-end bg-black/30">
            <div className="relative w-full max-w-[360px] h-full bg-[var(--surface)] shadow-xl">
              <button
                type="button"
                onClick={() => setCartSheetOpen(false)}
                aria-label="Close cart"
                className="absolute right-3 top-3.5 z-10 rounded-full p-1.5 hover:bg-[var(--surface-warm)]"
              >
                <X className="h-4 w-4" />
              </button>
              <LiveCartDrawer
                cart={cart}
                onUpdateQty={handleCartUpdate}
                onRemove={handleCartRemove}
                onClear={handleCartClear}
                onPreview={handleManualPreview}
                busy={busyAction}
              />
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
