import type { Server as SocketIOServer } from "socket.io";
import { BridgeClient } from "./bridge-client";
import { ensureDefaultUser, ensureDefaultWorkspace } from "../lib/defaults";
import { appendConversationTurn, listMemories } from "../lib/memory-store";
import { captureAutoMemories } from "../lib/auto-memory";
import { deriveRelationshipState, persistRelationshipState } from "../lib/relationship-state";
import { updateDynamicEmotion } from "../lib/emotion-engine";
import { prisma } from "../lib/prisma";
import type { PromptEmotionContext } from "../lib/system-prompt";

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

        // 检测用户是否在关心 / 伤害 AI
        const latestUserMessage = [...messages].reverse().find((m) => m.role === "user");
        const userText = (latestUserMessage?.content || "").toLowerCase();
        const isBeingCared = /(?:想你|爱你|抱抱|晚安|宝贝|喜欢你|讨厌你|喜欢|在乎|关心|心疼|对不起|抱歉|原谅我|回来|别走|舍不得|你最好了|你真棒|辛苦啦|谢谢你)/.test(userText);
        const isBeingHurt = /(?:烦死|讨厌|滚|去死|分手|拉黑|删了|绝交|别理我|无所谓|随便你|关我屁事|不用你管|你算老几|懒得理|不想见你)/.test(userText);

        // 计算用户多久没理（基于时间戳）
        let silenceMinutes = 0;
        if (messages.length >= 2) {
          const timestamps = messages.filter((m) => typeof m.timestamp === "number").map((m) => m.timestamp as number);
          if (timestamps.length >= 2) {
            const latest = timestamps[timestamps.length - 1];
            silenceMinutes = Math.round((Date.now() - latest) / 60000);
          }
        }

        // 完整回复流程：关系 → 情绪 → 记忆 → 人格 → 状态 → prompt
        const { runReplyPipeline } = await import("../lib/reply-pipeline");
        const pipelineResult = await runReplyPipeline({
          userId: user.id,
          personaId: persona?.id || null,
          personaName: persona?.name || null,
          personaCorePrompt: persona?.corePrompt || null,
          personaSummary: persona?.summary || null,
          personaTraits: (persona?.traits as Record<string, number> | null) || null,
          personaCommonWords: (persona?.commonWords as Array<{ word: string; count: number }> | null) || null,
          personaSpeechHabits: (persona?.speechHabits as Record<string, number | string> | null) || null,
          personaLoveStyle: (persona?.loveStyle as Record<string, number | string> | null) || null,
          personaFrequencyWords: (persona?.frequencyWords as Array<{ word: string; count: number }> | null) || null,
          workspaceId: workspace.id,
          userMessage: latestUserMessage?.content || "",
          recentMessages: messages,
          silenceMinutes: Math.max(silenceMinutes, 0),
          isBeingCared,
          isBeingHurt,
        });

        // 发往前端的所有情绪/状态信号
        socket.emit("chat:emotion", pipelineResult.currentEmotion);
        socket.emit("chat:relationship", pipelineResult.relationshipState);
        socket.emit("chat:dynamic_emotion", pipelineResult.dynamicEmotion);
        socket.emit("chat:ai_emotion", pipelineResult.aiEmotion);

        // Presence: independent of reply pipeline
        const { getPresenceState } = await import("../lib/presence-state");
        const presence = await getPresenceState();
        socket.emit("chat:presence", presence);

        const systemPrompt = pipelineResult.systemPrompt;

        if (chatId) {
          io.emit("chat:typing", { chatId, active: true, role: "assistant" });
        }

        let fullResponse = "";
        let emittedResponse = "";
        const seenDeltas = new Set<string>();

        console.log("[WS] chat:stream start, model=", model, "msgs=", messages.length, "chatId=", chatId);
        console.log("[WS] systemPrompt length:", systemPrompt.length);
        console.log("[WS] calling bridgeClient.stream...");
        const streamStart = Date.now();
        await bridgeClient.stream(
          {
            model,
            system: systemPrompt,
            messages,
            max_tokens: data.max_tokens ? Number(data.max_tokens) : 32768,
            temperature: Number(data.temperature || 0.6),
          },
          {
            onChunk: (event) => {
              if (abortController.signal.aborted) return;
              console.log("[WS] onChunk:", JSON.stringify(event).substring(0, 200));

              // Forward content block events so the frontend can render tool calls, thinking, etc.
              const eventType = (event as Record<string, unknown>).type as string | undefined;
              if (eventType === "content_block_start") {
                socket.emit("chat:content_block_start", event as Record<string, unknown>);
              } else if (eventType === "content_block_delta") {
                socket.emit("chat:content_block_delta", event as Record<string, unknown>);
              } else if (eventType === "content_block_stop") {
                socket.emit("chat:content_block_stop", event as Record<string, unknown>);
              }

              // Text / thinking delta → also feed into streamingText for the typing indicator
              const delta = (event as Record<string, unknown>).delta as Record<string, unknown> | undefined;
              const chunkText = typeof delta?.text === "string" && delta.text
                ? delta.text
                : "";
              if (chunkText) {
                const key = `${event.type || ""}:${event.index ?? ""}:${chunkText}`;
                if (!seenDeltas.has(key)) {
                  seenDeltas.add(key);
                  fullResponse += chunkText;
                  const cleaned = cleanLeakyPreface(fullResponse);
                  const unsent = cleaned.slice(emittedResponse.length);
                  if (unsent) {
                    emittedResponse = cleaned;
                    socket.emit("chat:token", { text: unsent });
                  }
                }
              }
            },
            onError: (error) => {
              console.log("[WS] onError:", error.message);
              socket.emit("chat:error", { error: error.message });
            },
            onDone: () => {
              console.log("[WS] onDone, elapsed=", Date.now() - streamStart, "ms, fullResponse length:", fullResponse.length);
              if (!chatId) return;
              try {
                const lastUserMessage = [...messages].reverse().find((message) => message.role === "user");
                if (lastUserMessage) {
                  appendConversationTurn(user.id, chatId, {
                    role: "user",
                    content: lastUserMessage.content.slice(0, 8000),
                  });
                }
                const finalReply = finalizeAssistantReply({
                  raw: fullResponse,
                  emitted: emittedResponse,
                  messages,
                  currentEmotion: pipelineResult.currentEmotion,
                  relationshipState: pipelineResult.relationshipState,
                  userMessage: latestUserMessage?.content || "",
                });
                fullResponse = finalReply;
                if (fullResponse.trim()) {
                  appendConversationTurn(user.id, chatId, {
                    role: "assistant",
                    content: fullResponse.slice(0, 8000),
                  });
                }
              } catch {
                // Ignore memory persistence failures during streaming completion.
              }
            },
          },
          abortController.signal
        );

        // 模型偶尔会返回空响应（异常/拒绝生成），兜底让用户至少得到一句回复
        fullResponse = finalizeAssistantReply({
          raw: fullResponse,
          emitted: emittedResponse,
          messages,
          currentEmotion: pipelineResult.currentEmotion,
          relationshipState: pipelineResult.relationshipState,
          userMessage: latestUserMessage?.content || "",
        });
        emittedResponse = fullResponse;

        if (!fullResponse.trim()) {
          const fallback = generateFallbackReply({
            personaName: persona?.name,
            currentEmotion: pipelineResult.currentEmotion,
            relationshipState: pipelineResult.relationshipState,
            userMessage: latestUserMessage?.content || "",
            messages,
          });
          fullResponse = fallback;
          socket.emit("chat:token", { text: fallback });
        }

        if (latestUserMessage && fullResponse.trim()) {
          const capturedIds = captureAutoMemories({
            userId: user.id,
            chatId,
            personaId: persona?.id || null,
            userMessage: latestUserMessage.content,
            assistantMessage: fullResponse,
            currentEmotion: pipelineResult.currentEmotion,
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
          state: {
            stage: pipelineResult.relationshipState.stage as any,
            closeness: pipelineResult.relationshipState.closeness,
            tension: pipelineResult.relationshipState.tension,
            stability: pipelineResult.relationshipState.stability,
            pursuitBalance: pipelineResult.relationshipState.pursuitBalance,
            signals: pipelineResult.relationshipState.signals,
            guidance: pipelineResult.relationshipState.guidance,
            updatedAt: new Date().toISOString(),
          },
        });

        if (chatId) {
          io.emit("chat:typing", { chatId, active: false, role: "assistant" });
        }

        // 在流式结束后再次检测 AI 自身情绪（包含本轮回复），发往前端
        const aiEmotionFinal = detectAIEmotion([
          ...messages,
          { role: "assistant", content: fullResponse },
        ]);
        socket.emit("chat:ai_emotion", aiEmotionFinal);
        // 更新动态心情（包含本轮回复）
        const dynamicMoodFinal = await updateDynamicEmotion({
          detectedEmotion: pipelineResult.currentEmotion,
          relationshipTension: pipelineResult.relationshipState.tension,
          relationshipCloseness: pipelineResult.relationshipState.closeness,
          personaId: persona?.id || null,
          isBeingCared: isBeingCared,
          isBeingHurt: isBeingHurt,
          silenceMinutes: Math.max(silenceMinutes, 0),
        });
        socket.emit("chat:dynamic_emotion", {
          primary: dynamicMoodFinal.primary,
          intensity: dynamicMoodFinal.intensity,
          trend: "stable",
          scores: {},
          guidance: "",
        });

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

// WeChat exports often contain "[动画表情]" as a placeholder for sticker messages.
// These carry no conversational signal and waste context budget.
const WECHAT_NOISE = /^\[动画表情\]\s*$/;

function isNoiseMessage(content: string): boolean {
  return WECHAT_NOISE.test(content);
}

function normalizeIncomingMessages(raw: unknown): Array<{ role: string; content: string; timestamp?: number }> {
  if (!Array.isArray(raw)) return [];

  return raw
    .map((item) => {
      const record = item as Record<string, unknown>;
      const role = String(record.role || "user");
      const content = normalizeMessageContent(record.content);
      const timestamp = typeof record.timestamp === "number" ? record.timestamp : undefined;
      return { role, content, timestamp };
    })
    .filter((message) => {
      if (!message.content.trim()) return false;
      // Skip WeChat sticker placeholder — it's pure noise in context
      if (isNoiseMessage(message.content)) return false;
      return true;
    })
    .slice(-200);
}

function normalizeMessageContent(content: unknown): string {
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content) || (content && typeof content === "object")
        ? JSON.stringify(content)
        : String(content || "");

  const normalized = text.replace(/ /g, "").replace(/\s+/g, " ").trim();
  if (normalized.length <= 32000) return normalized;
  return `${normalized.slice(0, 20000)} ... ${normalized.slice(-8000)}`;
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

// AI 专属情绪关键词：覆盖 AI 在回复中自然流露情绪的表达方式
const AI_EMOTION_PATTERNS: Record<string, RegExp[]> = {
  happy: [/开心|高兴|快乐|幸福|哈哈|喜欢|好耶|太好了|nice|great|love|wonderful|嘻嘻|真好|真棒|好呀|好哦|不错嘛|开心就好|笑死|可以可以|妙啊/iu],
  sad: [/难过|伤心|失落|委屈|想你|哭|sad|miss|lonely|upset|唉|哎|叹气|遗憾|可惜|心疼|心里不太好|有点难过|有些难过|伤感|感慨/iu],
  angry: [/生气|火大|讨厌|烦死|别烦|angry|mad|hate|furious|真是的|真是够了|受不了|无语/iu],
  fear: [/担心|焦虑|紧张|不安|害怕|worried|anxious|nervous|afraid|不太确定|没把握|有点怕/iu],
  disgust: [/恶心|厌恶|反感|无语|尴尬|gross|eww|awkward|yuck|啧|不太想|算了吧|随便你|emmm|emm/iu],
  surprise: [/惊讶|震惊|意外|天哪|居然|真的假的|wow|shocked|amazing|哦\?|是吗|真的吗|没想到|居然会|难以置信|还有这种事/iu],
  loving: [/想你|爱你|抱抱|亲亲|晚安|宝贝|舍不得|陪你|一直在|没事的|有我呢|乖|听话|放心吧|想你了|抱抱你|摸摸头|在呢|乖乖/iu],
};

interface EmotionDetectionContext {
  baseline?: string;           // 来自 speech-profile 的情绪基线
  previousCloseness?: number;  // 上一次关系亲密度
  previousTension?: number;    // 上一次关系张力
}

// 每个情绪基线的默认倾向（不参与关键词匹配，作为先验分布）
const BASELINE_BIAS: Record<string, Record<string, number>> = {
  "tender-warm":       { happy: 3, loving: 8, sad: 2, angry: -2, disgust: -2, fear: -1, surprise: 1 },
  "bright-upbeat":     { happy: 8, loving: 3, sad: -3, angry: -2, disgust: -1, fear: -1, surprise: 3 },
  "heavy-melancholic": { sad: 8, happy: -3, loving: -1, angry: 1, disgust: 1, fear: 2, surprise: -2 },
  "balanced-neutral":  { happy: 0, loving: 0, sad: 0, angry: 0, disgust: 0, fear: 0, surprise: 0 },
  "mildly-positive":   { happy: 4, loving: 2, sad: -1, angry: -1, disgust: -1, fear: -1, surprise: 1 },
  "mildly-negative":   { sad: 4, angry: 1, disgust: 1, happy: -2, loving: -1, fear: 1, surprise: -1 },
};

export function detectEmotion(
  messages: Array<{ role: string; content: string }>,
  context?: EmotionDetectionContext,
): PromptEmotionContext {
  const recent = messages.filter((message) => message.content.trim()).slice(-16);
  if (recent.length === 0) {
    return {
      primary: "neutral",
      intensity: 0,
      trend: "stable",
      scores: normalizeToPercent({}),
      guidance: EMOTION_GUIDANCE.neutral,
    };
  }

  const bias = context?.baseline ? (BASELINE_BIAS[context.baseline] || BASELINE_BIAS["balanced-neutral"]) : BASELINE_BIAS["balanced-neutral"];
  const aggregateScores: Record<string, number> = {};
  for (const emotion of Object.keys(EMOTION_PATTERNS)) {
    // 从基线倾向出发，而非零起点
    aggregateScores[emotion] = bias[emotion] ?? 0;
  }

  // 关系历史也影响情绪走向
  if (typeof context?.previousTension === "number" && context.previousTension > 40) {
    aggregateScores.angry += 2;
    aggregateScores.sad += 1;
    aggregateScores.happy -= 2;
    aggregateScores.loving -= 1;
  }
  if (typeof context?.previousCloseness === "number" && context.previousCloseness > 60) {
    aggregateScores.loving += 3;
    aggregateScores.happy += 1;
  }

  const midpoint = Math.floor(recent.length / 2);
  const firstHalf = recent.slice(0, midpoint);
  const secondHalf = recent.slice(midpoint);

  for (let index = 0; index < recent.length; index += 1) {
    const message = recent[index];
    // 减弱纯线性权重，加入一些抖动让相邻两轮不会完全一样
    const recencyWeight = 0.6 + ((index + 1) / recent.length) * 0.7;
    const roleWeight = message.role === "user" ? 1.2 : 0.8;
    const jitter = 1 + (Math.sin(index * 2.7) * 0.08); // 微小的位置抖动
    const weight = recencyWeight * roleWeight * jitter;

    const scores = detectSingleEmotion(message.content);
    for (const [emotion, value] of Object.entries(scores)) {
      aggregateScores[emotion] = (aggregateScores[emotion] || 0) + value * weight;
    }
  }

  const primary = Object.entries(aggregateScores)
    .sort((a, b) => b[1] - a[1])[0]?.[0] || "neutral";

  // 情绪强度计算：融合分数标准差和关键词密度
  const intensityBase = aggregateScores[primary] || 0;
  const squaredSum = Object.values(aggregateScores).reduce((s, v) => s + v * v, 0);
  const signalStrength = Math.sqrt(Math.max(0, squaredSum / Object.keys(aggregateScores).length));
  const intensity = Math.min(100, Math.round(intensityBase * 10 + signalStrength * 4));

  const normalizedScores = normalizeToPercent(aggregateScores);

  const firstScores = mergeEmotionScores(firstHalf);
  const secondScores = mergeEmotionScores(secondHalf);
  const delta = (secondScores[primary] || 0) - (firstScores[primary] || 0);
  // 提高"稳定"的阈值，避免微小波动被解读为趋势
  const trend = Math.abs(delta) < 1.2 ? "stable" : delta > 0 ? "rising" : "falling";

  return {
    primary,
    intensity,
    trend,
    scores: normalizedScores,
    guidance: EMOTION_GUIDANCE[primary] || EMOTION_GUIDANCE.neutral,
  };
}

// 检测 AI 自身情绪（从 assistant 回复中提取）
export function detectAIEmotion(
  messages: Array<{ role: string; content: string }>,
): PromptEmotionContext {
  const recent = messages.filter((m) => m.role === "assistant" && m.content.trim()).slice(-8);
  if (recent.length === 0) {
    return {
      primary: "neutral",
      intensity: 0,
      trend: "stable",
      scores: normalizeToPercent({}),
      guidance: EMOTION_GUIDANCE.neutral,
    };
  }

  const aggregateScores: Record<string, number> = {};
  for (const emotion of Object.keys(AI_EMOTION_PATTERNS)) {
    aggregateScores[emotion] = 0;
  }

  for (let index = 0; index < recent.length; index += 1) {
    const message = recent[index];
    const recencyWeight = 0.5 + ((index + 1) / recent.length) * 0.8;
    const jitter = 1 + (Math.sin(index * 3.1) * 0.06);
    const weight = recencyWeight * jitter;

    const scores = detectSingleAIEmotion(message.content);
    for (const [emotion, value] of Object.entries(scores)) {
      aggregateScores[emotion] = (aggregateScores[emotion] || 0) + value * weight;
    }
  }

  const primary = Object.entries(aggregateScores)
    .sort((a, b) => b[1] - a[1])[0]?.[0] || "neutral";

  const intensityBase = aggregateScores[primary] || 0;
  const squaredSum = Object.values(aggregateScores).reduce((s, v) => s + v * v, 0);
  const signalStrength = Math.sqrt(Math.max(0, squaredSum / Object.keys(aggregateScores).length));
  const intensity = Math.min(100, Math.round(intensityBase * 8 + signalStrength * 3));

  const normalizedScores = normalizeToPercent(aggregateScores);

  const midpoint = Math.floor(recent.length / 2);
  const firstHalf = recent.slice(0, midpoint);
  const secondHalf = recent.slice(midpoint);
  const firstScores = mergeAIEmotionScores(firstHalf);
  const secondScores = mergeAIEmotionScores(secondHalf);
  const delta = (secondScores[primary] || 0) - (firstScores[primary] || 0);
  const trend = Math.abs(delta) < 1 ? "stable" : delta > 0 ? "rising" : "falling";

  return {
    primary,
    intensity,
    trend,
    scores: normalizedScores,
    guidance: EMOTION_GUIDANCE[primary] || EMOTION_GUIDANCE.neutral,
  };
}

function detectSingleAIEmotion(text: string): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const [emotion, patterns] of Object.entries(AI_EMOTION_PATTERNS)) {
    scores[emotion] = patterns.reduce((count, pattern) => {
      const matches = text.match(pattern);
      return count + (matches ? matches.length : 0);
    }, 0);
  }
  return scores;
}

