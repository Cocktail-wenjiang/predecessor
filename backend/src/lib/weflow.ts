import fs from "fs";
import path from "path";
import crypto from "crypto";

interface WeflowClientConfig {
  baseUrl: string;
  accessToken: string;
  cacheRoot: string;
  userDataPath: string;
}

type QueryValue = string | number | boolean | undefined | null;

interface LocalContactEntry {
  displayName?: string;
  avatarUrl?: string;
  updatedAt?: number;
}

interface LocalMessageEntry {
  messageKey?: string;
  localId?: number;
  serverId?: number | string;
  serverIdRaw?: string;
  localType?: number;
  createTime?: number;
  sortSeq?: number;
  isSend?: number;
  senderUsername?: string;
  parsedContent?: string;
  rawContent?: string;
  emojiCdnUrl?: string;
  emojiMd5?: string;
  cdnThumbUrl?: string;
  _db_path?: string;
}

interface LocalSessionCacheEntry {
  updatedAt?: number;
  messages?: LocalMessageEntry[];
}

export interface LocalWeflowSessionSummary {
  username: string;
  displayName: string;
  avatarUrl?: string;
  type: number;
  lastTimestamp: number;
  unreadCount: number;
  messageCount: number;
}

export interface LocalWeflowNormalizedMessage {
  localId: number;
  serverId: number | string;
  localType: number;
  createTime: number;
  sortSeq: number;
  isSend: number;
  senderUsername: string;
  content: string;
  rawContent: string;
  parsedContent: string;
  mediaType?: string;
  mediaUrl?: string;
  mediaFileName?: string;
  sourceDbPath?: string;
}

function getBaseUrl(): string {
  return String(process.env.WEFLOW_BASE_URL || "http://127.0.0.1:5031").trim().replace(/\/+$/, "");
}

function getAccessToken(): string {
  return String(process.env.WEFLOW_ACCESS_TOKEN || "").trim();
}

function getUserDataPath(): string {
  const configured = String(process.env.WEFLOW_USER_DATA_PATH || "").trim();
  if (configured) {
    return configured;
  }

  const appData = process.env.APPDATA || "";
  return path.resolve(appData, "weflow");
}

function getCacheRoot(): string {
  const configured = String(process.env.WEFLOW_CACHE_ROOT || "").trim();
  if (configured) {
    return configured;
  }

  return path.resolve(getUserDataPath(), "cache");
}

export function getWeflowConfig(): WeflowClientConfig {
  return {
    baseUrl: getBaseUrl(),
    accessToken: getAccessToken(),
    cacheRoot: getCacheRoot(),
    userDataPath: getUserDataPath()
  };
}

export function isWeflowConfigured(config = getWeflowConfig()): boolean {
  return Boolean(config.baseUrl || config.cacheRoot);
}

function buildHeaders(config: WeflowClientConfig): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json"
  };

  if (config.accessToken) {
    headers.Authorization = `Bearer ${config.accessToken}`;
  }

  return headers;
}

function buildUrl(pathname: string, query?: Record<string, QueryValue>, config = getWeflowConfig()): string {
  const url = new URL(`${config.baseUrl}${pathname.startsWith("/") ? pathname : `/${pathname}`}`);

  for (const [key, value] of Object.entries(query || {})) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(key, String(value));
  }

  return url.toString();
}

async function parseJsonResponse(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text.trim()) {
    return {};
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text };
  }
}

async function request(pathname: string, init?: RequestInit, query?: Record<string, QueryValue>) {
  const config = getWeflowConfig();
  const response = await fetch(buildUrl(pathname, query, config), {
    ...init,
    headers: {
      ...Object.fromEntries(Object.entries(buildHeaders(config))),
      ...(init?.headers ? Object.fromEntries(new Headers(init.headers).entries()) : {})
    }
  });

  const payload = await parseJsonResponse(response);
  if (!response.ok) {
    throw new Error(`WeFlow request failed (${response.status}): ${JSON.stringify(payload)}`);
  }

  return payload;
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) {
    return fallback;
  }

  const raw = fs.readFileSync(filePath, "utf8");
  if (!raw.trim()) {
    return fallback;
  }

  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeDisplayName(username: string, entry?: LocalContactEntry): string {
  const displayName = String(entry?.displayName || "").trim();
  return displayName || username;
}

