"use client";

import { Bot } from "lucide-react";
import { useAppStore, ChatMessage } from "@/store";

function useAssistantLabel(): string {
  const personas = useAppStore((state) => state.personas);
  const activePersonaId = useAppStore((state) => state.activePersonaId);
  const memories = useAppStore((state) => state.memories);

  const activePersona = personas.find((persona) => persona.id === activePersonaId) || personas[0];
  if (activePersona?.name?.trim()) {
    return activePersona.name.trim();
  }

  for (const memory of memories) {
    if (memory.type === "ex_skill_memories") {
      const match = memory.content?.match(/^#\s+([^\s\n]{2,8})\s+Shared Memories/m);
      if (match?.[1]) return match[1];
    }
  }

  return "ASSISTANT";
}

export function MessageItem({ message }: { message: ChatMessage }) {
  const isUser = message.role === "user";
  const assistantLabel = useAssistantLabel();

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[78%] rounded-[26px] bg-[linear-gradient(180deg,#ff98b8,#ff6a9e)] px-4 py-3 text-white shadow-sm">
          <div className="mb-1 text-[11px] uppercase tracking-[0.18em] text-pink-50/80">you</div>
          <div className="whitespace-pre-wrap text-sm leading-7">{message.content}</div>
          <div className="mt-2 text-[11px] text-pink-50/80">
            {new Date(message.timestamp).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start">
      <div className="max-w-[78%] rounded-[26px] bg-white px-4 py-3 shadow-sm">
        <div className="mb-1 flex items-center gap-2 text-[11px] text-[var(--text-faint)]">
          <Bot className="h-3.5 w-3.5" />
          <span>{assistantLabel}</span>
        </div>
        <div className="whitespace-pre-wrap text-sm leading-7 text-[var(--text)]">{message.content}</div>
        <div className="mt-2 text-[11px] text-[var(--text-faint)]">
          {new Date(message.timestamp).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
        </div>
      </div>
    </div>
  );
}
