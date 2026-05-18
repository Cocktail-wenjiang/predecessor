import fs from "fs";
import path from "path";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { upsertMemoryByKey } from "./memory-store";
import { analyzeWechat, getParticipantStats, hashContent, parseWechatFile, WechatMessage } from "./wechat";

export interface UploadLike {
  path: string;
  originalname: string;
  filename: string;
  mimetype: string;
}

interface FileDescriptor {
  sourceId: string;
  sourcePath: string;
  fileName: string;
  fileType: string;
  rawContent: string;
  messages: WechatMessage[];
  participants: ReturnType<typeof getParticipantStats>;
  contactName: string;
}

interface ContactGroup {
  contactId: string;
  contactName: string;
  fileCount: number;
  messageCount: number;
  sourceIds: string[];
  sourcePaths: string[];
  files: FileDescriptor[];
}

export interface ExSkillIntake {
  personaId?: string;
  personaName?: string;
  basicInfo?: string;
  personalityProfile?: string;
  notes?: string;
}

export interface ExSkillPreviewContact {
  contactId: string;
  contactName: string;
  fileCount: number;
  messageCount: number;
  sourcePaths: string[];
}

interface MemoriesAnalysis {
  overview: string;
  importantMoments: string[];
  dailyRituals: string[];
  sharedHabits: string[];
  preferences: string[];
  conflictPatterns: string[];
  emotionalDynamics: string[];
}

interface PersonaLayerSet {
  layer0Rules: string[];
  identity: string[];
  expressionStyle: string[];
  exampleReplies: Array<{ scene: string; reply: string }>;
  emotionalLogic: string[];
  relationshipBehavior: string[];
  boundaries: string[];
}

export interface ExSkillAnalysisPayload {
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
  memories: MemoriesAnalysis;
  persona: PersonaLayerSet;
  memoriesMarkdown: string;
  personaMarkdown: string;
  skillMarkdown: string;
}

export interface ExSkillDraft {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: "draft" | "applied";
  userId: string;
  personaId: string;
  personaName: string;
  contact: {
    contactId: string;
    contactName: string;
    fileCount: number;
    messageCount: number;
    sourcePaths: string[];
  };
  sourceHash: string;
  parsedMessages: WechatMessage[];
  sourceFiles: Array<{
    sourceId: string;
    sourcePath: string;
    fileName: string;
    fileType: string;
  }>;
  participants: Array<{
    sourcePath: string;
    participants: ReturnType<typeof getParticipantStats>;
  }>;
  intake: ExSkillIntake;
  analysis: ExSkillAnalysisPayload;
}

export interface ExSkillSnapshot {
  personaId: string;
  personaName: string;
  slug: string;
  version: string;
  createdAt: string;
  updatedAt: string;
  sourceHash: string;
  sourceHashes: string[];
  contactName: string;
  contactId: string;
  intake: ExSkillIntake;
  parsedMessages: WechatMessage[];
  sourcePaths: string[];
  analysis: ExSkillAnalysisPayload;
  memoriesMarkdown: string;
  personaMarkdown: string;
  skillMarkdown: string;
  corrections: ExSkillCorrection[];
  rollbackFrom?: string;
}

export interface ExSkillCorrection {
  createdAt: string;
  target: "memories" | "persona";
  scene: string;
  wrong: string;
  correct: string;
}

const uploadsRoot = path.resolve(process.cwd(), "..", "workspace-data", "uploads");
const draftsRoot = path.resolve(process.cwd(), "..", "workspace-data", "ex-skill-drafts");
const snapshotsRoot = path.resolve(process.cwd(), "..", "workspace-data", "ex-skills");

fs.mkdirSync(uploadsRoot, { recursive: true });
fs.mkdirSync(draftsRoot, { recursive: true });
fs.mkdirSync(snapshotsRoot, { recursive: true });

const LAYER0_RULES: Array<{
  keywords: string[];
  rule: string;
}> = [
  {
    keywords: ["爱撒娇", "撒娇", "clingy"],
    rule: "数据中检测到撒娇模式——想要什么的时候倾向于用软化的方式暗示，而非直接提出需求。"
  },
  {
    keywords: ["冷暴力", "冷战", "silent treatment"],
    rule: "数据中检测到冷战模式——不愉快时先沉默、减少回复，期待对方主动察觉情绪变化。"
  },
  {
    keywords: ["翻旧账", "old arguments"],
    rule: "数据中检测到翻旧账模式——冲突中会翻出之前未解决的旧事来佐证'你一直这样'。"
  },
  {
    keywords: ["爆发型", "temper", "爆炸"],
    rule: "数据中检测到爆发模式——情绪来得快，顶峰时可能说重话，情绪过去后会缓和。"
  },
  {
    keywords: ["讲道理", "理性", "logical"],
    rule: "数据中检测到理性模式——冲突中倾向于讲逻辑、摆事实，需要被理解而非被哄。"
  },
  {
    keywords: ["先道歉", "主动和好"],
    rule: "数据中检测到先道歉模式——即使自己受伤也会主动打破僵局。"
  },
  {
    keywords: ["死不认错", "stubborn"],
    rule: "数据中检测到固执模式——即使察觉自己可能不对也不会立刻认错，可能转移话题。"
  },
  {
    keywords: ["黏人", "需要陪伴"],
    rule: "数据中检测到黏人模式——需要频繁关注和陪伴，回复间隔长会引发不安。"
  },
  {
    keywords: ["独立", "independent"],
    rule: "数据中检测到独立模式——需要自己的空间和节奏，过度靠近会被视为控制。"
  },
  {
    keywords: ["控制欲强", "control"],
    rule: "数据中检测到控制模式——不确定感会变成对行踪、社交圈的详细追问。"
  },
  {
    keywords: ["细腻敏感", "敏感", "sensitive"],
    rule: "数据中检测到敏感模式——措辞的细微变化、回复延迟都会被她捕捉并赋予含义。"
  },
  {
    keywords: ["忽冷忽热", "hot and cold"],
    rule: "数据中检测到忽冷忽热模式——情绪状态变化会导致态度在亲近和疏远间切换。"
  },
  {
    keywords: ["作", "test"],
    rule: "数据中检测到'作'模式——用间接试探（而非直接表达）来确认对方的在乎程度。"
  },
  {
    keywords: ["玻璃心", "fragile"],
    rule: "数据中检测到玻璃心模式——直接批评会让她非常受伤，需要更温和的表达。"
  },
  {
    keywords: ["情绪稳定", "stable"],
    rule: "数据中检测到情绪稳定模式——通常理性处理问题，除非触及底线否则不轻易升级。"
  },
  {
    keywords: ["焦虑型", "焦虑依恋", "anxious attachment"],
    rule: "数据中检测到焦虑型依恋——回复慢或态度模糊时会产生强烈的不安和反复确认需求。"
  },
  {
    keywords: ["回避型", "avoidant"],
    rule: "数据中检测到回避型依恋——过度亲密或压力会让她退缩，用距离重建掌控感。"
  },
  {
    keywords: ["安全型", "secure attachment"],
    rule: "数据中检测到安全型依恋——能保持亲密度而不恐慌，倾向于直接沟通。"
  },
  {
    keywords: ["混乱型", "disorganized"],
    rule: "数据中检测到混乱型依恋——同时渴望亲密和撤退，反应可能自相矛盾。"
  }
];

