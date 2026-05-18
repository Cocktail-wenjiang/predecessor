import { redisGet, redisSetEx } from "./redis";

export interface DynamicMoodState {
  primary: string;
  intensity: number;
  secondary: string;
  secondaryIntensity: number;
  updatedAt: number;
  turnCount: number;
  /** Unix ms timestamp of when current primary emotion started */
  moodStartedAt: number;
  /** How many consecutive turns current emotion has persisted */
  moodPersistence: number;
  /** Accumulated emotional weight vector (all 7 emotions) */
  weights: Record<string, number>;
  /** How many consecutive turns of positive/negative streak */
  streak: number;       // >0 = good streak, <0 = bad streak
  streakEmotion: string;
}

const DEFAULT_MOOD: DynamicMoodState = {
  primary: "loving",
  intensity: 40,
  secondary: "happy",
  secondaryIntensity: 20,
  updatedAt: Date.now(),
  turnCount: 0,
  moodStartedAt: Date.now(),
  moodPersistence: 0,
  weights: { happy: 10, loving: 20, sad: 0, angry: 0, fear: 0, disgust: 0, surprise: 5 },
  streak: 1,
  streakEmotion: "loving",
};

// 各情绪的最小持续时间（轮数）——负面情绪更难摆脱
const EMOTION_MIN_PERSISTENCE: Record<string, number> = {
  angry:   3,   // 生气至少持续 3 轮
  sad:     2,   // 低落至少持续 2 轮
  fear:    1,
  disgust: 2,   // 排斥至少持续 2 轮
  happy:   0,
  loving:  0,
  surprise: 0,
  neutral: 0,
};

// 情绪切换门槛：新情绪要明显领先当前情绪，才允许切换
const EMOTION_SWITCH_THRESHOLD = 1.18;

// 累积权重表：被关心时的正向偏移（慢恢复）
const CARE_RECEIVED_WEIGHTS: Record<string, Record<string, number>> = {
  sad:       { happy: 8, loving: 5, sad: -3 },     // 被关心 → 慢慢好起来
  angry:     { happy: 5, sad: 3, loving: 3, angry: -3 },  // 被关心 → 火气慢慢消
  fear:      { happy: 6, loving: 5, fear: -5 },
  disgust:   { happy: 4, loving: 3, disgust: -4 },
  low_mood:  { happy: 8, loving: 5 },
};

// 被伤害时的负向偏移（累积负面）
const HURT_WEIGHTS: Record<string, Record<string, number>> = {
  happy:     { sad: 10, angry: 5, happy: -8, loving: -5 },
  loving:    { sad: 8, angry: 3, loving: -6 },
  neutral:   { sad: 5, angry: 3 },
};

const MOOD_TTL_SECONDS = 86400;
const MIN_INTENSITY = 5;

const MOOD_COPY: Record<string, string> = {
  happy:    "心情不错，话里带着高兴",
  sad:      "情绪有点沉，不是特别有劲",
  angry:    "心里有点烦，不想多解释",
  fear:     "有点不安，说话会谨慎一点",
  disgust:  "有点想拉开距离，不想费劲",
  surprise: "有些意外，被什么触到了",
  loving:   "心里有点软，想靠近对方",
  jealous:  "心里有点不是滋味，但不想直说",
  bored:    "有点无聊，话变少了",
  content:  "状态挺好的，没什么特别的事",
  guilty:   "心里有点亏，不太好意思",
};

const MOOD_GUIDANCE: Record<string, string> = {
  happy: "你可以继续顺着这个节奏，自然开心地聊天，但不用刻意表现得很兴奋。",
  sad: "你情绪有点沉，不用硬撑，但也不用冷着对方，正常回就好。",
  angry: "你心里有点烦躁，回复可以短一点，不用太热情，但也不用呛人。",
  fear: "你有点不确定，说话会带着点小心翼翼，话可以少一点。",
  disgust: "你有点不想聊这个，回复简短一点就行，不用热情。",
  surprise: "你有点意外，情绪会被新鲜感带着走一点。",
  loving: "你心里有点软，回复可以暖一点，自然就好。",
  jealous: "你心里有点酸，但别直接发作，带点试探或调侃的语气就好。",
  bored: "你有点提不起劲，回复可以随意短一点，偶尔抛个小话题看对方接不接。",
  content: "你状态不错，放松自然地聊就行。",
  guilty: "你心里有点虚，不用急着解释，先接住对方的情绪。",
  neutral: "正常自然地回复即可。",
};