function mergeAIEmotionScores(messages: Array<{ role: string; content: string }>): Record<string, number> {
  const merged: Record<string, number> = {};
  for (const message of messages) {
    const scores = detectSingleAIEmotion(message.content);
    for (const [emotion, value] of Object.entries(scores)) {
      merged[emotion] = (merged[emotion] || 0) + value;
    }
  }
  return merged;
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

function normalizeToPercent(scores: Record<string, number>): Record<string, number> {
  const keys = Object.keys(EMOTION_PATTERNS);
  const raw = keys.map((k) => scores[k] || 0);
  const total = raw.reduce((s, v) => s + v, 0);
  const result: Record<string, number> = {};
  if (total === 0) {
    const even = 100 / keys.length;
    keys.forEach((k, i) => (result[k] = i === 0 ? 100 - even * (keys.length - 1) : even));
    return result;
  }
  // Round to 2 decimal places, then fix rounding drift on the largest value
  let allocated = 0;
  const rounded: { key: string; value: number }[] = [];
  for (let i = 0; i < keys.length; i++) {
    const v = Math.round((raw[i] / total) * 10000) / 100; // two decimals
    rounded.push({ key: keys[i], value: v });
    allocated += v;
  }
  const drift = Math.round((100 - allocated) * 100) / 100;
  if (drift !== 0) {
    const largest = rounded.reduce((a, b) => (b.value > a.value ? b : a));
    largest.value = Math.round((largest.value + drift) * 100) / 100;
  }
  for (const item of rounded) {
    result[item.key] = item.value;
  }
  return result;
}

interface FallbackReplyContext {
  personaName?: string;
  currentEmotion?: PromptEmotionContext;
  relationshipState?: { stage: string; closeness: number; tension: number };
  userMessage: string;
  messages?: Array<{ role: string; content: string }>;
}

function generateFallbackReply(ctx: FallbackReplyContext): string {
  const emotion = ctx.currentEmotion?.primary || "neutral";

  // 尽量根据上下文选一个自然但不暴露"我没话说"的回应
  const generic: Record<string, string[]> = {
    happy: [
      "哈哈",
      "笑死",
      "可以可以",
      "嗯嗯",
    ],
    sad: [
      "...",
      "在呢",
      "你说，我听着",
      "嗯",
    ],
    angry: [
      "...你先缓一下",
      "嗯",
      "行吧",
      "...",
    ],
    fear: [
      "我在",
      "没事，你慢慢说",
      "嗯",
    ],
    disgust: [
      "......",
      "好吧",
      "行吧",
      "嗯",
    ],
    surprise: [
      "啊？",
      "真的假的",
      "然后呢",
    ],
    loving: [
      "在呢",
      "嗯",
      "我在",
      "❤",
    ],
    neutral: [
      "嗯嗯",
      "你说",
      "我在听",
      "然后呢",
    ],
  };

  const options = generic[emotion] || generic.neutral;

  // 用户发了一个问句 → 用"你让我想想"更自然
  if (/[?？]/.test(ctx.userMessage)) {
    const questionCandidates = ["等下呢", "嗯？", "咋了呀", ...options];
    return pickNonRepeatingVariant(questionCandidates, ctx.messages);
  }

  return pickNonRepeatingVariant(options, ctx.messages);
}

function finalizeAssistantReply(args: {
  raw: string;
  emitted?: string;
  messages: Array<{ role: string; content: string }>;
  currentEmotion?: PromptEmotionContext;
  relationshipState?: { stage: string; closeness: number; tension: number };
  userMessage: string;
}): string {
  const cleaned = cleanLeakyPreface(args.raw);
  if (!cleaned.trim()) {
    return "";
  }

  const deduped = avoidRepetitiveReply(cleaned, args.messages);
  if (deduped.trim()) {
    return deduped.trim();
  }

  return generateFallbackReply({
    currentEmotion: args.currentEmotion,
    relationshipState: args.relationshipState,
    userMessage: args.userMessage,
    messages: args.messages,
  });
}

function cleanLeakyPreface(text: string): string {
  let value = text.replace(/\r/g, "").trimStart();
  if (!value) return value;

  // Repeatedly strip leaky meta-preface lines until the text starts clean
  let changed = true;
  while (changed) {
    changed = false;

    // Strip bold/heading thinking markers: **思考**, ## 思考, etc.
    if (/^(?:\*\*思考\*\*|#{1,4}\s*(?:思考|分析|内心独白|内心)[：:])/imu.test(value)) {
      const idx = value.indexOf("\n");
      value = (idx >= 0 ? value.slice(idx + 1) : value).trimStart();
      changed = true;
      continue;
    }

    // Strip 【bracket headers】
    if (/^【[^】]*】/.test(value)) {
      const idx = value.indexOf("\n");
      value = (idx >= 0 ? value.slice(idx + 1) : value).trimStart();
      changed = true;
      continue;
    }

    // Strip numbered items like "1. 对对方的问题表示回应。" or "1）xxx。"
    if (/^\d+[.、．）)]\s*\S{2,30}[。！？]/.test(value)) {
      value = value.replace(/^\d+[.、．）)]\s*\S{2,30}[。！？]\s*/, "").trimStart();
      changed = true;
      continue;
    }

    // Strip bare numbers like "(1) " or "1) " at start
    if (/^[（(]\d+[）)]\s*/.test(value)) {
      value = value.replace(/^[（(]\d+[）)]\s*/, "").trimStart();
      changed = true;
      continue;
    }

    // Strip lines that start with known leaky meta-phrases
    const metaPrefixes = [
      "用户问",
      "根据角色设定",
      "对方现在",
      "关系状态",
      "我应该",
      "应该简短自然地回应",
      "可以带点",
      "符合短句风格",
      "我会",
      "我应该简短",
      "对对方",
    ];
    for (const prefix of metaPrefixes) {
      if (value.startsWith(prefix)) {
        const nextPunct = value.search(/[。！？\n]/);
        if (nextPunct >= 0) {
          value = value.slice(nextPunct + 1).trimStart();
        } else {
          value = "";
        }
        changed = true;
        break;
      }
    }

    if (changed) continue;

    // Strip leading "好[的]?，? 那[就]? 我?[应该|可以]...句."
    if (/^(?:好的|好(?:的)?，?)?(?:那|那就)?(?:我)?(?:应该|可以)(?:[^。！？\n]{0,40})[。！？]/.test(value)) {
      value = value.replace(/^(?:好的|好(?:的)?，?)?(?:那|那就)?(?:我)?(?:应该|可以)(?:[^。！？\n]{0,40})[。！？]\s*/u, "").trimStart();
      changed = true;
    }
  }

  return value.trim();
}

