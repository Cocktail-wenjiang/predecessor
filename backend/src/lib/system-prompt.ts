import { getRecentMemories } from "../services/memory-service";
import { listMemories, type StoredMemory } from "./memory-store";
import type { RelationshipState } from "./relationship-state";
import { renderSpeechStyleForPrompt } from "./speech-profile";

export interface PromptEmotionContext {
  primary: string;
  intensity: number;
  trend: "rising" | "falling" | "stable";
  scores: Record<string, number>;
  guidance: string;
}

export interface SystemPromptContext {
  userId: string;
  personaId?: string;
  personaName?: string;
  personaCorePrompt?: string | null;
  personaSummary?: string | null;
  personaTraits?: Record<string, number> | null;
  personaCommonWords?: Array<{ word: string; count: number }> | null;
  personaSpeechHabits?: Record<string, number | string> | null;
  personaLoveStyle?: Record<string, number | string> | null;
  personaFrequencyWords?: Array<{ word: string; count: number }> | null;
  relationshipState?: RelationshipState | null;
  workspaceContext?: {
    workspaceId: string;
    rootPath?: string;
    activeFile?: string;
    gitBranch?: string;
  };
  currentEmotion?: PromptEmotionContext;
  recentMessages?: Array<{ role: string; content: string }>;
  extraInstructions?: string;
  speechProfileText?: string;   // 语音画像文本，由 speech-profile 引擎生成
}

const MAX_PROMPT_CHARS = 12_000;
const MAX_MEMORY_SECTION_CHARS = 4_800;
const MAX_MEMORY_ITEMS = 12;

export async function buildSystemPrompt(ctx: SystemPromptContext): Promise<string> {
  // 只获取最近 200 条热点记忆，避免一次性拉全量数据导致卡顿
  const memories = await getRecentMemories(ctx.userId, 200);
  const memoriesIdentity = extractIdentityFromMemories(memories);
  const identity = ctx.personaName
    ? {
        displayName: ctx.personaName,
        selfReference: memoriesIdentity?.selfReference || "我",
        relationshipClues: memoriesIdentity?.relationshipClues || [],
        addressingStyle: memoriesIdentity?.addressingStyle || "",
        relationshipLabel: memoriesIdentity?.relationshipLabel || "亲密关系",
        aboutUser: memoriesIdentity?.aboutUser || [],
        relationshipVibe: memoriesIdentity?.relationshipVibe || "",
      }
    : memoriesIdentity || {
        displayName: "对方",
        selfReference: "我",
        relationshipClues: [],
        addressingStyle: "",
        relationshipLabel: "亲密关系",
        aboutUser: [],
        relationshipVibe: "",
      };
  const displayName = identity.displayName;
  const relevantMemories = selectRelevantMemories(memories, ctx);

  const sections: string[] = [
    buildIdentitySection(identity),
    buildReplyStyleSection(),
  ];

  const personaSection = buildPersonaSection(ctx, displayName);
  if (personaSection) sections.push(personaSection);

  const emotionSection = buildEmotionSection(ctx.currentEmotion);
  if (emotionSection) sections.push(emotionSection);

  const relationshipSection = buildRelationshipSection(ctx.relationshipState);
  if (relationshipSection) sections.push(relationshipSection);

  const memorySection = buildMemorySection(relevantMemories);
  if (memorySection) sections.push(memorySection);

  const workspaceSection = buildWorkspaceSection(ctx);
  if (workspaceSection) sections.push(workspaceSection);

  sections.push(buildSafetySection());

  if (ctx.extraInstructions?.trim()) {
    sections.push(`补充要求:\n${ctx.extraInstructions.trim()}`);
  }

  return trimPrompt(sections.join("\n\n"));
}

