import crypto from "crypto";
import { upsertMemoryByKey } from "./memory-store";
import type { PromptEmotionContext } from "./system-prompt";

interface AutoMemoryInput {
  userId: string;
  chatId?: string | null;
  personaId?: string | null;
  userMessage: string;
  assistantMessage?: string;
  currentEmotion?: PromptEmotionContext;
}

interface MemoryCandidate {
  key: string;
  summary: string;
  content: string;
  importance: number;
  emotionalTag?: string;
  /** 这条记忆是关于谁的：user=用户本人, persona=对方(AI角色), shared=两人关系 */
  subject: "user" | "persona" | "shared";
  /** 记忆类型：long_term=长期, short_term=短期(7天后归档或删除) */
  memoryType: "long_term" | "short_term";
  /** 记忆类别，用于前端分组展示 */
  category: "profile" | "preference" | "habit" | "conflict" | "special_date" | "relationship" | "shared_fact" | "emotion_shift";
}

export function captureAutoMemories(input: AutoMemoryInput): string[] {
  const userMessage = normalize(input.userMessage);
  if (!userMessage || userMessage.length < 6) {
    return [];
  }

  const candidates = extractCandidates(userMessage, input);
  const saved: string[] = [];

  for (const candidate of candidates) {
    const m = upsertMemoryByKey(input.userId, candidate.key, {
      chatId: input.chatId || null,
      type: candidate.memoryType,
      content: candidate.content,
      summary: candidate.summary,
      importance: candidate.importance,
      emotionalTag: candidate.emotionalTag || undefined,
      metadata: {
        source: "auto-memory",
        subject: candidate.subject,
        category: candidate.category,
        capturedAt: new Date().toISOString(),
      },
    });
    saved.push(m.id);
  }

  if (input.assistantMessage && input.assistantMessage.trim().length > 0) {
    const speechPattern = extractSpeechPattern(
      input.assistantMessage,
      input.personaId || undefined,
    );
    if (speechPattern) {
      const sp = upsertMemoryByKey(input.userId, speechPattern.key, {
        chatId: input.chatId || null,
        type: "long_term",
        content: speechPattern.content,
        summary: speechPattern.summary,
        importance: 5,
        emotionalTag: input.currentEmotion?.primary || undefined,
        metadata: {
          source: "auto-memory-speech",
          subject: "persona",
          personaId: input.personaId || null,
          capturedAt: new Date().toISOString(),
        },
      });
      saved.push(sp.id);
    }
  }

  return saved;
}

// 从单条回复中检测潜在的语风特征（口头禅、惯用语尾、表情习惯等）
function extractSpeechPattern(
  text: string,
  personaId?: string,
): MemoryCandidate | null {
  const normalized = normalize(text);
  if (normalized.length < 4) return null;

  const features: string[] = [];

  // 检测句尾语气词
  const ending = normalized.slice(-1);
  if (/^[啊吧呢吗哦呀嘛啦诶嘿唉哈嗯哟哒咩咧咯]$/.test(ending)) {
    features.push(`句尾多用"${ending}"`);
  }

  // 检测 2-3 字习惯短语
  const catchphrases = normalized.match(/[一-鿿]{2,3}/g) || [];
  const unique = [...new Set(catchphrases)];
  if (unique.length >= 2 && unique.length <= 5) {
    const distinct = unique.filter((p) =>
      !/^(我们|你们|他们|这个|那个|所以|然后|就是|如果|可以|怎么|什么|现在|没有|不是|还是|已经|应该|可能)$/.test(p)
    );
    if (distinct.length >= 1) {
      features.push(`习惯用词: ${distinct.slice(0, 3).join("、")}`);
    }
  }

  // 检测表情使用
  const emoji = normalized.match(/\[[一-鿿\w·]{1,6}\]/g);
  if (emoji && emoji.length > 0) {
    // Only record bracket-emoji that are real emotional emoji, not actions/placeholders
    const emotionalEmoji = emoji.filter((e) =>
      /^\[(微笑|撇嘴|色|发呆|得意|流泪|害羞|闭嘴|睡|大哭|尴尬|发怒|调皮|呲牙|惊讶|难过|开心|酷|冷汗|抓狂|吐|偷笑|可爱|白眼|傲慢|饥饿|困|惊恐|流汗|憨笑|奋斗|咒骂|疑问|嘘|晕|折磨|衰|骷髅|再见|擦汗|抠鼻|鼓掌|坏笑|哈欠|鄙视|委屈|快哭了|阴险|吓|可怜|爱心|心碎|玫瑰|凋谢|蛋糕|闪电|炸弹|拥抱|礼物)\]/,
    );
    if (emotionalEmoji.length > 0) {
      features.push(`使用表情: ${[...new Set(emotionalEmoji)].slice(0, 3).join(" ")}`);
    }
  }

  // 检测省略号使用
  if (/\.{2,}|…/.test(normalized)) {
    features.push("习惯用省略号/...");
  }

  if (features.length === 0) return null;

  const digest = crypto
    .createHash("sha1")
    .update(`speech:${personaId || "any"}:${normalized.slice(0, 60)}`)
    .digest("hex");

  return {
    key: `auto:speech:${digest}`,
    summary: `语风特征: ${features.slice(0, 2).join("；")}`,
    content: `检测到的语风特征（来自单次回复）:\n${features.join("\n")}\n\n原句: ${normalized.slice(0, 200)}`,
    importance: 5,
    subject: "persona",
    memoryType: "long_term" as const,
    category: "relationship" as MemoryCandidate["category"],
  };
}