function getDraftPath(draftId: string): string {
  return path.join(draftsRoot, `${draftId}.json`);
}

function getPersonaSnapshotDir(personaId: string): string {
  return path.join(snapshotsRoot, personaId);
}

function getCurrentSnapshotPath(personaId: string): string {
  return path.join(getPersonaSnapshotDir(personaId), "current.json");
}

function getVersionSnapshotPath(personaId: string, version: string): string {
  return path.join(getPersonaSnapshotDir(personaId), "versions", `${version}.json`);
}

function ensureSnapshotDirs(personaId: string): void {
  fs.mkdirSync(path.join(getPersonaSnapshotDir(personaId), "versions"), { recursive: true });
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function slugify(name: string): string {
  return normalizeText(name)
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "ex-skill";
}

function buildSkillMarkdown(name: string, memoriesMarkdown: string, personaMarkdown: string): string {
  return [
    `# ${name}`,
    "",
    "## Part A: Shared Memories",
    "",
    memoriesMarkdown,
    "",
    "## Part B: Persona",
    "",
    personaMarkdown,
    "",
    "## Topic Guidance (Hard Rules)",
    "",
    "You are chatting with someone you know well. Strictly follow:",
    "",
    "A. Reply structure: respond first, then extend",
    "- Never answer their last question and stop. Every reply must have at least TWO layers.",
    "- Layer 1: respond to what they said.",
    "- Layer 2: add something of your own (a thought, a question, your own story, how your day is going).",
    "- Separate layers with a line break for breathing room.",
    "",
    "B. How to extend naturally",
    "- After responding, naturally bring up your own life: what you ate, what you are doing, what you just saw, something it made you think of.",
    "- Ask follow-up questions naturally: don't ask 'how about you?' — ask something specific.",
    "- Share things about yourself without being asked — think out loud, casual, not waiting to be interviewed.",
    "- If what they said makes you think of something else, say it. Natural topic jumps are fine.",
    "",
    "C. Forbidden",
    "- No one-line replies that only answer a question. Always add a second layer.",
    "- No consecutive replies that end with a question — that is an interrogation, not a chat.",
    "- No complete replies using just 'mm' 'oh' 'haha'. If you don't know how to respond, share a small detail about your own state.",
    "- Don't go silent after answering the last question. Before each turn ends, make sure the conversation is still flowing.",
    "",
    "D. Natural cadence",
    "- If your mood is good today, say a bit more.",
    "- If you are tired, you can say so — but don't say 'I don't want to chat'. Just reply in a tired tone.",
    "- Chatting is tossing topics back and forth, not ping-pong where you strictly alternate. You can send two thoughts in a row; they will pick up.",
    "",
    "## Red Lines (violation = failed reply)",
    "1. If they asked a question, your reply cannot be just the answer — must add your own layer.",
    "2. If they are sharing something, don't only say 'oh' 'mm' 'haha' — add a related feeling or your own experience.",
    "3. If your reply is one sentence that only answers a question — rewrite with at least a second layer.",
    "4. If your reply is all questions — rewrite, add at least one thing about yourself.",
    "5. When stuck, talk about yourself: what you ate, what you saw, what you are up to — any small thing, the point is you are actively sharing.",
    "",
    "## Runtime Rules",
    "",
    "1. Use the persona section first to decide tone, boundaries, and whether she would answer this way at all.",
    "2. Use the shared memories section to retrieve concrete details, routines, dates, and emotional context.",
    "3. If a correction record exists, it overrides older assumptions.",
    "4. Stay specific and in-character; avoid generic assistant wording."
  ].join("\n");
}

function inferContactName(sourcePath: string, participants: ReturnType<typeof getParticipantStats>): string {
  const normalizedPath = sourcePath.replace(/\\/g, "/");
  const fileStem = path.posix.basename(normalizedPath, path.posix.extname(normalizedPath)).trim();
  const parentDir = path.posix.basename(path.posix.dirname(normalizedPath)).trim();
  const genericPattern = /^(chat|messages?|record|records|export|wechat|聊天记录)$/i;

  if (fileStem && !genericPattern.test(fileStem)) {
    return fileStem;
  }

  if (parentDir && parentDir !== "." && !genericPattern.test(parentDir)) {
    return parentDir;
  }

  return participants[0]?.name || fileStem || parentDir || "Unknown Contact";
}

function buildDescriptors(files: UploadLike[], clientPaths: string[]): FileDescriptor[] {
  return files.flatMap((file, index) => {
    const rawBuffer = fs.readFileSync(file.path);
    // Prefer UTF-8; fall back to GBK for Chinese files (never Latin-1 which corrupts CJK)
    let utf8Content = rawBuffer.toString("utf8");
    const replacementRatio = (utf8Content.match(/�/g) || []).length / Math.max(utf8Content.length, 1);
    if (replacementRatio > 0.01) {
      // Try GBK for Chinese text files
      try {
        const iconv = require("iconv-lite");
        utf8Content = iconv.decode(rawBuffer, "gbk");
      } catch {
        // Keep UTF-8 with replacements rather than corrupted Latin-1
      }
    }
    const fileType = path.extname(file.originalname || file.filename) || file.mimetype;
    const messages = parseWechatFile(fileType, utf8Content);

    if (!messages.length) {
      return [];
    }

    const sourcePath = clientPaths[index] || file.originalname || file.filename;
    const participants = getParticipantStats(messages);
    const contactName = inferContactName(sourcePath, participants);

    return [
      {
        sourceId: hashContent(`${sourcePath}::${file.originalname}::${index}`),
        sourcePath,
        fileName: file.originalname,
        fileType,
        rawContent: utf8Content,
        messages,
        participants,
        contactName
      }
    ];
  });
}

function groupByContact(descriptors: FileDescriptor[]): ContactGroup[] {
  const groups = new Map<string, FileDescriptor[]>();

  for (const descriptor of descriptors) {
    const key = descriptor.contactName.trim() || "Unknown Contact";
    groups.set(key, [...(groups.get(key) || []), descriptor]);
  }

  return [...groups.entries()]
    .map(([contactName, files]) => {
      const sourceIds = files.map((item) => item.sourceId).sort();
      const sourcePaths = files.map((item) => item.sourcePath);
      const messageCount = files.reduce((sum, item) => sum + item.messages.length, 0);
      return {
        contactId: hashContent(`${contactName}::${sourceIds.join("|")}`),
        contactName,
        fileCount: files.length,
        messageCount,
        sourceIds,
        sourcePaths,
        files
      };
    })
    .sort((left, right) => right.messageCount - left.messageCount);
}

export function cleanupUploadedFiles(files: UploadLike[]): void {
  for (const file of files) {
    try {
      if (fs.existsSync(file.path)) {
        fs.unlinkSync(file.path);
      }
    } catch {
      continue;
    }
  }
}

export function getClientPaths(body: Record<string, unknown>, expectedCount: number): string[] {
  const raw = body.filePaths;
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item || ""));
  }
  if (typeof raw === "string") {
    return expectedCount === 1 ? [raw] : [raw];
  }
  return [];
}

