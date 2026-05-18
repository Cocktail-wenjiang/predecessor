import { deriveRelationshipState } from "./relationship-state";
import { buildMoodPromptText, updateDynamicEmotion } from "./emotion-engine";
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
  isBeingCared?: boolean;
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
}

export async function runReplyPipeline(ctx: ReplyPipelineContext): Promise<ReplyPipelineResult> {
  // Step 1: 关系系统
  const relationshipState = deriveRelationshipState({
    userId: ctx.userId,
    personaId: ctx.personaId || undefined,
    personaName: ctx.personaName || undefined,
    messages: ctx.recentMessages,
    personaLoveStyle: (ctx.personaLoveStyle as Record<string, string | number> | null) || null,
  });

  // Step 2: 情绪系统
  const currentEmotion = detectEmotion(ctx.recentMessages, {
    previousCloseness: relationshipState.closeness,
    previousTension: relationshipState.tension,
  });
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
  const dynamicMoodText = buildMoodPromptText(dynamicMoodRaw);

  // Step 3: 记忆检索
  const lastMsgContent = ctx.recentMessages[ctx.recentMessages.length - 1]?.content || ctx.userMessage;
  const recalled = await recallMemories({ userId: ctx.userId, query: lastMsgContent, limit: 20 });

  // Step 4: 组装 system prompt
  const systemPrompt = await buildSystemPrompt({
    userId: ctx.userId,
    personaId: ctx.personaId || undefined,
    personaName: ctx.personaName || undefined,
    personaCorePrompt: ctx.personaCorePrompt || null,
    relationshipState,
    currentEmotion,
    dynamicMoodText,
    recalledMemories: {
      shortTerm: recalled.shortTerm.map((m) => ({ summary: m.summary, content: m.content })),
      longTerm: recalled.longTerm.map((m) => ({ summary: m.summary, content: m.content })),
    },
    recentMessages: ctx.recentMessages,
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
  };
}
