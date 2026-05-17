import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { BridgeClient } from "../services/bridge-client";
import { ensureDefaultUser } from "../lib/defaults";
import { buildSystemPrompt } from "../lib/system-prompt";
import { deriveRelationshipState } from "../lib/relationship-state";
import { renderSpeechStyleForPrompt } from "../lib/speech-profile";
import { listMemories } from "../lib/memory-store";

function buildChatOrder() {
  return [
    { isPinned: "desc" as const },
    { lastMessageAt: "desc" as const },
    { updatedAt: "desc" as const },
  ];
}

export function createChatRouter(bridgeClient: BridgeClient) {
  const router = Router();

  router.get("/", async (req, res) => {
    const user = await ensureDefaultUser();
    const take = Math.min(Number(req.query.limit || 50), 100);

    const chats = await prisma.chat.findMany({
      where: { userId: user.id },
      include: {
        persona: true,
        messages: {
          take: 1,
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: buildChatOrder(),
      take,
    });

    res.json({
      chats: chats.map((chat) => ({
        ...chat,
        latestMessage: chat.messages[0] || null,
      })),
    });
  });

  router.post("/", async (req, res) => {
    const user = await ensureDefaultUser();
    const { personaId, title, messages = [] } = req.body as {
      personaId?: string;
      title?: string;
      messages?: Array<{ role: string; content: string }>;
    };

    const latestMessage = messages.at(-1);
    const chat = await prisma.chat.create({
      data: {
        userId: user.id,
        personaId,
        title: title || "新的对话",
        lastMessagePreview: latestMessage?.content?.slice(0, 120) || "",
        lastMessageAt: latestMessage ? new Date() : null,
        messages: {
          create: messages.map((message) => ({
            role: message.role,
            content: message.content,
          })),
        },
      },
      include: {
        messages: {
          orderBy: { createdAt: "asc" },
        },
      },
    });

    res.json({ chat });
  });

  router.get("/:id", async (req, res) => {
    const chat = await prisma.chat.findUnique({
      where: { id: req.params.id },
      include: {
        persona: true,
        toolExecutions: {
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!chat) {
      res.status(404).json({ error: "Chat not found" });
      return;
    }

    const messages = await prisma.chatMessage.findMany({
      where: { chatId: req.params.id },
      orderBy: { createdAt: "asc" },
      take: Math.min(Number(req.query.limit || 100), 300),
    });

    res.json({ chat: { ...chat, messages } });
  });

  router.get("/:id/messages", async (req, res) => {
    const take = Math.min(Number(req.query.limit || 40), 100);
    const before = req.query.before ? new Date(String(req.query.before)) : null;

    const messages = await prisma.chatMessage.findMany({
      where: {
        chatId: req.params.id,
        ...(before ? { createdAt: { lt: before } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take,
    });

    res.json({
      messages: [...messages].reverse(),
      hasMore: messages.length === take,
    });
  });

  router.post("/:id/message", async (req, res) => {
    const { role, content, toolPayload, emotionLabel, clientId, status, messageType } = req.body as {
      role: string;
      content: string;
      toolPayload?: Record<string, unknown>;
      emotionLabel?: string;
      clientId?: string;
      status?: string;
      messageType?: string;
    };

    const message = await prisma.chatMessage.create({
      data: {
        chatId: req.params.id,
        role,
        content,
        clientId,
        status: status || "sent",
        messageType: messageType || "text",
        toolPayload: (toolPayload || undefined) as Prisma.InputJsonValue | undefined,
        emotionLabel,
      },
    });

    await prisma.chat.update({
      where: { id: req.params.id },
      data: {
        lastMessagePreview: content.slice(0, 120),
        lastMessageAt: message.createdAt,
        unreadCount: role === "assistant" ? { increment: 1 } : undefined,
        draft: "",
      },
    });

    res.json({ message });
  });

  router.patch("/:id", async (req, res) => {
    const chat = await prisma.chat.update({
      where: { id: req.params.id },
      data: {
        title: req.body.title,
        summary: req.body.summary,
        draft: req.body.draft,
        isPinned: req.body.isPinned,
        isMuted: req.body.isMuted,
        unreadCount: req.body.unreadCount,
      },
    });

    res.json({ chat });
  });

  router.post("/:id/read", async (req, res) => {
    const chat = await prisma.chat.update({
      where: { id: req.params.id },
      data: {
        unreadCount: 0,
      },
    });

    res.json({ chat });
  });

  router.post("/:id/typing", async (req, res) => {
    const typingStatus = {
      active: Boolean(req.body.active),
      role: String(req.body.role || "user"),
      updatedAt: new Date().toISOString(),
    };

    const chat = await prisma.chat.update({
      where: { id: req.params.id },
      data: {
        typingStatus: typingStatus as Prisma.InputJsonValue,
      },
    });

    res.json({ chat, typingStatus });
  });

  router.post("/:id/complete", async (req, res) => {
    const chat = await prisma.chat.findUnique({
      where: { id: req.params.id },
      include: {
        persona: true,
      },
    });

    if (!chat) {
      res.status(404).json({ error: "Chat not found" });
      return;
    }

    const messages = await prisma.chatMessage.findMany({
      where: { chatId: req.params.id },
      orderBy: { createdAt: "asc" },
    });

    const fallbackPersona =
      chat.persona ||
      (await prisma.persona.findFirst({
        where: {
          userId: chat.userId,
          corePrompt: { not: null },
        },
        orderBy: { updatedAt: "desc" },
      })) ||
      undefined;

    // 加载当前人物的语音画像
    let speechProfileText: string | undefined;
    if (fallbackPersona?.id) {
      try {
        const allMemories = listMemories(chat.userId);
        const spMemory = allMemories.find(
          (m) =>
            m.type === "ex_skill_persona" &&
            (m.metadata as any)?.personaId === fallbackPersona.id &&
            (m.metadata as any)?.source === "speech-profile",
        );
        if (spMemory) {
          try {
            const imprint = JSON.parse(spMemory.content);
            speechProfileText = renderSpeechStyleForPrompt(imprint);
          } catch {
            speechProfileText = spMemory.content;
          }
        }
      } catch {
        // 静默失败，不影响主流程
      }
    }

    const payload = {
      model: req.body.model || "auto",
      messages: messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
      system: buildSystemPrompt({
        userId: chat.userId,
        personaId: fallbackPersona?.id || undefined,
        personaName: fallbackPersona?.name || undefined,
        personaCorePrompt: fallbackPersona?.corePrompt || null,
        personaSummary: fallbackPersona?.summary || null,
        personaTraits: (fallbackPersona?.traits as Record<string, number>) || null,
        personaCommonWords: (fallbackPersona?.commonWords as Array<{ word: string; count: number }> | null) || null,
        personaSpeechHabits: (fallbackPersona?.speechHabits as Record<string, number | string> | null) || null,
        personaLoveStyle: (fallbackPersona?.loveStyle as Record<string, number | string> | null) || null,
        personaFrequencyWords: (fallbackPersona?.frequencyWords as Array<{ word: string; count: number }> | null) || null,
        relationshipState: deriveRelationshipState({
          userId: chat.userId,
          personaId: fallbackPersona?.id || undefined,
          personaName: fallbackPersona?.name || undefined,
          messages: messages.map((message) => ({
            role: message.role,
            content: message.content,
          })),
          personaLoveStyle: (fallbackPersona?.loveStyle as Record<string, string | number> | null) || null,
        }),
        recentMessages: messages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        speechProfileText,
      }),
      max_tokens: req.body.max_tokens || 32768,
      temperature: req.body.temperature ?? 0.7,
      tools: req.body.tools || [],
    };

    const completion = await bridgeClient.chat(payload);
    res.json({ completion });
  });

  router.delete("/:id", async (req, res) => {
    await prisma.chat.delete({
      where: { id: req.params.id },
    });

    res.json({ ok: true });
  });

  router.post("/:id/messages/clear", async (req, res) => {
    await prisma.chatMessage.deleteMany({
      where: { chatId: req.params.id },
    });

    await prisma.chat.update({
      where: { id: req.params.id },
      data: {
        lastMessagePreview: "",
        lastMessageAt: null,
        unreadCount: 0,
        draft: "",
      },
    });

    res.json({ ok: true });
  });

  return router;
}