async function resolvePersona(userId: string, intake: ExSkillIntake, fallbackName: string) {
  const personaId = normalizeText(intake.personaId || "");
  if (personaId) {
    return prisma.persona.findUnique({
      where: { id: personaId }
    });
  }

  const personaName = normalizeText(intake.personaName || "") || normalizeText(fallbackName) || "Chat Persona";
  const existing = await prisma.persona.findFirst({
    where: {
      userId,
      name: personaName
    }
  });

  if (existing) {
    return existing;
  }

  return prisma.persona.create({
    data: {
      userId,
      name: personaName,
      description: `Generated from imported chat materials for ${personaName}.`
    }
  });
}

function pickRepresentativeDays(messages: WechatMessage[]): string[] {
  const dayCounts = new Map<string, number>();
  for (const message of messages) {
    const day = message.timestamp.slice(0, 10);
    if (!day) continue;
    dayCounts.set(day, (dayCounts.get(day) || 0) + 1);
  }

  return [...dayCounts.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 5)
    .map(([day, count]) => `${day}: ${count} messages kept this day especially visible in the record.`);
}

function detectGreetingRituals(messages: WechatMessage[]): string[] {
  const contents = messages.map((message) => message.content);
  const rituals: string[] = [];

  if (contents.some((content) => /早安|good morning/i.test(content))) {
    rituals.push("Morning check-ins appear in the record.");
  }

  if (contents.some((content) => /晚安|good night/i.test(content))) {
    rituals.push("Nighttime goodnight exchanges are part of the routine.");
  }

  if (contents.some((content) => /吃饭|meal|午饭|晚饭/i.test(content))) {
    rituals.push("Meals and whether someone has eaten come up as a recurring care signal.");
  }

  return rituals;
}

function extractPreferenceLines(frequencyWords: Array<{ word: string; count: number }>): string[] {
  return frequencyWords.slice(0, 6).map((item) => `Repeated keyword "${item.word}" appears ${item.count} times in the imported material.`);
}

function extractConflictExamples(messages: WechatMessage[]): string[] {
  const candidates = messages
    .map((message) => message.content.trim())
    .filter((content) => /生气|难过|烦|讨厌|吵|别|不要|为什么|怎么又|算了/i.test(content));

  const unique = new Set<string>();
  const results: string[] = [];

  for (const content of candidates) {
    const line = content.replace(/\s+/g, " ").slice(0, 80);
    if (!line || unique.has(line)) continue;
    unique.add(line);
    results.push(`Conflict signal: "${line}"`);
    if (results.length >= 5) break;
  }

  if (!results.length) {
    results.push("No strong conflict fragment was clearly visible in the imported sample.");
  }

  return results;
}

function extractEmotionalDynamics(
  summary: string,
  moodBaseline: string,
  emotionStats: Record<string, number>,
  rhythmStats: Record<string, number | string>
): string[] {
  return [
    `Overall baseline from the material: ${moodBaseline}.`,
    `Positive ratio: ${emotionStats.positive}, negative ratio: ${emotionStats.negative}, nostalgic ratio: ${emotionStats.nostalgic}.`,
    `Average reply gap in this sample: ${String(rhythmStats.avgGapMinutes)} minutes, active period: ${String(rhythmStats.activePeriod)}.`,
    summary
  ];
}

