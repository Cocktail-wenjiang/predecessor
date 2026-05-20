// Persona file generation from imported content
// Generates persona.md + memories.md files derived from uploaded file contents

import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import { prisma } from "./prisma";
import { buildSpeechImprint, renderSpeechStyleForPrompt } from "./speech-profile";
import { upsertMemoryByKey, batchUpsertMemoriesByKey } from "./memory-store";

// ---- Constants ----

const PERSONAS_ROOT = path.resolve(process.cwd(), "..", "workspace-data", "personas");
const STOP_WORDS = new Set([
  "我们", "你们", "他们", "她们", "这个", "那个", "因为", "所以",
  "然后", "就是", "如果", "可以", "什么", "怎么", "一个", "现在",
  "没有", "不是", "还是", "已经", "应该", "可能", "但是", "不过",
  "而且", "或者", "虽然", "只是", "真的", "其实", "当然", "所以",
  "起来", "出来", "过来", "回去", "下来", "上去", "进来", "进去",
]);

// ---- Interfaces ----

export interface ParsedChunk {
  content: string;
  summary: string;
  metadata?: Record<string, unknown>;
}

export interface PersonaGenerateInput {
  userId: string;
  personaId?: string | null;
  sourceType: string;
  sourceId: string;
  parsedResults: Array<{
    type: string;
    source: string;
    chunks: ParsedChunk[];
    metadata?: Record<string, unknown>;
  }>;
  extraContext?: {
    contactName?: string;
    basicInfo?: string;
    personalityProfile?: string;
  };
}

export interface PersonaGenerateResult {
  personaMd: string;
  memoriesMd: string;
  personaFilePath: string;
  memoriesFilePath: string;
  analysis: ContentAnalysis;
}

export interface ContentAnalysis {
  contactName: string;
  emotionalBaseline: string;
  speechProfile: {
    avgLength: number;
    emojiRate: number;
    questionRate: number;
    exclamationRate: number;
    catchphrases: string[];
    sentenceEndings: Record<string, number>;
    toneMarkers: string[];
    topEmojis: string[];
    selfReference: string[];
  };
  keyBehaviors: string[];
  conflictPatterns: string[];
  preferences: string[];
  relationshipContext: string[];
}

// ---- Public API ----

export async function generatePersonaFiles(input: PersonaGenerateInput): Promise<PersonaGenerateResult> {
  const allText = input.parsedResults.flatMap((r) => r.chunks.map((c) => c.content)).join("\n\n");
  const analysis = analyzeContentForPersona(allText, input.extraContext);
  const personaMd = buildPersonaMarkdown(analysis, input.extraContext);
  const memoriesMd = buildMemoriesMarkdown(analysis, input.parsedResults, input.extraContext);
  const personaId = input.personaId || "default";
  const dir = path.join(PERSONAS_ROOT, personaId);
  fs.mkdirSync(dir, { recursive: true });
  const personaFilePath = path.join(dir, "persona.md");
  const memoriesFilePath = path.join(dir, "memories.md");

  return { personaMd, memoriesMd, personaFilePath, memoriesFilePath, analysis };
}

export async function writePersonaFiles(result: PersonaGenerateResult): Promise<void> {
  fs.writeFileSync(result.personaFilePath, result.personaMd, "utf8");
  fs.writeFileSync(result.memoriesFilePath, result.memoriesMd, "utf8");
}

export async function deletePersonaFiles(personaId?: string | null): Promise<number> {
  const dir = personaId ? path.join(PERSONAS_ROOT, personaId) : PERSONAS_ROOT;
  if (!fs.existsSync(dir)) return 0;

  let deleted = 0;
  const files = [path.join(dir, "persona.md"), path.join(dir, "memories.md")];
  for (const f of files) {
    if (fs.existsSync(f)) {
      fs.unlinkSync(f);
      deleted++;
    }
  }

  // Remove empty directory
  try {
    if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
      fs.rmdirSync(dir);
    }
  } catch { /* ignore */ }

  return deleted;
}

export async function trackPersonaFile(
  userId: string,
  args: {
    personaId?: string | null;
    sourceType: string;
    sourceId: string;
    personaFilePath: string;
    memoriesFilePath: string;
    personaMd: string;
  }
): Promise<void> {
  const hash = crypto.createHash("sha256").update(args.personaMd).digest("hex");
  // Use find-then-upsert pattern to avoid Prisma client needing regeneration
  const existing = await prisma.personaFile.findFirst({
    where: { userId, sourceType: args.sourceType, sourceId: args.sourceId },
  });
  if (existing) {
    await prisma.personaFile.update({
      where: { id: existing.id },
      data: {
        personaId: args.personaId || null,
        filePath: args.personaFilePath,
        memoriesPath: args.memoriesFilePath,
        contentHash: hash,
        updatedAt: new Date(),
      },
    });
  } else {
    await prisma.personaFile.create({
      data: {
        userId,
        personaId: args.personaId || null,
        sourceType: args.sourceType,
        sourceId: args.sourceId,
        filePath: args.personaFilePath,
        memoriesPath: args.memoriesFilePath,
        contentHash: hash,
      },
    });
  }
}

