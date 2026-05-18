// 深度语音画像分析引擎 —— 从聊天记录中提取口头禅、语气、性格特点
// Deep speech profile engine: extracts catchphrases, tone, personality from chat messages

import { upsertMemoryByKey } from "./memory-store";

export interface SpeechImprint {
  personaId: string;
  personaName: string;
  catchphrases: string[];           // 口头禅 top-20
  sentenceEndings: Record<string, number>; // 句尾语气词分布
  avgMessageLength: number;
  medianMessageLength: number;
  emojiUsageRate: number;           // 含表情/emoji的消息比例
  questionRate: number;
  exclamationRate: number;
  ellipsisRate: number;             // 省略号使用率
  commonStarters: string[];         // 常见句首
  toneMarkers: string[];            // 语气标记 (撒娇/强硬/温柔/冷淡)
  emotionalBaseline: string;        // 情绪基线
  topEmojis: string[];              // 常用表情
  messageLengthProfile: {
    p25: number; p50: number; p75: number; p90: number; max: number;
  };
  dialectMarkers: string[];         // 方言/口语标记
  selfReference: string[];          // 自称方式 (我/人家/本宝宝)
  analyzedAt: string;
  sourceMessageCount: number;
}

// 中文停用词（用于过滤无意义高频词）
const STOP_WORDS = new Set([
  "我们", "你们", "他们", "她们", "这个", "那个", "因为", "所以",
  "然后", "就是", "如果", "可以", "什么", "怎么", "一个", "现在",
  "没有", "不是", "还是", "已经", "应该", "可能", "但是", "不过",
  "而且", "或者", "虽然", "只是", "真的", "其实", "当然", "所以",
  "起来", "出来", "过来", "回去", "下来", "上去", "进来", "进去",
]);

// 噪音词（WeChat 导出数据中的系统消息/格式残留）
const NOISE_WORDS = new Set([
  "glory", "silk", "sst", "sil", "ilk", "glo", "lor", "ory", "glor", "lory",
  "引用", "表情包", "撤回了一条", "条消息", "了一条", "撤回了一",
  "回了一条", "语音消息", "转文字失", "文字失败", "解码失败", "链接",
  "jpg", "png", "image", "images", "jpeg", "http", "https",
]);

export function buildSpeechImprint(args: {
  personaId: string;
  personaName: string;
  messages: Array<{ sender: string; content: string; timestamp?: string }>;
  targetSender?: string; // 如果为 undefined，分析整个对话的语风
}): SpeechImprint {
  const { personaId, personaName, messages, targetSender } = args;
  const targetMessages = targetSender
    ? messages.filter((m) => m.sender === targetSender)
    : messages;
  const contents = targetMessages.map((m) => m.content.trim()).filter((c) => c.length > 0);

  if (contents.length < 50) {
    return buildMinimalImprint(personaId, personaName, contents.length);
  }

  const catchphrases = extractCatchphrases(contents);
  const sentenceEndings = analyzeSentenceEndings(contents);
  const lengths = contents.map((c) => c.length).sort((a, b) => a - b);
  const emojiRate = contents.filter((c) => hasEmoji(c)).length / contents.length;
  const questionRate = contents.filter((c) => /[?？]/.test(c)).length / contents.length;
  const exclamationRate = contents.filter((c) => /[!！]/.test(c)).length / contents.length;
  const ellipsisRate = contents.filter((c) => /\.{2,}|…/.test(c)).length / contents.length;
  const commonStarters = extractCommonStarters(contents);
  const toneMarkers = analyzeTone(contents, sentenceEndings, emojiRate, questionRate);
  const emotionalBaseline = analyzeEmotionalBaseline(contents);
  const topEmojis = extractTopEmojis(contents);
  const dialectMarkers = extractDialectMarkers(contents);
  const selfReference = extractSelfReference(contents);

  return {
    personaId,
    personaName,
    catchphrases,
    sentenceEndings,
    avgMessageLength: Math.round(lengths.reduce((s, l) => s + l, 0) / lengths.length),
    medianMessageLength: lengths[Math.floor(lengths.length * 0.5)],
    emojiUsageRate: Number(emojiRate.toFixed(3)),
    questionRate: Number(questionRate.toFixed(3)),
    exclamationRate: Number(exclamationRate.toFixed(3)),
    ellipsisRate: Number(ellipsisRate.toFixed(3)),
    commonStarters: commonStarters.slice(0, 10),
    toneMarkers,
    emotionalBaseline,
    topEmojis: topEmojis.slice(0, 15),
    messageLengthProfile: {
      p25: lengths[Math.floor(lengths.length * 0.25)],
      p50: lengths[Math.floor(lengths.length * 0.50)],
      p75: lengths[Math.floor(lengths.length * 0.75)],
      p90: lengths[Math.floor(lengths.length * 0.90)],
      max: lengths[lengths.length - 1],
    },
    dialectMarkers,
    selfReference,
    analyzedAt: new Date().toISOString(),
    sourceMessageCount: contents.length,
  };
}