function findLikelyReplyStart(text: string): number {
  const candidates = [
    "在呢",
    "在呀",
    "在吗",
    "嗯？",
    "嗯",
    "咋了",
    "怎么了",
    "干嘛呢",
    "你说",
    "我在",
    "然后呢",
  ];

  let best = -1;
  for (const candidate of candidates) {
    const idx = text.indexOf(candidate, 1);
    if (idx > 0 && (best === -1 || idx < best)) {
      best = idx;
    }
  }

  if (best !== -1) return best;

  const punctuationMatch = text.match(/[。！？\n]\s*(在呢|在呀|嗯？|嗯|咋了|怎么了|你说|我在)/u);
  if (punctuationMatch?.index != null) {
    return punctuationMatch.index + 1;
  }

  return -1;
}

function avoidRepetitiveReply(
  reply: string,
  messages: Array<{ role: string; content: string }>,
): string {
  const normalizedReply = normalizeForRepeatCheck(reply);
  if (!normalizedReply) return reply.trim();

  const recentAssistantReplies = messages
    .filter((message) => message.role === "assistant")
    .slice(-6)
    .map((message) => message.content)
    .filter(Boolean);

  const duplicated = recentAssistantReplies.some((message) => {
    const normalized = normalizeForRepeatCheck(message);
    // exact match OR both are pure noise placeholders
    return normalized === normalizedReply ||
      (/^\[动画表情\]$/.test(normalizedReply) && /^\[动画表情\]$/.test(normalized));
  });
  if (!duplicated) return reply.trim();

  const variant = chooseVariantForReply(reply, recentAssistantReplies);
  return variant || reply.trim();
}