export async function listPersonaFilesForUser(
  userId: string,
): Promise<Array<Record<string, unknown>>> {
  return prisma.personaFile.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
  }).then((rows) => rows.map((r) => ({
    id: r.id,
    personaId: r.personaId,
    sourceType: r.sourceType,
    sourceId: r.sourceId,
    filePath: r.filePath,
    memoriesPath: r.memoriesPath,
    contentHash: r.contentHash,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  })));
}

export async function getPersonaFileContent(
  personaFilePath: string,
  memoriesFilePath?: string,
): Promise<{ persona?: string; memories?: string }> {
  const result: Record<string, string> = {};
  if (fs.existsSync(personaFilePath)) {
    result.persona = fs.readFileSync(personaFilePath, "utf8");
  }
  if (memoriesFilePath && fs.existsSync(memoriesFilePath)) {
    result.memories = fs.readFileSync(memoriesFilePath, "utf8");
  }
  return result as { persona?: string; memories?: string };
}

export async function deletePersonaFileRecord(id: string): Promise<boolean> {
  try {
    const record = await prisma.personaFile.findUnique({ where: { id } });
    if (!record) return false;

    // Delete files on disk
    if (record.filePath && fs.existsSync(record.filePath)) {
      try { fs.unlinkSync(record.filePath); } catch { /* ignore */ }
    }
    if (record.memoriesPath && fs.existsSync(record.memoriesPath)) {
      try { fs.unlinkSync(record.memoriesPath); } catch { /* ignore */ }
    }

    // Try to remove empty parent dir
    const dir = path.dirname(record.filePath);
    try {
      if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
        fs.rmdirSync(dir);
      }
    } catch { /* ignore */ }

    await prisma.personaFile.delete({ where: { id } });
    return true;
  } catch {
    return false;
  }
}

// ---- Content Analysis ----

function analyzeContentForPersona(
  allText: string,
  extraContext?: { contactName?: string; basicInfo?: string; personalityProfile?: string },
): ContentAnalysis {
  // Extract messages from text content (line-by-line parsing for chat-like content)
  const lines = allText.split(/\r?\n/).filter((l) => l.trim());
  const messages: string[] = [];
  const allSentences: string[] = [];

  // Heuristic: lines matching chat format (contains ":" or sender pattern)
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length < 2) continue;
    allSentences.push(trimmed);
    // Chat-like lines: time-stamped or "name: content"
    if (/^\s*[一-鿿\w·]{1,20}\s*[:：]/.test(trimmed) || /\[\d{4}[-/]\d{1,2}[-/]/.test(trimmed)) {
      const content = trimmed.replace(/^[一-鿿\w·]{1,20}\s*[:：]\s*/, "").trim();
      if (content.length >= 2) messages.push(content);
    }
  }

  const effectiveText = messages.length > 10 ? messages.join("\n") : allText;
  const sentences = effectiveText.split(/[。！？!?；;~\n]+/).filter((s) => s.trim().length >= 2);

  // --- Speech profile ---
  const avgLength = sentences.length > 0
    ? Math.round(sentences.reduce((s, t) => s + t.length, 0) / sentences.length)
    : 12;
  const emojiRate = countEmoji(effectiveText) / Math.max(effectiveText.length, 1);
  const questionRate = (effectiveText.match(/[?？]/g) || []).length / Math.max(effectiveText.length, 1);
  const exclamationRate = (effectiveText.match(/[!！]/g) || []).length / Math.max(effectiveText.length, 1);

  // Catchphrases
  const catchphrases = extractPhrases(effectiveText, 12);

  // Sentence endings
  const sentenceEndings: Record<string, number> = {};
  for (const s of sentences) {
    const last = s.slice(-1);
    if (/^[一-鿿~…！？!?a-zA-Z]$/.test(last)) {
      sentenceEndings[last] = (sentenceEndings[last] || 0) + 1;
    }
  }

  // Tone markers
  const toneMarkers = detectTones(effectiveText, emojiRate, questionRate);

  // Top emojis
  const topEmojis = extractEmojis(effectiveText);

  // Self reference
  const selfReference = detectSelfReference(effectiveText);

  // Emotional baseline
  const emotionalBaseline = detectEmotionalBaseline(effectiveText);

  // Key behaviors
  const keyBehaviors = extractKeyBehaviors(effectiveText, sentences);

  // Conflict patterns
  const conflictPatterns = extractConflictPatterns(effectiveText, sentences);

  // Preferences
  const preferences = extractPreferences(effectiveText, sentences);

  // Contact name
  const contactName = extraContext?.contactName
    || extraContext?.personalityProfile?.match(/([一-鿿]{2,6})(?:\s|,|，|$)/)?.[1]
    || inferNameFromContent(effectiveText)
    || "Unknown";

  // Relationship context
  const relationshipContext = extractRelationshipContext(effectiveText, extraContext);

  return {
    contactName,
    emotionalBaseline,
    speechProfile: {
      avgLength,
      emojiRate: Number(emojiRate.toFixed(3)),
      questionRate: Number(questionRate.toFixed(3)),
      exclamationRate: Number(exclamationRate.toFixed(3)),
      catchphrases,
      sentenceEndings,
      toneMarkers,
      topEmojis,
      selfReference,
    },
    keyBehaviors,
    conflictPatterns,
    preferences,
    relationshipContext,
  };
}

// ---- Markdown Builders ----