function messageTypeToSessionType(username: string): "group" | "private" | "official" | "other" {
  if (username.endsWith("@chatroom")) return "group";
  if (username.startsWith("gh_")) return "official";
  if (username) return "private";
  return "other";
}

function getContactsMap(config = getWeflowConfig()): Record<string, LocalContactEntry> {
  return readJsonFile<Record<string, LocalContactEntry>>(path.join(config.cacheRoot, "contacts.json"), {});
}

function getSessionMessagesMap(config = getWeflowConfig()): Record<string, LocalSessionCacheEntry> {
  return readJsonFile<Record<string, LocalSessionCacheEntry>>(path.join(config.cacheRoot, "session-messages.json"), {});
}

function inferSessionUpdatedAt(entry?: LocalSessionCacheEntry): number {
  const direct = Number(entry?.updatedAt || 0);
  if (Number.isFinite(direct) && direct > 0) return direct;

  const lastTime = Number(entry?.messages?.at(-1)?.createTime || 0);
  return Number.isFinite(lastTime) ? lastTime : 0;
}

function applyLimit<T>(items: T[], limit?: number): T[] {
  if (!limit || limit <= 0) return items;
  return items.slice(0, limit);
}

function matchesKeyword(values: Array<string | undefined>, keyword?: string): boolean {
  if (!keyword) return true;
  const normalized = keyword.toLowerCase();
  return values.some((value) => String(value || "").toLowerCase().includes(normalized));
}

function buildLocalSessionsPayload(params: { keyword?: string; limit?: number; format?: "chatlab" }) {
  const config = getWeflowConfig();
  const contacts = getContactsMap(config);
  const sessionsMap = getSessionMessagesMap(config);

  const sessions = listLocalSessions()
    .filter((session) => matchesKeyword([session.username, session.displayName], params.keyword))
    .sort((left, right) => right.lastTimestamp - left.lastTimestamp);

  const limited = applyLimit(sessions, params.limit);

  if (params.format === "chatlab") {
    return {
      sessions: limited.map((session) => ({
        id: session.username,
        name: session.displayName,
        platform: "wechat",
        type: messageTypeToSessionType(session.username),
        messageCount: session.messageCount,
        lastMessageAt: session.lastTimestamp
      }))
    };
  }

  return {
    success: true,
    count: limited.length,
    source: "local-cache",
    sessions: limited
  };
}

function normalizeLocalMessage(message: LocalMessageEntry) {
  const localType = Number(message.localType || 0);
  const mediaType =
    localType === 3 ? "image" :
    localType === 34 ? "voice" :
    localType === 43 ? "video" :
    localType === 47 ? "emoji" :
    undefined;

  return {
    localId: Number(message.localId || 0),
    serverId: message.serverId ?? message.serverIdRaw ?? "",
    localType,
    createTime: Number(message.createTime || 0),
    sortSeq: Number(message.sortSeq || 0),
    isSend: Number(message.isSend || 0),
    senderUsername: String(message.senderUsername || ""),
    content: String(message.parsedContent || message.rawContent || ""),
    rawContent: String(message.rawContent || ""),
    parsedContent: String(message.parsedContent || ""),
    mediaType,
    mediaUrl: message.emojiCdnUrl || undefined,
    mediaFileName: mediaType && message.emojiMd5 ? `${message.emojiMd5}.${mediaType === "emoji" ? "gif" : "bin"}` : undefined,
    sourceDbPath: message._db_path || undefined
  };
}

export function listLocalSessions(config = getWeflowConfig()): LocalWeflowSessionSummary[] {
  const contacts = getContactsMap(config);
  const sessionsMap = getSessionMessagesMap(config);

  return Object.entries(sessionsMap).map(([username, entry]) => {
    const contact = contacts[username];
    return {
      username,
      displayName: normalizeDisplayName(username, contact),
      avatarUrl: contact?.avatarUrl || undefined,
      type: username.endsWith("@chatroom") ? 2 : username.startsWith("gh_") ? 3 : 1,
      lastTimestamp: inferSessionUpdatedAt(entry),
      unreadCount: 0,
      messageCount: Array.isArray(entry.messages) ? entry.messages.length : 0
    };
  });
}

