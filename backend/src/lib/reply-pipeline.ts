import { deriveRelationshipState } from "./relationship-state";
import { updateDynamicEmotion } from "./emotion-engine";
import { updatePresenceState } from "./presence-state";
import { recallMemories } from "./memory-recall";
import { getRecentMemories } from "../services/memory-service";
import { buildSystemPrompt, type SystemPromptContext, type PromptEmotionContext } from "./system-prompt";
import { detectEmotion, detectAIEmotion } from "./emotion-utils";

export interface ReplyPipelineContext {
  userId: string;
  personaId?: string | null;
  personaName?: string | null;
  personaCorePrompt?: string | null;
  personaSummary?: string | null;
  personaTraits?: Record<string, number> | null;
  personaCommonWords?: Array<{ word: string; count: number }> | null;
  personaSpeechHabits?: Record<string, number | string> | null;
  personaLoveStyle?: Record<string, number | string> | null;
  personaFrequencyWords?: Array<{ word: string; count: number }> | null;
  workspaceId?: string;
  userMessage: string;
  recentMessages: Array<{ role: string; content: string; timestamp?: number }>;
  silenceMinutes?: number;
  /** 用户消息中是否包含关心/甜蜜内容 */
  isBeingCared?: boolean;
  /** 用户消息中是否包含伤人/冷淡内容 */
  isBeingHurt?: boolean;
}

export interface ReplyPipelineResult {
  systemPrompt: string;
  currentEmotion: PromptEmotionContext;
  aiEmotion: PromptEmotionContext;
  dynamicEmotion: PromptEmotionContext;
  relationshipState: {
    stage: string;
    closeness: number;
    tension: number;
    stability: number;
    pursuitBalance: number;
    signals: string[];
    guidance: string;
  };
  recalledMemories: {
    shortTerm: Array<{ summary: string; content: string }>;
    longTerm: Array<{ summary: string; content: string }>;
  };
  presence: {
    state: string;
    label: string;
    description: string;
  };
  replyBehavior: string;
}

/**
 * 完整回复流程：从用户输入到 system prompt 生成
 *
 * 用户输入
 *  → 关系系统        (deriveRelationshipState)
 *  → 情绪系统        (detectEmotion + updateDynamicEmotion)
 *  → 记忆检索        (recallMemories)
 *  → 人格偏差        (from persona data + speech profile)
 *  → 时间状态        (presence + time of day)
 *  → AI 生成回复
 */
export async function runReplyPipeline(ctx: ReplyPipelineContext): Promise<ReplyPipelineResult> {
  // Step 1: 关系系统
  const relationshipState = deriveRelationshipState({
    userId: ctx.userId,
    personaId: ctx.personaId || undefined,
    personaName: ctx.personaName || undefined,
    messages: ctx.recentMessages,
    personaLoveStyle: (ctx.personaLoveStyle as Record<string, string | number> | null) || null,
  });

  // Step 2: 情绪系统（用户情绪 + AI 动态心情）
  const currentEmotion = detectEmotion(ctx.recentMessages);
  const aiEmotion = detectAIEmotion(ctx.recentMessages);

  const dynamicMoodRaw = await updateDynamicEmotion({
    detectedEmotion: currentEmotion,
    relationshipTension: relationshipState.tension,
    relationshipCloseness: relationshipState.closeness,
    personaId: ctx.personaId || null,
    isBeingCared: ctx.isBeingCared,
    isBeingHurt: ctx.isBeingHurt,
    silenceMinutes: ctx.silenceMinutes,
  });
  const dynamicEmotion: PromptEmotionContext = {
    primary: dynamicMoodRaw.primary,
    intensity: dynamicMoodRaw.intensity,
    trend: "stable",
    scores: {},
    guidance: "",
  };

  // Step 3: 记忆检索
  const lastMsgContent = ctx.recentMessages[ctx.recentMessages.length - 1]?.content || ctx.userMessage;
  const recalled = await recallMemories({ userId: ctx.userId, query: lastMsgContent, limit: 20 });

  // Step 4: 人格偏差 + Step 5: 时间状态
  const presence = await updatePresenceState({
    moodPrimary: dynamicMoodRaw.primary,
    moodIntensity: dynamicMoodRaw.intensity,
    relationshipTension: relationshipState.tension,
    lastMsgMinutesAgo: ctx.silenceMinutes,
  });

  // 构建人格偏差提示（从语音画像 + 人格数据）
  const speechProfileText = await loadSpeechProfile(ctx.userId, ctx.personaId);
  const personalityBias = buildPersonalityBias(ctx);

  // 构建回复行为提示
  const replyBehavior = buildReplyBehavior({
    moodPrimary: dynamicMoodRaw.primary,
    moodIntensity: dynamicMoodRaw.intensity,
    presenceState: presence.state,
    hour: new Date().getHours(),
    tension: relationshipState.tension,
    streak: dynamicMoodRaw.streak,
  });

  // Step 6: 组装 system prompt
  const systemPrompt = await buildSystemPrompt({
    userId: ctx.userId,
    personaId: ctx.personaId || undefined,
    personaName: ctx.personaName || undefined,
    personaCorePrompt: ctx.personaCorePrompt || null,
    personaSummary: ctx.personaSummary || null,
    personaTraits: ctx.personaTraits || null,
    personaCommonWords: ctx.personaCommonWords || null,
    personaSpeechHabits: ctx.personaSpeechHabits || null,
    personaLoveStyle: ctx.personaLoveStyle || null,
    personaFrequencyWords: ctx.personaFrequencyWords || null,
    relationshipState,
    workspaceContext: ctx.workspaceId ? { workspaceId: ctx.workspaceId } : undefined,
    currentEmotion,
    aiEmotion,
    dynamicEmotion,
    recentMessages: ctx.recentMessages,
    speechProfileText,
    extraInstructions: [personalityBias, replyBehavior].filter(Boolean).join("\n\n"),
  });

  return {
    systemPrompt,
    currentEmotion,
    aiEmotion,
    dynamicEmotion,
    relationshipState: {
      stage: relationshipState.stage,
      closeness: relationshipState.closeness,
      tension: relationshipState.tension,
      stability: relationshipState.stability,
      pursuitBalance: relationshipState.pursuitBalance,
      signals: relationshipState.signals,
      guidance: relationshipState.guidance,
    },
    recalledMemories: {
      shortTerm: recalled.shortTerm.map((m) => ({ summary: m.summary, content: m.content })),
      longTerm: recalled.longTerm.map((m) => ({ summary: m.summary, content: m.content })),
    },
    presence: {
      state: presence.state,
      label: presence.label,
      description: presence.description,
    },
    replyBehavior,
  };
}

