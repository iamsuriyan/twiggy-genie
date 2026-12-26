"use client";

import React, { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button, cx } from "@/components/ui";

export interface ChatSummary {
  id: string;
  title: string;
}

export function ChatList({
  chats,
  currentId,
  onOpen,
  onNew,
  onDelete,
}: {
  chats: ChatSummary[];
  currentId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => Promise<void>;
}) {
  const [asking, setAsking] = useState<string | null>(null);

  return (
    <div className="space-y-2">
      <Button variant="secondary" className="w-full" onClick={onNew}>
        <Plus className="size-4" aria-hidden /> New chat
      </Button>
      {chats.length > 0 && <h2 className="px-3 pt-3 text-xs font-medium text-subtle">Your chats</h2>}
      <ul className="space-y-0.5">
        {chats.map((chat) => (
          <li key={chat.id} className={cx("group flex items-center rounded-md", chat.id === currentId ? "bg-sunk" : "hover:bg-sunk")}>
            {asking === chat.id ? (
              <div className="flex h-10 flex-1 items-center justify-between gap-1 pr-1 pl-3 text-sm">
                <span>Delete?</span>
                <span className="flex">
                  <Button variant="quiet" size="sm" onClick={() => setAsking(null)}>
                    Keep
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={async () => {
                      await onDelete(chat.id);
                      setAsking(null);
                    }}
                  >
                    Delete
                  </Button>
                </span>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onOpen(chat.id)}
                  aria-current={chat.id === currentId ? "true" : undefined}
                  className="h-10 min-w-0 flex-1 truncate rounded-md px-3 text-left text-sm text-muted hover:text-ink aria-[current]:font-medium aria-[current]:text-ink"
                >
                  {chat.title}
                </button>
                <button
                  type="button"
                  onClick={() => setAsking(chat.id)}
                  aria-label={`Delete chat: ${chat.title}`}
                  className="mr-1 flex size-8 shrink-0 items-center justify-center rounded-md text-subtle opacity-0 group-hover:opacity-100 hover:text-nonveg focus-visible:opacity-100 pointer-coarse:opacity-100"
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