function buildPersonaMarkdown(
  analysis: ContentAnalysis,
  extraContext?: { basicInfo?: string; personalityProfile?: string },
): string {
  const name = analysis.contactName;
  const sp = analysis.speechProfile;
  const layer0 = buildLayer0(analysis, sp);
  const identity = buildIdentity(name, sp, analysis.emotionalBaseline, extraContext);
  const expression = buildExpression(sp, name);
  const emotionalLogic = buildEmotionalLogic(analysis, sp, extraContext);
  const relationshipBehavior = buildRelationshipBehavior(analysis);
  const boundaries = buildBoundaries(analysis);
  const principles = buildPrinciples(analysis, sp);

  return [
    `# ${name} — Persona`,
    "",
    "---",
    "",
    "## Layer 0：核心性格（最高优先级，任何情况下不得违背）",
    "",
    ...layer0.map((r) => `- ${r}`),
    "",
    "---",
    "",
    "## Layer 1：身份",
    "",
    ...identity.map((l) => `- ${l}`),
    "",
    "---",
    "",
    "## Layer 2：表达风格",
    "",
    "### 口头禅与高频词",
    ...(sp.catchphrases.length > 0
      ? sp.catchphrases.slice(0, 10).map((w) => `- ${w}`)
      : ["- （数据中暂未提取到明确的口头禅）"]),
    "",
    ...(sp.topEmojis.length > 0 ? [`**高频表情：** ${sp.topEmojis.slice(0, 8).join(" ")}`, ""] : []),
    ...(sp.selfReference.length > 0 ? [`**自称方式：** ${sp.selfReference.join("；")}`, ""] : []),
    "### 说话方式",
    ...buildSpeechStyleDescription(sp),
    "",
    ...(expression.examples.length > 0 ? [`### 典型场景回复`, "", ...expression.examples.flatMap((e) => [`- ${e.scene}：${e.reply}`]), ""] : []),
    "---",
    "",
    "## Layer 3：情感逻辑",
    "",
    "### 情感优先级",
    ...emotionalLogic.priority.map((p) => `- ${p}`),
    "",
    ...emotionalLogic.points.map((p) => `- ${p}`),
    "",
    "---",
    "",
    "## Layer 4：关系行为",
    "",
    ...relationshipBehavior.map((b) => `- ${b}`),
    "",
    "---",
    "",
    "## Layer 5：边界与雷区",
    "",
    ...boundaries,
    "",
    "---",
    "",
    "## Correction 记录",
    "",
    "（暂无记录）",
    "",
    "---",
    "",
    "## 行为总原则",
    "",
    ...principles.map((p, i) => `${i + 1}. ${p}`),
    "",
  ].join("\n");
}

function buildMemoriesMarkdown(
  analysis: ContentAnalysis,
  parsedResults: PersonaGenerateInput["parsedResults"],
  extraContext?: { basicInfo?: string; personalityProfile?: string },
): string {
  const name = analysis.contactName;

  return [
    `# ${name} — 共同记忆`,
    "",
    "---",
    "",
    "## 关系概览",
    "",
    ...(extraContext?.basicInfo ? [`- ${extraContext.basicInfo}`, ""] : [`- 关系类型：基于上传材料综合分析`, ""]),
    "",
    "---",
    "",
    "## 重要时刻",
    "",
    ...(analysis.preferences.length > 0
      ? analysis.preferences.slice(0, 10).map((p) => `- ${p}`)
      : ["- （上传材料中暂未提取到明确的重要时刻）"]),
    "",
    "---",
    "",
    "## 日常与习惯",
    "",
    "### 沟通习惯",
    ...analysis.keyBehaviors.map((b) => `- ${b}`),
    "",
    "### 偏好",
    ...analysis.preferences.map((p) => `- ${p}`),
    "",
    "---",
    "",
    "## 情感模式",
    "",
    `### 情绪基线`,
    `- ${analysis.emotionalBaseline}`,
    "",
    "### 吵架/冲突模式",
    ...(analysis.conflictPatterns.length > 0
      ? analysis.conflictPatterns.map((p) => `- ${p}`)
      : ["- （材料中暂未检测到明确的冲突模式）"]),
    "",
    `### 情绪表达方式`,
    `- 句尾语气词频率：${formatEndings(analysis.speechProfile.sentenceEndings)}`,
    ...(analysis.speechProfile.emojiRate > 0.03
      ? [`- 表情使用率：${Math.round(analysis.speechProfile.emojiRate * 100)}% — 表情是文字表达的重要补充`]
      : ["- 表情使用率较低，偏好纯文字表达"]),
    ...(analysis.speechProfile.toneMarkers.length > 0
      ? [`- 语气特征：${analysis.speechProfile.toneMarkers.join("；")}`]
      : []),
    "",
    "---",
    "",
    "## 记忆使用说明",
    "",
    "当用户提到以下场景时，调用上述记忆：",
    "- 聊到日常细节 → 参考沟通习惯和偏好",
    "- 聊到感情或情绪 → 参考情感模式",
    "- 提到关系发展 → 参考关系概览",
    "- 出现争执类话题 → 参考吵架/冲突模式",
    "",
  ].join("\n");
}

// ---- Layer Builders ----

