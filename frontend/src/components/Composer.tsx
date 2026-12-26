"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowUp, Loader2, Mic, Square, Volume2, VolumeX, X } from "lucide-react";
import { Button, IconButton, cx } from "@/components/ui";
import { useVoiceInput } from "@/lib/useVoiceInput";

const MAX_CHARS = 1500;
const BARS = [0.45, 0.75, 1, 0.75, 0.45];

function Level({ value }: { value: number }) {
  return (
    <span className="flex h-6 items-center gap-1" aria-hidden>
      {BARS.map((weight, i) => (
        <span
          key={i}
          className="w-1 rounded-full bg-brand transition-[height] duration-100"
          style={{ height: `${4 + value * weight * 20}px` }}
        />
      ))}
    </span>
  );
}

export function Composer({
  sending,
  onSend,
  onStop,
  holdTranscript,
  speakReplies,
  onSpeakRepliesChange,
  onVoiceStart,
  onError,
}: {
  sending: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  /** An order is waiting for a yes. A misheard word must not place it, so speech waits in the box. */
  holdTranscript: boolean;
  speakReplies: boolean;
  onSpeakRepliesChange: (on: boolean) => void;
  onVoiceStart: () => void;
  onError: (message: string) => void;
}) {
  const [text, setText] = useState("");
  const [heldNote, setHeldNote] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  const voice = useVoiceInput((heard) => {
    if (holdTranscript || sending || text.trim()) {
      setText((prev) => `${prev.trim()} ${heard}`.trim().slice(0, MAX_CHARS));
      setHeldNote(true);
      box.current?.focus();
    } else {
      onSend(heard);
    }
  }, onError);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text, voice.state]);

  function submit() {
    const message = text.trim();
    if (!message || sending) return;
    setText("");
    setHeldNote(false);
    onSend(message);
  }

  const listening = voice.state !== "idle";

  return (
    <div className="px-4 pt-1 pb-4 sm:px-6">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="mx-auto max-w-[760px]"
      >
        {heldNote && text && (
          <p role="status" className="pb-2 text-sm text-muted">
            Check what I heard, then send it.
          </p>
        )}
        <div
          className={cx(
            "flex items-end gap-1 rounded-[28px] border-2 bg-surface p-1.5 shadow-raised transition-colors",
            listening ? "border-brand" : "border-haldi focus-within:border-brand"
          )}
        >
          {listening ? (
            <div className="flex h-10 min-w-0 flex-1 items-center gap-3 px-2 text-sm" role="status">
              {voice.state === "recording" ? <Level value={voice.level} /> : <Loader2 className="size-4 animate-spin text-brand" aria-hidden />}
              <span className="min-w-0 truncate">
                {voice.state === "starting" && "Allow the microphone if your browser asks"}
                {voice.state === "recording" && "Listening. Pause when you're done."}
                {voice.state === "transcribing" && "Writing down what you said"}
              </span>
              {voice.state === "recording" && <span className="ml-auto text-subtle" aria-hidden>0:{String(voice.seconds).padStart(2, "0")}</span>}
            </div>
          ) : (
            <textarea
              ref={box}
              rows={1}
              value={text}
              maxLength={MAX_CHARS}
              onChange={(e) => {
                setText(e.target.value);
                setHeldNote(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
              aria-label="Message Genie"
              placeholder="What are you hungry for?"
              className="max-h-40 min-h-10 min-w-0 flex-1 resize-none bg-transparent px-2.5 py-2 text-base outline-none placeholder:text-subtle"
            />
          )}

          {listening ? (
            <>
              <IconButton label="Cancel voice message" onClick={voice.cancel}>
                <X className="size-5" aria-hidden />
              </IconButton>
              {voice.state === "recording" && (
                <Button onClick={voice.finish} aria-label="Finish voice message">
                  Done
                </Button>
              )}
            </>
          ) : (
            <>
              <IconButton
                label={speakReplies ? "Stop reading replies aloud" : "Read replies aloud"}
                aria-pressed={speakReplies}
                onClick={() => onSpeakRepliesChange(!speakReplies)}
                className={speakReplies ? "bg-brand-soft text-brand" : undefined}
              >
                {speakReplies ? <Volume2 className="size-5" aria-hidden /> : <VolumeX className="size-5" aria-hidden />}
              </IconButton>
              <IconButton
                label="Speak your order"
                disabled={sending}
                onClick={() => {
                  onVoiceStart();
                  voice.start();
                }}
              >
                <Mic className="size-5" aria-hidden />
              </IconButton>
              {sending ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label="Stop"
                  className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-brand text-white hover:bg-brand-hover"
                >
                  <Square className="size-4 fill-current" aria-hidden />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!text.trim()}
                  aria-label="Send"
                  className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-brand text-white transition-colors hover:bg-brand-hover disabled:bg-sunk disabled:text-subtle"
                >
                  <ArrowUp className="size-5" aria-hidden />
                </button>
              )}
            </>
          )}
        </div>
      </form>
    </div>
  );
}
