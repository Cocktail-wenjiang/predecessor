"use client";

import { Heart, Star, CheckSquare, Square } from "lucide-react";
import { Memory } from "@/store";

const typeLabels: Record<string, string> = {
  imported_document: "文档",
  imported_spreadsheet: "表格",
  imported_image: "图片",
  imported_table: "数据",
  long_term: "记忆",
  chat_conversation: "对话",
  ex_skill_memories: "共同记忆",
  ex_skill_persona: "人格画像",
  relationship_state: "关系状态",
};

const subjectLabels: Record<string, string> = {
  user: "关于你",
  persona: "关于ta",
  shared: "关于你们",
};

function getPreview(memory: Memory): string {
  if (memory.type === "chat_conversation") {
    try {
      const data = JSON.parse(memory.content) as { turns?: Array<{ role: string; content: string }> };
      if (data.turns?.length) {
        const last = data.turns[data.turns.length - 1];
        return `${data.turns.length} 轮 · ${last.role === "user" ? "你" : "ta"}: ${last.content.slice(0, 80)}`;
      }
    } catch {
      // Ignore invalid JSON and fall back to the default preview.
    }
  }
  return memory.summary || memory.content.slice(0, 120);
}

interface MemoryCardProps {
  memory: Memory;
  showCheckbox?: boolean;
  checked?: boolean;
  onToggle?: () => void;
}

export function MemoryCard({ memory, showCheckbox, checked, onToggle }: MemoryCardProps) {
  const preview = getPreview(memory);
  const subject = (memory.metadata as any)?.subject as string | undefined;

  return (
    <div className="rounded-xl bg-[var(--surface-faint)] px-3 py-2 text-xs">
      <div className="flex items-start justify-between gap-2">
        {showCheckbox ? (
          <button onClick={onToggle} className="mt-0.5 shrink-0">
            {checked ? (
              <CheckSquare className="h-3.5 w-3.5 text-[var(--accent)]" />
            ) : (
              <Square className="h-3.5 w-3.5 text-[var(--text-faint)]" />
            )}
          </button>
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[var(--text)]">{preview}</div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {[...Array(Math.min(memory.importance, 5))].map((_, index) => (
            <Star key={index} className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
          ))}
        </div>
      </div>
      <div className="mt-1.5 flex items-center gap-2 text-[10px] text-[var(--text-faint)]">
        <span>{typeLabels[memory.type] || memory.type}</span>
        {subject ? (
          <span className="rounded-full bg-[var(--accent)]/10 px-1.5 py-px text-[var(--accent)]">
            {subjectLabels[subject] || subject}
          </span>
        ) : null}
        {memory.emotionalTag ? (
          <span className="inline-flex items-center gap-0.5">
            <Heart className="h-2 w-2" />
            {memory.emotionalTag}
          </span>
        ) : null}
      </div>
    </div>
  );
}