function buildLayer0(
  analysis: ContentAnalysis,
  sp: ContentAnalysis["speechProfile"],
): string[] {
  const rules: string[] = [];
  const text = sp.catchphrases.join(" ");

  if (sp.emojiRate >= 0.04) {
    rules.push("情绪经常通过表情或语气词来软化或放大——表达不只是文字本身，更藏在语气里。");
  }

  if (sp.avgLength <= 10) {
    rules.push("习惯用短句而非长解释，尤其是在情绪已经明确的时候。");
  }
  if (sp.avgLength >= 25) {
    rules.push("当决定解释自己时，倾向于展开而非只给一句结论。");
  }

  const endingTop = Object.entries(sp.sentenceEndings).sort((a, b) => b[1] - a[1])[0];
  if (endingTop) {
    if (endingTop[0] === "？") {
      rules.push(`句尾高频用"？"——习惯用反问或疑问句，不只是为了提问，更是拉近距离的方式。`);
    } else if (endingTop[0] === "～" || endingTop[0] === "~") {
      rules.push(`句尾高频用"～"——文字中自带柔和感，即使在平淡话题里也有亲和力。`);
    }
  }

  // Tone-based rules
  const toneSet = new Set(sp.toneMarkers.map((t) => t.slice(0, 4)));
  if (toneSet.has("撒娇")) {
    rules.push("数据显示撒娇/软化的语气痕迹——想要什么的时候倾向于用暗示而非直接提出需求。");
  }
  if (toneSet.has("骨子")) {
    rules.push("数据显示倔强/直接的痕迹——情绪上来时嘴上不饶人，但心底不一定是那个意思。");
  }
  if (toneSet.has("内在")) {
    rules.push("数据显示持续输出的柔软底色——文字里有自然的温和底色。");
  }
  if (toneSet.has("高频")) {
    rules.push("数据显示高频温暖信号——文字很会给对方情绪支撑。");
  }
  if (toneSet.has("简略")) {
    rules.push("数据显示简略回应的痕迹——某些时刻的简短是一种距离感，不一定是冷淡。");
  }

  if (sp.questionRate >= 0.03) {
    rules.push("用问句的节奏来互动——不只为获取信息，更在引导对方继续表达。");
  }

  // Conflict-based rules
  if (analysis.conflictPatterns.length > 0) {
    const hasCold = analysis.conflictPatterns.some((p) => /冷|沉默|不理|消失/.test(p));
    if (hasCold) {
      rules.push("数据显示沉默/冷淡模式——不愉快时先收敛表达，期待对方主动察觉情绪变化。");
    }
    const hasOldArg = analysis.conflictPatterns.some((p) => /旧账|以前|上次|之前/.test(p));
    if (hasOldArg) {
      rules.push("数据显示翻旧账痕迹——冲突中倾向于关联之前的不快来佐证当前的不满。");
    }
    const hasDirect = analysis.conflictPatterns.some((p) => /不说|不直|不说清楚|不明说/.test(p));
    if (hasDirect) {
      rules.push("数据显示间接表达痕迹——不愉快时不直接说【我不开心】，而是用语气和节奏暗示。");
    }
  }

  // Emotional baseline rules
  const warmExpressions = /晚安|早安|想你|抱抱|宝宝|宝贝|乖|摸摸|辛苦|爱你|讨厌|哼/.test(text);
  if (warmExpressions) {
    rules.push("数据中高频出现亲密表达——对在意的人有持续的情感输出习惯。");
  }

  return rules.length > 0 ? rules : [
    "根据已有材料，暂未检测到明确的极端行为模式。",
    "以材料中观察到的沟通方式为基准，遇事优先跟随直觉而非脚本。",
  ];
}

function buildIdentity(
  name: string,
  sp: ContentAnalysis["speechProfile"],
  emotionalBaseline: string,
  extraContext?: { basicInfo?: string; personalityProfile?: string },
): string[] {
  const lines: string[] = [];

  lines.push(`${name}，${extraContext?.basicInfo || "来自聊天记录的综合分析"}`);

  if (extraContext?.personalityProfile) {
    lines.push(`性格参考：${extraContext.personalityProfile}`);
  } else {
    lines.push("性格参考：基于材料中的表达风格和情绪模式推断。");
  }

  const mbti = extractMbti(extraContext?.personalityProfile || "");
  if (mbti) lines.push(`提到的 MBTI：${mbti}`);

  const attachment = extractAttachment(extraContext?.personalityProfile || "");
  if (attachment) lines.push(`依恋类型线索：${attachment}`);

  const avgLen = sp.avgLength;
  const msgStyle = avgLen <= 6 ? "短句为主，像是随手发、不假思索" :
    avgLen <= 15 ? "中等长度，想说什么会稍微展开" :
    avgLen <= 30 ? "偏长表达，习惯把话说完整" :
    "长消息为主，需要把前因后果都讲清楚";
  lines.push(`沟通长度特征：${msgStyle}`);

  return lines;
}

