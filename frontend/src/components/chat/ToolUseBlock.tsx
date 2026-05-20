"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, Wrench, CheckCircle2, XCircle, Loader2 } from "lucide-react";
import type { ContentBlock } from "@/lib/streaming";

export function ToolUseBlock({ block }: { block: ContentBlock }) {
  const [expanded, setExpanded] = useState(false);

  const statusIcon =
    block.status === "done" ? (
      <CheckCircle2 className="h-3.5 w-3.5 text-green-500" />
    ) : block.status === "streaming" ? (
      <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500" />
    ) : (
      <XCircle className="h-3.5 w-3.5 text-red-400" />
    );

  return (
    <div className="my-2 rounded-2xl bg-[var(--accent-pale)]/40">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-[var(--text-soft)]"
      >
        {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        <Wrench className="h-3.5 w-3.5 text-[var(--accent)]" />
        <span className="font-mono">{block.name || "unknown_tool"}</span>
        {statusIcon}
      </button>
      {expanded ? (
        <div className="border-t border-[var(--border-subtle)] px-3 py-2">
          <div className="text-[11px] text-[var(--text-faint)] uppercase tracking-wide mb-1">参数</div>
          <pre className="whitespace-pre-wrap text-xs text-[var(--text-soft)] max-h-40 overflow-auto">
            {JSON.stringify(block.input, null, 2)}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
