import crypto from "crypto";

export interface WechatMessage {
  timestamp: string;
  sender: string;
  content: string;
}

export interface PersonaAnalysis {
  summary: string;
  moodBaseline: string;
  traits: Record<string, number>;
  emotionalModel: Record<string, number | string>;
  commonWords: Array<{ word: string; count: number }>;
  speechHabits: Record<string, number | string>;
  loveStyle: Record<string, string | number>;
  frequencyWords: Array<{ word: string; count: number }>;
  keywordStats: Array<{ word: string; count: number }>;
  rhythmStats: Record<string, number | string>;
  emotionStats: Record<string, number>;
  participants: string[];
}

export interface WechatParticipantStat {
  name: string;
  messageCount: number;
}

export function hashContent(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function parseWechatFile(fileType: string, rawContent: string): WechatMessage[] {
  switch (fileType.toLowerCase()) {
    case ".txt":
    case "txt":
      return parseTxt(rawContent);
    case ".json":
    case "json":
      return parseJson(rawContent);
    case ".html":
    case "html":
      return parseHtml(rawContent);
    default:
      return [];
  }
}

export function parseWechatLoose(rawContent: string): WechatMessage[] {
  return parseTxt(rawContent);
}

function parseTxt(rawContent: string): WechatMessage[] {
  const lines = rawContent.split(/\r?\n/);
  const patterns = [
    /^\[?(\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{1,2}(?::\d{1,2})?)\]?\s+([^:：\-\]]+?)\s*[:：-]\s*(.*)$/u,
    /^([^:：\-\]]+?)\s+\[?(\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{1,2}(?::\d{1,2})?)\]?\s*[:：-]\s*(.*)$/u
  ];

  const messages: WechatMessage[] = [];
  let current: WechatMessage | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;

    let matched = false;
    for (const [index, pattern] of patterns.entries()) {
      const match = line.match(pattern);
      if (!match) continue;

      matched = true;
      if (current) {
        messages.push(current);
      }

      current =
        index === 0
          ? {
              timestamp: match[1],
              sender: match[2].trim(),
              content: match[3].trim()
            }
          : {
              timestamp: match[2],
              sender: match[1].trim(),
              content: match[3].trim()
            };
      break;
    }

    if (!matched && current) {
      current.content = `${current.content}\n${line}`.trim();
    }
  }

  if (current) {
    messages.push(current);
  }

  return messages;
}

function parseJson(rawContent: string): WechatMessage[] {
  try {
    const parsed = JSON.parse(rawContent) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" && parsed && Array.isArray((parsed as Record<string, unknown>).messages)
        ? ((parsed as Record<string, unknown>).messages as unknown[])
        : [];

    return list
      .map((item) => {
        const record = item as Record<string, unknown>;
        return {
          timestamp: String(record.timestamp || record.time || record.date || new Date().toISOString()),
          sender: String(record.sender || record.user || record.name || "Unknown"),
          content: String(record.content || record.text || record.message || "")
        };
      })
      .filter((message) => message.content.trim());
  } catch {
    return [];
  }
}

