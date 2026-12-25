"use client";

import React, { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Volume2, VolumeX } from "lucide-react";

interface SpeechRecognitionResultLike {
  results: {
    [index: number]: { [index: number]: { transcript: string } };
    length: number;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionResultLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/₹\s*(\d+)/g, "$1 rupees")
    .replace(/[#*_>-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function speakText(text: string): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(stripMarkdownForSpeech(text).slice(0, 420));
    utter.lang = "en-IN";
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech synthesis errors
  }
}

export function VoiceButtons({
  onTranscript,
  ttsEnabled,
  onToggleTts,
  disabled = false,
}: {
  onTranscript: (text: string) => void;
  ttsEnabled: boolean;
  onToggleTts: () => void;
  disabled?: boolean;
}) {
  const [sttSupported, setSttSupported] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    setSttSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    setTtsSupported("speechSynthesis" in window);
    return () => {
      try {
        recRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, []);

  function toggleListen() {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const idx = ev.results.length - 1;
      const transcript = ev.results[idx]?.[0]?.transcript?.trim();
      if (transcript) onTranscript(transcript);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  }

  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        disabled={disabled || !sttSupported}
        onClick={toggleListen}
        title={
          !sttSupported
            ? "Voice input not supported in this browser (try Chrome/Edge)"
            : listening
              ? "Stop listening"
              : "Voice order (en-IN / Hinglish)"
        }
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
          listening
            ? "bg-[var(--nonveg)] text-white animate-pulse"
            : "text-[var(--ink-muted)] hover:bg-[var(--surface-warm)] hover:text-[var(--ink)]"
        }`}
        aria-label={listening ? "Stop voice input" : "Start voice input"}
      >
        {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
      </button>

      {ttsSupported && (
        <button
          type="button"
          onClick={() => {
            if (ttsEnabled && typeof window !== "undefined") {
              window.speechSynthesis?.cancel();
            }
            onToggleTts();
          }}
          title={ttsEnabled ? "Mute Genie voice replies" : "Read Genie replies aloud"}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors cursor-pointer ${
            ttsEnabled
              ? "bg-[var(--accent-soft)] text-[var(--accent)]"
              : "text-[var(--ink-subtle)] hover:bg-[var(--surface-warm)] hover:text-[var(--ink)]"
          }`}
          aria-label="Toggle voice replies"
        >
          {ttsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
        </button>
      )}
    </div>
  );
}