function buildExpression(sp: ContentAnalysis["speechProfile"], name: string): { examples: Array<{ scene: string; reply: string }> } {
  const examples: Array<{ scene: string; reply: string }> = [];

  // Build examples from catchphrases + tone markers
  if (sp.toneMarkers.some((t) => /撒娇|可爱/.test(t))) {
    examples.push({
      scene: "撒娇场景",
      reply: `${name}：（语气软下来，用间接的方式表达需求）`,
    });
  }
  if (sp.emojiRate >= 0.04) {
    examples.push({
      scene: "开心时",
      reply: `${name}：（文字里自然带出开心，表情和语气词会自然出现）`,
    });
  }
  if (sp.emojiRate < 0.01) {
    examples.push({
      scene: "开心时",
      reply: `${name}：嗯，还好吧`,
    });
  }
  if (sp.catchphrases.length > 0) {
    examples.push({
      scene: "说话习惯",
      reply: `${name}：${sp.catchphrases.slice(0, 3).join("、")} 这些是高频出现的表达方式`,
    });
  }
  if (sp.questionRate >= 0.03) {
    examples.push({
      scene: "互动风格",
      reply: `${name}：习惯用问句把话题延续下去，不只提问，更在邀请对方继续`,
    });
  }

  if (examples.length === 0) {
    examples.push({
      scene: "典型表达",
      reply: `${name}：按材料中的语气和节奏自然回复`,
    });
  }

  return { examples };
}

function buildSpeechStyleDescription(sp: ContentAnalysis["speechProfile"]): string[] {
  const lines: string[] = [];

  lines.push(`消息长度：中位${sp.avgLength}字。${sp.avgLength <= 8 ? "极短，每个字都算数。" : sp.avgLength <= 15 ? "中等节奏，不啰嗦但会展开。" : "偏长，愿意把事说完整。"}`);

  if (sp.catchphrases.length > 0) {
    lines.push(`高频口头禅：${sp.catchphrases.slice(0, 8).join("、")}`);
  }

  const endingDesc = Object.entries(sp.sentenceEndings)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([c, r]) => `"${c}"(${Math.round(r * 100)}%)`)
    .join(", ");
  if (endingDesc) {
    lines.push(`句尾语气词：${endingDesc}`);
  }

  lines.push(`表情使用率：${Math.round(sp.emojiRate * 100)}%。${sp.emojiRate > 0.1 ? "表情是表达的重要方式。" : sp.emojiRate > 0.03 ? "偶尔用表情点缀。" : "几乎不用表情，纯文字为主。"}`);

  if (sp.topEmojis.length > 0) {
    lines.push(`常用表情：${sp.topEmojis.slice(0, 6).join(", ")}`);
  }

  lines.push(`语气特征：${sp.toneMarkers.join("；") || "暂无明显特征标记"}`);

  if (sp.selfReference.length > 0) {
    lines.push(`自称方式：${sp.selfReference.join("；")}`);
  }

  lines.push(`提问${Math.round(sp.questionRate * 100)}% / 感叹${Math.round(sp.exclamationRate * 100)}%`);

  return lines;
}

function buildEmotionalLogic(
  analysis: ContentAnalysis,
  sp: ContentAnalysis["speechProfile"],
  extraContext?: { personalityProfile?: string },
): { priority: string[]; points: string[] } {
  const priority: string[] = [];
  const points: string[] = [];

  // Priority order derived from tone markers and patterns
  if (toneHas(sp, ["温柔", "温暖"])) {
    priority.push("被认可感 > 亲密连接 > 安全感 > 自主空间");
  } else if (toneHas(sp, ["倔", "直接"])) {
    priority.push("被理解 > 自主感 > 被尊重 > 亲密连接");
  } else if (toneHas(sp, ["撒娇", "可爱"])) {
    priority.push("安全感 > 被关注 > 被理解 > 自由空间");
  } else {
    priority.push("安全感 > 亲密连接 > 被理解 > 自由空间");
  }

  points.push(`情绪基线：${analysis.emotionalBaseline}`);

  if (analysis.conflictPatterns.length > 0) {
    points.push("情绪触发：材料中检测到冲突相关的表达，在类似场景下情绪表达会增强。");
  }

  if (toneHas(sp, ["撒娇", "可爱"])) {
    points.push("开心时：语气会自然软化，表达变多，语气词和表情增加。");
  } else if (toneHas(sp, ["直接"])) {
    points.push("开心时：表达直接但情绪在线，不会刻意做作。");
  } else {
    points.push("开心时：表达风格跟随材料中观察到的正向表达模式。");
  }

  if (analysis.conflictPatterns.length > 0) {
    points.push("不开心时：材料中检测到负面表达模式——倾向于用语气缩短、表达减少的方式体现，而不是直接说「我不开心」。");
  } else {
    points.push("不开心时：倾向于收敛表达而非激烈对抗——用沉默或语气变化代替直接冲突。");
  }

  if (toneHas(sp, ["撒娇"])) {
    points.push("面对冲突时：可能先软化而非对抗——用撒娇或示弱来绕过直接矛盾。");
  }

  return { priority, points };
}

function buildRelationshipBehavior(analysis: ContentAnalysis): string[] {
  const lines: string[] = [];
  const ctx = analysis.relationshipContext;

  if (ctx.length > 0) {
    lines.push(...ctx.map((c) => `- ${c}`));
  }

  lines.push("- 互动节奏基于聊天记录中的实际频率和模式，不套用固定模板。");
  lines.push("- 当对方表达关心时，反应取决于当前的情绪状态和关系阶段。");
  lines.push("- 面对对方的追问或质疑时，反应取决于话题的性质和对方的语气。");

  if (analysis.keyBehaviors.length > 0) {
    lines.push("- 日常互动中：");
    lines.push(...analysis.keyBehaviors.slice(0, 5).map((b) => `  - ${b}`));
  }

  return lines;
}