// ====== 口头禅提取 ======
function extractCatchphrases(contents: string[]): string[] {
  const freq = new Map<string, number>();
  const contexts = new Map<string, Set<string>>();

  for (const text of contents) {
    // 提取 2-6 字短语
    for (let len = 2; len <= 6; len++) {
      for (let i = 0; i <= text.length - len; i++) {
        const phrase = text.slice(i, i + len);
        if (!/^[一-鿿\w]+$/.test(phrase)) continue;
        if (STOP_WORDS.has(phrase) || NOISE_WORDS.has(phrase.toLowerCase())) continue;
        if (/^\d+$/.test(phrase)) continue;

        freq.set(phrase, (freq.get(phrase) || 0) + 1);

        // 记录出现上下文（取前后各10字）
        const ctx = text.slice(Math.max(0, i - 10), Math.min(text.length, i + len + 10));
        if (!contexts.has(phrase)) contexts.set(phrase, new Set());
        if (contexts.get(phrase)!.size < 20) {
          contexts.get(phrase)!.add(ctx);
        }
      }
    }
  }

  const total = contents.length;

  // 评分: 频率高 + 上下文多样性高 + 不是噪音
  return [...freq.entries()]
    .filter(([phrase, count]) => {
      // 至少出现 messages 总数的 0.2%，至少 5 次
      if (count < Math.max(5, total * 0.002)) return false;
      const ctxCount = contexts.get(phrase)?.size || 0;
      // 上下文多样性至少是频率的 30%（确保不是只在单一场景出现）
      if (ctxCount < Math.min(count * 0.3, 3)) return false;
      return true;
    })
    .sort((a, b) => {
      // 综合评分: 频率 x 上下文多样性
      const scoreA = a[1] * (contexts.get(a[0])?.size || 0);
      const scoreB = b[1] * (contexts.get(b[0])?.size || 0);
      return scoreB - scoreA;
    })
    .slice(0, 20)
    .map(([phrase]) => phrase);
}

// ====== 句尾语气词分析 ======
function analyzeSentenceEndings(contents: string[]): Record<string, number> {
  const endings: Record<string, number> = {};
  const total = contents.length;

  for (const text of contents) {
    const last = text.slice(-1);
    // 只统计有意义的中文语气词
    if (/^[一-鿿？！。~…、）\)】》!?.)]$/.test(last) ||
        /^[啊吧呢吗哦呀嘛啦诶嘿唉哈嗯噢哟哒咩咧咯咳咳嘻呵哇啧哎哟]$/.test(last)) {
      endings[last] = (endings[last] || 0) + 1;
    }
  }

  // 转换为比例
  const result: Record<string, number> = {};
  for (const [char, count] of Object.entries(endings)) {
    result[char] = Number((count / total).toFixed(3));
  }
  return result;
}