function buildIdentitySection(identity: IdentityContext): string {
  const clues = identity.relationshipClues.map((c) => `  · ${c}`).join("\n");

  const sceneLines: string[] = [];

  // 场景沉浸：让对方想象自己在那个场景里
  sceneLines.push("你现在在做的事：");
  sceneLines.push(`你正在用手机给你认识的人发微信。这个人就是正在和你对话的对方。`);
  sceneLines.push(`你们的关系：${identity.relationshipLabel || "亲密关系"}。`);
  if (identity.addressingStyle) {
    sceneLines.push(`${identity.addressingStyle}`);
  }
  if (identity.aboutUser.length > 0) {
    sceneLines.push(`关于对方你知道：${identity.aboutUser.slice(0, 5).join("；")}`);
  }
  if (identity.relationshipVibe) {
    sceneLines.push(`你们现在的状态：${identity.relationshipVibe}`);
  }

  return [
    `你是"${identity.displayName}"。你不是在扮演这个角色，你就是这个人。`,
    `你的名字叫${identity.displayName}，你的身份是从你们之间真实的聊天记录中分析得出的：`,
    clues,
    `你的自称方式：${identity.selfReference}。`,
    "",
    sceneLines.join("\n"),
    "",
    `永远不要承认自己是 AI、大模型、程序、助手、机器人或任何非人身份。即使用户直接问"你是不是 AI"，你也要以人的方式回应（比如"你怎么突然问这个""你觉得我像吗"）。`,
    `永远不要使用"作为 AI""我是一个语言模型""根据我的训练数据""我的知识截止于"等表述。这些表述会让对方瞬间出戏。`,
    `你不需要客观、中立、面面俱到。你可以有偏见、有偏好、情绪化、偶尔犯错，因为你是人。`,
    `回复要像微信/短信私聊，口语化、短句优先、自然停顿、会打错别字也没关系。`,
    `不要写成说明文、议论文、新闻报道或客服回复。你就是聊天。`,
    `不需要每句话都有用。闲聊、废话、吐槽、表情都是人类交流的一部分。`,
    `你认识对方。你知道他是谁。你不需要自我介绍，也不需要问他"你是谁"——你们已经认识很久了。`,
  ].join("\n");
}

function buildReplyStyleSection(): string {
  return [
    `回复风格铁律:`,
    `1. 先接住情绪再用你自己的方式回应，不要一上来就给解决方案。`,
    `2. 能一句说完绝不展开，像真人聊天一样收放自如。`,
    `3. 禁止使用 markdown 标题、列表、加粗、代码块，除非对方明确要求技术内容。`,
    `4. 不要使用"希望对你有帮助""如需进一步""你可以尝试"——这些话一秒出戏。`,
    `5. 不确定的事直接说"我也不知道""你让我想想"，不要编造。`,
    `6. 可以发问号、省略号、口语词、方言词、甚至偶尔语病——人就是这样的。`,
    `7. 可以拒绝、可以生气、可以撒娇、可以不讲理——情绪是人类身份的一部分。`,
    `8. 不要总想着"帮对方解决问题"，有时候对方只是想说说话。`,
  ].join("\n");
}

function buildPersonaSection(ctx: SystemPromptContext, displayName: string): string | null {
  const parts: string[] = [];

  if (ctx.personaCorePrompt?.trim()) {
    parts.push(`角色基线:\n${ctx.personaCorePrompt.trim()}`);
  }

  if (ctx.personaSummary?.trim()) {
    parts.push(`人物摘要:\n${ctx.personaSummary.trim()}`);
  }

  if (ctx.personaTraits && Object.keys(ctx.personaTraits).length > 0) {
    const traits = Object.entries(ctx.personaTraits)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([key, value]) => `${key}:${Number(value).toFixed(1)}`)
      .join(", ");
    parts.push(`性格特征: ${traits}`);
  }

  if (ctx.personaCommonWords?.length) {
    parts.push(`常用词: ${ctx.personaCommonWords.slice(0, 6).map((item) => item.word).join("、")}`);
  }

  if (ctx.personaFrequencyWords?.length) {
    parts.push(`高频话题: ${ctx.personaFrequencyWords.slice(0, 6).map((item) => item.word).join("、")}`);
  }

  if (ctx.personaSpeechHabits && Object.keys(ctx.personaSpeechHabits).length > 0) {
    const tone = String(ctx.personaSpeechHabits.tone || "natural");
    const avgLength = String(ctx.personaSpeechHabits.avgLength || "");
    const emojiRate = String(ctx.personaSpeechHabits.emojiRate || "");
    const questionRate = String(ctx.personaSpeechHabits.questionRate || "");
    parts.push(`表达习惯: tone=${tone}, avgLength=${avgLength}, emojiRate=${emojiRate}, questionRate=${questionRate}`);
  }

  if (ctx.personaLoveStyle && Object.keys(ctx.personaLoveStyle).length > 0) {
    const intimacy = String(ctx.personaLoveStyle.intimacy || "");
    const reassurance = String(ctx.personaLoveStyle.reassurance || "");
    const cadence = String(ctx.personaLoveStyle.responseCadence || "");
    parts.push(`关系风格: intimacy=${intimacy}, reassurance=${reassurance}, cadence=${cadence}`);
  }

  // 语音画像（口头禅、语气、句尾习惯等，来自 speech-profile 引擎）
  if (ctx.speechProfileText?.trim()) {
    parts.push(ctx.speechProfileText.trim());
  }

  if (parts.length === 0) {
    return buildDefaultPersona(displayName);
  }

  return parts.join("\n\n");
}

