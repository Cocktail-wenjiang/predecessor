import type { PromptEmotionContext } from "./system-prompt";

export interface EmotionDetectionContext {
  baseline?: string;
  previousCloseness?: number;
  previousTension?: number;
}

const EMOTION_PATTERNS: Record<string, RegExp[]> = {
  happy:    [/开心|高兴|快乐|幸福|哈哈|喜欢|好耶|太好了|nice|great|love|wonderful|不错|挺好|有意思/iu],
  sad:      [/难过|伤心|失落|委屈|想你|哭|sad|miss|lonely|upset|唉|难受|心疼|遗憾/iu],
  angry:    [/生气|火大|讨厌|烦死|别烦|angry|mad|hate|furious|烦人|受不了|真服了/iu],
  fear:     [/担心|焦虑|紧张|不安|害怕|worried|anxious|nervous|afraid|有点怕|慌|怎么办/iu],
  disgust:  [/恶心|厌恶|反感|无语|尴尬|gross|eww|awkward|yuck|啧|无语了|服了|算了吧/iu],
  surprise: [/惊讶|震惊|意外|天哪|居然|真的假的|wow|shocked|amazing|不会吧|真的吗|卧槽/iu],
  loving:   [/想你|爱你|抱抱|亲亲|晚安|宝贝|舍不得|陪你|一直在|没事的|有我呢|乖/iu],
  jealous:  [/吃醋|嫉妒|酸了|又和谁|别的男生|别的女生|前任|以前|你们以前|你和谁/iu],
  bored:    [/无聊|没事干|好闲|不知道干嘛|随便|都行|没意思|无趣/iu],
  content:  [/舒服|满足|惬意|美滋滋|还行|可以了|够了|挺好|不错/iu],
  guilty:   [/对不起|抱歉|抱歉啊|我错了|是我的错|不该|没想到|忘了|忽略了/iu],
};

const EMOTION_GUIDANCE: Record<string, string> = {
  happy: "保持轻松，顺着开心的节奏回应，不要突然讲道理。",
  sad: "先安抚，再说信息，语气要柔和，不要硬拽正能量。",
  angry: "先接住情绪，不要反驳，不要说教，语气放稳。",
  fear: "优先给安全感和确定性，把话说清楚一点。",
  disgust: "少追问，少热情，保持适度距离和简洁回应。",
  surprise: "顺着对方的惊讶或好奇回应，别一下子把情绪压平。",
  loving: "可以亲近一点，但亲密度不要超过已有关系线索。",
  jealous: "不要直接质问，可以带点醋意但别闹僵，用调侃或轻微冷淡的方式回应。",
  bored: "不用特别哄，自然一点就行，偶尔抛个小话题看看对方接不接。",
  content: "比较放松的状态，回复可以随意但保持一点温度。",
  guilty: "不用急着辩解，先承接对方的情绪，诚恳但不要过度道歉。",
  neutral: "正常自然地回复即可。",
};

const AI_EMOTION_PATTERNS: Record<string, RegExp[]> = {
  happy:    [/开心|高兴|快乐|幸福|哈哈|喜欢|好耶|太好了|nice|great|love|wonderful|嘻嘻|真好|真棒|好呀|好哦|不错嘛|开心就好|笑死|可以可以|妙啊/iu],
  sad:      [/难过|伤心|失落|委屈|想你|哭|sad|miss|lonely|upset|唉|哎|叹气|遗憾|可惜|心疼|心里不太好|有点难过|有些难过|伤感|感慨/iu],
  angry:    [/生气|火大|讨厌|烦死|别烦|angry|mad|hate|furious|真是的|真是够了|受不了|无语/iu],
  fear:     [/担心|焦虑|紧张|不安|害怕|worried|anxious|nervous|afraid|不太确定|没把握|有点怕/iu],
  disgust:  [/恶心|厌恶|反感|无语|尴尬|gross|eww|awkward|yuck|啧|不太想|算了吧|随便你|emmm|emm/iu],
  surprise: [/惊讶|震惊|意外|天哪|居然|真的假的|wow|shocked|amazing|哦\?|是吗|真的吗|没想到|居然会|难以置信|还有这种事|卧槽/iu],
  loving:   [/想你|爱你|抱抱|亲亲|晚安|宝贝|舍不得|陪你|一直在|没事的|有我呢|乖|听话|放心吧|想你了|抱抱你|摸摸头|在呢|乖乖/iu],
  jealous:  [/吃醋|嫉妒|酸了|醋坛子|你和谁|和谁一起|别跟别人/iu],
  bored:    [/无聊|没事干|好闲|不知道干嘛|随便|都行|没意思|无趣|没劲/iu],
  content:  [/舒服|满足|惬意|美滋滋|还行|可以了|够了|挺好|不错|凑合/iu],
  guilty:   [/对不起|抱歉|抱歉啊|我错了|是我的错|不该|没想到|忘了|忽略了|不好意思/iu],
};