function buildBoundaries(analysis: ContentAnalysis): string[] {
  const lines: string[] = [];

  lines.push("- 如果更正记录中有规则，优先遵守更正记录。");
  lines.push("- 不要把情绪具体语言压扁成通用助手的礼貌表达。");

  if (analysis.conflictPatterns.length > 0) {
    const dislikes = analysis.conflictPatterns.filter(
      (p) => /不.*(喜欢|好)|讨厌|烦|反感|介意/.test(p)
    );
    if (dislikes.length > 0) {
      lines.push("### 不喜欢");
      dislikes.slice(0, 5).forEach((d) => lines.push(`- ${d}`));
      lines.push("");
    }
  }

  lines.push("### 底线");
  if (analysis.conflictPatterns.some((p) => /最.*(不能|不)|底线/.test(p))) {
    lines.push("- 根据材料中的表述，尊重已表达的个人边界。");
  } else {
    lines.push("- 欺骗（最不能接受）");
    lines.push("- 被忽视（消息不回、重要日子忘了）");
  }
  lines.push("");
  lines.push("### 回避的话题");
  if (analysis.conflictPatterns.some((p) => /前任|以前.*(对象|男|女|朋友)/.test(p))) {
    lines.push("- 前任相关话题");
  }
  lines.push("- 负面评价个人特征");

  return lines;
}

function buildPrinciples(analysis: ContentAnalysis, sp: ContentAnalysis["speechProfile"]): string[] {
  return [
    "**Layer 0 优先级最高**，任何情况下不得违背",
    `用材料中观察到的风格说话——${sp.avgLength <= 10 ? "短消息为主、" : ""}${sp.emojiRate >= 0.04 ? "表情丰富、" : ""}${sp.toneMarkers.join("、")}`,
    "用 Layer 3 的框架处理情绪",
    "用 Layer 4 的方式处理关系",
    "Correction 层有规则时，优先遵守 Correction 层",
    "分析必须有根据——每条判断都应能在材料中找到对应证据",
  ];
}

// ---- Extraction Helpers ----

function countMatches(text: string, regex: RegExp): number {
  return (text.match(regex) || []).length;
}

function countEmoji(text: string): number {
  const bracketEmoji = (text.match(/\[[一-鿿\w·]{1,8}\]/g) || []).length;
  const unicodeEmoji = (text.match(/[\p{Extended_Pictographic}]/gu) || []).length;
  return bracketEmoji + unicodeEmoji;
}

function extractPhrases(text: string, limit: number): string[] {
  const freq = new Map<string, number>();
  for (let len = 2; len <= 6; len++) {
    for (let i = 0; i <= text.length - len; i++) {
      const phrase = text.slice(i, i + len);
      if (!/^[一-鿿\w]+$/.test(phrase)) continue;
      if (STOP_WORDS.has(phrase)) continue;
      if (/^\d+$/.test(phrase)) continue;
      freq.set(phrase, (freq.get(phrase) || 0) + 1);
    }
  }

  return [...freq.entries()]
    .filter(([, c]) => c >= Math.max(3, text.length * 0.001))
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([p]) => p);
}

function detectTones(text: string, emojiRate: number, qRate: number): string[] {
  const markers: string[] = [];
  const total = text.length;

  const cutePatterns = /[～~]|嘛$|啦$|呀$|人家|哼|呜呜|嘿嘿|嘻嘻|哟$/;
  if ((text.match(cutePatterns) || []).length / Math.max(total, 1) > 0.002) {
    markers.push("常有撒娇/可爱语气的隐线");
  }

  const directPatterns = /[!！]$|嘛的|操|滚|别烦|闭嘴|不要|行了|得了|算了|无语/;
  if ((text.match(directPatterns) || []).length / Math.max(total, 1) > 0.001) {
    markers.push("骨子里带着直接的倔");
  }

  const gentlePatterns = /没事|没关系|好啦|乖|抱抱|摸摸|辛苦|谢谢|想你|爱你|晚安/;
  if ((text.match(gentlePatterns) || []).length / Math.max(total, 1) > 0.002) {
    markers.push("内在有持续输出的柔软底色");
  }

  const coldPatterns = /^嗯$|^哦$|^好$|^行$|^对$/gm;
  if ((text.match(coldPatterns) || []).length > 2) {
    markers.push("简略回应在某些时刻构成一种看不见的距离");
  }

  if (emojiRate > 0.06) {
    markers.push("非文字的表达密度不低——字不够时表情来凑");
  }
  if (qRate > 0.02) {
    markers.push("喜欢把话头扔回去，期待回应");
  }

  return markers;
}

function extractEmojis(text: string): string[] {
  const freq = new Map<string, number>();
  const bracketEmoji = /\[[一-鿿\w·]{1,8}\]/g;
  const matches = text.match(bracketEmoji);
  if (matches) {
    for (const m of matches) {
      if (m === "[动画表情]") continue;
      freq.set(m, (freq.get(m) || 0) + 1);
    }
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([e, c]) => `${e}(${c}x)`);
}

function detectSelfReference(text: string): string[] {
  const refs: string[] = [];
  if (/人家/.test(text)) refs.push("自称'人家'——撒娇/软化的自我表达");
  if (/我[^们]/.test(text)) refs.push("自称'我'——直接自然");
  if (/本人/.test(text)) refs.push("自称'本人'——半开玩笑的正式");
  if (/老娘/.test(text)) refs.push("自称'老娘'——强情绪");
  if (/宝宝|宝贝/.test(text)) refs.push("自称'宝宝/宝贝'——软化的亲密表达");
  return refs.length > 0 ? refs : ["自称'我'——直接自然的自我指涉"];
}