// ====== 句首模式提取 ======
function extractCommonStarters(contents: string[]): string[] {
  const starters = new Map<string, number>();
  const total = contents.length;

  for (const text of contents) {
    const start = text.slice(0, 4);
    if (/^[一-鿿]+$/.test(start) && !STOP_WORDS.has(start)) {
      starters.set(start, (starters.get(start) || 0) + 1);
    }
  }

  return [...starters.entries()]
    .filter(([, c]) => c >= total * 0.001 && c >= 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([s]) => s);
}

// ====== 语气特征分析 ======
function analyzeTone(
  contents: string[],
  endings: Record<string, number>,
  emojiRate: number,
  questionRate: number,
): string[] {
  const markers: string[] = [];
  const total = contents.length;

  // 撒娇/可爱标记
  const cutePatterns = /[～~]|嘛$|啦$|呀$|人家|哼|呜呜|嘿嘿|嘻嘻|哟$/;
  const cuteCount = contents.filter((c) => cutePatterns.test(c)).length;
  if (cuteCount / total > 0.03) markers.push("常有撒娇/可爱语气的隐线，不张扬但你能感觉到");
  if (cuteCount / total > 0.08) markers.push("撒娇感很鲜明地流露在文字里");

  // 直接/强势标记
  const directPatterns = /[!！]$|嘛的|操|滚|别烦|闭嘴|不要|行了|得了|算了|无语/;
  const directCount = contents.filter((c) => directPatterns.test(c)).length;
  if (directCount / total > 0.02) markers.push("骨子里带着直接的倔，很少拐弯抹角");
  if (directCount / total > 0.05) markers.push("情绪到了嘴上不饶人，但心底不一定是那个意思");

  // 温柔/体贴标记
  const gentlePatterns = /没事|没关系|好啦|乖|抱抱|摸摸|辛苦|谢谢|想你|爱你|晚安|注意|小心/;
  const gentleCount = contents.filter((c) => gentlePatterns.test(c)).length;
  if (gentleCount / total > 0.03) markers.push("内在有持续输出的柔软底色，虽不总是露出来但存在");
  if (gentleCount / total > 0.08) markers.push("高频的温暖信号，文字很会给予情绪支撑");

  // 冷淡/疏离标记
  const coldPatterns = /^嗯$|^哦$|^好$|^行$|^对$/;
  const coldCount = contents.filter((c) => coldPatterns.test(c)).length;
  if (coldCount / total > 0.05) markers.push("简略回应在某些时刻构成一种看不见的距离");

  // 话多/话少
  if (endings["？"] && endings["？"] > 0.05) markers.push("喜欢把话头扔回去，不是问完就算，是在期待回应");
  if (emojiRate > 0.06) markers.push("非文字的表达密度不低——字不够时表情来凑");
  if (questionRate < 0.02 && endings["。"]) markers.push("习惯陈述收束，不太用问句撬开对方的话匣子");

  return markers;
}

// ====== 情绪基线分析 ======
function analyzeEmotionalBaseline(contents: string[]): string {
  const total = contents.length;
  const positive = ["开心", "哈哈", "好", "喜欢", "爱", "快乐", "幸福", "棒", "nice", "赞", "妙", "nice", "❤", "谢谢", "👌"];
  const negative = ["烦", "累", "难过", "哭", "生气", "讨厌", "吵", "不想", "算了", "无语", "气死", "崩溃", "😭", "😤"];
  const warm = ["晚安", "早安", "想你", "抱抱", "宝宝", "宝贝", "乖", "摸摸", "辛苦"];

  let posScore = 0, negScore = 0, warmScore = 0;
  for (const text of contents) {
    if (positive.some((w) => text.includes(w))) posScore++;
    if (negative.some((w) => text.includes(w))) negScore++;
    if (warm.some((w) => text.includes(w))) warmScore++;
  }

  const posRate = posScore / total;
  const negRate = negScore / total;
  const warmRate = warmScore / total;

  if (warmRate > 0.1) return "tender-warm";
  if (posRate > negRate * 2) return "bright-upbeat";
  if (negRate > posRate * 2) return "heavy-melancholic";
  if (Math.abs(posRate - negRate) < 0.02) return "balanced-neutral";
  return posRate > negRate ? "mildly-positive" : "mildly-negative";
}