function extractCandidates(
  userMessage: string,
  input: AutoMemoryInput,
): MemoryCandidate[] {
  const candidates: MemoryCandidate[] = [];
  const emotionTag =
    input.currentEmotion?.primary && input.currentEmotion.primary !== "neutral"
      ? input.currentEmotion.primary
      : undefined;
  const subject = detectSubject(userMessage);

  // --- 1. 用户名字 ---
  const userName = extractUserName(userMessage);
  if (userName) {
    candidates.push(
      buildCandidate("user-name", `用户叫${userName}`, `名字: ${userName}`, 8, "user", emotionTag, "profile"),
    );
  }

  // --- 2. 用户个人信息（包含生日）---
  if (looksLikeProfile(userMessage)) {
    candidates.push(
      buildCandidate("profile", userMessage, "个人信息", 5, "user", emotionTag, "profile"),
    );
    // 生日特殊日期
    const bday = extractBirthday(userMessage);
    if (bday) {
      candidates.push(
        buildCandidate("birthday", `生日是${bday}`, `生日: ${bday}`, 7, "user", emotionTag, "special_date"),
      );
    }
  }

  // --- 3. 偏好与习惯 ---
  if (looksLikePreference(userMessage)) {
    candidates.push(
      buildCandidate("preference", userMessage, "偏好", 4, subject, emotionTag, "preference"),
    );
  }
  if (looksLikeHabit(userMessage)) {
    candidates.push(
      buildCandidate("habit", userMessage, "习惯", 4, subject, emotionTag, "habit"),
    );
  }

  // --- 4. 吵架记录 ---
  if (looksLikeConflict(userMessage)) {
    candidates.push(
      buildCandidate("conflict", userMessage, "吵架记录", 5, "shared", emotionTag, "conflict"),
    );
  }

  // --- 5. 情绪变化 ---
  if (looksLikeEmotionShift(userMessage) && input.currentEmotion) {
    candidates.push(
      buildCandidate("emotion", userMessage, `情绪: ${input.currentEmotion.primary}`, 3, subject, emotionTag, "emotion_shift"),
    );
  }

  // --- 6. 特殊日期（纪念日等）---
  const specialDate = extractSpecialDate(userMessage);
  if (specialDate) {
    candidates.push(
      buildCandidate("special-date", specialDate, specialDate, 6, "shared", emotionTag, "special_date"),
    );
  }

  // --- 7. 关系线索 ---
  if (looksLikeRelationshipCue(userMessage)) {
    candidates.push(
      buildCandidate("relationship", userMessage, "关系线索", 3, "shared", emotionTag),
    );
  }

  // --- 8. 共享信息/事实 ---
  if (looksLikeSharedFact(userMessage)) {
    candidates.push(
      buildCandidate("shared-fact", userMessage, "共享信息", 5, subject, emotionTag),
    );
  }

  // --- 9. 计划 ---
  if (looksLikePlan(userMessage)) {
    candidates.push(
      buildCandidate("plan", userMessage, "近期计划", 4, subject, emotionTag),
    );
  }

  return dedupeCandidates(candidates);
}

function buildCandidate(
  category: string,
  rawText: string,
  label: string,
  importance: number,
  subject: "user" | "persona" | "shared",
  emotionalTag?: string,
  memoryCategory?: MemoryCandidate["category"],
): MemoryCandidate {
  const normalized = normalize(rawText).slice(0, 220);
  const digest = crypto
    .createHash("sha1")
    .update(`${category}:${normalized}`)
    .digest("hex");

  return {
    key: `auto:${category}:${digest}`,
    summary: `${label}: ${normalized.slice(0, 42)}`,
    content: normalized,
    importance,
    emotionalTag,
    subject,
    memoryType: importance >= 5 ? "long_term" : "short_term",
    category: memoryCategory || ("relationship" as MemoryCandidate["category"]),
  };
}

function dedupeCandidates(candidates: MemoryCandidate[]): MemoryCandidate[] {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    if (seen.has(candidate.key)) return false;
    seen.add(candidate.key);
    return true;
  });
}

function normalize(text: string): string {
  return text.replace(/\s+/g, " ").replace(/ /g, "").trim();
}

// --- 提取用户名字 ---
function extractUserName(text: string): string | null {
  const patterns = [
    /我叫([一-鿿\w·]{2,8})/,
    /我是([一-鿿\w·]{2,8})(?:，|,|。|$|\s)/,
    /名字是([一-鿿\w·]{2,8})/,
    /名字叫([一-鿿\w·]{2,8})/,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m?.[1]) return m[1];
  }
  return null;
}