export function listLocalMessages(talker: string, config = getWeflowConfig()): LocalWeflowNormalizedMessage[] {
  const sessionsMap = getSessionMessagesMap(config);
  const entry = sessionsMap[talker];
  const rawMessages = Array.isArray(entry?.messages) ? entry.messages : [];
  return rawMessages.map(normalizeLocalMessage).sort((left, right) => left.sortSeq - right.sortSeq);
}

function buildLocalMessagesPayload(params: {
  talker: string;
  limit?: number;
  offset?: number;
  start?: string | number;
  end?: string | number;
  keyword?: string;
  chatlab?: boolean;
  format?: "json" | "chatlab";
}) {
  const config = getWeflowConfig();
  const contacts = getContactsMap(config);
  const sessionsMap = getSessionMessagesMap(config);
  const entry = sessionsMap[params.talker];
  const rawMessages = Array.isArray(entry?.messages) ? entry.messages : [];
  const start = typeof params.start === "number" ? params.start : Number(params.start || 0);
  const end = typeof params.end === "number" ? params.end : Number(params.end || 0);
  const offset = Math.max(0, Number(params.offset || 0));

  let messages = rawMessages
    .map(normalizeLocalMessage)
    .filter((message) => (!start || message.createTime >= start) && (!end || message.createTime <= end))
    .filter((message) => matchesKeyword([message.content, message.rawContent, message.parsedContent], params.keyword))
    .sort((left, right) => left.sortSeq - right.sortSeq);

  const total = messages.length;
  if (offset > 0) {
    messages = messages.slice(offset);
  }

  const limited = applyLimit(messages, params.limit);

  if (params.chatlab || params.format === "chatlab") {
    return {
      chatlab: {
        version: "0.0.2",
        exportedAt: Math.floor(Date.now() / 1000),
        generator: "Predecessor local-cache"
      },
      meta: {
        name: normalizeDisplayName(params.talker, contacts[params.talker]),
        platform: "wechat",
        type: messageTypeToSessionType(params.talker),
        groupId: params.talker.endsWith("@chatroom") ? params.talker : undefined
      },
      members: [],
      messages: limited.map((message) => ({
        sender: message.senderUsername,
        accountName: normalizeDisplayName(message.senderUsername, contacts[message.senderUsername]),
        timestamp: message.createTime,
        type: message.localType,
        content: message.content,
        platformMessageId: String(message.serverId || "")
      })),
      sync: {
        hasMore: offset + limited.length < total,
        nextOffset: offset + limited.length,
        watermark: limited.at(-1)?.createTime || 0
      }
    };
  }

  return {
    success: true,
    talker: params.talker,
    count: limited.length,
    hasMore: offset + limited.length < total,
    source: "local-cache",
    messages: limited
  };
}

function buildLocalContactsPayload(params: { keyword?: string; limit?: number }) {
  const contacts = getContactsMap();
  const list = Object.entries(contacts)
    .map(([username, entry]) => ({
      username,
      displayName: normalizeDisplayName(username, entry),
      remark: "",
      nickname: normalizeDisplayName(username, entry),
      alias: "",
      avatarUrl: entry.avatarUrl || "",
      type: messageTypeToSessionType(username) === "group" ? "group" : messageTypeToSessionType(username) === "official" ? "official" : "friend"
    }))
    .filter((contact) => matchesKeyword([contact.username, contact.displayName, contact.nickname], params.keyword))
    .sort((left, right) => left.displayName.localeCompare(right.displayName, "zh-CN"));

  const limited = applyLimit(list, params.limit);

  return {
    success: true,
    count: limited.length,
    source: "local-cache",
    contacts: limited
  };
}

function buildLocalGroupMembersPayload(params: { chatroomId: string }) {
  const contacts = getContactsMap();
  const members = Object.entries(contacts)
    .filter(([username]) => !username.endsWith("@chatroom"))
    .map(([username, entry]) => ({
      wxid: username,
      displayName: normalizeDisplayName(username, entry),
      nickname: normalizeDisplayName(username, entry),
      remark: "",
      alias: "",
      groupNickname: "",
      avatarUrl: entry.avatarUrl || "",
      isOwner: false,
      isFriend: true,
      messageCount: 0
    }));

  return {
    success: true,
    source: "local-cache",
    chatroomId: params.chatroomId,
    count: members.length,
    fromCache: true,
    updatedAt: Date.now(),
    members
  };
}