function chooseVariantForReply(reply: string, recentAssistantReplies: string[]): string | null {
  const normalized = normalizeForRepeatCheck(reply);

  const variantGroups: Array<{ match: RegExp; variants: string[] }> = [
    { match: /^在呢怎么了呀?$/, variants: ["在呢，咋了呀？", "在呢，怎么啦？", "在呀，怎么了？"] },
    { match: /^在呢怎么了[？?]?$/, variants: ["在呢，咋了？", "在呀，什么事？", "我在呢，怎么了？"] },
    { match: /^嗯嗯$/, variants: ["嗯", "嗯？", "在呢"] },
    { match: /^你说$/, variants: ["你说呀", "说吧", "怎么了"] },
    { match: /^我在听$/, variants: ["你说呀", "嗯，你说", "说吧"] },
    { match: /^然后呢$/, variants: ["然后呀？", "然后呢？", "后面呢"] },
  ];

  for (const group of variantGroups) {
    if (!group.match.test(normalized)) continue;
    const picked = pickNonRepeatingVariant(group.variants, recentAssistantReplies.map((content) => ({ role: "assistant", content })));
    return picked;
  }

  return null;
}

function pickNonRepeatingVariant(
  variants: string[],
  messages?: Array<{ role: string; content: string }>,
): string {
  const recent = (messages || [])
    .filter((message) => message.role === "assistant")
    .slice(-8)
    .map((message) => normalizeForRepeatCheck(message.content));

  for (const variant of variants) {
    if (!recent.includes(normalizeForRepeatCheck(variant))) {
      return variant;
    }
  }

  return variants[0];
}

function normalizeForRepeatCheck(text: string): string {
  return String(text || "")
    .replace(/\s+/g, "")
    .replace(/[，,。！？!?~～…]/g, "")
    .trim()
    .toLowerCase();
}