function parseHtml(rawContent: string): WechatMessage[] {
  const messageBlocks = rawContent.match(/<div[^>]*class=["'][^"']*message[^"']*["'][^>]*>[\s\S]*?<\/div>/giu) || [];

  return messageBlocks.flatMap((block) => {
    const sender = block.match(/class=["'][^"']*sender[^"']*["'][^>]*>(.*?)</iu)?.[1];
    const content = block.match(/class=["'][^"']*content[^"']*["'][^>]*>(.*?)</iu)?.[1];
    const time = block.match(/class=["'][^"']*(time|timestamp)[^"']*["'][^>]*>(.*?)</iu)?.[2];

    if (!sender || !content) {
      return [];
    }

    return [
      {
        timestamp: stripHtml(time || new Date().toISOString()),
        sender: stripHtml(sender),
        content: stripHtml(content)
      }
    ];
  });
}

function stripHtml(input: string): string {
  return input.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim();
}

export function getParticipantStats(messages: WechatMessage[]): WechatParticipantStat[] {
  const counts = new Map<string, number>();

  for (const message of messages) {
    const sender = message.sender.trim();
    if (!sender) continue;
    counts.set(sender, (counts.get(sender) || 0) + 1);
  }

  return [...counts.entries()]
    .map(([name, messageCount]) => ({ name, messageCount }))
    .sort((left, right) => right.messageCount - left.messageCount);
}

export function analyzeWechat(messages: WechatMessage[], targetSender?: string): PersonaAnalysis {
  const participants = getParticipantStats(messages).map((item) => item.name);
  const mainSender = chooseAnalysisTarget(messages, targetSender);
  const mainMessages = messages.filter((item) => item.sender === mainSender);
  const allText = mainMessages.map((item) => item.content).join(" ");
  const frequencyWords = extractKeywords(allText);
  const emotionStats = analyzeEmotion(mainMessages.map((item) => item.content));
  const rhythmStats = analyzeRhythm(mainMessages);
  const speechHabits = analyzeSpeechHabits(mainMessages);
  const traits = buildTraits(emotionStats, speechHabits, rhythmStats);
  const moodBaseline = emotionStats.positive >= emotionStats.negative ? "tender" : "volatile";

  return {
    summary: `${mainSender} has a ${moodBaseline} chat style. Common themes include ${frequencyWords
      .slice(0, 5)
      .map((item) => item.word)
      .join(", ")}.`,
    moodBaseline,
    traits,
    emotionalModel: {
      baseline: moodBaseline,
      positiveRatio: emotionStats.positive,
      negativeRatio: emotionStats.negative,
      nostalgicRatio: emotionStats.nostalgic
    },
    commonWords: frequencyWords.slice(0, 20),
    speechHabits,
    loveStyle: {
      intimacy: speechHabits.emojiRate,
      reassurance: emotionStats.positive,
      responseCadence: rhythmStats.avgGapMinutes
    },
    frequencyWords,
    keywordStats: frequencyWords,
    rhythmStats,
    emotionStats,
    participants
  };
}

function chooseAnalysisTarget(messages: WechatMessage[], targetSender?: string): string {
  if (targetSender) {
    const normalized = targetSender.trim().toLowerCase();
    const matched = messages.find((message) => message.sender.trim().toLowerCase() === normalized);
    if (matched) {
      return matched.sender;
    }
  }

  return getParticipantStats(messages)[0]?.name || "Unknown";
}

function extractKeywords(text: string): Array<{ word: string; count: number }> {
  const candidates = [
    ...(text.match(/[\u4e00-\u9fa5]{2,4}/g) || []),
    ...(text.match(/[a-zA-Z]{2,}/g) || []).map((item) => item.toLowerCase())
  ];

  const stopWords = new Set(["我们", "你们", "他们", "这个", "那个", "因为", "所以", "然后", "就是", "如果"]);
  const counter = new Map<string, number>();

  for (const word of candidates) {
    if (stopWords.has(word)) continue;
    counter.set(word, (counter.get(word) || 0) + 1);
  }

  return [...counter.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 30)
    .map(([word, count]) => ({ word, count }));
}

function analyzeEmotion(contents: string[]): Record<string, number> {
  const positiveLexicon = ["爱", "喜欢", "开心", "宝贝", "抱抱", "亲亲", "哈哈", "想你", "晚安", "早安", "可爱"];
  const negativeLexicon = ["累", "烦", "难过", "生气", "失望", "讨厌", "崩溃", "吵架", "哭"];
  const nostalgicLexicon = ["以前", "当时", "记得", "后来", "曾经", "回忆"];

  let positive = 0;
  let negative = 0;
  let nostalgic = 0;

  for (const content of contents) {
    if (positiveLexicon.some((token) => content.includes(token))) positive += 1;
    if (negativeLexicon.some((token) => content.includes(token))) negative += 1;
    if (nostalgicLexicon.some((token) => content.includes(token))) nostalgic += 1;
  }

  const total = Math.max(contents.length, 1);

  return {
    positive: Number((positive / total).toFixed(2)),
    negative: Number((negative / total).toFixed(2)),
    nostalgic: Number((nostalgic / total).toFixed(2))
  };
}

function analyzeRhythm(messages: WechatMessage[]): Record<string, number | string> {
  const timestamps = messages
    .map((message) => Date.parse(message.timestamp))
    .filter((value) => Number.isFinite(value))
    .sort((left, right) => left - right);

  if (timestamps.length < 2) {
    return {
      avgGapMinutes: 0,
      activePeriod: "unknown"
    };
  }

  let totalGapMinutes = 0;
  for (let index = 1; index < timestamps.length; index += 1) {
    totalGapMinutes += (timestamps[index] - timestamps[index - 1]) / 60000;
  }

  const hourSamples = timestamps.map((value) => new Date(value).getHours());
  const averageHour = hourSamples.reduce((sum, value) => sum + value, 0) / hourSamples.length;

  return {
    avgGapMinutes: Number((totalGapMinutes / (timestamps.length - 1)).toFixed(1)),
    activePeriod: averageHour >= 20 || averageHour < 3 ? "late-night" : averageHour >= 12 ? "afternoon" : "morning"
  };
}

function analyzeSpeechHabits(messages: WechatMessage[]): Record<string, number | string> {
  const contents = messages.map((message) => message.content);
  const total = Math.max(contents.length, 1);
  const emojiRate = contents.filter((content) => /\p{Extended_Pictographic}/u.test(content)).length / total;
  const questionRate = contents.filter((content) => /[?？]/u.test(content)).length / total;
  const exclamationRate = contents.filter((content) => /[!！]/u.test(content)).length / total;
  const avgLength = contents.reduce((sum, content) => sum + content.length, 0) / total;

  return {
    emojiRate: Number(emojiRate.toFixed(2)),
    questionRate: Number(questionRate.toFixed(2)),
    exclamationRate: Number(exclamationRate.toFixed(2)),
    avgLength: Number(avgLength.toFixed(1)),
    tone: avgLength > 20 ? "detailed" : "short-burst"
  };
}

function buildTraits(
  emotionStats: Record<string, number>,
  speechHabits: Record<string, number | string>,
  rhythmStats: Record<string, number | string>
): Record<string, number> {
  const emojiRate = Number(speechHabits.emojiRate || 0);
  const questionRate = Number(speechHabits.questionRate || 0);
  const avgGap = Number(rhythmStats.avgGapMinutes || 0);

  return {
    tenderness: Number((emotionStats.positive * 10).toFixed(1)),
    sensitivity: Number((emotionStats.negative * 10).toFixed(1)),
    curiosity: Number((questionRate * 10).toFixed(1)),
    expressiveness: Number((emojiRate * 10).toFixed(1)),
    responsiveness: Number((avgGap > 0 ? Math.max(1, 10 - avgGap / 10) : 5).toFixed(1))
  };
}