// --- 提取生日 ---
function extractBirthday(text: string): string | null {
  const patterns = [
    /生日.*?(\d{4})[年/-](\d{1,2})[月/-](\d{1,2})/,
    /(\d{4})[年/-](\d{1,2})[月/-](\d{1,2}).*?生日/,
    /生日.*?(\d{1,2})月(\d{1,2})[日号]/,
    /(\d{1,2})月(\d{1,2})[日号].*?生日/,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) {
      const y = m[1];
      const mo = m[2];
      const d = m[3] || "";
      if (y && mo && d) return `${y}年${mo}月${d}日`;
      if (mo) return `${mo}月${d}日`;
    }
  }
  return null;
}

// --- 提取特殊日期（纪念日等）---
function extractSpecialDate(text: string): string | null {
  const patterns = [
    /(?:纪念日|在一起|恋爱|周年|交往).*?(\d{4})[年/-](\d{1,2})[月/-](\d{1,2})/,
    /(\d{4})[年/-](\d{1,2})[月/-](\d{1,2})[日号].*?(?:纪念日|在一起)/,
    /(?:春节|元旦|情人节|圣诞节|520|七夕|白色情人节|光棍节)/,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return m[0];
  }
  return null;
}

// --- 习惯检测 ---
function looksLikeHabit(text: string): boolean {
  return /(通常|一般|习惯|总是|老是|经常|每次|都是|向来|历来|每逢)/.test(text) &&
    /(就|都|会|喜欢|习惯)/.test(text);
}

// --- 吵架记录检测 ---
function looksLikeConflict(text: string): boolean {
  return /(吵架|生气|冷战|不理|闹别扭|分手|吵了|吵过|矛盾|争执|吵架了|闹翻了|翻脸|绝交|拉黑|删了|互删|吵了一架|闹脾气|耍小性子)/.test(text);
}

// --- 情绪变化检测 ---
function looksLikeEmotionShift(text: string): boolean {
  return /(心情|情绪|状态|感觉|感受|心态|心境|最近|刚才|之前|以前|现在).{0,8}(变了|变了|变了|不一样|不一样|不同|变了|不好|很好|好多了|差多了|低落|开心|难过|高兴|郁闷|烦躁|平静|放松|紧张|焦虑|崩溃|破防|emo|炸了|暖了|凉了|冷)/.test(text) ||
    /(不高兴|不开心|不开心|开心了|高兴了|难过了|生气了|烦了|炸了|暖了|凉了|破防|emo|心态炸|心情好|心情差|今天心情|今天情绪)/.test(text);
}

function looksLikePreference(text: string): boolean {
  return /(喜欢|不喜欢|讨厌|爱吃|习惯|一般都|平时都|更喜欢|受不了|最爱)/.test(
    text,
  );
}

function looksLikePlan(text: string): boolean {
  return /(今天|明天|后天|周末|下周|月底|今晚|要去|准备|打算|计划|考试|面试|开会|上课|出差|旅行)/.test(
    text,
  );
}

function looksLikeProfile(text: string): boolean {
  return /(我是|我在|我学|我读|我住|我家|我工作|我现在在|我生日|我专业)/.test(
    text,
  );
}

function looksLikeRelationshipCue(text: string): boolean {
  return /(想你|爱你|抱抱|晚安|早安|别不理我|我会想你|舍不得|陪你)/.test(
    text,
  );
}

// 检测用户分享的事实/名字/信息（例如"叫xxx"、"名字是xxx"、"记得xxx"）
function looksLikeSharedFact(text: string): boolean {
  return /(叫[一-鿿\w·]{1,10}|名字是[一-鿿\w·]{1,10}|他是|她是|它是|记得|记住|别忘了|告诉你|跟你说|就是那[个种位]|叫做|全名是|简称|绰号|外号)/.test(
    text,
  );
}

/** 判断用户消息描述的是谁：自己、对方(AI角色)、还是两人关系 */
function detectSubject(text: string): "user" | "persona" | "shared" {
  // 明确提到"你"的相关内容 → 关于对方
  if (/(?:你[的真是在就]|你好像|你喜欢|你讨厌|你爱吃|你习惯|你平时|你总是|你又|你就是|你真的|你觉得|你想|你会|你能|你的|你怎么|你为什|你以前|你之前|你上次|你说过|你告诉|你名字|你叫)\S/.test(text)) {
    return "persona";
  }
  // 明确提到"我们""咱" → 共享/关系
  if (/(?:我们|咱们|我俩|彼此|互相|一起|共同).{0,10}(?:喜欢|讨厌|爱吃|习惯|总是|平时|经常|每年|纪念|约定|以前|曾经)/.test(text)) {
    return "shared";
  }
  // 明确提到"我"的内容 → 用户本人
  if (/(?:我是|我在|我喜欢|我不喜欢|我讨厌|我爱吃|我习惯|我一般都|我平时|我的|我觉得|我想|我会|我要|我准备|我打算|我生日|我专业|我读|我学|我住|我家|我工作)/.test(text)) {
    return "user";
  }
  // 默认：用户消息大多是关于用户自己的
  return "user";
}
