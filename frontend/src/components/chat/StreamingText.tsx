"use client";

export function StreamingText({ text }: { text: string }) {
  if (!text) {
    return (
      <div className="flex items-center gap-1 py-1">
        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-pink-400" />
        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-pink-400" style={{ animationDelay: "0.2s" }} />
        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-pink-400" style={{ animationDelay: "0.4s" }} />
      </div>
    );
  }

  return (
    <div className="whitespace-pre-wrap text-sm leading-7 text-[var(--text)]">
      {text}
      <span className="ml-0.5 inline-block h-4 w-0.5 animate-pulse bg-pink-400 align-middle" />
    </div>
  );
}
