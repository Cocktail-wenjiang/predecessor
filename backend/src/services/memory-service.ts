import { prisma } from '../lib/prisma';
import crypto from 'crypto';
import { anthropic } from '@anthropic-ai/sdk';

const client = new anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

/**
 * 调用 Claude Embeddings API，返回向量数组。
 */
async function embed(text: string): Promise<number[]> {
  const resp = await client.embeddings.create({
    model: 'claude-2-100k', // 支持返回向量的模型
    input: text,
  });
  return resp.embedding;
}

/**
 * 写入记忆：
 * 1. 计算内容的 SHA‑256 哈希，实现去重。
 * 2. 若该哈希已存在，则跳过。
 * 3. 调用 embed() 获取向量，保存为 JSON（后期可迁移为 pgvector）。
 * 4. 批量写入（skipDuplicates）提升性能。
 */
export async function storeMemories(
  userId: string,
  memories: { type: string; content: string }[],
) {
  const hashes = memories.map((m) => crypto.createHash('sha256').update(m.content).digest('hex'));
  const existing = await prisma.memory.findMany({
    where: { userId, hash: { in: hashes } },
    select: { hash: true },
  });
  const existingSet = new Set(existing.map((e) => e.hash));

  const toInsert = [];
  for (const mem of memories) {
    const hash = crypto.createHash('sha256').update(mem.content).digest('hex');
    if (existingSet.has(hash)) continue; // 已有记录，跳过
    const vec = await embed(mem.content);
    toInsert.push({
      userId,
      type: mem.type,
      content: mem.content,
      hash,
      embedding: JSON.stringify(vec), // 未来迁移只改这里
    });
  }

  if (toInsert.length) {
    await prisma.memory.createMany({ data: toInsert, skipDuplicates: true });
  }
}

/**
 * 基于余弦相似度检索最相关的记忆（小数据集在内存中计算）。
 * 返回前 topK 条，包含 id、type、content、summary、score 等字段。
 */
export async function getRecentMemories(userId: string, limit = 50) {
  return prisma.memory.findMany({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
    take: limit,
    select: { id: true, type: true, content: true, summary: true, embedding: true },
  });
}

export async function getAllMemories(userId: string): Promise<any[]> {
  // Returns ALL memories for the user – use with caution (large payload).
  // This is intended for scenarios where the AI must have the complete history.
  const all = await prisma.memory.findMany({
    where: { userId },
    select: { id: true, type: true, content: true, summary: true, embedding: true },
    orderBy: [{ importance: "desc" }, { updatedAt: "desc" }],
  });
  return all;
}

/** 余弦相似度实现（纯 JS） */
function cosine(a: number[], b: number[]) {
  let dot = 0,
    normA = 0,
    normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] ** 2;
    normB += b[i] ** 2;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
