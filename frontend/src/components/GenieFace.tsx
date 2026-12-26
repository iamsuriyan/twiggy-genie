import React from "react";

export type Mood = "happy" | "cooking" | "listening" | "sorry";

/** Genie: a cooking pot that talks. The lid lifts while it works. */
export function GenieFace({ mood = "happy", className }: { mood?: Mood; className?: string }) {
  return (
    <svg viewBox="0 0 96 96" className={`genie shrink-0 ${className ?? ""}`} data-mood={mood} aria-hidden>
      <g className="genie-steam" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round">
        <path d="M34 17q-5-6 0-12" />
        <path d="M48 14q-5-6 0-12" />
        <path d="M62 17q-5-6 0-12" />
      </g>
      <path d="M14 50q-10 0-9 9t11 9M82 50q10 0 9 9t-11 9" fill="none" stroke="#7d2f16" strokeWidth="6" strokeLinecap="round" />
      <path d="M12 42H84C88 70 74 91 48 91S8 70 12 42Z" fill="#c9552b" />
      <path d="M14 58C17 78 29 88 48 91C22 92 9 74 12 42H16Q13 50 14 58Z" fill="#a33f1b" />
      <g className="genie-lid">
        <path d="M16 38C20 24 33 20 48 20S76 24 80 38Z" fill="#e8743f" />
        <path d="M29 31C34 27 40 26 46 26" fill="none" stroke="#ffb48a" strokeWidth="4" strokeLinecap="round" />
        <circle cx="48" cy="18" r="5.5" fill="#5c1f50" />
        <rect x="8" y="36" width="80" height="9" rx="4.5" fill="#5c1f50" />
      </g>
      <g className="genie-eyes" fill="#2f0f28">
        <ellipse cx="36" cy="58" rx="4.5" ry="5.5" />
        <ellipse cx="60" cy="58" rx="4.5" ry="5.5" />
        <circle cx="37.6" cy="56" r="1.6" fill="#fff" />
        <circle cx="61.6" cy="56" r="1.6" fill="#fff" />
      </g>
      <circle cx="26" cy="67" r="4.5" fill="#ff9d70" />
      <circle cx="70" cy="67" r="4.5" fill="#ff9d70" />
      {mood === "sorry" ? (
        <path d="M41 75q7-6 14 0" fill="none" stroke="#2f0f28" strokeWidth="3.5" strokeLinecap="round" />
      ) : mood === "listening" ? (
        <ellipse cx="48" cy="72" rx="5" ry="6" fill="#2f0f28" />
      ) : (
        <path d="M39 68Q48 82 57 68Z" fill="#2f0f28" stroke="#2f0f28" strokeWidth="3" strokeLinejoin="round" />
      )}
    </svg>
  );
}
