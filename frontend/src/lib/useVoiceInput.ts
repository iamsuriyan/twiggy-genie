"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiFetch } from "@/lib/api";

const SAMPLE_RATE = 16_000;
const MAX_SECONDS = 40;
const GIVE_UP_AFTER_MS = 7_000; // Nobody has spoken.
const PAUSE_ENDS_AFTER_MS = 1_800; // They have finished speaking.
const TICK_MS = 100;

export type VoiceState = "idle" | "starting" | "recording" | "transcribing";

interface Session {
  stream: MediaStream;
  context: AudioContext;
  recorder: MediaRecorder;
  timer: ReturnType<typeof setInterval>;
  heardSpeech: boolean;
  discarded: boolean;
}

function microphoneError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError")
    return "Your browser is blocking the microphone. Allow it for this site in the address bar, then try again.";
  if (name === "NotFoundError") return "No microphone found. Connect one, or type your message.";
  if (name === "NotReadableError") return "Another app is using your microphone. Close it, then try again.";
  return "Could not start the microphone. Please type your message.";
}

/** Convert whatever format the browser recorded into the 16-bit mono WAV the server expects. */
async function toWav(recording: Blob, context: AudioContext): Promise<Blob> {
  const decoded = await context.decodeAudioData(await recording.arrayBuffer());
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * SAMPLE_RATE)), SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const samples = (await offline.startRendering()).getChannelData(0);

  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const ascii = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([view], { type: "audio/wav" });
}

/**
 * Record one spoken message and return its text. It stops by itself when the speaker does.
 *
 * Speech recognition runs on our server: the browser's own is missing in Firefox and fails in Brave.
 */
export function useVoiceInput(onText: (text: string) => void, onError: (message: string) => void) {
  const [state, setState] = useState<VoiceState>("idle");
  const [level, setLevel] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const session = useRef<Session | null>(null);
  // Changes whenever a recording is started or abandoned, so late results of an old one are dropped.
  const attempt = useRef(0);
  const callbacks = useRef({ onText, onError });

  useEffect(() => {
    callbacks.current = { onText, onError };
  });

  const release = useCallback(() => {
    const current = session.current;
    session.current = null;
    if (!current) return;
    clearInterval(current.timer);
    current.stream.getTracks().forEach((track) => track.stop());
  }, []);

  const finish = useCallback(() => {
    if (session.current?.recorder.state === "recording") session.current.recorder.stop();
  }, []);

  const cancel = useCallback(() => {
    attempt.current += 1;
    const current = session.current;
    if (current) {
      current.discarded = true;
      if (current.recorder.state === "recording") current.recorder.stop();
      release();
      current.context.close().catch(() => {});
    }
    setState("idle");
  }, [release]);

  useEffect(() => cancel, [cancel]);

  const start = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      callbacks.current.onError(
        window.isSecureContext
          ? "This browser can't record audio. Please type your message."
          : "The microphone only works on a secure (https) address."
      );
      return;
    }
    const mine = ++attempt.current;
    setState("starting");
    setSeconds(0);
    setLevel(0);

    const context = new AudioContext(); // Created during the tap, or Safari keeps it suspended.
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      context.close().catch(() => {});
      if (attempt.current === mine) {
        setState("idle");
        callbacks.current.onError(microphoneError(err));
      }
      return;
    }
    if (attempt.current !== mine) {
      // Cancelled while the browser was asking for permission.
      stream.getTracks().forEach((track) => track.stop());
      context.close().catch(() => {});
      return;
    }

    await context.resume().catch(() => {});
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    context.createMediaStreamSource(stream).connect(analyser);
    const wave = new Float32Array(analyser.fftSize);

    const recorder = new MediaRecorder(stream);
    const parts: Blob[] = [];
    const startedAt = performance.now();
    let lastSpokeAt = startedAt;
    let quietest = 1;

    const current: Session = {
      stream,
      context,
      recorder,
      heardSpeech: false,
      discarded: false,
      timer: setInterval(() => {
        analyser.getFloatTimeDomainData(wave);
        const loudness = Math.sqrt(wave.reduce((sum, s) => sum + s * s, 0) / wave.length);
        const now = performance.now();
        quietest = Math.min(quietest, Math.max(loudness, 0.001));
        if (loudness > Math.max(0.012, Math.min(quietest * 3, 0.05))) {
          current.heardSpeech = true;
          lastSpokeAt = now;
        }
        setLevel(Math.min(1, loudness * 6));
        setSeconds(Math.floor((now - startedAt) / 1000));
        const silentFor = now - lastSpokeAt;
        if (silentFor > (current.heardSpeech ? PAUSE_ENDS_AFTER_MS : GIVE_UP_AFTER_MS) || now - startedAt > MAX_SECONDS * 1000)
          finish();
      }, TICK_MS),
    };
    session.current = current;

    recorder.ondataavailable = (event) => event.data.size > 0 && parts.push(event.data);
    recorder.onerror = () => {
      cancel();
      callbacks.current.onError("Recording stopped unexpectedly. Please try again.");
    };
    recorder.onstop = async () => {
      release();
      if (current.discarded) return;
      try {
        if (!current.heardSpeech) {
          setState("idle");
          callbacks.current.onError("I didn't hear anything. Check your microphone, then try again.");
          return;
        }
        setState("transcribing");
        const wav = await toWav(new Blob(parts, { type: recorder.mimeType }), context);
        const { text } = await apiFetch<{ text: string }>("/api/voice/transcribe", {
          method: "POST",
          headers: { "Content-Type": "audio/wav" },
          body: wav,
        });
        if (attempt.current !== mine) return;
        setState("idle");
        if (text) callbacks.current.onText(text);
        else callbacks.current.onError("I couldn't make out any words. Please try again.");
      } catch (err) {
        if (attempt.current !== mine) return;
        setState("idle");
        callbacks.current.onError(
          err instanceof ApiError ? err.message : "That recording could not be read. Please try again."
        );
      } finally {
        context.close().catch(() => {});
      }
    };
    recorder.start();
    setState("recording");
  }, [cancel, finish, release]);

  return { state, level, seconds, start, finish, cancel };
}