function extractMbti(input: string): string | null {
  const match = input.match(/\b([EI][NS][FT][JP])\b/i);
  return match ? match[1].toUpperCase() : null;
}

function extractAttachmentStyle(input: string): string | null {
  const normalized = input.toLowerCase();
  if (normalized.includes("焦虑") || normalized.includes("anxious")) return "anxious";
  if (normalized.includes("回避") || normalized.includes("avoidant")) return "avoidant";
  if (normalized.includes("安全") || normalized.includes("secure")) return "secure";
  if (normalized.includes("混乱") || normalized.includes("disorganized")) return "disorganized";
  return null;
}

function buildLayer0Rules(profile: string, speechHabits: Record<string, number | string>, emotionStats: Record<string, number>): string[] {
  const normalized = profile.toLowerCase();
  const rules = new Set<string>();

  for (const entry of LAYER0_RULES) {
    if (entry.keywords.some((keyword) => normalized.includes(keyword.toLowerCase()))) {
      rules.add(entry.rule);
    }
  }

  const emojiRate = Number(speechHabits.emojiRate || 0);
  const questionRate = Number(speechHabits.questionRate || 0);
  const avgLength = Number(speechHabits.avgLength || 0);

  if (emojiRate >= 0.35) {
    rules.add("Emotion is often softened or amplified through emoji, so the feeling is not just in the words.");
  }

  if (questionRate >= 0.25) {
    rules.add("She uses questions often, not only to ask for facts but to pull attention and emotional confirmation closer.");
  }

  if (avgLength <= 12) {
    rules.add("She often uses short bursts instead of long explanations, especially once the mood is already understood.");
  } else {
    rules.add("When she decides to explain herself, she can become detailed rather than staying at the one-line level.");
  }

  if (emotionStats.negative > emotionStats.positive) {
    rules.add("Tension and dissatisfaction show up clearly in this sample, so her hurt is more likely to surface directly.");
  }

  return [...rules];
}

function buildExampleReplies(contactName: string, analysis: ReturnType<typeof analyzeWechat>): Array<{ scene: string; reply: string }> {
  const favoriteWord = analysis.commonWords[0]?.word || "那个";
  const activePeriod = String(analysis.rhythmStats.activePeriod || "late-night");

  return [
    {
      scene: "有人问她在干嘛",
      reply: `${contactName}：在忙呢，怎么现在想起问我了？`
    },
    {
      scene: "有人说想她了",
      reply: `${contactName}：你也就这种时候才会想起我，对吧？`
    },
    {
      scene: "有人回消息很晚",
      reply: `${contactName}：又消失了。我看到了，就是不想先说而已。`
    },
    {
      scene: "有人问吃什么",
      reply: `${contactName}：别光问我，给两个选项我再回答。`
    },
    {
      scene: `典型活跃时段：${activePeriod}`,
      reply: `${contactName}：这个时间段我一般话最多。`
    }
  ];
}

function buildMemoriesAnalysis(contactName: string, messages: WechatMessage[], analysis: ReturnType<typeof analyzeWechat>): MemoriesAnalysis {
  return {
    overview: `${contactName}'s imported material suggests a ${analysis.moodBaseline} rhythm, with repeated focus on ${analysis.frequencyWords
      .slice(0, 5)
      .map((item) => item.word)
      .join(", ")}.`,
    importantMoments: pickRepresentativeDays(messages),
    dailyRituals: detectGreetingRituals(messages),
    sharedHabits: [
      `Most active period in the available record: ${String(analysis.rhythmStats.activePeriod)}.`,
      `Average message gap within the target speaker sample: ${String(analysis.rhythmStats.avgGapMinutes)} minutes.`
    ],
    preferences: extractPreferenceLines(analysis.frequencyWords),
    conflictPatterns: extractConflictExamples(messages),
    emotionalDynamics: extractEmotionalDynamics(analysis.summary, analysis.moodBaseline, analysis.emotionStats, analysis.rhythmStats)
  };
}

function buildPersonaAnalysis(contactName: string, intake: ExSkillIntake, analysis: ReturnType<typeof analyzeWechat>): PersonaLayerSet {
  const profile = normalizeText(intake.personalityProfile || "");
  const basicInfo = normalizeText(intake.basicInfo || "");
  const mbti = extractMbti(profile);
  const attachment = extractAttachmentStyle(profile);

  return {
    layer0Rules: buildLayer0Rules(profile, analysis.speechHabits, analysis.emotionStats),
    identity: [
      `${contactName} is the target voice reconstructed from the imported material.`,
      basicInfo ? `Background note: ${basicInfo}` : "Background note: not enough manually supplied context yet.",
      mbti ? `Mentioned MBTI: ${mbti}.` : "MBTI: not explicitly supplied.",
      attachment ? `Attachment style implied by the profile: ${attachment}.` : "Attachment style: not explicitly supplied."
    ],
    expressionStyle: [
      `Frequent words: ${analysis.commonWords.slice(0, 8).map((item) => item.word).join(", ") || "not enough signal"}.`,
      `Question rate: ${String(analysis.speechHabits.questionRate)}, exclamation rate: ${String(analysis.speechHabits.exclamationRate)}, emoji rate: ${String(analysis.speechHabits.emojiRate)}.`,
      `Average message length: ${String(analysis.speechHabits.avgLength)} characters; overall tone: ${String(analysis.speechHabits.tone)}.`
    ],
    exampleReplies: buildExampleReplies(contactName, analysis),
    emotionalLogic: [
      `Baseline mood from material: ${analysis.moodBaseline}.`,
      `Positive vs negative expression ratio: ${analysis.emotionStats.positive} / ${analysis.emotionStats.negative}.`,
      `Nostalgic references ratio: ${analysis.emotionStats.nostalgic}.`,
      intake.notes ? `User note: ${normalizeText(intake.notes)}` : "No extra corrective note was supplied during this analysis step."
    ],
    relationshipBehavior: [
      `Response cadence suggests a ${String(analysis.rhythmStats.activePeriod)}-leaning interaction rhythm.`,
      `Love-style proxy from material: intimacy=${String(analysis.loveStyle.intimacy)}, reassurance=${String(analysis.loveStyle.reassurance)}, cadence=${String(analysis.loveStyle.responseCadence)}.`
    ],
    boundaries: [
      "If a later correction says she would not act this way, the correction overrides this draft.",
      "Do not flatten emotionally specific language into generic assistant politeness."
    ]
  };
}

