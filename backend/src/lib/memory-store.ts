import fs from "fs";
import path from "path";
import crypto from "crypto";
import { prisma } from "./prisma";
import type { Prisma } from "@prisma/client";

export interface StoredMemory {
  id: string;
  userId: string;
  chatId?: string | null;
  type: string;
  content: string;
  summary?: string | null;
  metadata?: Record<string, unknown>;
  emotionalTag?: string | null;
  importance: number;
  createdAt: string;
  updatedAt: string;
}

interface MemoryStoreFile {
  version: 1;
  memories: StoredMemory[];
}

interface CreateMemoryInput {
  chatId?: string | null;
  type?: string;
  content: string;
  summary?: string | null;
  metadata?: Record<string, unknown>;
  emotionalTag?: string | null;
  importance?: number;
}

const STORE_VERSION = 1;

// In-memory cache to avoid re-reading large JSON files on every request
const storeCache = new Map<string, { store: MemoryStoreFile; loadedAt: number }>();
const CACHE_TTL = 30_000; // 30s cache for reads

function getMemoryRoot(): string {
  const configuredRoot = process.env.MEMORY_STORE_ROOT || "./workspace-data/memories";
  const absoluteRoot = path.resolve(process.cwd(), "..", configuredRoot);
  fs.mkdirSync(absoluteRoot, { recursive: true });
  return absoluteRoot;
}

function getMemoryFilePath(userId: string): string {
  return path.join(getMemoryRoot(), `${userId}.json`);
}

function invalidateStoreCache(userId: string): void {
  storeCache.delete(userId);
}

function readStore(userId: string): MemoryStoreFile {
  const cached = storeCache.get(userId);
  const filePath = getMemoryFilePath(userId);

  // If cache is fresh and file hasn't been modified, return cached
  if (cached && Date.now() - cached.loadedAt < CACHE_TTL) {
    try {
      const fileStat = fs.statSync(filePath);
      if (fileStat.mtimeMs <= cached.loadedAt) return cached.store;
    } catch {
      // File doesn't exist, return empty
      return { version: STORE_VERSION, memories: [] };
    }
  }

  if (!fs.existsSync(filePath)) {
    const empty: MemoryStoreFile = { version: STORE_VERSION, memories: [] };
    storeCache.set(userId, { store: empty, loadedAt: Date.now() });
    return empty;
  }

  const raw = fs.readFileSync(filePath, "utf8");
  if (!raw.trim()) {
    const empty: MemoryStoreFile = { version: STORE_VERSION, memories: [] };
    storeCache.set(userId, { store: empty, loadedAt: Date.now() });
    return empty;
  }

  const parsed = JSON.parse(raw) as Partial<MemoryStoreFile>;
  const store: MemoryStoreFile = {
    version: STORE_VERSION,
    memories: Array.isArray(parsed.memories) ? parsed.memories : []
  };
  storeCache.set(userId, { store, loadedAt: Date.now() });
  return store;
}

function writeStore(userId: string, store: MemoryStoreFile): void {
  // Update cache immediately so subsequent reads don't read stale file
  storeCache.set(userId, { store, loadedAt: Date.now() });

  const filePath = getMemoryFilePath(userId);
  const tempPath = `${filePath}.tmp`;

  // Write to a temporary file first
  fs.writeFileSync(tempPath, JSON.stringify(store, null, 2), "utf8");

  try {
    // Attempt atomic rename (works on most platforms)
    fs.renameSync(tempPath, filePath);
  } catch (e) {
    // On Windows, rename can fail with EPERM if the target file is locked.
    // Fallback to a direct write to ensure the memory is persisted.
    console.warn(
      `[memory-store] rename failed (${(e as Error).message}) – falling back to direct write`
    );
    try {
      fs.writeFileSync(filePath, JSON.stringify(store, null, 2), "utf8");
      // Clean up the temporary file if it still exists
      if (fs.existsSync(tempPath)) {
        fs.unlinkSync(tempPath);
      }
    } catch (e2) {
      console.error('[memory-store] fallback write also failed:', (e2 as Error).message);
    }
  }
}

