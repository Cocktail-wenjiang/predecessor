"use client";

import { useEffect, useRef } from "react";
import { useAppStore } from "@/store";
import { MessageItem } from "./MessageItem";
import { StreamingText } from "./StreamingText";
import { ToolUseBlock } from "./ToolUseBlock";
import { ToolLoopStatus } from "./ToolLoopStatus";

export function MessageList() {
  const messages = useAppStore((s) => s.messages);
  const currentBlocks = useAppStore((s) => s.currentBlocks);
  const isStreaming = useAppStore((s) => s.isStreaming);
  const streamingText = useAppStore((s) => s.streamingText);
  const toolLoopActive = useAppStore((s) => s.toolLoopActive);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingText, currentBlocks]);

  return (
    <div className="min-h-0 flex-1 overflow-auto px-6 py-6">
      <div className="mx-auto flex max-w-4xl flex-col gap-4">
        {messages.map((msg) => (
          <MessageItem key={msg.id} message={msg} />
        ))}

        {/* 流式消息（当前 assistant 回复中） */}
        {isStreaming ? (
          <div className="flex justify-start">
            <div className="max-w-[78%] rounded-[26px] bg-[var(--card-strong)] px-4 py-3 shadow-sm">
              {/* Content blocks (tool calls, thinking) */}
              {currentBlocks
                .filter((b) => b.type === "tool_use")
                .map((block) => (
                  <ToolUseBlock key={block.id} block={block} />
                ))}

              {/* Streaming text */}
              <StreamingText text={streamingText} />

              {/* Tool loop indicator */}
              {toolLoopActive ? <ToolLoopStatus /> : null}
            </div>
          </div>
        ) : null}

        <div ref={bottomRef} />
      </div>
    </div>
  );
}
