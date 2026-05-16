import { Router } from "express";
import { ensureDefaultUser } from "../lib/defaults";
import { createMemory, listMemories, summarizeMemories, clearAllMemories, deleteMemoriesByIds } from "../lib/memory-store";

export const memoryRouter = Router();

memoryRouter.get("/", async (_req, res) => {
  const user = await ensureDefaultUser();
  const memories = listMemories(user.id);
  res.json({ memories });
});

memoryRouter.delete("/", async (req, res) => {
  const user = await ensureDefaultUser();
  const ids = req.body?.ids as string[] | undefined;
  if (ids && Array.isArray(ids) && ids.length > 0) {
    const deleted = await deleteMemoriesByIds(user.id, ids);
    res.json({ ok: true, deleted, message: `已删除 ${deleted} 条记忆` });
  } else {
    await clearAllMemories(user.id);
    res.json({ ok: true, message: "所有记忆已清空" });
  }
});

memoryRouter.post("/", async (req, res) => {
  const user = await ensureDefaultUser();
  const memory = createMemory(user.id, {
    chatId: req.body.chatId,
    type: req.body.type || "long_term",
    content: req.body.content,
    summary: req.body.summary,
    metadata: req.body.metadata || {},
    emotionalTag: req.body.emotionalTag,
    importance: req.body.importance || 1
  });
  res.json({ memory });
});

memoryRouter.get("/summary", async (_req, res) => {
  const user = await ensureDefaultUser();
  res.json(summarizeMemories(user.id));
});