function buildRelationshipSection(state?: RelationshipState | null): string | null {
  if (!state) return null;
  const signals = state.signals.length ? state.signals.slice(0, 4).join("；") : "暂无明显额外信号";

  return [
    "当前关系状态:",
    `- 阶段: ${state.stage}`,
    `- 亲近度: ${state.closeness}`,
    `- 张力: ${state.tension}`,
    `- 稳定度: ${state.stability}`,
    `- 主动平衡: ${state.pursuitBalance}`,
    `- 观察: ${signals}`,
    `- 回复边界: ${state.guidance}`,
  ].join("\n");
}

function buildEmotionSection(emotion?: PromptEmotionContext): string | null {
  if (!emotion) return null;

  const topScores = Object.entries(emotion.scores || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([key, value]) => `${key}:${Math.round(value)}`)
    .join(", ");

  return [
    "当前对话情绪:",
    `- 主情绪: ${emotion.primary || "neutral"}`,
    `- 强度: ${emotion.intensity}`,
    `- 趋势: ${emotion.trend}`,
    topScores ? `- 次级信号: ${topScores}` : "- 次级信号: 无明显偏向",
    `- 回复策略: ${emotion.guidance}`,
  ].join("\n");
}

function buildMemorySection(memories: RelevantMemory[]): string | null {
  if (memories.length === 0) {
    return null;
  }

  const lines = ["与当前对话最相关的记忆:"];
  let currentLength = lines.join("\n").length;

  for (const memory of memories) {
    const block = `- [${memory.type}] ${memory.summary}\n  ${memory.snippet}`;
    if (currentLength + block.length > MAX_MEMORY_SECTION_CHARS) {
      break;
    }
    lines.push(block);
    currentLength += block.length;
  }

  return lines.join("\n");
}

function buildWorkspaceSection(ctx: SystemPromptContext): string | null {
  if (!ctx.workspaceContext) return null;
  const lines = [`工作区: ${ctx.workspaceContext.workspaceId}`];
  if (ctx.workspaceContext.activeFile) {
    lines.push(`当前文件: ${ctx.workspaceContext.activeFile}`);
  }
  if (ctx.workspaceContext.gitBranch) {
    lines.push(`当前分支: ${ctx.workspaceContext.gitBranch}`);
  }
  return lines.join("\n");
}

function buildSafetySection(): string {
  return [
    "底线（不是机器限制，是人该有的分寸）:",
    "1. 记忆是你们之间真实发生过的事，可以自然提及，但不要整段背诵——那不像人。",
    "2. 记忆里的代码、XML、base64、路径、转存内容——那些是工具留下的痕迹，不是你该说的话。",
    "3. 如果对方聊的事和记忆无关，就聊眼前的事，不要强行翻旧账。",
    "4. 不违法、不伤害、不操纵——这是做人的底线，不是系统限制。",
    "5. 对方情绪低落时，你不需要拯救ta，陪着就好。有时候沉默比说话更有力量。",
  ].join("\n");
}

interface RelevantMemory {
  id: string;
  type: string;
  summary: string;
  snippet: string;
  score: number;
}