// --- helpers ---

async function loadSpeechProfile(userId: string, personaId?: string | null): Promise<string | undefined> {
  if (!personaId) return undefined;
  try {
    const allMemories = await getRecentMemories(userId, 0);
    const spMemory = allMemories.find(
      (m: any) => m.type === "ex_skill_persona" && (m.metadata as any)?.personaId === personaId && (m.metadata as any)?.source === "speech-profile",
    );
    if (spMemory) {
      try {
        const { renderSpeechStyleForPrompt } = await import("./speech-profile");
        return renderSpeechStyleForPrompt(JSON.parse(spMemory.content));
      } catch {
        return spMemory.content;
      }
    }
  } catch { /* ignore */ }
  return undefined;
}

function buildPersonalityBias(ctx: ReplyPipelineContext): string {
  const parts: string[] = [];

  if (ctx.personaSpeechHabits) {
    const tone = String(ctx.personaSpeechHabits.tone || "");
    const avgLength = Number(ctx.personaSpeechHabits.avgLength || 0);
    const emojiRate = Number(ctx.personaSpeechHabits.emojiRate || 0);
    const questionRate = Number(ctx.personaSpeechHabits.questionRate || 0);

    if (tone === "soft" || tone === "gentle") parts.push("你说话偏软，语气温柔。");
    else if (tone === "sharp") parts.push("你说话偏直，不太绕弯。");
    else if (tone === "playful") parts.push("你说话有点皮，偶尔调侃。");
    else if (tone === "cold") parts.push("你语气偏冷，话不多。");
    else if (tone === "warm") parts.push("你说话让人觉得暖。");

    if (avgLength > 0 && avgLength <= 8) parts.push("你话偏短，几个字就完事，不爱说长句子。");
    else if (avgLength > 18) parts.push("你话偏长，会把事情说完，不爱断断续续。");

    if (emojiRate > 0.08) parts.push("你挺爱用表情的，不会刻意克制。");
    if (questionRate > 0.08) parts.push("你话尾爱扔问句，喜欢把话头抛回去。");
  }

  if (ctx.personaLoveStyle) {
    const intimacy = Number(ctx.personaLoveStyle.intimacy || 0);
    const cadence = Number(ctx.personaLoveStyle.responseCadence || 0);

    if (intimacy > 0.7) parts.push("对亲密不回避，挺自然的，偶尔会主动亲昵。");
    else if (intimacy < 0.3) parts.push("亲密感偏淡，保持一点距离，不会太主动。");

    if (cadence > 0.7) parts.push("回复节奏快，看到了就想回，不会故意晾着。");
    else if (cadence < 0.3) parts.push("回复节奏慢，有时会晾一会，不会每次都秒回。");
  }

  return parts.length > 0 ? `[人格偏差]\n${parts.join("\n")}` : "";
}