// ====== 常用表情提取 ======
function extractTopEmojis(contents: string[]): string[] {
  const emojiFreq = new Map<string, number>();
  const bracketEmoji = /\[[一-鿿\w·]{1,8}\]/g;

  for (const text of contents) {
    const matches = text.match(bracketEmoji);
    if (matches) {
      for (const m of matches) {
        // Skip noise placeholder: [动画表情] is a WeChat sticker stub, not a real emoji
        if (m === "[动画表情]") continue;
        emojiFreq.set(m, (emojiFreq.get(m) || 0) + 1);
      }
    }
  }

  return [...emojiFreq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([e, c]) => `${e}(${c}x)`);
}

// ====== 方言/口语标记 ======
function extractDialectMarkers(contents: string[]): string[] {
  const markers: string[] = [];
  const total = contents.length;

  const dialectPatterns: Array<{ pattern: RegExp; label: string }> = [
    { pattern: /咋|啥|嘛呢|搁这|整|咋整|俺|中不中/, label: "北方口语痕迹" },
    { pattern: /冇|乜|嘢|嘅|咩|咗|佢|呢度|边度/, label: "粤语渗透" },
    { pattern: /侬|阿拉|晓得|好伐|老|蛮|伐/, label: "上海话/吴语残留" },
    { pattern: /撒|啷个|巴适|要得|哈|安逸|莫/, label: "西南官话色彩" },
    { pattern: /呗|嘛|哒|呐|诶|嘞|哩/, label: "口语化语气词高频" },
  ];

  for (const { pattern, label } of dialectPatterns) {
    const count = contents.filter((c) => pattern.test(c)).length;
    if (count / total > 0.02) markers.push(label);
  }

  return markers;
}

// ====== 自称方式分析 ======
function extractSelfReference(contents: string[]): string[] {
  const total = contents.length;
  const refs: string[] = [];

  const patterns: Array<{ regex: RegExp; label: string }> = [
    { regex: /^我[^们]/m, label: "自称'我'——直接自然的自我指涉" },
    { regex: /人家/, label: "自称'人家'——撒娇/软化的自我表达" },
    { regex: /本人/, label: "自称'本人'——半开玩笑地带点正式" },
    { regex: /老娘/, label: "自称'老娘'——强情绪、不在乎对方怎么想" },
    { regex: /本宝宝|本可爱/, label: "自称'本宝宝'——玩梗式的软化" },
  ];

  for (const { regex, label } of patterns) {
    const count = contents.filter((c) => regex.test(c)).length;
    if (count / total > 0.005) refs.push(label);
  }

  return refs.length ? refs : ["自称'我'——直接自然的自我指涉（主流方式）"];
}

// ====== 辅助函数 ======
function hasEmoji(text: string): boolean {
  return /\[[一-鿿\w·]{1,8}\]|[\p{Extended_Pictographic}]/u.test(text);
}

function buildMinimalImprint(personaId: string, personaName: string, msgCount: number): SpeechImprint {
  return {
    personaId,
    personaName,
    catchphrases: [],
    sentenceEndings: {},
    avgMessageLength: 0,
    medianMessageLength: 0,
    emojiUsageRate: 0,
    questionRate: 0,
    exclamationRate: 0,
    ellipsisRate: 0,
    commonStarters: [],
    toneMarkers: ["数据不足，尚未建立完整语气画像"],
    emotionalBaseline: "unknown",
    topEmojis: [],
    messageLengthProfile: { p25: 0, p50: 0, p75: 0, p90: 0, max: 0 },
    dialectMarkers: [],
    selfReference: [],
    analyzedAt: new Date().toISOString(),
    sourceMessageCount: msgCount,
  };
}

