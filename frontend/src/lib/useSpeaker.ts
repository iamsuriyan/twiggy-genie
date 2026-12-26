"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiFetchStream } from "@/lib/api";

const MAX_CHARS = 450;
/** What a person would read out: no markdown, no emoji, and prices as words. */
export function toSpokenText(markdown: string): string {
  const plain = markdown
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/₹\s*([\d,]+)/g, (_, amount: string) => `${amount.replaceAll(",", "")} rupees`)
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/[*_`#>|]/g, "")
    .replace(/\p{Extended_Pictographic}|\uFE0F/gu, "")
    .replace(/([^.!?:,\n])\n+/g, "$1. ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= MAX_CHARS) return plain;
  const cut = plain.slice(0, MAX_CHARS);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return end > 80 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(" "));
}

function browserVoice(): SpeechSynthesisVoice | undefined {
  const voices = "speechSynthesis" in window ? window.speechSynthesis.getVoices() : [];
  return (
    voices.find((v) => v.lang.replace("_", "-") === "en-IN") ??
    voices.find((v) => v.lang.startsWith("en") && v.default) ??
    voices.find((v) => v.lang.startsWith("en"))
  );
}

/** Play raw 16-bit samples as they arrive. Resolves once the last one has been heard. */
async function playSamples(response: Response, context: AudioContext, signal: AbortSignal): Promise<void> {
  const rate = Number(response.headers.get("X-Sample-Rate")) || 24000;
  const reader = response.body!.getReader();
  let playAt = 0;
  let last: AudioBufferSourceNode | null = null;
  let left = new Uint8Array(0); // Bytes too few to play yet: a network chunk can even split a sample.

  for (;;) {
    const { done, value } = await reader.read();
    if (signal.aborted) return;
    if (value) {
      const joined = new Uint8Array(left.length + value.length);
      joined.set(left);
      joined.set(value, left.length);
      left = joined;
    }
    // Batches of at least a tenth of a second, so there are few joins to schedule.
    const usable = left.length - (left.length % 2);
    if (usable >= (done ? 2 : rate / 5)) {
      const samples = new DataView(left.buffer, 0, usable);
      const buffer = context.createBuffer(1, usable / 2, rate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < channel.length; i++) channel[i] = samples.getInt16(i * 2, true) / 32768;
      left = left.slice(usable);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      // A little head start covers uneven arrival. After a gap, carry on from now.
      playAt = Math.max(playAt, context.currentTime + (last ? 0.02 : 0.12));
      source.start(playAt);
      playAt += buffer.duration;
      last = source;
    }
    if (done) break;
  }
  if (last && context.currentTime < playAt) {
    const final = last;
    await new Promise<void>((resolve) => {
      final.onended = () => resolve();
      signal.addEventListener("abort", () => resolve());
    });
  }
}

/** Read replies aloud with the browser's voice or, where it has none, with audio from our server. */
export function useSpeaker(onError: (message: string) => void) {
  const [speaking, setSpeaking] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const playing = useRef<AbortController | null>(null);
  const turn = useRef(0);
  const reportError = useRef(onError);

  useEffect(() => {
    reportError.current = onError;
  });

  const stop = useCallback(() => {
    turn.current += 1;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    if (playing.current) {
      playing.current.abort();
      playing.current = null;
      // Closing it drops everything already scheduled. The page keeps its permission to play sound.
      audio.current?.close().catch(() => {});
      audio.current = null;
    }
    setSpeaking(false);
  }, []);

  useEffect(() => {
    if ("speechSynthesis" in window) window.speechSynthesis.getVoices(); // Starts loading the list.
    return stop;
  }, [stop]);

  /** Call from a tap, before the first reply is spoken. */
  const unlock = useCallback(() => {
    audio.current ??= new AudioContext();
    audio.current.resume().catch(() => {});
  }, []);

  const speak = useCallback(
    async (markdown: string) => {
      stop();
      const mine = turn.current;
      const text = toSpokenText(markdown);
      if (!text) return;
      setSpeaking(true);

      const ended = () => turn.current === mine && setSpeaking(false);
      const fromServer = async () => {
        const controller = new AbortController();
        playing.current = controller;
        try {
          const context = (audio.current ??= new AudioContext());
          const response = await apiFetchStream("/api/voice/speak", {
            method: "POST",
            body: JSON.stringify({ text }),
            signal: controller.signal,
          });
          if (context.state === "suspended") {
            // Without a tap the browser leaves this waiting forever rather than refusing.
            await Promise.race([context.resume(), new Promise((resolve) => setTimeout(resolve, 500))]);
            if (context.state === "suspended") throw new Error("blocked");
          }
          await playSamples(response, context, controller.signal);
          ended();
        } catch (err) {
          if (turn.current !== mine) return;
          setSpeaking(false);
          reportError.current(
            err instanceof ApiError ? err.message : "Your browser blocked the sound. Tap the speaker button, then try again."
          );
        }
      };

      const voice = browserVoice();
      if (!voice) return fromServer();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.onend = ended;
      utterance.onerror = (event) => {
        // "interrupted" and "canceled" are us stopping it.
        if (turn.current === mine && event.error !== "interrupted" && event.error !== "canceled") fromServer();
      };
      window.speechSynthesis.speak(utterance);
    },
    [stop]
  );

  return { speaking, speak, stop, unlock };
}
