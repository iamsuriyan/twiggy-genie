"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { History, Plus, RotateCcw, VolumeX } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { CartPanel } from "@/components/CartPanel";
import { ChatList, type ChatSummary } from "@/components/ChatList";
import { Composer } from "@/components/Composer";
import { DishArt } from "@/components/DishArt";
import { DishCards } from "@/components/DishCards";
import { allergenName } from "@/components/DishInfo";
import { GenieFace } from "@/components/GenieFace";
import { OrderCard } from "@/components/OrderCard";
import { useOrdering } from "@/components/OrderingContext";
import { OrderReview } from "@/components/OrderReview";
import { SafeMessageText } from "@/components/SafeMessageText";
import { LiveSteps, ToolTrace } from "@/components/ToolTrace";
import { Alert, Button, Chip, Sheet, SheetHeader, Spinner, rupees } from "@/components/ui";
import { ApiError, apiFetch, isAbortError, serverNow, streamPostSSE } from "@/lib/api";
import { plainError } from "@/lib/errors";
import type {
  CartState,
  ChatMessageItem,
  OrderRecord,
  PastPreferences,
  PreviewOrderData,
  ToolTraceEntry,
} from "@/lib/types";
import { isActiveOrder } from "@/lib/useOrderStreams";
import { useSpeaker } from "@/lib/useSpeaker";

/** Shown as plates. `veg` is the picture for people who eat no meat, fish or egg. */
const CRAVINGS = [
  { label: "Biryani", art: "Hyderabadi Chicken Biryani", veg: "Veg Dum Biryani", ask: "Show me biryani" },
  { label: "Dosa", art: "Masala Dosa", ask: "Show me dosas" },
  { label: "Chaat", art: "Pani Puri", ask: "Show me pani puri and other chaat" },
  { label: "Curry", art: "Butter Chicken", veg: "Paneer Butter Masala", ask: "Show me a rich curry" },
  { label: "Noodles", art: "Veg Hakka Noodles", ask: "Show me noodles" },
  { label: "Thali", art: "Veg Thali", ask: "Show me a thali" },
  { label: "Healthy", art: "Quinoa Salad", ask: "Show me something light and healthy" },
  { label: "Sweets", art: "Gulab Jamun", ask: "Show me something sweet" },
];
const STARTERS = ["Something spicy under ₹300", "Kuch veg aur kam teekha batao", "What can reach me fastest?"];

interface Suggestions {
  headline: string;
  reason: string;
  prompt: string;
  preferences: PastPreferences;
}

