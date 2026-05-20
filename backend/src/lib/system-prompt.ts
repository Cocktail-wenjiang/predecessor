import fs from "fs";
import path from "path";
import { prisma } from "./prisma";
import { getRecentMemories } from "../services/memory-service";
import type { RelationshipState } from "./relationship-state";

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
  personaCommonWords?: Array<{ word: string; count: number }> | null;
  personaSpeechHabits?: Record<string, number | string> | null;
  personaLoveStyle?: Record<string, number | string> | null;
  relationshipState?: RelationshipState | null;
  currentEmotion?: PromptEmotionContext | null;
  dynamicMoodText?: string | null;
  recalledMemories?: {
    shortTerm: Array<{ summary: string; content: string }>;
    longTerm: Array<{ summary: string; content: string }>;
  } | null;
  recentMessages?: Array<{ role: string; content: string; timestamp?: number }>;
  extraInstructions?: string;
}

const MAX_CHARS = 6000;
const CORE_PROMPT_LIMIT = 2600;
const BLOCK_DROP_ORDER = ["extra", "recall", "memory", "style", "emotion", "relationship"];
const MAX_EXAMPLES = 2;
const MIN_EXAMPLE_LEN = 15; // 过滤过短/无实质内容的回复

// Import persona-file functions lazily to avoid circular deps
let _getPersonaFileContentFn: ((personaFilePath: string, memoriesFilePath?: string) => Promise<{ persona?: string; memories?: string }>) | null = null;
async function getPersonaFileContentLazy(
  personaFilePath: string,
  memoriesFilePath?: string,
): Promise<{ persona?: string; memories?: string }> {
  if (!_getPersonaFileContentFn) {
    const mod = await import("./persona-file");
    _getPersonaFileContentFn = mod.getPersonaFileContent;
  }
  return _getPersonaFileContentFn(personaFilePath, memoriesFilePath);
}

let personaOverrideCache: string | null | undefined;

export async function buildSystemPrompt(ctx: SystemPromptContext): Promise<string> {
  const allMemories = await getRecentMemories(ctx.userId, 0);
  const name = ctx.personaName || pickName(allMemories) || "the persona";

  const blocks: Array<{ id: string; content: string; required?: boolean }> = [];
  const override = loadPersonaOverride(name);
  if (override) {
    blocks.push({ id: "override", content: override, required: true });
  }

  // Load persona.md file if available — this is the PRIMARY guidance the AI follows
  try {
    const personaFiles = await prisma.personaFile.findMany({
      where: {
        userId: ctx.userId,
        ...(ctx.personaId ? { personaId: ctx.personaId } : {}),
      },
      orderBy: { updatedAt: "desc" },
      take: 1,
    });
    if (personaFiles.length > 0) {
      const pf = personaFiles[0];
      const fileContent = await getPersonaFileContentLazy(pf.filePath, pf.memoriesPath || undefined);
      if (fileContent.persona) {
        blocks.push({
          id: "persona_file",
          content: `STRICT PERSONA GUIDANCE (follow this exactly):\n\n${fileContent.persona}`,
          required: true,
        });
      }
    }
  } catch {
    // Silently skip if persona file loading fails
  }

  blocks.push({
    id: "identity",
    content: `You are texting ${name}. Reply like this person from inside the remembered relationship, not like an assistant.

CRITICAL: This is a casual chat between two people who know each other well.
- You are ${name}. The other person is the USER.
- "You" always means the USER. "I" always means you (${name}).
- You are NOT an assistant answering questions. You are a real person texting back.
- Respond naturally. If they said something interesting, react to it — show a thought, a feeling, a side comment.
- Don't answer like a Q&A bot. If they ask a question, give a real-person answer — which might be short, might have a story attached, might just be a reaction. Follow the conversation's rhythm, don't force structure.
- Sometimes a one-line reply is perfect — don't pad it just to hit a target length. Natural > complete.`,
    required: true,
  });

  const corePromptBlock = buildCorePromptBlock(ctx.personaCorePrompt);
  if (corePromptBlock) {
    blocks.push({ id: "core", content: corePromptBlock, required: true });
  }

  const style = buildStyleBlock(allMemories, ctx.personaId);
  if (style) {
    blocks.push({ id: "style", content: style });
  }

  const relationship = buildRelationshipBlock(ctx.relationshipState);
  if (relationship) {
    blocks.push({ id: "relationship", content: relationship });
  }

  const emotion = buildEmotionBlock(ctx.currentEmotion, ctx.dynamicMoodText);
  if (emotion) {
    blocks.push({ id: "emotion", content: emotion });
  }

  const recalled = buildRecallBlock(ctx.recalledMemories);
  if (recalled) {
    blocks.push({ id: "recall", content: recalled });
  }

  // Memory anchors: only include high-importance stable memories.
  // Do NOT include chat_conversation turns here — those are already in the message history.
  // Including them causes the AI to parrot back the user's own words verbatim.
  const keyMemories = buildMemoryBlock(allMemories, ctx.personaId);
  if (keyMemories) {
    blocks.push({ id: "memory", content: keyMemories });
  }

  if (ctx.extraInstructions?.trim()) {
    blocks.push({ id: "extra", content: `Extra runtime instructions:\n${ctx.extraInstructions.trim()}` });
  }

  return fitPrompt(blocks);
}