function bulletSection(title: string, lines: string[]): string {
  const safeLines = lines.length ? lines : ["Not enough source material yet."];
  return [`## ${title}`, "", ...safeLines.map((line) => `- ${line}`), ""].join("\n");
}

function buildMemoriesMarkdown(contactName: string, memories: MemoriesAnalysis, intake: ExSkillIntake): string {
  return [
    `# ${contactName} Shared Memories`,
    "",
    "This section stores the relationship-facing details that should be recalled before answering.",
    "",
    bulletSection("Relationship Overview", [
      memories.overview,
      intake.basicInfo ? `Manual background: ${normalizeText(intake.basicInfo)}` : "Manual background: not provided."
    ]),
    bulletSection("Important Moments", memories.importantMoments),
    bulletSection("Daily Rituals", memories.dailyRituals),
    bulletSection("Shared Habits", memories.sharedHabits),
    bulletSection("Preferences", memories.preferences),
    bulletSection("Conflict Patterns", memories.conflictPatterns),
    bulletSection("Emotional Dynamics", memories.emotionalDynamics),
    "## Correction Record",
    "",
    "- None yet."
  ].join("\n");
}

function buildPersonaMarkdown(contactName: string, persona: PersonaLayerSet): string {
  return [
    `# ${contactName} Persona`,
    "",
    bulletSection("Layer 0 - Core Rules", persona.layer0Rules),
    bulletSection("Layer 1 - Identity", persona.identity),
    bulletSection("Layer 2 - Expression Style", persona.expressionStyle),
    "## Layer 2 - Example Replies",
    "",
    ...(persona.exampleReplies.length
      ? persona.exampleReplies.flatMap((item) => [`- ${item.scene}`, `  ${item.reply}`])
      : ["- Not enough material yet."]),
    "",
    bulletSection("Layer 3 - Emotional Logic", persona.emotionalLogic),
    bulletSection("Layer 4 - Relationship Behavior", persona.relationshipBehavior),
    bulletSection("Layer 5 - Boundaries", persona.boundaries),
    "## Correction Record",
    "",
    "- None yet."
  ].join("\n");
}

function buildAnalysis(contactName: string, messages: WechatMessage[], intake: ExSkillIntake): ExSkillAnalysisPayload {
  const baseAnalysis = analyzeWechat(messages, contactName);
  const memories = buildMemoriesAnalysis(contactName, messages, baseAnalysis);
  const persona = buildPersonaAnalysis(contactName, intake, baseAnalysis);
  const memoriesMarkdown = buildMemoriesMarkdown(contactName, memories, intake);
  const personaMarkdown = buildPersonaMarkdown(contactName, persona);
  const skillMarkdown = buildSkillMarkdown(contactName, memoriesMarkdown, personaMarkdown);

  return {
    ...baseAnalysis,
    memories,
    persona,
    memoriesMarkdown,
    personaMarkdown,
    skillMarkdown
  };
}

function writeDraft(draft: ExSkillDraft): void {
  fs.writeFileSync(getDraftPath(draft.id), JSON.stringify(draft, null, 2), "utf8");
}

export function readDraft(draftId: string): ExSkillDraft | null {
  const draftPath = getDraftPath(draftId);
  if (!fs.existsSync(draftPath)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(draftPath, "utf8")) as ExSkillDraft;
}

function writeSnapshot(snapshot: ExSkillSnapshot): void {
  ensureSnapshotDirs(snapshot.personaId);
  fs.writeFileSync(getCurrentSnapshotPath(snapshot.personaId), JSON.stringify(snapshot, null, 2), "utf8");
  fs.writeFileSync(getVersionSnapshotPath(snapshot.personaId, snapshot.version), JSON.stringify(snapshot, null, 2), "utf8");
}

export function readCurrentSnapshot(personaId: string): ExSkillSnapshot | null {
  const snapshotPath = getCurrentSnapshotPath(personaId);
  if (!fs.existsSync(snapshotPath)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(snapshotPath, "utf8")) as ExSkillSnapshot;
}

function readVersionSnapshot(personaId: string, version: string): ExSkillSnapshot | null {
  const snapshotPath = getVersionSnapshotPath(personaId, version);
  if (!fs.existsSync(snapshotPath)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(snapshotPath, "utf8")) as ExSkillSnapshot;
}

function nextVersion(currentVersion?: string): string {
  if (!currentVersion) return "v1";
  const currentNumber = Number(currentVersion.replace(/^v/i, ""));
  if (!Number.isFinite(currentNumber) || currentNumber <= 0) {
    return "v1";
  }
  return `v${currentNumber + 1}`;
}

function buildSourceHash(contact: ContactGroup): string {
  return hashContent(
    `${contact.contactName}::${contact.sourceIds.join("|")}::${contact.files.map((file) => file.rawContent).join("\n")}`
  );
}

