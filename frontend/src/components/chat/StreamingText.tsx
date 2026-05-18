"use client";

import { useRef } from "react";
import { renderBracketEmoji } from "@/lib/wechat-emoji";

export function StreamingText({ text }: { text: string }) {
  const prevRef = useRef("");
  if (!text) {
    return (
      <div className="flex items-center gap-1 py-1">
        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-pink-400" />
        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-pink-400" style={{ animationDelay: "0.2s" }} />
        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-pink-400" style={{ animationDelay: "0.4s" }} />
      </div>
    );
  }

  // Deduplicate: if the new text is a prefix-repeat of the previous (can happen
  // when the backend re-emits a chunk that was already sent), strip the overlap.
  let displayText = text;
  if (prevRef.current && text.startsWith(prevRef.current)) {
    displayText = text.slice(prevRef.current.length);
  }
  prevRef.current = text;

  return (
    <div className="whitespace-pre-wrap text-sm leading-7 text-[var(--text)]">
      {renderBracketEmoji(displayText)}
      <span className="ml-0.5 inline-block h-4 w-0.5 animate-pulse bg-pink-400 align-middle" />
    </div>
  );
}