// 情绪之间的自然惯性：悲伤后容易疲惫、愤怒后容易低落
const EMOTION_INERTIA: Record<string, Record<string, number>> = {
  angry: { sad: 8 },
  sad:   { fear: 3, angry: 3 },
  happy: { surprise: 5 },
  loving: { happy: 5 },
};

function getRedisKey(personaId?: string | null): string {
  return `dynamic_emotion:${personaId || "default"}`;
}

async function loadState(personaId?: string | null): Promise<DynamicMoodState> {
  try {
    const raw = await redisGet(getRedisKey(personaId));
    if (raw) {
      const parsed = JSON.parse(raw) as DynamicMoodState;
      return parsed;
    }
  } catch { /* ignore */ }
  return { ...DEFAULT_MOOD, updatedAt: Date.now(), weights: { ...DEFAULT_MOOD.weights } };
}

async function saveState(state: DynamicMoodState, personaId?: string | null): Promise<void> {
  try {
    await redisSetEx(getRedisKey(personaId), MOOD_TTL_SECONDS, JSON.stringify(state));
  } catch { /* ignore */ }
}

/**
 * 核心情绪转换逻辑
 * 关键设计：情绪有惯性，切换有门槛，负面情绪粘性更强
 */
function computeNextState(
  current: DynamicMoodState,
  detectedPrimary: string,
  detectedIntensity: number,
  isBeingCared: boolean,
  isBeingHurt: boolean,
  tension: number,
  closeness: number,
  silenceMinutes: number,
): DynamicMoodState {
  const now = Date.now();
  const elapsedSinceMoodStart = (now - current.moodStartedAt) / 60000; // minutes
  const minPersist = EMOTION_MIN_PERSISTENCE[current.primary] || 0;
  const canSwitch = current.moodPersistence >= minPersist;

  // 从 weights 计算各情绪当前分数
  const weights = { ...current.weights };

  // 1. 施加检测到的情绪影响
  const strength = detectedIntensity / 100;
  const directImpact: Record<string, number> = {
    happy: 25, sad: 30, angry: 35, fear: 20, disgust: 25, surprise: 20, loving: 25,
  };
  const impact = (directImpact[detectedPrimary] || 20) * strength;

  weights[detectedPrimary] = (weights[detectedPrimary] || 0) + impact;

  // 2. 情绪惯性：当前情绪的自然延续
  const inertiaBoost = Math.max(3, current.intensity * 0.15);
  weights[current.primary] = (weights[current.primary] || 0) + inertiaBoost;

  // 继承惯性到相关情绪
  const inertia = EMOTION_INERTIA[current.primary];
  if (inertia) {
    for (const [emotion, val] of Object.entries(inertia)) {
      weights[emotion] = (weights[emotion] || 0) + val * strength;
    }
  }

  // 3. 被关心 → 慢恢复（不是立刻开心，只是开始变好）
  if (isBeingCared) {
    const careWeights = CARE_RECEIVED_WEIGHTS[current.primary] || CARE_RECEIVED_WEIGHTS.low_mood;
    // Reduce randomness so mood transitions feel like a person, not a dice roll.
    const careStrength = 0.5;
    for (const [emotion, val] of Object.entries(careWeights)) {
      weights[emotion] = (weights[emotion] || 0) + val * careStrength;
    }
    // 被关心时，情绪切换门槛提高（没那么容易从负面立刻变正面）
  }

  // 4. 被伤害 → 负向累积
  if (isBeingHurt) {
    const hurtWeights = HURT_WEIGHTS[current.primary] || HURT_WEIGHTS.neutral;
    const hurtStrength = 0.75;
    for (const [emotion, val] of Object.entries(hurtWeights)) {
      weights[emotion] = (weights[emotion] || 0) + val * hurtStrength;
    }
  }

  // 5. 关系张力放大情绪波动
  if (tension >= 50) {
    weights.angry = (weights.angry || 0) + 8;
    weights.sad = (weights.sad || 0) + 4;
  }

  // 6. 沉默惩罚：用户很久没理 → 情绪自然下滑
  if (silenceMinutes > 30) {
    const silencePenalty = Math.min(silenceMinutes / 10, 10);
    weights[current.primary] = (weights[current.primary] || 0) - silencePenalty;
    if (current.primary === "loving" || current.primary === "happy") {
      weights.sad = (weights.sad || 0) + silencePenalty * 0.5;
    }
  }

  // 7. 自然衰减（但比之前更慢，因为情绪有惯性）
  const decayBase = 4;
  weights[current.primary] = (weights[current.primary] || 0) - decayBase;

  // 8. 计算新 primary
  const entries = Object.entries(weights).sort((a, b) => b[1] - a[1]);
  const newPrimary = entries[0]?.[0] || current.primary;
  const newSecondary = entries[1]?.[0] || current.secondary;

  const currentScore = weights[current.primary] || 0;
  const nextScore = weights[newPrimary] || 0;
  const hasSwitchLead = nextScore >= Math.max(currentScore * EMOTION_SWITCH_THRESHOLD, currentScore + 8);

  // 情绪切换门槛：如果还没到最小持续时间，当前情绪不会立刻被覆盖
  let finalPrimary = newPrimary;
  let persistenceReset = 0;
  if (newPrimary !== current.primary && (!canSwitch || !hasSwitchLead)) {
    finalPrimary = current.primary;
    persistenceReset = current.moodPersistence + 1;
  } else if (newPrimary !== current.primary) {
    persistenceReset = 1;
  } else {
    persistenceReset = current.moodPersistence + 1;
  }

  // streak 管理
  let streak = current.streak;
  let streakEmotion = current.streakEmotion;
  const positiveEmotions = ["happy", "loving", "surprise"];
  const negativeEmotions = ["sad", "angry", "fear", "disgust"];
  const isPositive = positiveEmotions.includes(finalPrimary);
  const isNegative = negativeEmotions.includes(finalPrimary);

  if (isPositive && streakEmotion === finalPrimary) streak = Math.min(streak + 1, 10);
  else if (isNegative && streakEmotion === finalPrimary) streak = Math.max(streak - 1, -10);
  else if (isPositive) { streak = 1; streakEmotion = finalPrimary; }
  else if (isNegative) { streak = -1; streakEmotion = finalPrimary; }

  const newIntensity = clamp(Math.round(weights[finalPrimary] || 0), MIN_INTENSITY, 100);
  const newSecondaryIntensity = clamp(Math.round(weights[newSecondary] || 0), 0, 60);

  return {
    primary: finalPrimary,
    intensity: newIntensity,
    secondary: newSecondary,
    secondaryIntensity: newSecondaryIntensity,
    updatedAt: now,
    turnCount: current.turnCount + 1,
    moodStartedAt: canSwitch && newPrimary !== current.primary ? now : current.moodStartedAt,
    moodPersistence: persistenceReset,
    weights,
    streak,
    streakEmotion,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export async function getDynamicEmotion(personaId?: string | null): Promise<DynamicMoodState> {
  return loadState(personaId);
}

export async function updateDynamicEmotion(args: {
  detectedEmotion?: { primary: string; intensity: number };
  relationshipTension?: number;
  relationshipCloseness?: number;
  personaId?: string | null;
  /** 用户刚说了很甜的话 */
  isBeingCared?: boolean;
  /** 用户说了伤人的话 */
  isBeingHurt?: boolean;
  /** 用户多久没理了（分钟） */
  silenceMinutes?: number;
}): Promise<DynamicMoodState> {
  const state = await loadState(args.personaId);

  const updated = computeNextState(
    state,
    args.detectedEmotion?.primary || "neutral",
    args.detectedEmotion?.intensity || 0,
    !!args.isBeingCared,
    !!args.isBeingHurt,
    args.relationshipTension ?? 0,
    args.relationshipCloseness ?? 0,
    args.silenceMinutes ?? 0,
  );

  await saveState(updated, args.personaId);
  return updated;
}

export function buildMoodPromptText(state: DynamicMoodState): string {
  const primaryDesc = MOOD_COPY[state.primary] || MOOD_COPY.neutral;
  const guidance = MOOD_GUIDANCE[state.primary] || MOOD_GUIDANCE.neutral;
  const secondaryDesc = MOOD_COPY[state.secondary] || "";

  const lines = [
    `[当前心情]`,
    `你此刻${primaryDesc}。`,
  ];

  if (secondaryDesc && state.secondaryIntensity > 15) {
    lines.push(`同时${secondaryDesc}，淡淡的。`);
  }

  // streak 描述
  if (state.streak >= 3 && state.streakEmotion === "happy") {
    lines.push("最近一直挺开心的，没什么烦心事。");
  } else if (state.streak <= -3 && state.streakEmotion === "sad") {
    lines.push("最近一直有点闷，不是几句话能立刻拉回来的。");
  } else if (state.streak <= -3 && state.streakEmotion === "angry") {
    lines.push("火气还没完全消，别哪壶不开提哪壶。");
  }

  lines.push(`${guidance}`);
  lines.push(`这不是对方给你安排的，是你自己的状态。`);

  return lines.join("\n");
}
