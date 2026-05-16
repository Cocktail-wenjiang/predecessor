import type { Server as SocketIOServer } from "socket.io";
import { BridgeClient } from "./bridge-client";
import { ensureDefaultUser, ensureDefaultWorkspace } from "../lib/defaults";
import { buildSystemPrompt, type PromptEmotionContext } from "../lib/system-prompt";
import { appendConversationTurn, listMemories } from "../lib/memory-store";
import { captureAutoMemories } from "../lib/auto-memory";
import { deriveRelationshipState, persistRelationshipState } from "../lib/relationship-state";
import { prisma } from "../lib/prisma";

export function setupWebSocket(io: SocketIOServer, bridgeClient: BridgeClient) {
  io.on("connection", async (socket) => {
    let activeAbort: AbortController | null = null;

    try {
      socket.emit("bridge:state", await bridgeClient.getStatus());
    } catch (error) {
      socket.emit("bridge:error", { error: (error as Error).message });
    }

    socket.on("bridge:refresh", async () => {
      try {
        socket.emit("bridge:state", await bridgeClient.rescan());
      } catch (error) {
        socket.emit("bridge:error", { error: (error as Error).message });
      }
    });

    socket.on("chat:cancel", () => {
      if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
      }
    });

    socket.on("chat:stream", async (payload) => {
      if (activeAbort) activeAbort.abort();
      const abortController = new AbortController();
      activeAbort = abortController;

      try {
        const data = payload as Record<string, unknown>;
        const user = await ensureDefaultUser();
        const workspace = await ensureDefaultWorkspace(user.id);
        const model = String(data.model || "auto");
        const chatId = data.chatId ? String(data.chatId) : null;
        const persona = await resolvePersona(user.id, data.personaId ? String(data.personaId) : undefined);

        const messages = normalizeIncomingMessages(data.messages);
        const currentEmotion = detectEmotion(messages);
        const relationshipState = deriveRelationshipState({
          userId: user.id,
          personaId: persona?.id,
          personaName: persona?.name,
          messages,
          personaLoveStyle: (persona?.loveStyle as Record<string, string | number> | null) || null,
        });
        socket.emit("chat:emotion", currentEmotion);
        socket.emit("chat:relationship", relationshipState);

        // 加载当前人物的语音画像（口头禅、语气、句尾习惯等）
        let speechProfileText: string | undefined;
        if (persona?.id) {
          try {
            const allMemories = listMemories(user.id);
            const spMemory = allMemories.find(
              (m) =>
                m.type === "ex_skill_persona" &&
                (m.metadata as any)?.personaId === persona.id &&
                (m.metadata as any)?.source === "speech-profile",
            );
            if (spMemory) {
              try {
                const imprint = JSON.parse(spMemory.content);
                const { renderSpeechStyleForPrompt } = await import("../lib/speech-profile");
                speechProfileText = renderSpeechStyleForPrompt(imprint);
              } catch {
                speechProfileText = spMemory.content;
              }
            }
          } catch {
            // 语音画像加载失败则跳过，不影响主流程
          }
        }

        const system =
          (typeof data.system === "string" && data.system.trim()) ||
          buildSystemPrompt({
            userId: user.id,
            personaId: persona?.id,
            personaName: persona?.name,
            personaCorePrompt: persona?.corePrompt || null,
            personaSummary: persona?.summary || null,
            personaTraits: (persona?.traits as Record<string, number> | null) || null,
            personaCommonWords: (persona?.commonWords as Array<{ word: string; count: number }> | null) || null,
            personaSpeechHabits: (persona?.speechHabits as Record<string, number | string> | null) || null,
            personaLoveStyle: (persona?.loveStyle as Record<string, number | string> | null) || null,
            personaFrequencyWords: (persona?.frequencyWords as Array<{ word: string; count: number }> | null) || null,
            relationshipState,
            workspaceContext: { workspaceId: workspace.id },
            currentEmotion,
            recentMessages: messages,
            speechProfileText,
          });

        if (chatId) {
          io.emit("chat:typing", { chatId, active: true, role: "assistant" });
        }

        let fullResponse = "";
        const seenDeltas = new Set<string>();

        await bridgeClient.stream(
          {
            model,
            system,
            messages,
            max_tokens: data.max_tokens ? Number(data.max_tokens) : 2048,
            temperature: Number(data.temperature || 0.6),
          },
          {
            onChunk: (event) => {
              if (abortController.signal.aborted) return;
              const delta = (event as Record<string, unknown>).delta as Record<string, unknown> | undefined;
              if (typeof delta?.text !== "string" || !delta.text) return;

              const key = `${event.type || ""}:${event.index ?? ""}:${delta.text}`;
              if (seenDeltas.has(key)) return;
              seenDeltas.add(key);

              fullResponse += delta.text;
              socket.emit("chat:token", { text: delta.text });
            },
            onError: (error) => {
              socket.emit("chat:error", { error: error.message });
            },
            onDone: () => {
              if (!chatId) return;
              try {
                const lastUserMessage = [...messages].reverse().find((message) => message.role === "user");
                if (lastUserMessage) {
                  appendConversationTurn(user.id, chatId, {
                    role: "user",
                    content: lastUserMessage.content.slice(0, 2000),
                  });
                }
                if (fullResponse.trim()) {
                  appendConversationTurn(user.id, chatId, {
                    role: "assistant",
                    content: fullResponse.slice(0, 2000),
                  });
                }
              } catch {
                // Ignore memory persistence failures during streaming completion.
              }
            },
          },
          abortController.signal
        );

        const latestUserMessage = [...messages].reverse().find((message) => message.role === "user");
        if (latestUserMessage && fullResponse.trim()) {
          const capturedIds = captureAutoMemories({
            userId: user.id,
            chatId,
            personaId: persona?.id || null,
            userMessage: latestUserMessage.content,
            assistantMessage: fullResponse,
            currentEmotion,
          });
          if (capturedIds.length > 0) {
            socket.emit("chat:memories_updated", { count: capturedIds.length });
          } else {
            socket.emit("chat:memories_updated", { count: 0 });
          }
        }

        persistRelationshipState({
          userId: user.id,
          personaId: persona?.id,
          personaName: persona?.name,
          state: relationshipState,
        });

        if (chatId) {
          io.emit("chat:typing", { chatId, active: false, role: "assistant" });
        }

        socket.emit("chat:done");
      } catch (error) {
        socket.emit("chat:error", { error: (error as Error).message });
      } finally {
        if (activeAbort === abortController) {
          activeAbort = null;
        }
      }
    });

    socket.on("chat:check_memories", async () => {
      try {
        const user = await ensureDefaultUser();
        const { listMemories } = await import("../lib/memory-store");
        const memories = listMemories(user.id);
        socket.emit("chat:memories_checked", {
          count: memories.length,
          previews: memories.slice(0, 5).map((memory) => ({
            id: memory.id,
            type: memory.type,
            summary: memory.summary || memory.content.slice(0, 200),
          })),
        });
      } catch (error) {
        socket.emit("bridge:error", { error: (error as Error).message });
      }
    });

    socket.on("chat:typing", (payload) => {
      io.emit("chat:typing", payload);
    });

    socket.on("disconnect", () => {
      if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
      }
    });
  });
}