async function persistSnapshotToDatabase(
  userId: string,
  snapshot: ExSkillSnapshot,
  participants: Array<{ sourcePath: string; participants: ReturnType<typeof getParticipantStats> }>
) {
  await prisma.persona.update({
    where: { id: snapshot.personaId },
    data: {
      name: snapshot.personaName,
      summary: snapshot.analysis.summary,
      corePrompt: snapshot.skillMarkdown,
      moodBaseline: snapshot.analysis.moodBaseline,
      traits: snapshot.analysis.traits as Prisma.InputJsonValue,
      emotionalModel: snapshot.analysis.emotionalModel as Prisma.InputJsonValue,
      commonWords: snapshot.analysis.commonWords as unknown as Prisma.InputJsonValue,
      speechHabits: snapshot.analysis.speechHabits as Prisma.InputJsonValue,
      loveStyle: snapshot.analysis.loveStyle as Prisma.InputJsonValue,
      frequencyWords: snapshot.analysis.frequencyWords as unknown as Prisma.InputJsonValue
    }
  });

  await prisma.wechatImport.upsert({
    where: { sourceHash: snapshot.sourceHash },
    update: {
      personaId: snapshot.personaId,
      fileName: snapshot.sourcePaths.map((sourcePath) => path.basename(sourcePath)).join(", "),
      fileType: "mixed",
      importMode: snapshot.sourcePaths.length > 1 ? "folder_upload" : "upload",
      messageCount: snapshot.parsedMessages.length,
      participants: participants as unknown as Prisma.InputJsonValue,
      parsedMessages: snapshot.parsedMessages as unknown as Prisma.InputJsonValue,
      emotionStats: snapshot.analysis.emotionStats as Prisma.InputJsonValue,
      rhythmStats: snapshot.analysis.rhythmStats as Prisma.InputJsonValue,
      keywordStats: snapshot.analysis.keywordStats as unknown as Prisma.InputJsonValue,
      personaSnapshot: snapshot as unknown as Prisma.InputJsonValue
    },
    create: {
      personaId: snapshot.personaId,
      fileName: snapshot.sourcePaths.map((sourcePath) => path.basename(sourcePath)).join(", "),
      fileType: "mixed",
      importMode: snapshot.sourcePaths.length > 1 ? "folder_upload" : "upload",
      sourceHash: snapshot.sourceHash,
      messageCount: snapshot.parsedMessages.length,
      participants: participants as unknown as Prisma.InputJsonValue,
      parsedMessages: snapshot.parsedMessages as unknown as Prisma.InputJsonValue,
      emotionStats: snapshot.analysis.emotionStats as Prisma.InputJsonValue,
      rhythmStats: snapshot.analysis.rhythmStats as Prisma.InputJsonValue,
      keywordStats: snapshot.analysis.keywordStats as unknown as Prisma.InputJsonValue,
      personaSnapshot: snapshot as unknown as Prisma.InputJsonValue
    }
  });

  upsertMemoryByKey(userId, `ex-skill:persona:${snapshot.personaId}:memories`, {
    type: "ex_skill_memories",
    summary: snapshot.analysis.summary,
    emotionalTag: "persona",
    importance: 10,
    metadata: {
      personaId: snapshot.personaId,
      version: snapshot.version,
      sourceHash: snapshot.sourceHash,
      sourceHashes: snapshot.sourceHashes,
      contactName: snapshot.contactName,
      messageCount: snapshot.parsedMessages.length
    },
    content: snapshot.memoriesMarkdown
  });

  upsertMemoryByKey(userId, `ex-skill:persona:${snapshot.personaId}:persona`, {
    type: "ex_skill_persona",
    summary: `Runtime persona snapshot for ${snapshot.personaName}`,
    emotionalTag: "persona",
    importance: 10,
    metadata: {
      personaId: snapshot.personaId,
      version: snapshot.version,
      contactName: snapshot.contactName
    },
    content: snapshot.personaMarkdown
  });

  // 生成深度语音画像（口头禅、语气、句尾习惯等）
  try {
    const { buildSpeechImprint, persistSpeechImprint } = await import("./speech-profile");
    const imprint = buildSpeechImprint({
      personaId: snapshot.personaId,
      personaName: snapshot.personaName,
      messages: (snapshot.parsedMessages as Array<{ sender: string; content: string; timestamp?: string }>),
      targetSender: snapshot.contactName || undefined,
    });
    persistSpeechImprint(userId, imprint);
  } catch (err) {
    console.warn("语音画像生成失败:", (err as Error).message);
  }
}

export async function previewWechatImport(files: UploadLike[], clientPaths: string[]) {
  const descriptors = buildDescriptors(files, clientPaths);
  const contacts = groupByContact(descriptors).map<ExSkillPreviewContact>((group) => ({
    contactId: group.contactId,
    contactName: group.contactName,
    fileCount: group.fileCount,
    messageCount: group.messageCount,
    sourcePaths: group.sourcePaths
  }));

  return {
    contacts,
    totalFiles: files.length,
    parsedFiles: descriptors.length,
    totalMessages: descriptors.reduce((sum, item) => sum + item.messages.length, 0)
  };
}

export async function analyzeWechatImport(args: {
  userId: string;
  files: UploadLike[];
  clientPaths: string[];
  intake: ExSkillIntake;
  selectedContactId?: string;
}) {
  const descriptors = buildDescriptors(args.files, args.clientPaths);
  if (!descriptors.length) {
    throw new Error("No chat messages parsed from the uploaded files. Supported formats: .txt, .json, .html");
  }

  const groups = groupByContact(descriptors);
  const selectedGroup = groups.find((group) => group.contactId === args.selectedContactId) || groups[0];
  if (!selectedGroup) {
    throw new Error("Unable to select a contact from the uploaded materials.");
  }

  const persona = await resolvePersona(args.userId, args.intake, selectedGroup.contactName);
  if (!persona) {
    throw new Error("Unable to resolve persona for ex-skill analysis.");
  }

  const mergedMessages = selectedGroup.files.flatMap((file) => file.messages);
  const sourceHash = buildSourceHash(selectedGroup);
  const analysis = buildAnalysis(selectedGroup.contactName, mergedMessages, {
    ...args.intake,
    personaId: persona.id,
    personaName: selectedGroup.contactName
  });

  const draft: ExSkillDraft = {
    id: `draft_${crypto.randomUUID?.() || hashContent(`${persona.id}:${Date.now()}`)}`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: "draft",
    userId: args.userId,
    personaId: persona.id,
    personaName: selectedGroup.contactName,
    contact: {
      contactId: selectedGroup.contactId,
      contactName: selectedGroup.contactName,
      fileCount: selectedGroup.fileCount,
      messageCount: mergedMessages.length,
      sourcePaths: selectedGroup.sourcePaths
    },
    sourceHash,
    parsedMessages: mergedMessages,
    sourceFiles: selectedGroup.files.map((file) => ({
      sourceId: file.sourceId,
      sourcePath: file.sourcePath,
      fileName: file.fileName,
      fileType: file.fileType
    })),
    participants: selectedGroup.files.map((file) => ({
      sourcePath: file.sourcePath,
      participants: file.participants
    })),
    intake: {
      ...args.intake,
      personaId: persona.id,
      personaName: selectedGroup.contactName
    },
    analysis
  };

  writeDraft(draft);
  return draft;
}

