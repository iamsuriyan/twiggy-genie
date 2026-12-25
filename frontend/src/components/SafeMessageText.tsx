import React from "react";

/**
 * Renders lightweight markdown (bold, italic, inline code, bullet lists) purely as
 * React elements — NEVER uses dangerouslySetInnerHTML so LLM / restaurant output is XSS-proof.
 */
function renderInline(line: string, keyPrefix: string): React.ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return parts.map((part, i) => {
    const k = `${keyPrefix}-${i}`;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={k} className="font-semibold text-[var(--ink)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={k}
          className="rounded bg-[var(--surface-warm)] px-1 py-0.5 font-mono-tech text-[12px] text-[var(--ink)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={k} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={k}>{part}</React.Fragment>;
  });
}

export function SafeMessageText({ text }: { text: string }) {
  const lines = (text || "").split("\n");
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (key: string) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={key} className="list-disc pl-5 space-y-1">
        {listItems.map((item, idx) => (
          <li key={`${key}-${idx}`} className="leading-relaxed">
            {renderInline(item, `${key}-${idx}`)}
          </li>
        ))}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line) {
      flushList(`list-${idx}`);
      return;
    }
    const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      listItems.push(bulletMatch[1]);
      return;
    }
    flushList(`list-${idx}`);
    if (line.startsWith("### ") || line.startsWith("## ")) {
      blocks.push(
        <p key={`h-${idx}`} className="font-semibold text-[var(--ink)] pt-1">
          {renderInline(line.replace(/^#{2,3}\s+/, ""), `h-${idx}`)}
        </p>
      );
      return;
    }
    blocks.push(
      <p key={`p-${idx}`} className="leading-relaxed">
        {renderInline(line, `p-${idx}`)}
      </p>
    );
  });
  flushList("list-end");

  return <div className="space-y-1.5 text-[14px] text-[var(--ink)]">{blocks}</div>;
}