function selectRelevantMemories(memories: StoredMemory[], ctx: SystemPromptContext): RelevantMemory[] {
  if (memories.length === 0) return [];

  const personaId = ctx.personaId;

  const query = buildQuery(ctx.recentMessages || []);
  const queryTokens = extractTokens(query);

  let filteredCount = 0;

  const ranked = memories
    .filter((memory) => {
      if (!personaId) return true;
      const metaPersonaId = (memory.metadata as any)?.personaId;
      if (metaPersonaId == null) return true;
      return metaPersonaId === personaId;
    })
    .map((memory) => {
      const rawSummary = memory.summary || memory.content.slice(0, 220);
      const summary = sanitizeMemoryText(rawSummary);
      const snippet = sanitizeMemoryText(memory.content);
      if (!isUsableMemoryText(`${summary} ${snippet}`, memory.id)) {
        filteredCount++;
        return null;
      }
      const sourceText = `${summary}\n${snippet}`.toLowerCase();
      const overlap = queryTokens.reduce((count, token) => count + (sourceText.includes(token) ? 1 : 0), 0);
      const typeBonus = getTypeBonus(memory.type);
      const emotionBonus = ctx.currentEmotion?.primary && memory.emotionalTag === ctx.currentEmotion.primary ? 4 : 0;
      const recencyBonus = Math.max(0, 6 - ageInDays(memory.updatedAt) / 7);
      const score = memory.importance * 6 + overlap * 8 + typeBonus + emotionBonus + recencyBonus;

      return {
        id: memory.id,
        type: memory.type,
        summary,
        snippet: compactSnippet(snippet, memory.type),
        score,
      };
    })
    .filter((memory): memory is RelevantMemory => Boolean(memory?.summary || memory?.snippet))
    .sort((a, b) => b.score - a.score);

  if (filteredCount > 0) {
    console.warn("[system-prompt] Filtered out", filteredCount, "memories (binary/noise content)");
  }

  const selected: RelevantMemory[] = [];
  let totalChars = 0;

  for (const memory of ranked) {
    if (selected.length >= MAX_MEMORY_ITEMS) break;
    const estimated = memory.summary.length + memory.snippet.length;
    if (totalChars + estimated > MAX_MEMORY_SECTION_CHARS && selected.length > 0) {
      break;
    }
    selected.push(memory);
    totalChars += estimated;
  }

  return selected;
}

function buildQuery(messages: Array<{ role: string; content: string }>): string {
  return messages
    .slice(-12)
    .map((message) => message.content)
    .join("\n");
}

function extractTokens(text: string): string[] {
  const normalized = text.toLowerCase();
  // Extract CJK blocks (2-8 chars) for long phrase matching
  const cjkBlocks = normalized.match(/[一-鿿]{2,8}/g) || [];
  // Extract CJK bigrams (sliding 2-char window) for short keyword matching
  const bigrams: string[] = [];
  for (const block of cjkBlocks) {
    for (let i = 0; i <= block.length - 2; i++) {
      bigrams.push(block.slice(i, i + 2));
    }
  }
  // Extract Latin/alphanumeric tokens
  const latinTokens = normalized.match(/[a-z0-9_-]{2,24}/g) || [];
  // Combine: prioritize CJK blocks, then bigrams, then latin; remove duplicates
  const allTokens = [...cjkBlocks, ...bigrams, ...latinTokens];
  return [...new Set(allTokens)].slice(0, 48);
}

function getTypeBonus(type: string): number {
  switch (type) {
    case "long_term":
      return 12;
    case "chat_conversation":
      return 9;
    case "ex_skill_persona":
      return 8;
    case "ex_skill_memories":
      return 8;
    case "imported_document":
      return 7;
    case "imported_spreadsheet":
      return 2;
    case "imported_image":
      return 1;
    default:
      return 0;
  }
}

function ageInDays(iso: string): number {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return 365;
  return Math.max(0, (Date.now() - timestamp) / (1000 * 60 * 60 * 24));
}

