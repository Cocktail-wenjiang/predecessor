import { Router } from "express";
import { ensureDefaultUser } from "../lib/defaults";
import { analyzeWechatMessages } from "../lib/ex-skill";
import {
  getWeflowApiHealth,
  getWeflowCacheHealth,
  getWeflowConfig,
  getWeflowContacts,
  getWeflowGroupMembers,
  getWeflowHealth,
  getWeflowMessages,
  getWeflowSessionMessages,
  getWeflowSessions,
  getWeflowTokenFromLocalConfig,
  isWeflowConfigured,
  listLocalMessages,
  listLocalSessions
} from "../lib/weflow";

function asOptionalString(value: unknown): string | undefined {
  const normalized = String(value || "").trim();
  return normalized || undefined;
}

function asOptionalNumber(value: unknown): number | undefined {
  const normalized = Number(value);
  return Number.isFinite(normalized) ? normalized : undefined;
}

function asOptionalBoolean(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const normalized = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return undefined;
}

export const weflowRouter = Router();

weflowRouter.get("/status", async (_req, res) => {
  const config = getWeflowConfig();
  let reachable = false;
  let apiReachable = false;
  let health: unknown = null;
  let apiHealth: unknown = null;
  let error: string | null = null;

  try {
    health = await getWeflowHealth();
    reachable = true;
  } catch (err) {
    error = (err as Error).message;
  }

  try {
    apiHealth = await getWeflowApiHealth();
    apiReachable = true;
  } catch (err) {
    error = error || (err as Error).message;
  }

  res.json({
    configured: isWeflowConfigured(config),
    baseUrl: config.baseUrl,
    hasAccessToken: Boolean(config.accessToken),
    localConfigTokenPresent: Boolean(getWeflowTokenFromLocalConfig()),
    reachable,
    apiReachable,
    health,
    apiHealth,
    cache: getWeflowCacheHealth(),
    error,
    hint: "If HTTP API is not reachable, Predecessor will fall back to WeFlow local cache when available."
  });
});

weflowRouter.get("/sessions", async (req, res) => {
  const result = await getWeflowSessions({
    keyword: asOptionalString(req.query.keyword),
    limit: asOptionalNumber(req.query.limit),
    format: asOptionalString(req.query.format) === "chatlab" ? "chatlab" : undefined
  });

  res.json({
    source: result.source,
    fallbackError: result.fallbackError || null,
    ...(result.payload as Record<string, unknown>)
  });
});

weflowRouter.get("/messages", async (req, res) => {
  const talker = asOptionalString(req.query.talker);
  if (!talker) {
    res.status(400).json({ error: "Missing talker" });
    return;
  }

  const result = await getWeflowMessages({
    talker,
    limit: asOptionalNumber(req.query.limit),
    offset: asOptionalNumber(req.query.offset),
    start: asOptionalString(req.query.start) || asOptionalNumber(req.query.start),
    end: asOptionalString(req.query.end) || asOptionalNumber(req.query.end),
    keyword: asOptionalString(req.query.keyword),
    chatlab: asOptionalBoolean(req.query.chatlab),
    format: asOptionalString(req.query.format) === "chatlab" ? "chatlab" : "json",
    media: asOptionalBoolean(req.query.media),
    image: asOptionalBoolean(req.query.image),
    voice: asOptionalBoolean(req.query.voice),
    video: asOptionalBoolean(req.query.video),
    emoji: asOptionalBoolean(req.query.emoji)
  });

  res.json({
    source: result.source,
    fallbackError: result.fallbackError || null,
    ...(result.payload as Record<string, unknown>)
  });
});

weflowRouter.get("/sessions/:id/messages", async (req, res) => {
  const result = await getWeflowSessionMessages({
    id: String(req.params.id),
    since: asOptionalNumber(req.query.since),
    end: asOptionalNumber(req.query.end),
    limit: asOptionalNumber(req.query.limit),
    offset: asOptionalNumber(req.query.offset)
  });

  res.json({
    source: result.source,
    fallbackError: result.fallbackError || null,
    ...(result.payload as Record<string, unknown>)
  });
});

weflowRouter.get("/contacts", async (req, res) => {
  const result = await getWeflowContacts({
    keyword: asOptionalString(req.query.keyword),
    limit: asOptionalNumber(req.query.limit)
  });

  res.json({
    source: result.source,
    fallbackError: result.fallbackError || null,
    ...(result.payload as Record<string, unknown>)
  });
});

weflowRouter.get("/group-members", async (req, res) => {
  const chatroomId = asOptionalString(req.query.chatroomId) || asOptionalString(req.query.talker);
  if (!chatroomId) {
    res.status(400).json({ error: "Missing chatroomId" });
    return;
  }

  const result = await getWeflowGroupMembers({
    chatroomId,
    includeMessageCounts: asOptionalBoolean(req.query.includeMessageCounts) ?? asOptionalBoolean(req.query.withCounts),
    forceRefresh: asOptionalBoolean(req.query.forceRefresh)
  });

  res.json({
    source: result.source,
    fallbackError: result.fallbackError || null,
    ...(result.payload as Record<string, unknown>)
  });
});

weflowRouter.post("/drafts/from-session", async (req, res) => {
  const talker = asOptionalString(req.body?.talker);
  if (!talker) {
    res.status(400).json({ error: "Missing talker" });
    return;
  }

  const user = await ensureDefaultUser();
  const sessions = listLocalSessions();
  const session = sessions.find((item) => item.username === talker);
  const normalizedMessages = listLocalMessages(talker);

  if (!normalizedMessages.length) {
    res.status(404).json({ error: "No local WeFlow messages found for this session." });
    return;
  }

  const draft = await analyzeWechatMessages({
    userId: user.id,
    contactName: session?.displayName || talker,
    contactId: talker,
    sourcePaths: Array.from(
      new Set(
        normalizedMessages
          .map((message) => message.sourceDbPath)
          .filter((value): value is string => Boolean(value))
      )
    ),
    messages: normalizedMessages.map((message) => ({
      timestamp: message.createTime ? new Date(message.createTime * 1000).toISOString() : new Date().toISOString(),
      sender: message.senderUsername || (message.isSend ? "self" : "other"),
      content: message.parsedContent || message.rawContent || message.content
    })),
    intake: {
      personaId: asOptionalString(req.body?.personaId),
      personaName: asOptionalString(req.body?.personaName),
      basicInfo: asOptionalString(req.body?.basicInfo),
      personalityProfile: asOptionalString(req.body?.personalityProfile),
      notes: asOptionalString(req.body?.notes)
    }
  });

  res.json({
    draftId: draft.id,
    persona: {
      id: draft.personaId,
      name: draft.personaName
    },
    contact: draft.contact,
    analysis: draft.analysis
  });
});