function Genie() {
  const router = useRouter();
  const chatInUrl = useSearchParams().get("chat");
  const { user } = useAuth();
  const ordering = useOrdering();
  const { setCart, refreshCart, noteOrder, notePreview, isOutdated, isPlaced, tracked, setCartOpen, startReview } = ordering;

  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [chatsOpen, setChatsOpen] = useState(false);

  const [sending, setSending] = useState(false);
  const [liveTrace, setLiveTrace] = useState<ToolTraceEntry[]>([]);
  const [liveText, setLiveText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [unsent, setUnsent] = useState<string | null>(null);

  const [speakReplies, setSpeakReplies] = useState(false);
  const mutedByUser = useRef(false);
  const speaker = useSpeaker(setError);
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  // The turn being streamed. Leaving the conversation aborts it, so its events cannot land in another.
  const turnRef = useRef<AbortController | null>(null);
  // `undefined` means the chat in the address still has to be loaded.
  const chatIdRef = useRef<string | null | undefined>(null);

  const loadChats = useCallback(() => {
    apiFetch<{ sessions: ChatSummary[] }>("/api/chat/sessions")
      .then((data) => setChats(data.sessions))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadChats();
    apiFetch<Suggestions>("/api/suggestions")
      .then(setSuggestions)
      .catch(() => {});
    return () => turnRef.current?.abort();
  }, [loadChats]);

  const showChat = useCallback((id: string | null) => {
    chatIdRef.current = id;
    setChatId(id);
  }, []);

  const endTurn = useCallback(() => {
    turnRef.current?.abort();
    turnRef.current = null;
    setSending(false);
    setLiveTrace([]);
    setLiveText("");
  }, []);

  // The address names the open chat, so reloading, Back and links all work.
  const stopSpeaking = speaker.stop;
  useEffect(() => {
    if (chatInUrl === chatIdRef.current) return;
    endTurn();
    stopSpeaking();
    setError(null);
    setUnsent(null);
    setMessages([]);
    showChat(chatInUrl);
    if (!chatInUrl) return;
    let current = true;
    let loaded = false;
    setOpening(true);
    apiFetch<{ messages: ChatMessageItem[] }>(`/api/chat/sessions/${encodeURIComponent(chatInUrl)}`)
      .then((data) => {
        if (!current) return;
        loaded = true;
        setMessages(data.messages);
      })
      .catch((err) => {
        if (!current) return;
        loaded = true;
        setError(err instanceof ApiError ? err.message : "Could not open that chat.");
        showChat(null);
        router.replace("/");
      })
      .finally(() => current && setOpening(false));
    return () => {
      current = false;
      if (!loaded) chatIdRef.current = undefined;
      setOpening(false);
    };
  }, [chatInUrl, endTurn, showChat, stopSpeaking, router]);

  useEffect(() => {
    const box = scrollRef.current;
    if (messages.length || sending) box?.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
  }, [messages, liveTrace, sending, tracked?.order_id]);

  // Follow a reply as it is written, unless the reader has scrolled up.
  useEffect(() => {
    const box = scrollRef.current;
    if (box && liveText && box.scrollHeight - box.scrollTop - box.clientHeight < 160) box.scrollTop = box.scrollHeight;
  }, [liveText]);

  async function send(text: string) {
    if (turnRef.current || opening) return;
    const turn = new AbortController();
    turnRef.current = turn;
    speaker.stop();
    setError(null);
    setUnsent(null);
    setSending(true);
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: "user", content: text }]);

    let answered = false;
    let acted = false; // Sending it again could then repeat something, such as adding a dish twice.
    try {
      await streamPostSSE(
        "/api/chat",
        { message: text, session_id: chatIdRef.current ?? undefined },
        ({ event, data }) => {
          if (turn.signal.aborted) return;
          if (event === "session") {
            const { session_id: id } = data as { session_id: string };
            if (id !== chatIdRef.current) {
              showChat(id);
              window.history.replaceState(null, "", `/?chat=${encodeURIComponent(id)}`);
            }
          } else if (event === "trace") {
            acted = true;
            setLiveTrace((prev) => [...prev, data as ToolTraceEntry]);
          } else if (event === "token") {
            setLiveText((prev) => prev + (data as { text: string }).text);
          } else if (event === "token_reset") {
            setLiveText("");
          } else if (event === "cart_updated") {
            const cart = data as CartState;
            if (cart.empty) refreshCart();
            else setCart(cart);
          } else if (event === "order_placed") {
            noteOrder(data as OrderRecord);
          } else if (event === "done") {
            answered = true;
            const done = data as {
              reply: string;
              tool_trace?: ToolTraceEntry[];
              preview_data?: PreviewOrderData | null;
            };
            if (done.preview_data) notePreview(done.preview_data.confirmation_id);
            setMessages((prev) => [
              ...prev,
              {
                id: `a-${Date.now()}`,
                role: "assistant",
                content: done.reply,
                tool_trace: done.tool_trace ?? [],
                preview_data: done.preview_data ?? null,
              },
            ]);
            setLiveTrace([]);
            setLiveText("");
            if (speakRepliesRef.current && done.reply) speaker.speak(done.reply);
            loadChats();
          } else if (event === "error") {
            answered = true;
            setError(plainError((data as { code?: string }).code) ?? "Something went wrong. Check your cart, then please try again.");
            if (!acted) setUnsent(text);
            refreshCart();
          }
        },
        turn.signal
      );
      if (!answered && !turn.signal.aborted) {
        setError("The reply was cut off. Check your cart before sending that again.");
        refreshCart();
      }
    } catch (err) {
      if (isAbortError(err)) return;
      setError(err instanceof ApiError ? err.message : "Connection lost. Check your cart before sending that again.");
      // The server refused the request outright, so nothing was done with it.
      if (err instanceof ApiError && err.status > 0) setUnsent(text);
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
  }

  // The reply arrives long after `send` was called, by which time the choice may have changed.
  const speakRepliesRef = useRef(speakReplies);
  useEffect(() => {
    speakRepliesRef.current = speakReplies;
  }, [speakReplies]);

  function openChat(id: string | null) {
    setChatsOpen(false);
    router.push(id ? `/?chat=${encodeURIComponent(id)}` : "/");
  }

  async function deleteChat(id: string) {
    try {
      await apiFetch(`/api/chat/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
      setChats((prev) => prev.filter((chat) => chat.id !== id));
      if (id === chatIdRef.current) router.replace("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete that chat.");
    }
  }

  if (!user) return null;

  const lastPreview = messages.findLast((m) => m.preview_data)?.preview_data;
  const awaitingYes = Boolean(
    lastPreview &&
      !isPlaced(lastPreview.confirmation_id) &&
      !isOutdated(lastPreview.confirmation_id) &&
      Date.parse(lastPreview.expires_at) > serverNow()
  );
  const usual = suggestions?.preferences.usual;
  const empty = messages.length === 0 && !opening;
  const chatList = (
    <ChatList chats={chats} currentId={chatId} onOpen={openChat} onNew={() => openChat(null)} onDelete={deleteChat} />
  );

  return (
    <AppShell fill>
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_360px]">
        <section aria-label="Chat with Genie" className="flex min-h-0 min-w-0 flex-col">
          <div className="flex items-center justify-between px-3 pt-2 sm:px-5">
            <Button variant="quiet" size="sm" onClick={() => setChatsOpen(true)}>
              <History className="size-4" aria-hidden /> Chats
            </Button>
            {!empty && (
              <Button variant="quiet" size="sm" onClick={() => openChat(null)}>
                <Plus className="size-4" aria-hidden /> New chat
              </Button>
            )}
          </div>

          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
            <div className="mx-auto max-w-[760px] space-y-6">
              {opening && <Spinner label="Opening chat" />}

              {empty && (
                <div className="space-y-7">
                  <div className="flex items-end gap-3 sm:gap-5">
                    <GenieFace className="size-24 sm:size-36" />
                    <div className="mb-3 flex-1 space-y-1.5 rounded-lg rounded-bl-sm bg-surface p-4 sm:mb-6 sm:p-5">
                      <h1 className="text-xl sm:text-2xl">Hungry, {user.name.split(" ")[0]}?</h1>
                      <p className="text-sm text-muted sm:text-base">
                        Tell me what you feel like. I&apos;ll find {FOOD_WORDS[user.diet]} food in {user.city}
                        {user.allergens.length > 0 && ` with no ${user.allergens.map(allergenName).join(" or ")}`}, and show you
                        the bill before I order.
                      </p>
                    </div>
                  </div>

                  <ul className="grid grid-cols-4 gap-x-2 gap-y-4">
                    {CRAVINGS.map(({ label, art, veg, ask }) => (
                      <li key={label}>
                        <button type="button" onClick={() => send(ask)} className="group flex w-full flex-col items-center gap-1.5 rounded-lg text-sm font-semibold">
                          <DishArt
                            name={veg && (user.diet === "veg" || user.diet === "jain") ? veg : art}
                            className="w-full max-w-28 transition-transform duration-300 group-hover:scale-105 group-hover:rotate-6"
                          />
                          {label}
                        </button>
                      </li>
                    ))}
                  </ul>

                  {(usual || suggestions) && (
                    <ul className="grid gap-3 sm:grid-cols-2">
                      {usual && (
                        <Pick
                          art={usual.name}
                          title="Your usual"
                          detail={`${usual.name}, ${rupees(usual.price)}`}
                          onClick={() => send(`Order my usual: ${usual.name} from ${usual.restaurant_name}`)}
                        />
                      )}
                      {suggestions && (
                        <Pick art="Veg Thali" title={suggestions.headline} detail={suggestions.reason} onClick={() => send(suggestions.prompt)} />
                      )}
                    </ul>
                  )}

                  <ul className="flex flex-wrap gap-2">
                    {STARTERS.map((text) => (
                      <li key={text}>
                        <Chip selected={false} onClick={() => send(text)}>
                          {text}
                        </Chip>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {messages.map((message) =>
                message.role === "user" ? (
                  <div key={message.id} className="flex justify-end">
                    <p className="max-w-[85%] rounded-lg rounded-br-sm bg-brand px-4 py-2.5 text-base text-white break-words whitespace-pre-wrap">
                      {message.content}
                    </p>
                  </div>
                ) : (
                  <div key={message.id} className="flex items-start gap-3">
                    <GenieFace className="-mt-1 size-10 max-sm:hidden" />
                    <div className="min-w-0 flex-1 space-y-3">
                    <div className="w-fit max-w-full rounded-lg rounded-tl-sm bg-surface px-4 py-3">
                      <SafeMessageText text={message.content} />
                    </div>
                    {dishesIn(message).length > 0 && <DishCards dishes={dishesIn(message)} />}
                    {message.preview_data && (
                      <div className="max-w-[440px]">
                        <OrderReview
                          preview={message.preview_data}
                          onReviewCart={() => {
                            startReview();
                            if (!window.matchMedia("(min-width: 80rem)").matches) setCartOpen(true);
                          }}
                        />
                      </div>
                    )}
                    <ToolTrace trace={message.tool_trace ?? []} />
                    </div>
                  </div>
                )
              )}

              {sending && liveText && (
                <div aria-live="polite" className="flex items-start gap-3">
                  <GenieFace className="-mt-1 size-10 max-sm:hidden" />
                  <div className="min-w-0 rounded-lg rounded-tl-sm bg-surface px-4 py-3">
                    <SafeMessageText text={liveText} />
                  </div>
                </div>
              )}
              {sending && !liveText && <LiveSteps trace={liveTrace} />}

              {tracked && (
                <OrderCard order={tracked} onDismiss={isActiveOrder(tracked) ? undefined : ordering.stopTracking} />
              )}

              {error && (
                <Alert tone="error" onDismiss={() => setError(null)}>
                  <p>{error}</p>
                  {unsent && !sending && (
                    <button type="button" onClick={() => send(unsent)} className="mt-1 inline-flex items-center gap-1.5 font-semibold underline underline-offset-2">
                      <RotateCcw className="size-3.5" aria-hidden /> Send it again
                    </button>
                  )}
                </Alert>
              )}
            </div>
          </div>

          {speaker.speaking && (
            <div className="flex justify-center py-1">
              <Button variant="quiet" size="sm" onClick={speaker.stop}>
                <VolumeX className="size-4" aria-hidden /> Stop speaking
              </Button>
            </div>
          )}

          <Composer
            sending={sending}
            onSend={send}
            onStop={() => {
              endTurn();
              setError("Stopped. Anything already added stays in your cart.");
              refreshCart();
              loadChats();
            }}
            holdTranscript={awaitingYes}
            speakReplies={speakReplies}
            onSpeakRepliesChange={(on) => {
              mutedByUser.current = !on;
              setSpeakReplies(on);
              if (on) speaker.unlock();
              else speaker.stop();
            }}
            onVoiceStart={() => {
              speaker.stop();
              setError(null);
              // Someone who speaks expects to be spoken to, unless they have said otherwise.
              if (!mutedByUser.current) {
                speaker.unlock();
                setSpeakReplies(true);
              }
            }}
            onError={setError}
          />
        </section>

        <aside aria-label="Cart" className="hidden min-h-0 flex-col border-l border-line bg-surface xl:flex">
          <h2 className="border-b border-line px-5 py-4 text-lg">Cart</h2>
          <CartPanel />
        </aside>
      </div>

      <Sheet open={chatsOpen} onClose={() => setChatsOpen(false)} label="Chats" side="left" width={320}>
        <SheetHeader onClose={() => setChatsOpen(false)}>
          <h2 className="text-lg">Chats</h2>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">{chatList}</div>
      </Sheet>
    </AppShell>
  );
}

const FOOD_WORDS = { veg: "vegetarian", jain: "Jain", eggetarian: "vegetarian and egg", nonveg: "the best" } as const;

function dishesIn(message: ChatMessageItem) {
  return message.tool_trace?.flatMap((entry) => entry.dishes ?? []) ?? [];
}

function Pick({ art, title, detail, onClick }: { art: string; title: string; detail: string; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="flex h-full w-full items-center gap-3 rounded-lg bg-surface p-3 text-left transition-shadow hover:shadow-raised">
        <DishArt name={art} className="size-14" />
        <span className="min-w-0">
          <span className="block text-base font-semibold">{title}</span>
          <span className="block text-sm text-muted">{detail}</span>
        </span>
      </button>
    </li>
  );
}

export default function GeniePage() {
  const router = useRouter();
  const { user, loading } = useAuth();

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);

  if (!user) return <Spinner />;
  return (
    <Suspense fallback={<Spinner />}>
      <Genie key={user.id} />
    </Suspense>
  );
}