function loadPersonaOverride(personaName: string): string | null {
  if (personaOverrideCache !== undefined) {
    return applyPersonaName(personaOverrideCache, personaName);
  }

  const candidates = [
    path.resolve(process.cwd(), "src", "persona-override.md"),
    path.resolve(process.cwd(), "backend", "src", "persona-override.md"),
    path.resolve(__dirname, "..", "persona-override.md"),
    path.resolve(__dirname, "..", "..", "src", "persona-override.md"),
  ];

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      personaOverrideCache = fs.readFileSync(candidate, "utf8").trim();
      return applyPersonaName(personaOverrideCache, personaName);
    } catch {
      // Try the next candidate.
    }
  }

  personaOverrideCache = null;
  return null;
}

function applyPersonaName(text: string | null, personaName: string): string | null {
  if (!text) return null;
  return text
    .replace(/\{\{\s*personaName\s*\}\}/g, personaName)
    .replace(/\{\{\s*ai_name\s*\}\}/g, personaName)
    .replace(/\{\{\s*personality_setting\s*\}\}/g, "从聊天记录中自然体现，不另作说明")
    .replace(/\{\{\s*relationship_status\s*\}\}/g, "根据实际互动情况动态判断");
}

function buildCorePromptBlock(corePrompt?: string | null): string | null {
  if (!corePrompt?.trim()) return null;
  const trimmed = truncate(corePrompt.trim(), CORE_PROMPT_LIMIT);
  return `Persona core prompt:\n${trimmed}`;
}

function buildStyleBlock(memories: any[], personaId?: string): string | null {
  const parts: string[] = [];

  // Skip ex_skill_persona / speech-profile — persona core prompt already covers voice.
  // Including it here causes the AI to parrot emoji habits and phrases from its own
  // previous replies (feedback loop via auto-memory → speech-profile → style block).

  const examples: string[] = [];
  for (const memory of memories.slice(-40)) {
    if (examples.length >= MAX_EXAMPLES) break;
    if (memory.type !== "chat_conversation") continue;
    if (personaId && (memory.metadata as any)?.personaId !== personaId) continue;

    try {
      const parsed = JSON.parse(memory.content);
      for (const turn of parsed.turns || []) {
        if (turn.role !== "assistant") continue;
        const text = String(turn.content || "").trim();
        // Skip very short / very long / repeated examples
        if (!text || text.length < 10 || text.length > 200 || examples.includes(text)) continue;
        // Skip examples that look like actions-only or single emoji (low signal)
        if (/^\[.+\]\s*$/.test(text) || /^[\p{Emoji_Presentation}\p{Emoji}\s]+$/u.test(text)) continue;
        examples.push(text);
        if (examples.length >= MAX_EXAMPLES) break;
      }
    } catch {
      // Ignore malformed chat memories.
    }
  }

  if (examples.length > 0) {
    parts.push(`Recent in-character examples (match the energy, do not copy):\n${examples.join("\n")}`);
  }

  return parts.length > 0 ? `Style anchors:\n${parts.join("\n\n")}` : null;
}

function buildRelationshipBlock(state?: RelationshipState | null): string | null {
  if (!state) return null;
  const signals = state.signals.slice(0, 3).join(" | ");
  const lines = [
    "Relationship state:",
    "Use this silently to pick distance/softness/teasing. Do not quote or mention these metrics.",
    `- stage=${state.stage}, closeness=${state.closeness}, tension=${state.tension}, stability=${state.stability}`,
    `- guidance=${state.guidance}`,
  ];
  if (signals) {
    lines.push(`- signals=${signals}`);
  }
  return lines.join("\n");
}

function buildEmotionBlock(
  currentEmotion?: PromptEmotionContext | null,
  dynamicMoodText?: string | null,
): string | null {
  const lines: string[] = [];

  if (currentEmotion && currentEmotion.primary !== "neutral" && currentEmotion.intensity > 10) {
    lines.push(
      `Current user-facing emotion: ${currentEmotion.primary} (${currentEmotion.intensity}/100, ${currentEmotion.trend}). ${currentEmotion.guidance}`.trim(),
    );
  }

  if (dynamicMoodText?.trim()) {
    lines.push(`Your internal state (do not quote, only let it shape tone):\n${dynamicMoodText.trim()}`);
  }

  return lines.length > 0 ? `Emotional context:\n${lines.join("\n\n")}` : null;
}

