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
        <strong key={k} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={k}
          className="rounded-sm bg-sunk px-1 py-0.5 font-mono text-[0.85em]"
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
          <li key={`${key}-${idx}`} >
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
        <p key={`h-${idx}`} className="font-semibold text-ink pt-1">
          {renderInline(line.replace(/^#{2,3}\s+/, ""), `h-${idx}`)}
        </p>
      );
      return;
    }
    blocks.push(
      <p key={`p-${idx}`} >
        {renderInline(line, `p-${idx}`)}
      </p>
    );
  });
  flushList("list-end");

  return <div className="space-y-2 text-base text-ink break-words">{blocks}</div>;
}