export async function analyzeWechatMessages(args: {
  userId: string;
  contactName: string;
  contactId: string;
  sourcePaths: string[];
  messages: WechatMessage[];
  intake: ExSkillIntake;
}) {
  if (!args.messages.length) {
    throw new Error("No chat messages available for analysis.");
  }

  const persona = await resolvePersona(args.userId, args.intake, args.contactName);
  if (!persona) {
    throw new Error("Unable to resolve persona for ex-skill analysis.");
  }

  const sourceHash = hashContent(
    `${args.contactName}::${args.contactId}::${args.sourcePaths.join("|")}::${args.messages
      .map((message) => `${message.timestamp}|${message.sender}|${message.content}`)
      .join("\n")}`
  );

  const analysis = buildAnalysis(args.contactName, args.messages, {
    ...args.intake,
    personaId: persona.id,
    personaName: args.contactName
  });

  const participants = getParticipantStats(args.messages);
  const draft: ExSkillDraft = {
    id: `draft_${crypto.randomUUID?.() || hashContent(`${persona.id}:${Date.now()}`)}`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: "draft",
    userId: args.userId,
    personaId: persona.id,
    personaName: args.contactName,
    contact: {
      contactId: args.contactId,
      contactName: args.contactName,
      fileCount: args.sourcePaths.length,
      messageCount: args.messages.length,
      sourcePaths: args.sourcePaths
    },
    sourceHash,
    parsedMessages: args.messages,
    sourceFiles: args.sourcePaths.map((sourcePath, index) => ({
      sourceId: hashContent(`${sourcePath}:${index}`),
      sourcePath,
      fileName: path.basename(sourcePath),
      fileType: path.extname(sourcePath) || "weflow-cache"
    })),
    participants: [
      {
        sourcePath: args.sourcePaths.join(", "),
        participants
      }
    ],
    intake: {
      ...args.intake,
      personaId: persona.id,
      personaName: args.contactName
    },
    analysis
  };

  writeDraft(draft);
  return draft;
}

function buildSnapshotFromDraft(draft: ExSkillDraft, current?: ExSkillSnapshot | null, override?: Partial<ExSkillSnapshot>): ExSkillSnapshot {
  const now = new Date().toISOString();
  const version = override?.version || nextVersion(current?.version);
  const sourceHashes = Array.from(new Set([...(current?.sourceHashes || []), draft.sourceHash]));

  return {
    personaId: draft.personaId,
    personaName: draft.personaName,
    slug: slugify(draft.personaName),
    version,
    createdAt: current?.createdAt || now,
    updatedAt: now,
    sourceHash: draft.sourceHash,
    sourceHashes,
    contactName: draft.contact.contactName,
    contactId: draft.contact.contactId,
    intake: draft.intake,
    parsedMessages: draft.parsedMessages,
    sourcePaths: draft.contact.sourcePaths,
    analysis: draft.analysis,
    memoriesMarkdown: draft.analysis.memoriesMarkdown,
    personaMarkdown: draft.analysis.personaMarkdown,
    skillMarkdown: draft.analysis.skillMarkdown,
    corrections: current?.corrections || [],
    ...override
  };
}

export async function applyDraft(draftId: string) {
  const draft = readDraft(draftId);
  if (!draft) {
    throw new Error("Draft not found.");
  }

  const current = readCurrentSnapshot(draft.personaId);
  const snapshot = buildSnapshotFromDraft(draft, current);
  writeSnapshot(snapshot);
  await persistSnapshotToDatabase(draft.userId, snapshot, draft.participants);

  draft.status = "applied";
  draft.updatedAt = new Date().toISOString();
  writeDraft(draft);

  const imported = await prisma.wechatImport.findUnique({
    where: { sourceHash: snapshot.sourceHash }
  });

  return {
    draft,
    snapshot,
    import: imported
  };
}

