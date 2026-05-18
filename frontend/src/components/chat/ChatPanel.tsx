"use client";

import { useRef } from "react";
import { useAppStore } from "@/store";
import { ChatHeader } from "./ChatHeader";
import { MessageList } from "./MessageList";
import { ChatInput } from "./ChatInput";

export function ChatPanel() {
  const socket = useAppStore((s) => s.socket);
  const bridge = useAppStore((s) => s.bridge);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const messages = useAppStore((s) => s.messages);
  const activePersonaId = useAppStore((s) => s.activePersonaId);
  const onStreamStart = useAppStore((s) => s.onStreamStart);
  const addMessage = useAppStore((s) => s.addMessage);
  const setMemoryUploadOpen = useAppStore((s) => s.setMemoryUploadOpen);
  const chatIdRef = useRef(`chat-${Date.now()}`);

  const handleSend = (content: string) => {
    if (!socket || !bridge.connected) return;

    const userMsg = {
      id: `user-${Date.now()}`,
      role: "user" as const,
      content,
      timestamp: Date.now()
    };
    addMessage(userMsg);
    onStreamStart();

    socket.emit("chat:stream", {
      chatId: chatIdRef.current,
      personaId: activePersonaId,
      model: selectedModel || bridge.model,
      messages: [...messages, userMsg].map((m) => ({
        role: m.role,
        content: m.content,
        timestamp: m.timestamp,
      })),
      max_tokens: 4096,
      temperature: 0.6
    });
  };

  const handleCancel = () => {
    socket?.emit("chat:cancel");
  };

  const handleUploadClick = () => {
    setMemoryUploadOpen(true);
  };

  return (
    <div className="glass-panel relative z-10 mx-4 flex min-w-0 flex-1 flex-col rounded-[30px]">
      <ChatHeader />
      <MessageList />
      <ChatInput onSend={handleSend} onCancel={handleCancel} onUploadClick={handleUploadClick} />
    </div>
  );
}