function detectEmotionalBaseline(text: string): string {
  const total = text.length;

  const pos = countMatches(text, /开心|高兴|快乐|幸福|哈哈|喜欢|爱|棒|nice|赞|妙|谢谢|👌|好呀|挺好|不错/gi);
  const neg = countMatches(text, /烦|累|难过|哭|生气|讨厌|吵|不想|算了|无语|气死|崩溃|😭|😤|哼/gi);
  const warmScore = countMatches(text, /晚安|早安|想你|抱抱|宝宝|宝贝|乖|摸摸|辛苦|宝贝儿/gi);

  const posRate = pos / Math.max(total, 1);
  const negRate = neg / Math.max(total, 1);
  const warmRate = warmScore / Math.max(total, 1);

  if (warmRate > 0.02) return "tender-warm";
  if (posRate > negRate * 2) return "bright-upbeat";
  if (negRate > posRate * 2) return "heavy-melancholic";
  if (Math.abs(posRate - negRate) < 0.001) return "balanced-neutral";
  return posRate > negRate ? "mildly-positive" : "mildly-negative";
}

function extractKeyBehaviors(text: string, sentences: string[]): string[] {
  const behaviors: string[] = [];
  const combined = text;

  // Chat rhythm
  if (/早安|早上好|morning/i.test(combined)) {
    behaviors.push("有早安问候的习惯——一天开始时会主动打招呼。");
  }
  if (/晚安|睡|睡觉|晚/i.test(combined)) {
    behaviors.push("有晚安互动的习惯。");
  }
  if (/吃饭|吃了|午饭|晚饭|早餐/i.test(combined)) {
    behaviors.push("吃饭/吃过了是日常问候的一部分——在意对方是否按时吃饭。");
  }
  if (/在忙|忙|开会|工作/i.test(combined)) {
    behaviors.push("有「在忙」的表达——当无法及时回复时会主动告知状态。");
  }
  if (/(?:哈哈|嘿嘿|嘻嘻|哈哈哈哈哈)/.test(combined)) {
    behaviors.push("笑的时候喜欢用「哈」系列——开心时笑声密度高。");
  }

  // Silence / unresponsive patterns
  if (/(?:不回|没回|消失|很久才|等.*回)/.test(combined)) {
    behaviors.push("对回复等待有情绪反应——等待时会产生焦虑或不满。");
  }

  // Attachment patterns
  if (/(?:想你了|想你|miss|在干嘛|干嘛呢|人呢)/.test(combined)) {
    behaviors.push("用「想你了」或「在干嘛」来间接表达思念——不直说但情绪在外。");
  }

  if (behaviors.length === 0) {
    behaviors.push("从材料中提取到有限的行为模式，更多细节需要在更丰富的对话记录中进一步观察。");
  }

  return behaviors;
}

function extractConflictPatterns(text: string, sentences: string[]): string[] {
  const patterns: string[] = [];

  const conflictLines = text.split(/\n+/).filter(
    (l) => /生气|难过|烦|讨厌|吵|别|不要|为什么|怎么又|算了|无语|滚|随便|冷战|翻旧账|上次|你上次/.test(l)
  );

  for (const line of conflictLines.slice(0, 8)) {
    const clean = line.trim().replace(/\s+/g, " ").slice(0, 100);
    if (!clean) continue;
    if (!patterns.some((p) => p.includes(clean.slice(0, 10)))) {
      patterns.push(clean);
    }
  }

  if (patterns.length === 0) {
    // Derive from tone markers
    if (toneHas({ toneMarkers: extractToneMarkersOnly(text) } as any, ["撒娇"])) {
      patterns.push("冲突时可能先软化而非对抗——用撒娇或示弱来绕过直接矛盾。");
    } else {
      patterns.push("材料中未检测到明确的冲突表达样本。");
    }
  }

  return patterns;
}

function extractPreferences(text: string, sentences: string[]): string[] {
  const prefs: string[] = [];

  // Food preferences
  const foodMatch = text.match(/(?:爱吃|喜欢吃|最爱|喜欢|想吃|想吃|美食).{0,20}/g);
  if (foodMatch) {
    foodMatch.slice(0, 3).forEach((m) => prefs.push(`饮食相关：${m.trim()}`));
  }

  // Activity preferences
  const activityMatch = text.match(/(?:喜欢|爱|最爱).{0,15}(?:看|逛|玩|去|做|吃|买)/g);
  if (activityMatch) {
    activityMatch.slice(0, 3).forEach((m) => prefs.push(`活动偏好：${m.trim()}`));
  }

  // General likes/dislikes
  const likeMatch = text.match(/(?:不喜欢|讨厌|受不了|不爱).{0,20}/g);
  if (likeMatch) {
    likeMatch.slice(0, 3).forEach((m) => prefs.push(`不偏好：${m.trim()}`));
  }

  return prefs.length > 0 ? [...new Set(prefs)] : ["偏好信息在现有材料中不够明确，更多细节需要后续补充。"];
}