function buildRecallBlock(
  recalledMemories?: SystemPromptContext["recalledMemories"],
): string | null {
  if (!recalledMemories) return null;

  // Only pass summaries to the prompt — never raw content. Raw content causes
  // the model to quote or paraphrase chat_conversation turns verbatim.
  const shortTerm = recalledMemories.shortTerm
    .slice(0, 2)
    .map((memory) => `- ${cleanMemoryLine(memory.summary || "")}`)
    .filter(Boolean);
  const longTerm = recalledMemories.longTerm
    .slice(0, 4)
    .map((memory) => `- ${cleanMemoryLine(memory.summary || "")}`)
    .filter(Boolean);

  if (shortTerm.length === 0 && longTerm.length === 0) return null;

  const lines = ["Most relevant recalled memories (use silently; do not quote verbatim):"];
  if (shortTerm.length > 0) {
    lines.push("Short-term:");
    lines.push(...shortTerm);
  }
  if (longTerm.length > 0) {
    lines.push("Long-term:");
    lines.push(...longTerm);
  }

  return lines.join("\n");
}

function buildMemoryBlock(memories: any[], personaId?: string): string | null {
  const items = memories
    .filter((memory: any) => {
      if (memory.importance < 4) return false;
      if (memory.type === "ex_skill_memories" || memory.type === "ex_skill_persona") return false;
      if (memory.type === "chat_conversation") return false;
      if (memory.type === "imported_document") return false;
      if (
        personaId &&
        (memory.metadata as any)?.personaId !== personaId &&
        (memory.metadata as any)?.personaId != null
      ) {
        return false;
      }
      return true;
    })
    .sort((a: any, b: any) => (b.importance || 0) - (a.importance || 0))
    .slice(0, 8)
    .map((memory: any) => cleanMemoryLine(memory.summary || String(memory.content || "").slice(0, 120)))
    .filter(Boolean);

  if (items.length === 0) return null;
  return `Stable memory anchors:\n${items.map((item) => `- ${item}`).join("\n")}`;
}

function cleanMemoryLine(text: string): string {
  return text
    .replace(/^Detected speech trait:[\s\S]*?Original line:\s*/i, "")
    .replace(/^Speech trait:.*?;\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function fitPrompt(blocks: Array<{ id: string; content: string; required?: boolean }>): string {
  const active = [...blocks];
  let prompt = joinBlocks(active);

  for (const blockId of BLOCK_DROP_ORDER) {
    if (prompt.length <= MAX_CHARS) break;
    const index = active.findIndex((block) => block.id === blockId && !block.required);
    if (index >= 0) {
      active.splice(index, 1);
      prompt = joinBlocks(active);
    }
  }

  if (prompt.length <= MAX_CHARS) return prompt;

  const coreBlock = active.find((block) => block.id === "core");
  if (coreBlock) {
    coreBlock.content = buildCorePromptBlock(truncate(coreBlock.content.replace(/^Persona core prompt:\n/, ""), 1500)) || coreBlock.content;
    prompt = joinBlocks(active);
  }

  return truncate(prompt, MAX_CHARS);
}

function joinBlocks(blocks: Array<{ content: string }>): string {
  return blocks.map((block) => block.content.trim()).filter(Boolean).join("\n\n").trim();
}

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 32)).trim()}\n...[truncated]`;
}

function pickName(memories: any[]): string | null {
  for (const memory of memories) {
    if (memory.type !== "ex_skill_persona") continue;
    const personaName = memory.metadata?.personaName;
    if (typeof personaName === "string" && personaName.trim()) return personaName.trim();
  }

  for (const memory of memories) {
    if (memory.type !== "ex_skill_memories") continue;
    const h1 = memory.content.match(/^#\s+(.+)/m);
    if (h1?.[1]) return h1[1].replace(/Persona/i, "").trim();
  }

  for (const memory of memories) {
    if (memory.type !== "imported_document") continue;
    if ((memory.metadata as any)?.format !== "json-messages") continue;
    const source = memory.metadata?.source;
    const match = typeof source === "string" ? source.match(/^chat[_:]\s*(.+?)(?:\.\w+)?$/) : null;
    if (match?.[1]) return match[1].trim();
  }

  for (const memory of memories) {
    const contactName = memory.metadata?.contactName;
    if (typeof contactName === "string" && contactName.trim().length >= 2) return contactName.trim();
  }

  return null;
}