function sortMemories(memories: StoredMemory[]): StoredMemory[] {
  return [...memories].sort((left, right) => {
    if (right.importance !== left.importance) {
      return right.importance - left.importance;
    }
    return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
  });
}

function buildKeyHash(key: string): string {
  return crypto.createHash("sha1").update(key).digest("hex");
}

// ---- Database mirror ----

function toDbPayload(memory: StoredMemory) {
  return {
    id: memory.id,
    userId: memory.userId,
    chatId: memory.chatId ?? null,
    type: memory.type,
    content: memory.content,
    summary: memory.summary ?? null,
    metadata: (memory.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
    emotionalTag: memory.emotionalTag ?? null,
    importance: memory.importance,
    createdAt: new Date(memory.createdAt),
    updatedAt: new Date(memory.updatedAt),
  };
}

async function syncMemoryToDb(memory: StoredMemory): Promise<void> {
  try {
    await prisma.memory.upsert({
      where: { id: memory.id },
      create: toDbPayload(memory),
      update: {
        chatId: memory.chatId ?? null,
        type: memory.type,
        content: memory.content,
        summary: memory.summary ?? null,
        metadata: (memory.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
        emotionalTag: memory.emotionalTag ?? null,
        importance: memory.importance,
        updatedAt: new Date(memory.updatedAt),
      },
    });
  } catch (error) {
    console.warn(`Failed to sync memory ${memory.id} to database:`, (error as Error).message);
  }
}

async function syncMemoriesToDb(memories: StoredMemory[]): Promise<void> {
  if (!memories.length) return;
  try {
    await prisma.memory.createMany({
      data: memories.map(toDbPayload),
      skipDuplicates: true,
    });
  } catch (error) {
    console.warn(`Failed to batch sync ${memories.length} memories to database:`, (error as Error).message);
  }
}

// ---- Batch memory creation ----

export function createMemories(userId: string, inputs: CreateMemoryInput[]): StoredMemory[] {
  const store = readStore(userId);
  const now = new Date().toISOString();
  const memories: StoredMemory[] = [];

  for (const input of inputs) {
    const memory: StoredMemory = {
      id: `mem_${crypto.randomUUID()}`,
      userId,
      chatId: input.chatId || null,
      type: input.type || "long_term",
      content: input.content,
      summary: input.summary || null,
      metadata: input.metadata || {},
      emotionalTag: input.emotionalTag || null,
      importance: Math.max(1, Number(input.importance || 1)),
      createdAt: now,
      updatedAt: now
    };
    store.memories.push(memory);
    memories.push(memory);
  }

  writeStore(userId, store);
  syncMemoriesToDb(memories);
  return memories;
}

export interface BatchUpsertItem {
  key: string;
  input: CreateMemoryInput;
}

export function batchUpsertMemoriesByKey(userId: string, items: BatchUpsertItem[]): StoredMemory[] {
  const store = readStore(userId);
  const now = new Date().toISOString();
  const results: StoredMemory[] = [];

  for (const item of items) {
    const keyHash = buildKeyHash(item.key);
    const existingIndex = store.memories.findIndex((memory) => {
      const metadataKey = String(memory.metadata?.key || "");
      return metadataKey === keyHash;
    });

    if (existingIndex >= 0) {
      const existing = store.memories[existingIndex];
      const updated: StoredMemory = {
        ...existing,
        chatId: item.input.chatId ?? existing.chatId ?? null,
        type: item.input.type || existing.type,
        content: item.input.content,
        summary: item.input.summary ?? existing.summary ?? null,
        metadata: {
          ...(existing.metadata || {}),
          ...(item.input.metadata || {}),
          key: keyHash
        },
        emotionalTag: item.input.emotionalTag ?? existing.emotionalTag ?? null,
        importance: Math.max(1, Number(item.input.importance || existing.importance || 1)),
        updatedAt: now
      };
      store.memories[existingIndex] = updated;
      results.push(updated);
    } else {
      const created: StoredMemory = {
        id: `mem_${crypto.randomUUID()}`,
        userId,
        chatId: item.input.chatId || null,
        type: item.input.type || "long_term",
        content: item.input.content,
        summary: item.input.summary || null,
        metadata: { ...(item.input.metadata || {}), key: keyHash },
        emotionalTag: item.input.emotionalTag || null,
        importance: Math.max(1, Number(item.input.importance || 1)),
        createdAt: now,
        updatedAt: now
      };
      store.memories.push(created);
      results.push(created);
    }
  }

  writeStore(userId, store);
  syncMemoriesToDb(results);
  return results;
}

async function deleteMemoriesFromDb(userId: string, ids?: string[]): Promise<void> {
  try {
    if (ids && ids.length > 0) {
      await prisma.memory.deleteMany({ where: { userId, id: { in: ids } } });
    } else {
      await prisma.memory.deleteMany({ where: { userId } });
    }
  } catch (error) {
    console.warn(`Failed to delete memories from database for user ${userId}:`, (error as Error).message);
  }
}

// Reconcile: remove stale DB records that no longer have corresponding file entries.
async function reconcileStaleDbRecords(userId: string, fileIds: Set<string>): Promise<void> {
  try {
    const dbMemories = await prisma.memory.findMany({
      where: { userId },
      select: { id: true },
    });
    const staleIds = dbMemories.filter((m) => !fileIds.has(m.id)).map((m) => m.id);
    if (staleIds.length > 0) {
      await prisma.memory.deleteMany({ where: { id: { in: staleIds } } });
    }
  } catch (error) {
    console.warn(`Failed to reconcile stale DB memories for user ${userId}:`, (error as Error).message);
  }
}

// ---- Public API ----

export function listMemories(userId: string): StoredMemory[] {
  return sortMemories(readStore(userId).memories);
}

export async function clearImportedMemories(userId: string): Promise<number> {
  const store = readStore(userId);
  const before = store.memories.length;
  store.memories = store.memories.filter((m) => !m.type.startsWith("imported_"));
  const deleted = before - store.memories.length;
  if (deleted > 0) {
    writeStore(userId, store);
    // 同步清理 DB 中的已导入记忆
    try {
      await prisma.memory.deleteMany({
        where: { userId, type: { startsWith: "imported_" } },
      });
    } catch (error) {
      console.warn("Failed to clear imported memories from database:", (error as Error).message);
    }
  }
  return deleted;
}

export function createMemory(userId: string, input: CreateMemoryInput): StoredMemory {
  const store = readStore(userId);
  const now = new Date().toISOString();
  const memory: StoredMemory = {
    id: `mem_${crypto.randomUUID()}`,
    userId,
    chatId: input.chatId || null,
    type: input.type || "long_term",
    content: input.content,
    summary: input.summary || null,
    metadata: input.metadata || {},
    emotionalTag: input.emotionalTag || null,
    importance: Math.max(1, Number(input.importance || 1)),
    createdAt: now,
    updatedAt: now
  };

  store.memories.push(memory);
  writeStore(userId, store);
  syncMemoryToDb(memory);
  return memory;
}

export function upsertMemoryByKey(userId: string, key: string, input: CreateMemoryInput): StoredMemory {
  const store = readStore(userId);
  const now = new Date().toISOString();
  const keyHash = buildKeyHash(key);
  const existingIndex = store.memories.findIndex((memory) => {
    const metadataKey = String(memory.metadata?.key || "");
    return metadataKey === keyHash;
  });

  if (existingIndex >= 0) {
    const existing = store.memories[existingIndex];
    const updated: StoredMemory = {
      ...existing,
      chatId: input.chatId ?? existing.chatId ?? null,
      type: input.type || existing.type,
      content: input.content,
      summary: input.summary ?? existing.summary ?? null,
      metadata: {
        ...(existing.metadata || {}),
        ...(input.metadata || {}),
        key: keyHash
      },
      emotionalTag: input.emotionalTag ?? existing.emotionalTag ?? null,
      importance: Math.max(1, Number(input.importance || existing.importance || 1)),
      updatedAt: now
    };

    store.memories[existingIndex] = updated;
    writeStore(userId, store);
    syncMemoryToDb(updated);
    return updated;
  }

  const created = createMemory(userId, {
    ...input,
    metadata: { ...(input.metadata || {}), key: keyHash }
  });

  return created;
}

export async function clearAllMemories(userId: string): Promise<void> {
  writeStore(userId, { version: STORE_VERSION, memories: [] });
  await deleteMemoriesFromDb(userId);
}

export async function deleteMemoriesByIds(userId: string, ids: string[]): Promise<number> {
  const store = readStore(userId);
  const idSet = new Set(ids);
  const before = store.memories.length;
  store.memories = store.memories.filter((m) => !idSet.has(m.id));
  const deleted = before - store.memories.length;
  if (deleted > 0) {
    writeStore(userId, store);
    await deleteMemoriesFromDb(userId, ids);
  }

  // Reconcile any other DB records that may be stale
  const remainingIds = new Set(store.memories.map((m) => m.id));
  await reconcileStaleDbRecords(userId, remainingIds);

  return deleted;
}

export function appendConversationTurn(
  userId: string,
  chatId: string,
  turn: { role: string; content: string }
): StoredMemory {
  const store = readStore(userId);
  const now = new Date().toISOString();

  const existing = store.memories.find(
    (m) => m.type === "chat_conversation" && m.chatId === chatId
  );

  if (existing) {
    let data: { chatId: string; turns: Array<{ role: string; content: string; timestamp: string }> };
    try {
      data = JSON.parse(existing.content);
    } catch {
      data = { chatId, turns: [] };
    }
    data.turns.push({ ...turn, timestamp: now });
    existing.content = JSON.stringify(data, null, 2);
    existing.summary = `${data.turns.length} 轮对话`;
    existing.updatedAt = now;
    writeStore(userId, store);
    syncMemoryToDb(existing);
    return existing;
  }

  const data = { chatId, turns: [{ ...turn, timestamp: now }] };
  const memory: StoredMemory = {
    id: `mem_${crypto.randomUUID()}`,
    userId,
    chatId,
    type: "chat_conversation",
    content: JSON.stringify(data, null, 2),
    summary: "1 轮对话",
    metadata: {},
    emotionalTag: null,
    importance: 2,
    createdAt: now,
    updatedAt: now
  };
  store.memories.push(memory);
  writeStore(userId, store);
  syncMemoryToDb(memory);
  return memory;
}

// Reconcile DB state against file store for a given user.
// Call this on startup or periodically to clean up orphaned DB records.
export async function reconcileUserMemories(userId: string): Promise<{ fileCount: number; dbDeleted: number }> {
  const store = readStore(userId);
  const fileIds = new Set(store.memories.map((m) => m.id));

  // Ensure all file memories are in DB
  for (const memory of store.memories) {
    await syncMemoryToDb(memory);
  }

  // Remove stale DB records
  const dbBefore = await prisma.memory.count({ where: { userId } });
  await reconcileStaleDbRecords(userId, fileIds);
  const dbAfter = await prisma.memory.count({ where: { userId } });

  return {
    fileCount: store.memories.length,
    dbDeleted: dbBefore - dbAfter,
  };
}

export function summarizeMemories(userId: string): {
  total: number;
  byType: Array<{ type: string; _count: { type: number } }>;
  topMemories: StoredMemory[];
} {
  const memories = listMemories(userId);
  const counts = new Map<string, number>();

  for (const memory of memories) {
    counts.set(memory.type, (counts.get(memory.type) || 0) + 1);
  }

  return {
    total: memories.length,
    byType: [...counts.entries()].map(([type, count]) => ({
      type,
      _count: { type: count }
    })),
    topMemories: memories.slice(0, 10)
  };
}