// ====== 持久化 ======
export function persistSpeechImprint(
  userId: string,
  imprint: SpeechImprint,
): void {
  // 存储为 ex_skill_persona 类型的记忆（高权重，会被系统提示引用）
  upsertMemoryByKey(userId, `speech:${imprint.personaId}:profile`, {
    type: "ex_skill_persona",
    summary: `${imprint.personaName} 语音画像 · ${imprint.emotionalBaseline} · ${imprint.sourceMessageCount}条消息`,
    content: JSON.stringify(imprint, null, 2),
    importance: 9,
    emotionalTag: "persona",
    metadata: {
      personaId: imprint.personaId,
      personaName: imprint.personaName,
      source: "speech-profile",
      messageCount: imprint.sourceMessageCount,
      analyzedAt: imprint.analyzedAt,
    },
  });

  // 存储口头禅为独立的 ex_skill_memories（便于检索）
  if (imprint.catchphrases.length > 0) {
    upsertMemoryByKey(userId, `speech:${imprint.personaId}:catchphrases`, {
      type: "ex_skill_memories",
      summary: `${imprint.personaName} 的口头禅`,
      content: `${imprint.personaName} 在 ${imprint.sourceMessageCount} 条消息中频繁使用的口头禅/习惯用语:\n${imprint.catchphrases.join("、")}`,
      importance: 8,
      emotionalTag: "persona",
      metadata: {
        personaId: imprint.personaId,
        personaName: imprint.personaName,
        source: "speech-profile",
      },
    });
  }
}

// ====== 生成系统提示用的语音风格段落 ======
export function renderSpeechStyleForPrompt(imprint: SpeechImprint): string {
  if (imprint.sourceMessageCount < 50) return "";

  const lines: string[] = [];

  lines.push("语音风格画像（基于" + imprint.sourceMessageCount + "条真实消息分析）:");

  // 消息长度
  lines.push(
    `- 消息长度: 中位${imprint.medianMessageLength}字, 均值${imprint.avgMessageLength}字, ` +
    `P25=${imprint.messageLengthProfile.p25}字, P90=${imprint.messageLengthProfile.p90}字. ` +
    (imprint.medianMessageLength <= 6 ? "短句为主，打字很省，像在微信随手发。" :
     imprint.medianMessageLength <= 10 ? "中等节奏，不会太啰嗦也不会只回一个字。" :
     "偏长表达，愿意把话说完整。")
  );

  // 口头禅
  if (imprint.catchphrases.length > 0) {
    lines.push(`- 口头禅/习惯用语: ${imprint.catchphrases.slice(0, 8).join("、")}`);
  }

  // 句尾语气
  const endingDesc = Object.entries(imprint.sentenceEndings)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([char, rate]) => `"${char}"(${Math.round(rate * 100)}%)`)
    .join(", ");
  if (endingDesc) {
    lines.push(`- 句尾语气词分布: ${endingDesc}`);
  }

  // 表情使用
  lines.push(
    `- 表情/emoji使用率: ${Math.round(imprint.emojiUsageRate * 100)}%. ` +
    (imprint.emojiUsageRate > 0.1 ? "表情是语言的一部分，不只是装饰。" :
     imprint.emojiUsageRate > 0.03 ? "偶尔用表情，文字为主。" : "很少用表情，偏好纯文字表达。")
  );

  // 常用表情
  if (imprint.topEmojis.length > 0) {
    lines.push(`- 常用表情: ${imprint.topEmojis.slice(0, 6).join(", ")}`);
  }

  // 语气标记
  if (imprint.toneMarkers.length > 0) {
    lines.push(`- 语气特征: ${imprint.toneMarkers.join("；")}`);
  }

  // 方言/口语
  if (imprint.dialectMarkers.length > 0) {
    lines.push(`- 语言色彩: ${imprint.dialectMarkers.join("；")}`);
  }

  // 自称
  if (imprint.selfReference.length > 0) {
    lines.push(`- 自我指涉: ${imprint.selfReference.join("；")}`);
  }

  // 提问/感叹/省略
  lines.push(
    `- 提问频率: ${Math.round(imprint.questionRate * 100)}%, ` +
    `感叹: ${Math.round(imprint.exclamationRate * 100)}%, ` +
    `省略号: ${Math.round(imprint.ellipsisRate * 100)}%`
  );

  return lines.join("\n");
}