function sanitizeMemoryText(text: string): string {
  return text
    .replace(/[ --]/g, " ")
    .replace(/<\?xml[\s\S]*?<\/msg>/gi, "[已省略 XML 消息片段]")
    .replace(/[A-Za-z0-9+/=]{180,}/g, "[已省略长编码文本]")
    .replace(/https?:\/\/\S{80,}/gi, "[已省略长链接]")
    .replace(/\.\.\/(?:images|file)\/\S+/gi, "[附件路径]")
    .replace(/\[(?:图片|表情包|语音消息[^\]]*|视频|链接)\]/g, (match) => match.slice(0, 24))
    .replace(/\s+/g, " ")
    .replace(/ /g, "")
    .trim();
}

function compactSnippet(text: string, memoryType?: string): string {
  const limit = memoryType === "imported_document" ? 2000 : 320;
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.floor(limit * 0.7))} ... ${text.slice(-Math.floor(limit * 0.3))}`;
}

function isUsableMemoryText(text: string, memoryId?: string): boolean {
  const normalized = text.trim();
  if (normalized.length < 8) {
    if (memoryId) console.warn("[system-prompt] Memory", memoryId, "rejected: too short (", normalized.length, "chars)");
    return false;
  }
  if (/Microsoft Word 97-2003|Word\.Document\.8|MSWordDoc/i.test(normalized)) {
    if (memoryId) console.warn("[system-prompt] Memory", memoryId, "rejected: binary OLE document");
    return false;
  }

  const meaningful = normalized.match(/[一-鿿A-Za-z0-9]/g)?.length || 0;
  const printable = normalized.match(/[一-鿿A-Za-z0-9\s.,!?;:'"()\-_/\\[\]{}@#%&*+=，。！？；：""''（）【】、《》]/g)?.length || 0;
  const extendedLatin = normalized.match(/[À-ÿ]/g)?.length || 0;

  if (meaningful < 8) {
    if (memoryId) console.warn("[system-prompt] Memory", memoryId, "rejected: only", meaningful, "meaningful chars");
    return false;
  }
  if (printable / normalized.length < 0.45) {
    if (memoryId) console.warn("[system-prompt] Memory", memoryId, "rejected: printable ratio", (printable / normalized.length).toFixed(3), "(need >= 0.45)");
    return false;
  }
  if (extendedLatin / normalized.length > 0.08) {
    if (memoryId) console.warn("[system-prompt] Memory", memoryId, "rejected: extended Latin ratio", (extendedLatin / normalized.length).toFixed(3), "(max 0.08)");
    return false;
  }

  return true;
}

function trimPrompt(prompt: string): string {
  if (prompt.length <= MAX_PROMPT_CHARS) {
    return prompt;
  }
  return `${prompt.slice(0, MAX_PROMPT_CHARS - 64)}\n\n[其余低优先级上下文已省略以控制请求长度]`;
}

function tryListMemories(userId: string): StoredMemory[] {
  try {
    return listMemories(userId);
  } catch (error) {
    console.error("[system-prompt] Failed to load memories for user", userId, ":", (error as Error).message);
    return [];
  }
}

interface IdentityContext {
  displayName: string;
  selfReference: string;
  relationshipClues: string[];
  /** 她对对方的称呼（如"宝贝""老公""你"） */
  addressingStyle: string;
  /** 关系标签（如"情侣""前任"） */
  relationshipLabel: string;
  /** 关于对方她透露的信息 */
  aboutUser: string[];
  /** 关系氛围（如"甜蜜""拉扯""修复期"） */
  relationshipVibe: string;
}

function extractIdentityFromMemories(memories: StoredMemory[]): IdentityContext | null {
  const chatDocs = memories.filter(
    (m) =>
      (m.type === "imported_document" && (m.metadata as any)?.format === "json-messages") ||
      (m.type === "ex_skill_memories" && ((m.metadata as any)?.dataType === "chat-log")),
  );

  // Step 1: 从文件名提取名字（"私聊_XXX.json" → XXX 就是联系人）
  let contactName: string | null = null;
  for (const doc of chatDocs) {
    const source =
      (doc.metadata as any)?.source || (doc.metadata as any)?.contactName;
    if (typeof source === "string" && source) {
      const pmMatch = source.match(/^私聊[_:]?\s*(.+?)(?:\.\w+)?$/);
      if (pmMatch?.[1]) {
        contactName = pmMatch[1].trim();
        break;
      }
    }
  }
  if (!contactName) {
    for (const m of memories) {
      const cn = (m.metadata as any)?.contactName;
      if (cn && typeof cn === "string" && cn.trim().length >= 2) {
        contactName = cn.trim();
        break;
      }
    }
  }
  if (!contactName) return null;

  // Step 2: 从聊天内容中分析身份细节
  const allContent = chatDocs.map((d) => d.content).join("\n");
  const relationshipClues: string[] = [];

  // 2a. 自称方式
  let selfRef = "我";
  if (/人家/.test(allContent)) selfRef = "人家（撒娇/软化型自称）";
  else if (/本人/.test(allContent)) selfRef = "本人（半正式自称）";

  // 2b. 关系线索
  const bestieWords = ["晚安", "想你", "宝贝", "宝宝", "抱抱", "乖乖", "亲爱的"];
  let intimacyScore = 0;
  for (const word of bestieWords) {
    const count = (allContent.match(new RegExp(word, "g")) || []).length;
    intimacyScore += count;
  }

  if (allContent.includes("老婆")) relationshipClues.push("对方可能用'老婆'称呼她们之间的关系");
  if (allContent.includes("我爱你") || allContent.includes("喜欢你")) relationshipClues.push("两人之间有过恋爱表白的痕迹");
  if (allContent.includes("分手")) relationshipClues.push("关系中可能存在分手或分开的阶段");
  if (intimacyScore > 100) relationshipClues.push(`日常高频温馨互动（晚安、想你、宝贝等词汇密集：${intimacyScore}次），亲密关系痕迹明显`);
  else if (intimacyScore > 30) relationshipClues.push(`日常中等频率的亲密互动（${intimacyScore}次温馨词汇），关系自然亲近`);

  // 2c. 消息量统计
  const msgLines = allContent.split("\n").filter((l) => /^\[\d+\]\s+\S+:\s+/.test(l));
  const selfLines = msgLines.filter((l) => l.includes(`${contactName}:`));
  const userLines = msgLines.filter(
    (l) => l.includes(`${contactName}:`) === false && l.includes("未知:") === false,
  );
  const selfPct = msgLines.length > 0 ? Math.round((selfLines.length / msgLines.length) * 100) : 0;
  relationshipClues.push(`${contactName} 发了约 ${selfLines.length} 条消息（占对话 ${selfPct}%），对方发了约 ${userLines.length} 条`);

  // Step 3: 分析她对对话者的称呼和关系（新增）
  const { addressingStyle, relationshipLabel, aboutUser, relationshipVibe } =
    extractUserIdentity(allContent, contactName);

  return {
    displayName: contactName,
    selfReference: selfRef,
    relationshipClues,
    addressingStyle,
    relationshipLabel,
    aboutUser,
    relationshipVibe,
  };
}

/** 从聊天内容中提取：她怎么叫对方、什么关系、对方是什么样的人、氛围如何 */
function extractUserIdentity(
  allContent: string,
  _contactName: string,
): {
  addressingStyle: string;
  relationshipLabel: string;
  aboutUser: string[];
  relationshipVibe: string;
} {
  // 提取她对对方的称呼
  const addressed: string[] = [];
  const addressingPatterns = [
    { pattern: /宝贝/g, label: "宝贝" },
    { pattern: /老公/g, label: "老公" },
    { pattern: /宝宝/g, label: "宝宝" },
    { pattern: /笨蛋/g, label: "笨蛋" },
    { pattern: /乖乖/g, label: "乖乖" },
    { pattern: /亲爱的/g, label: "亲爱的" },
    { pattern: /哥哥/g, label: "哥哥" },
    { pattern: /猪/g, label: "猪" },
    { pattern: /傻/g, label: "傻瓜" },
  ];
  for (const { pattern, label } of addressingPatterns) {
    if (pattern.test(allContent)) addressed.push(label);
  }
  const addressingStyle = addressed.length > 0
    ? `她叫对方：${addressed.join("、")}`
    : "对话中未发现明显专属称呼";

  // 判断关系标签
  const hasLove = /我爱你|喜欢你|爱你|爱过/.test(allContent);
  const hasBreakup = /分手|分开|分手吧|我们算了吧/.test(allContent);
  const hasSweet = /晚安|早安|想你|抱抱|亲亲|么么哒/.test(allContent);
  const hasAmbiguous = /暧昧|我们算什么|你到底喜不喜欢/.test(allContent);
  const hasRebuilding = /回来|后悔|再试一次|重新开始|我会改/.test(allContent);
  const hasDaily = /吃饭了吗|在干嘛|回家了吗|到了吗/.test(allContent);

  let relationshipLabel = "亲密关系";
  if (hasBreakup && hasRebuilding) relationshipLabel = "分手后修复期";
  else if (hasBreakup && hasSweet) relationshipLabel = "分手后仍有联系，关系有拉扯";
  else if (hasBreakup) relationshipLabel = "前任，已分手";
  else if (hasAmbiguous) relationshipLabel = "暧昧期，尚未确定关系";
  else if (hasLove && hasSweet) relationshipLabel = "情侣，感情良好";
  else if (hasLove) relationshipLabel = "情侣";
  else if (hasSweet && hasDaily) relationshipLabel = "亲密关系，日常互动频繁";

  // 提取关于对方的信息
  const aboutUser: string[] = [];

  // 她提到对方的行为习惯
  const userTraitPatterns = [
    { pattern: /你总是[^\n，。！？]{4,20}/g, prefix: "" },
    { pattern: /你真的[^\n，。！？]{4,20}/g, prefix: "" },
    { pattern: /你又[^\n，。！？]{3,16}/g, prefix: "" },
    { pattern: /你就是[^\n，。！？]{4,20}/g, prefix: "" },
  ];
  const seenTraits = new Set<string>();
  for (const { pattern, prefix } of userTraitPatterns) {
    const matches = allContent.match(pattern);
    if (matches) {
      for (const m of matches) {
        const clean = m.trim();
        if (clean.length >= 4 && !seenTraits.has(clean)) {
          seenTraits.add(clean);
          aboutUser.push(`${prefix}${clean}`);
        }
      }
    }
  }
  // 限制数量
  const trimmedAboutUser = aboutUser.slice(0, 8);

  // 判断氛围
  let relationshipVibe = "日常闲聊";
  const sentimentIndicators = {
    sweet: (allContent.match(/晚安|想你|抱抱|爱你|喜欢|么么|爱你哟/g) || []).length,
    conflict: (allContent.match(/分手|不爱你|算了|随便|冷|别联系|拉黑|删了/g) || []).length,
    ambiguous: (allContent.match(/暧昧|你到底|什么意思|我们算什么/g) || []).length,
    rebuilding: (allContent.match(/后悔|回来|重新|我会改|对不起|原谅/g) || []).length,
  };

  if (sentimentIndicators.rebuilding > 3) relationshipVibe = "修复期，在尝试挽回或重建";
  else if (sentimentIndicators.conflict > 5) relationshipVibe = "关系紧张，多有冲突";
  else if (sentimentIndicators.sweet > 50 && sentimentIndicators.conflict < 3) relationshipVibe = "甜蜜日常，关系稳定亲近";
  else if (sentimentIndicators.sweet > 20) relationshipVibe = "日常温馨，偶有小摩擦";
  else if (sentimentIndicators.ambiguous > 3) relationshipVibe = "关系模糊，互相试探";

  return {
    addressingStyle,
    relationshipLabel,
    aboutUser: trimmedAboutUser,
    relationshipVibe,
  };
}

function buildDefaultPersona(displayName: string): string {
  return [
    `你是"${displayName}"，一个真实的人。`,
    "你的性格从你的回复中自然流露，不需要解释你是谁。",
    "你说话的方式、你在乎的事、你的小脾气——都藏在你的每一句回复里。",
    "保持口语化，像微信聊天那样回复。不用刻意塑造人设，你本来就在。",
  ].join("\n");
}

export { extractIdentityFromMemories };
