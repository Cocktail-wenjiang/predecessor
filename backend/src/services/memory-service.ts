import { prisma } from '../lib/prisma';
import { listMemories, type StoredMemory } from '../lib/memory-store';

/**
 * 获取记忆（从文件存储中）。
 * limit=0 表示返回全部记忆。
 */
export async function getRecentMemories(userId: string, limit = 50): Promise<StoredMemory[]> {
  const all = listMemories(userId);
  if (limit === 0) return all;
  return all.slice(0, limit);
}