function normalizeIncomingMessages(raw: unknown): Array<{ role: string; content: string }> {
  if (!Array.isArray(raw)) return [];

  return raw
    .map((item) => {
      const record = item as Record<string, unknown>;
      const role = String(record.role || "user");
      const content = normalizeMessageContent(record.content);
      return { role, content };
    })
    .filter((message) => message.content.trim())
    .slice(-30);
}

function normalizeMessageContent(content: unknown): string {
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content) || (content && typeof content === "object")
        ? JSON.stringify(content)
        : String(content || "");

  const normalized = text.replace(/\u0000/g, "").replace(/\s+/g, " ").trim();
  if (normalized.length <= 4000) return normalized;
  return `${normalized.slice(0, 2600)} ... ${normalized.slice(-1000)}`;
}

async function resolvePersona(userId: string, personaId?: string) {
  if (personaId) {
    const selected = await prisma.persona.findFirst({
      where: { id: personaId, userId },
    });
    if (selected) return selected;
  }

  const promptReady = await prisma.persona.findFirst({
    where: {
      userId,
      corePrompt: { not: null },
    },
    orderBy: { updatedAt: "desc" },
  });

  if (promptReady?.corePrompt?.trim()) {
    return promptReady;
  }

  return prisma.persona.findFirst({
    where: { userId },
    orderBy: { updatedAt: "desc" },
  });
}