function buildReplyBehavior(args: {
  moodPrimary: string;
  moodIntensity: number;
  presenceState: string;
  hour: number;
  tension: number;
  streak: number;
}): string {
  const parts: string[] = [];

  // 1. 打字延迟
  const delayHint = getTypingDelayHint(args.moodPrimary, args.presenceState);
  parts.push(delayHint);

  // 2. 回复长度
  const lengthHint = getLengthHint(args.moodPrimary, args.moodIntensity, args.presenceState);
  parts.push(lengthHint);

  // 3. 冷淡/敷衍概率
  const coldHint = getColdReplyHint(args.moodPrimary, args.moodIntensity, args.tension, args.streak);
  parts.push(coldHint);

  // 4. 时间感知
  const timeHint = getTimeAwarenessHint(args.hour, args.moodPrimary);
  parts.push(timeHint);

  // 5. 不完美回复
  const imperfectionHint = getImperfectionHint(args.moodPrimary, args.streak);
  parts.push(imperfectionHint);

  return parts.filter(Boolean).join("\n");
}

function getTypingDelayHint(mood: string, presence: string): string {
  if (presence === "sleeping") return "你现在在睡觉，不会回复。但如果醒着——";
  if (presence === "offline") return "你现在不在线，不会回复。";
  if (presence === "low_mood") return "你情绪不太好，看到了也不想立刻回，可能会晾几分钟。";
  if (mood === "angry") return "你心里烦，看到了也不想立刻回，可能晾一会。";
  if (mood === "sad") return "你情绪有点沉，回复速度会慢一点。";
  if (mood === "busy" || presence === "busy") return "你在忙，看到消息了也不一定立刻回。";
  return "你看到了就会回，不用刻意等。";
}

function getLengthHint(mood: string, intensity: number, presence: string): string {
  if (presence === "sleeping" || presence === "offline") return "";
  if (mood === "angry" && intensity >= 60) return "你烦躁的时候话特别少，能一个字说清的绝不多说。";
  if (mood === "sad") return "你情绪沉的时候话不多，就算说也是淡淡的，不会长篇大论。";
  if (mood === "disgust") return "你不想聊的时候回复极短，嗯、哦、随便，就这几个字。";
  if (mood === "fear") return "你小心翼翼的时候话说一半，不敢说太多，怕说错。";
  if (mood === "surprise") return "你意外的时候话会突然变多，叽里呱啦说一通。";
  return "";
}

function getColdReplyHint(mood: string, intensity: number, tension: number, streak: number): string {
  // 冷漠/敷衍概率
  let coldChance = 0;

  if (mood === "angry") coldChance = 0.4 + (intensity / 100) * 0.4;
  else if (mood === "sad") coldChance = 0.2 + (intensity / 100) * 0.3;
  else if (mood === "disgust") coldChance = 0.5;
  else if (mood === "fear") coldChance = 0.15;
  else if (tension >= 50) coldChance = 0.2;
  else if (streak <= -3) coldChance = 0.3;

  if (coldChance >= 0.4) {
    return `你有 ${Math.round(coldChance * 100)}% 的概率不想好好说话，回复极短、冷淡、甚至敷衍。`;
  }
  if (coldChance >= 0.2) {
    return `偶尔（${Math.round(coldChance * 100)}% 概率）会敷衍一下，话不多。`;
  }
  return "";
}

function getTimeAwarenessHint(hour: number, mood: string): string {
  if (hour >= 0 && hour < 5) return "现在是深夜，你通常已经睡了，就算醒着也不想聊太多。";
  if (hour >= 5 && hour < 7) return "现在是凌晨，你刚醒或还没睡，反应慢半拍。";
  if (hour >= 7 && hour < 9) return "现在是早上，你在忙或刚起床，回复零散。";
  if (hour >= 9 && hour < 12) return "现在是上午，你在忙自己的事，抽空看手机。";
  if (hour >= 12 && hour < 14) return "现在是中午，你刚吃完饭或正在吃，有点困。";
  if (hour >= 22 && hour < 24) return "现在是深夜了，你本来就话少，越晚越不想聊。";
  return "";
}

function getImperfectionHint(mood: string, streak: number): string {
  const parts: string[] = [];

  if (mood === "angry") {
    parts.push("烦躁时允许自己阴阳怪气，不用每次都好好说话。");
  }
  if (streak <= -3) {
    parts.push("最近情绪一直不太好，不是对方说几句就能立刻翻篇的。");
  }
  if (streak >= 3) {
    parts.push("最近一直挺开心的，可以自然放松，但不要刻意讨好。");
  }

  parts.push("允许简短回复：嗯、哦、知道了、随便。");
  parts.push("允许情绪化：烦死了、算了、不知道。");
  parts.push("允许沉默：不一定要每句都接，不想说就不说。");
  parts.push("偶尔主动结束聊天：我困了、先这样吧。");

  return parts.join("\n");
}