const BASELINE_BIAS: Record<string, Record<string, number>> = {
  "tender-warm":       { happy: 3, loving: 8, sad: 2, angry: -2, disgust: -2, fear: -1, surprise: 1 },
  "bright-upbeat":     { happy: 8, loving: 3, sad: -3, angry: -2, disgust: -1, fear: -1, surprise: 3 },
  "heavy-melancholic": { sad: 8, happy: -3, loving: -1, angry: 1, disgust: 1, fear: 2, surprise: -2 },
  "balanced-neutral":  { happy: 0, loving: 0, sad: 0, angry: 0, disgust: 0, fear: 0, surprise: 0 },
  "mildly-positive":   { happy: 4, loving: 2, sad: -1, angry: -1, disgust: -1, fear: -1, surprise: 1 },
  "mildly-negative":   { sad: 4, angry: 1, disgust: 1, happy: -2, loving: -1, fear: 1, surprise: -1 },
};

function countMatches(text: string, phrases: RegExp[]): number {
  return phrases.reduce((count, pattern) => count + (pattern.test(text) ? 1 : 0), 0);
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
  let allocated = 0;
  const rounded: { key: string; value: number }[] = [];
  for (let i = 0; i < keys.length; i++) {
    const v = Math.round((raw[i] / total) * 10000) / 100;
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
    aggregateScores[emotion] = bias[emotion] ?? 0;
  }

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
    const recencyWeight = 0.6 + ((index + 1) / recent.length) * 0.7;
    const roleWeight = message.role === "user" ? 1.2 : 0.8;
    const jitter = 1 + (Math.sin(index * 2.7) * 0.08);
    const weight = recencyWeight * roleWeight * jitter;
    const scores = detectSingleEmotion(message.content);
    for (const [emotion, value] of Object.entries(scores)) {
      aggregateScores[emotion] = (aggregateScores[emotion] || 0) + value * weight;
    }
  }

  const primary = Object.entries(aggregateScores).sort((a, b) => b[1] - a[1])[0]?.[0] || "neutral";
  const intensityBase = aggregateScores[primary] || 0;
  const squaredSum = Object.values(aggregateScores).reduce((s, v) => s + v * v, 0);
  const signalStrength = Math.sqrt(Math.max(0, squaredSum / Object.keys(aggregateScores).length));
  const intensity = Math.min(100, Math.round(intensityBase * 10 + signalStrength * 4));
  const normalizedScores = normalizeToPercent(aggregateScores);

  const firstScores = mergeEmotionScores(firstHalf);
  const secondScores = mergeEmotionScores(secondHalf);
  const delta = (secondScores[primary] || 0) - (firstScores[primary] || 0);
  const trend = Math.abs(delta) < 1.2 ? "stable" : delta > 0 ? "rising" : "falling";

  return {
    primary,
    intensity,
    trend,
    scores: normalizedScores,
    guidance: EMOTION_GUIDANCE[primary] || EMOTION_GUIDANCE.neutral,
  };
}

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

  const primary = Object.entries(aggregateScores).sort((a, b) => b[1] - a[1])[0]?.[0] || "neutral";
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