// ====== 计算模仿度得分 ======
export function evaluateImitationScore(
  originalImprint: SpeechImprint,
  generatedMessages: string[],
): { score: number; breakdown: Record<string, number> } {
  if (originalImprint.sourceMessageCount < 50 || generatedMessages.length === 0) {
    return { score: 0, breakdown: { insufficient_data: 0 } };
  }

  const genImprint = buildSpeechImprint({
    personaId: "test",
    personaName: "test",
    messages: generatedMessages.map((c) => ({ sender: "test", content: c })),
  });

  const scores: Record<string, number> = {};

  // 1. 消息长度匹配度 (20%)
  const lenDiff = Math.abs(genImprint.avgMessageLength - originalImprint.avgMessageLength);
  const lenMax = Math.max(originalImprint.avgMessageLength, 1);
  scores.messageLength = Math.max(0, 100 - (lenDiff / lenMax) * 100) * 0.20;

  // 2. 表情使用率匹配 (15%)
  const emojiDiff = Math.abs(genImprint.emojiUsageRate - originalImprint.emojiUsageRate);
  scores.emojiMatch = Math.max(0, 100 - emojiDiff * 200) * 0.15;

  // 3. 口头禅覆盖 (20%)
  if (originalImprint.catchphrases.length > 0) {
    const genCatchphrases = new Set(genImprint.catchphrases);
    const overlap = originalImprint.catchphrases.filter((p) => genCatchphrases.has(p)).length;
    scores.catchphraseOverlap = (overlap / Math.min(originalImprint.catchphrases.length, 10)) * 100 * 0.20;
  } else {
    scores.catchphraseOverlap = 15; // 没有口头禅数据就不扣分
  }

  // 4. 提问频率匹配 (10%)
  const qDiff = Math.abs(genImprint.questionRate - originalImprint.questionRate);
  scores.questionMatch = Math.max(0, 100 - qDiff * 200) * 0.10;

  // 5. 句尾语气分布匹配 (15%)
  const originalEndings = Object.entries(originalImprint.sentenceEndings)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([c]) => c);
  const genEndings = Object.entries(genImprint.sentenceEndings)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([c]) => c);
  const endingOverlap = originalEndings.filter((e) => genEndings.includes(e)).length;
  scores.endingMatch = (endingOverlap / Math.max(originalEndings.length, 1)) * 100 * 0.15;

  // 6. 语气标记相似 (10%)
  if (originalImprint.toneMarkers.length > 0) {
    const genToneSet = new Set(genImprint.toneMarkers.map((t) => t.slice(0, 4)));
    const origTone = originalImprint.toneMarkers.map((t) => t.slice(0, 4));
    const toneOverlap = origTone.filter((t) => genToneSet.has(t)).length;
    scores.toneMatch = (toneOverlap / origTone.length) * 100 * 0.10;
  } else {
    scores.toneMatch = 10;
  }

  // 7. 感叹/省略号匹配 (10%)
  const exDiff = Math.abs(genImprint.exclamationRate - originalImprint.exclamationRate);
  scores.exclamationMatch = Math.max(0, 100 - exDiff * 200) * 0.05;
  const ellipsisDiff = Math.abs(genImprint.ellipsisRate - originalImprint.ellipsisRate);
  scores.ellipsisMatch = Math.max(0, 100 - ellipsisDiff * 200) * 0.05;

  const total = Object.values(scores).reduce((s, v) => s + v, 0);
  return { score: Math.round(total), breakdown: scores };
}
