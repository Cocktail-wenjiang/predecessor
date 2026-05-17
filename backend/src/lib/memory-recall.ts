import { redisGet, redisSetEx } from "./redis";
import { listMemories, type StoredMemory } from "./memory-store";

const RECALL_REDIS_TTL = 120; // 2 min cache

interface RecalledMemory {
  id: string;
  summary: string;
  content: string;
  type: string;
  emotionalTag: string | null;
  importance: number;
  score: number;
}

interface RecallResult {
  shortTerm: RecalledMemory[];
  longTerm: RecalledMemory[];
  total: number;
}

function getRedisKey(userId: string, query: string): string {
  return `recall:${userId}:${query}`;
}

function extractQueryTokens(query: string): string[] {
  const n = query.toLowerCase();
  const cjkBlocks = n.match(/[一-鿿]{2,6}/g) || [];
  const bigrams: string[] = [];
  for (const block of cjkBlocks) {
    for (let i = 0; i <= block.length - 2; i++) {
      bigrams.push(block.slice(i, i + 2));
    }
  }
  const latinTokens = n.match(/[a-z0-9_-]{2,20}/g) || [];
  return [...new Set([...cjkBlocks, ...bigrams, ...latinTokens])].slice(0, 32);
}

function scoreMemory(memory: StoredMemory, tokens: string[], userMessage: string): number {
  let score = memory.importance * 5;

  // keyword overlap
  const sourceText = `${memory.summary || ""} ${memory.content}`.toLowerCase();
  for (const token of tokens) {
    if (sourceText.includes(token)) score += 4;
  }

  // recency bonus
  const daysOld = (Date.now() - Date.parse(memory.updatedAt)) / 86400000;
  score += Math.max(0, 5 - daysOld * 0.5);

  // if user's message contains terms that echo memory content
  if (memory.content && userMessage) {
    const memWords = memory.content.slice(0, 100).split(/\s+/);
    for (const w of memWords) {
      if (w.length >= 2 && userMessage.includes(w)) score += 3;
    }
  }

  return score;
}

export async function recallMemories(args: {
  userId: string;
  query?: string;
  limit?: number;
}): Promise<RecallResult> {
  const userId = args.userId;
  const query = args.query || "";
  const limit = args.limit || 30;
  const tokens = extractQueryTokens(query);

  // Try cache
  const cacheKey = getRedisKey(userId, query);
  try {
    const cached = await redisGet(cacheKey);
    if (cached) return JSON.parse(cached);
  } catch { /* ignore */ }

  const allMemories = listMemories(userId);

  // Filter out binary / noise memories
  const usable = allMemories.filter((m) => {
    const text = `${m.summary || ""} ${m.content}`;
    const meaningful = (text.match(/[一-鿿A-Za-z0-9]/g) || []).length;
    return meaningful >= 6;
  });

  const scored: RecalledMemory[] = usable
    .map((m) => ({
      id: m.id,
      summary: m.summary || m.content.slice(0, 80),
      content: m.content,
      type: m.type,
      emotionalTag: m.emotionalTag || null,
      importance: m.importance,
      score: scoreMemory(m, tokens, query),
    }))
    .sort((a, b) => b.score - a.score);

  // Split by short_term / long_term
  const shortTerm = scored.filter((m) => m.type === "short_term");
  const longTerm = scored.filter((m) => m.type !== "short_term");

  const result: RecallResult = {
    shortTerm: shortTerm.slice(0, limit),
    longTerm: longTerm.slice(0, limit),
    total: scored.length,
  };

  try {
    await redisSetEx(cacheKey, RECALL_REDIS_TTL, JSON.stringify(result));
  } catch { /* ignore */ }

  return result;
}