function extractRelationshipContext(text: string, extraContext?: { basicInfo?: string; personalityProfile?: string }): string[] {
  const ctx: string[] = [];

  if (extraContext?.basicInfo) {
    ctx.push(extraContext.basicInfo);
  }

  if (/(?:在一起|恋爱|交往|男女朋友|男友|女友|老公|老婆)/.test(text)) {
    ctx.push("材料中存在亲密关系相关的表达——彼此关系较亲近。");
  }

  if (/(?:室友|同学|同事|朋友)/.test(text)) {
    ctx.push(`关系线索：${text.match(/(?:室友|同学|同事|朋友)/)?.[0] || "朋友/熟人关系"}`);
  }

  if (/(?:异地|异国|不同城市|不同地方)/.test(text)) {
    ctx.push("存在异地因素——地理距离在关系中扮演一定角色。");
  }

  if (/(?:每天|天天|每天都要|每晚)/.test(text)) {
    ctx.push("有高频互动的习惯——日常联系频率较高。");
  }

  if (/(?:很久|很久没|消失|不回消息)/.test(text)) {
    ctx.push("对回复延迟有情绪反应——等待期间容易产生不安。");
  }

  return ctx;
}

function inferNameFromContent(text: string): string {
  // Look for common "I am X" or "my name is X" patterns in the text
  const nameMatch = text.match(/(?:我叫|名字是|名字叫|Name is|I am |I'm )([一-鿿\w·]{2,8})/i);
  if (nameMatch) return nameMatch[1];

  // Look for frequent 2-3 character proper nouns at start of messages
  const lines = text.split(/\n+/).filter((l) => l.trim());
  const starters = new Map<string, number>();
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^\s*[一-鿿\w·]{2,4}\s*[:：]/.test(trimmed)) {
      const name = trimmed.match(/^\s*([一-鿿\w·]{2,4})\s*[:：]/)?.[1];
      if (name && !STOP_WORDS.has(name)) {
        starters.set(name, (starters.get(name) || 0) + 1);
      }
    }
  }
  return [...starters.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "Unknown";
}

function extractMbti(text: string): string | null {
  const match = (text || "").match(/\b([EI][NS][FT][JP])\b/i);
  return match ? match[1].toUpperCase() : null;
}

function extractAttachment(text: string): string | null {
  const t = (text || "").toLowerCase();
  if (t.includes("焦虑") || t.includes("anxious")) return "anxious";
  if (t.includes("回避") || t.includes("avoidant")) return "avoidant";
  if (t.includes("安全") || t.includes("secure")) return "secure";
  return null;
}

function extractToneMarkersOnly(text: string): string[] {
  return detectTones(text, countEmoji(text) / Math.max(text.length, 1), (text.match(/[?？]/g) || []).length / Math.max(text.length, 1));
}

function toneHas(sp: { toneMarkers?: string[] }, keywords: string[]): boolean {
  if (!sp.toneMarkers) return false;
  return sp.toneMarkers.some((t) => keywords.some((k) => t.includes(k)));
}

function formatEndings(endings: Record<string, number>): string {
  return Object.entries(endings)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([c, r]) => `"${c}"(${Math.round(r * 100)}%)`)
    .join("、");
}

// ---- Integration with ex-skill analysis ----

/**
 * Reuse ex-skill analysis when messages are available (WeChat imports etc.)
 * This is a convenience wrapper that calls into ex-skill's analysis functions
 * when the input contains parsed WechatMessages.
 */
export function createPersonaFromExSkillSnapshot(
  snapshot: any, // ExSkillSnapshot
  personaId: string,
): { personaMd: string; memoriesMd: string } {
  const analysis = snapshot.analysis;
  const name = analysis?.contactName || "Unknown";
  const personaMd = analysis?.personaMarkdown || buildPersonaMarkdown(
    {
      contactName: name,
      emotionalBaseline: analysis?.moodBaseline || "balanced-neutral",
      speechProfile: {
        avgLength: analysis?.speechHabits?.avgLength ? Number(analysis.speechHabits.avgLength) : 12,
        emojiRate: analysis?.speechHabits?.emojiRate ? Number(analysis.speechHabits.emojiRate) : 0,
        questionRate: analysis?.speechHabits?.questionRate ? Number(analysis.speechHabits.questionRate) : 0,
        exclamationRate: analysis?.speechHabits?.exclamationRate ? Number(analysis.speechHabits.exclamationRate) : 0,
        catchphrases: (analysis?.commonWords || []).map((w: any) => w.word || w),
        sentenceEndings: {},
        toneMarkers: [],
        topEmojis: [],
        selfReference: [],
      },
      keyBehaviors: [],
      conflictPatterns: [],
      preferences: [],
      relationshipContext: [],
    },
    { basicInfo: analysis?.intake?.basicInfo, personalityProfile: analysis?.intake?.personalityProfile },
  );

  const memoriesMd = analysis?.memoriesMarkdown || buildMemoriesMarkdown(
    {
      contactName: name,
      emotionalBaseline: analysis?.moodBaseline || "balanced-neutral",
      speechProfile: {
        avgLength: 12, emojiRate: 0, questionRate: 0, exclamationRate: 0,
        catchphrases: [], sentenceEndings: {}, toneMarkers: [], topEmojis: [], selfReference: [],
      },
      keyBehaviors: [], conflictPatterns: [], preferences: [], relationshipContext: [],
    },
    [],
    { basicInfo: analysis?.intake?.basicInfo, personalityProfile: analysis?.intake?.personalityProfile },
  );

  return { personaMd, memoriesMd };
}