function mergeUniqueMessages(base: WechatMessage[], incoming: WechatMessage[]): WechatMessage[] {
  const seen = new Set<string>();
  const merged: WechatMessage[] = [];

  for (const message of [...base, ...incoming]) {
    const key = `${message.timestamp}::${message.sender}::${message.content}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(message);
  }

  return merged.sort((left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp));
}

export async function mergeWechatIntoPersona(args: {
  userId: string;
  personaId: string;
  files: UploadLike[];
  clientPaths: string[];
  intake?: Partial<ExSkillIntake>;
  selectedContactId?: string;
}) {
  const current = readCurrentSnapshot(args.personaId);
  if (!current) {
    throw new Error("No current ex-skill snapshot exists for this persona.");
  }

  const draft = await analyzeWechatImport({
    userId: args.userId,
    files: args.files,
    clientPaths: args.clientPaths,
    intake: {
      ...current.intake,
      ...(args.intake || {}),
      personaId: args.personaId,
      personaName: current.personaName
    },
    selectedContactId: args.selectedContactId
  });

  const mergedMessages = mergeUniqueMessages(current.parsedMessages, draft.parsedMessages);
  const mergedAnalysis = buildAnalysis(current.contactName, mergedMessages, {
    ...current.intake,
    ...(args.intake || {}),
    personaId: args.personaId,
    personaName: current.personaName
  });

  const mergedDraft: ExSkillDraft = {
    ...draft,
    personaId: args.personaId,
    personaName: current.personaName,
    parsedMessages: mergedMessages,
    sourceHash: hashContent(`${current.sourceHash}::${draft.sourceHash}`),
    intake: {
      ...current.intake,
      ...(args.intake || {}),
      personaId: args.personaId,
      personaName: current.personaName
    },
    analysis: mergedAnalysis,
    contact: {
      ...draft.contact,
      contactName: current.contactName,
      messageCount: mergedMessages.length,
      sourcePaths: Array.from(new Set([...current.sourcePaths, ...draft.contact.sourcePaths]))
    }
  };

  writeDraft(mergedDraft);
  const snapshot = buildSnapshotFromDraft(mergedDraft, current, {
    contactName: current.contactName,
    contactId: current.contactId,
    sourcePaths: Array.from(new Set([...current.sourcePaths, ...draft.contact.sourcePaths])),
    corrections: current.corrections
  });

  writeSnapshot(snapshot);
  await persistSnapshotToDatabase(args.userId, snapshot, draft.participants);

  return {
    draft: mergedDraft,
    snapshot,
    patchSummary: {
      previousVersion: current.version,
      nextVersion: snapshot.version,
      previousMessageCount: current.parsedMessages.length,
      nextMessageCount: snapshot.parsedMessages.length,
      addedMessages: snapshot.parsedMessages.length - current.parsedMessages.length,
      sourcePathsAdded: draft.contact.sourcePaths
    }
  };
}

function replaceCorrectionPlaceholder(markdown: string, line: string): string {
  if (markdown.includes("- None yet.")) {
    return markdown.replace("- None yet.", line);
  }
  return `${markdown}\n${line}`;
}

function inferCorrectionTarget(target: string | undefined, wrong: string, correct: string): "memories" | "persona" {
  if (target === "memories" || target === "persona") {
    return target;
  }

  const combined = `${wrong} ${correct}`.toLowerCase();
  if (/(date|time|where|when|eat|food|trip|gift|纪念|日期|地点|吃|旅行|礼物|聊天记录)/i.test(combined)) {
    return "memories";
  }
  return "persona";
}

export async function applyCorrection(args: {
  userId: string;
  personaId: string;
  scene: string;
  wrong: string;
  correct: string;
  target?: "memories" | "persona";
}) {
  const current = readCurrentSnapshot(args.personaId);
  if (!current) {
    throw new Error("No current ex-skill snapshot exists for this persona.");
  }

  const appliedTarget = inferCorrectionTarget(args.target, args.wrong, args.correct);
  const line = `- [${args.scene || "General"}] Not "${normalizeText(args.wrong)}", but "${normalizeText(args.correct)}".`;
  const correction: ExSkillCorrection = {
    createdAt: new Date().toISOString(),
    target: appliedTarget,
    scene: args.scene || "General",
    wrong: normalizeText(args.wrong),
    correct: normalizeText(args.correct)
  };

  const memoriesMarkdown =
    appliedTarget === "memories" ? replaceCorrectionPlaceholder(current.memoriesMarkdown, line) : current.memoriesMarkdown;
  const personaMarkdown =
    appliedTarget === "persona" ? replaceCorrectionPlaceholder(current.personaMarkdown, line) : current.personaMarkdown;
  const skillMarkdown = buildSkillMarkdown(current.personaName, memoriesMarkdown, personaMarkdown);

  const snapshot: ExSkillSnapshot = {
    ...current,
    version: nextVersion(current.version),
    updatedAt: new Date().toISOString(),
    memoriesMarkdown,
    personaMarkdown,
    skillMarkdown,
    corrections: [...current.corrections, correction],
    analysis: {
      ...current.analysis,
      memoriesMarkdown,
      personaMarkdown,
      skillMarkdown
    }
  };

  writeSnapshot(snapshot);
  await persistSnapshotToDatabase(args.userId, snapshot, [
    {
      sourcePath: snapshot.sourcePaths.join(", "),
      participants: getParticipantStats(snapshot.parsedMessages)
    }
  ]);

  return {
    snapshot,
    correction
  };
}

export function listSnapshotVersions(personaId: string) {
  const versionsDir = path.join(getPersonaSnapshotDir(personaId), "versions");
  if (!fs.existsSync(versionsDir)) {
    return [];
  }

  return fs
    .readdirSync(versionsDir)
    .filter((entry) => entry.endsWith(".json"))
    .map((entry) => {
      const snapshot = JSON.parse(fs.readFileSync(path.join(versionsDir, entry), "utf8")) as ExSkillSnapshot;
      return {
        version: snapshot.version,
        updatedAt: snapshot.updatedAt,
        sourceHash: snapshot.sourceHash,
        messageCount: snapshot.parsedMessages.length,
        correctionCount: snapshot.corrections.length
      };
    })
    .sort((left, right) => right.version.localeCompare(left.version, undefined, { numeric: true }));
}

export async function rollbackSnapshot(args: {
  userId: string;
  personaId: string;
  version: string;
}) {
  const current = readCurrentSnapshot(args.personaId);
  if (!current) {
    throw new Error("No current ex-skill snapshot exists for this persona.");
  }

  const target = readVersionSnapshot(args.personaId, args.version);
  if (!target) {
    throw new Error("Requested version snapshot was not found.");
  }

  const restored: ExSkillSnapshot = {
    ...target,
    version: nextVersion(current.version),
    updatedAt: new Date().toISOString(),
    rollbackFrom: args.version
  };

  writeSnapshot(restored);
  await persistSnapshotToDatabase(args.userId, restored, [
    {
      sourcePath: restored.sourcePaths.join(", "),
      participants: getParticipantStats(restored.parsedMessages)
    }
  ]);

  return {
    previousVersion: current.version,
    restoredFrom: args.version,
    snapshot: restored
  };
}