function buildCacheHealth() {
  const config = getWeflowConfig();
  const contactsPath = path.join(config.cacheRoot, "contacts.json");
  const sessionMessagesPath = path.join(config.cacheRoot, "session-messages.json");
  return {
    cacheRoot: config.cacheRoot,
    userDataPath: config.userDataPath,
    contactsExists: fs.existsSync(contactsPath),
    sessionMessagesExists: fs.existsSync(sessionMessagesPath),
    contactsPath,
    sessionMessagesPath
  };
}

async function withLocalFallback<T>(remote: () => Promise<T>, local: () => T): Promise<{ payload: T; source: "http-api" | "local-cache"; fallbackError?: string }> {
  try {
    return {
      payload: await remote(),
      source: "http-api"
    };
  } catch (error) {
    return {
      payload: local(),
      source: "local-cache",
      fallbackError: (error as Error).message
    };
  }
}

export async function getWeflowHealth() {
  return request("/health");
}

export async function getWeflowApiHealth() {
  return request("/api/v1/health");
}

export async function getWeflowSessions(params: {
  keyword?: string;
  limit?: number;
  format?: "chatlab";
}) {
  return withLocalFallback(
    () => request("/api/v1/sessions", undefined, params) as Promise<unknown>,
    () => buildLocalSessionsPayload(params)
  );
}

export async function getWeflowMessages(params: {
  talker: string;
  limit?: number;
  offset?: number;
  start?: string | number;
  end?: string | number;
  keyword?: string;
  chatlab?: boolean;
  format?: "json" | "chatlab";
  media?: boolean;
  image?: boolean;
  voice?: boolean;
  video?: boolean;
  emoji?: boolean;
}) {
  return withLocalFallback(
    () =>
      request("/api/v1/messages", undefined, {
        ...params,
        chatlab: params.chatlab ? 1 : undefined,
        media: params.media ? 1 : undefined,
        image: params.image ? 1 : undefined,
        voice: params.voice ? 1 : undefined,
        video: params.video ? 1 : undefined,
        emoji: params.emoji ? 1 : undefined
      }) as Promise<unknown>,
    () => buildLocalMessagesPayload(params)
  );
}

export async function getWeflowSessionMessages(params: {
  id: string;
  since?: number;
  end?: number;
  limit?: number;
  offset?: number;
}) {
  return withLocalFallback(
    () =>
      request(`/api/v1/sessions/${encodeURIComponent(params.id)}/messages`, undefined, {
        since: params.since,
        end: params.end,
        limit: params.limit,
        offset: params.offset
      }) as Promise<unknown>,
    () =>
      buildLocalMessagesPayload({
        talker: params.id,
        limit: params.limit,
        offset: params.offset,
        start: params.since,
        end: params.end,
        format: "chatlab"
      })
  );
}

export async function getWeflowContacts(params: {
  keyword?: string;
  limit?: number;
}) {
  return withLocalFallback(
    () => request("/api/v1/contacts", undefined, params) as Promise<unknown>,
    () => buildLocalContactsPayload(params)
  );
}

export async function getWeflowGroupMembers(params: {
  chatroomId: string;
  includeMessageCounts?: boolean;
  forceRefresh?: boolean;
}) {
  return withLocalFallback(
    () =>
      request("/api/v1/group-members", undefined, {
        chatroomId: params.chatroomId,
        includeMessageCounts: params.includeMessageCounts ? 1 : undefined,
        forceRefresh: params.forceRefresh ? 1 : undefined
      }) as Promise<unknown>,
    () => buildLocalGroupMembersPayload(params)
  );
}

export function getWeflowCacheHealth() {
  return buildCacheHealth();
}

export function getWeflowTokenFromLocalConfig(): string {
  const config = getWeflowConfig();
  const configPaths = [
    path.join(config.userDataPath, "WeFlow-config.json"),
    path.join(path.dirname(config.userDataPath), "WeFlow-config.json")
  ];

  for (const configPath of configPaths) {
    if (!fs.existsSync(configPath)) continue;
    const data = readJsonFile<Record<string, unknown>>(configPath, {});
    const token = String(data.httpApiToken || "").trim();
    if (token) {
      return token;
    }
  }

  return "";
}

export function buildSyntheticWeflowSessionSourceHash(talker: string): string {
  return crypto.createHash("sha1").update(talker).digest("hex");
}