const EMOTION_PATTERNS: Record<string, RegExp[]> = {
  happy: [/开心|高兴|快乐|幸福|哈哈|喜欢|好耶|太好了|nice|great|love|wonderful/iu],
  sad: [/难过|伤心|失落|委屈|想你|哭|sad|miss|lonely|upset/iu],
  angry: [/生气|火大|讨厌|烦死|别烦|angry|mad|hate|furious/iu],
  fear: [/担心|焦虑|紧张|不安|害怕|worried|anxious|nervous|afraid/iu],
  disgust: [/恶心|厌恶|反感|无语|尴尬|gross|eww|awkward|yuck/iu],
  surprise: [/惊讶|震惊|意外|天哪|居然|真的假的|wow|shocked|amazing/iu],
  loving: [/想你|爱你|抱抱|亲亲|晚安宝贝|舍不得/iu],
};

const EMOTION_GUIDANCE: Record<string, string> = {
  happy: "保持轻松，顺着开心的节奏回应，不要突然讲道理。",
  sad: "先安抚，再说信息，语气要柔和，不要硬拽正能量。",
  angry: "先接住情绪，不要反驳，不要说教，语气放稳。",
  fear: "优先给安全感和确定性，把话说清楚一点。",
  disgust: "少追问，少热情，保持适度距离和简洁回应。",
  surprise: "顺着对方的惊讶或好奇回应，别一下子把情绪压平。",
  loving: "可以亲近一点，但亲密度不要超过已有关系线索。",
  neutral: "正常自然地回复即可。",
};

export function detectEmotion(messages: Array<{ role: string; content: string }>): PromptEmotionContext {
  const recent = messages.filter((message) => message.content.trim()).slice(-12);
  if (recent.length === 0) {
    return {
      primary: "neutral",
      intensity: 0,
      trend: "stable",
      scores: {},
      guidance: EMOTION_GUIDANCE.neutral,
    };
  }

  const aggregateScores: Record<string, number> = {};
  const midpoint = Math.floor(recent.length / 2);
  const firstHalf = recent.slice(0, midpoint);
  const secondHalf = recent.slice(midpoint);

  for (let index = 0; index < recent.length; index += 1) {
    const message = recent[index];
    const weight = 0.7 + ((index + 1) / recent.length) * 0.8;
    const roleWeight = message.role === "user" ? 1.2 : 0.8;
    const scores = detectSingleEmotion(message.content);

    for (const [emotion, value] of Object.entries(scores)) {
      aggregateScores[emotion] = (aggregateScores[emotion] || 0) + value * weight * roleWeight;
    }
  }

  const primary = Object.entries(aggregateScores).sort((a, b) => b[1] - a[1])[0]?.[0] || "neutral";
  const intensityBase = aggregateScores[primary] || 0;
  const intensity = Math.min(100, Math.round(intensityBase * 18));

  const firstScores = mergeEmotionScores(firstHalf);
  const secondScores = mergeEmotionScores(secondHalf);
  const delta = (secondScores[primary] || 0) - (firstScores[primary] || 0);
  const trend = Math.abs(delta) < 0.5 ? "stable" : delta > 0 ? "rising" : "falling";

  return {
    primary,
    intensity,
    trend,
    scores: aggregateScores,
    guidance: EMOTION_GUIDANCE[primary] || EMOTION_GUIDANCE.neutral,
  };
}

function detectSingleEmotion(text: string): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const [emotion, patterns] of Object.entries(EMOTION_PATTERNS)) {
    scores[emotion] = patterns.reduce((count, pattern) => count + (pattern.test(text) ? 1 : 0), 0);
  }
  return scores;
}

function mergeEmotionScores(messages: Array<{ role: string; content: string }>): Record<string, number> {
  const merged: Record<string, number> = {};
  for (const message of messages) {
    const scores = detectSingleEmotion(message.content);
    for (const [emotion, value] of Object.entries(scores)) {
      merged[emotion] = (merged[emotion] || 0) + value;
    }
  }
  return merged;
}
