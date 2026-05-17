import { Router } from "express";
import { ensureDefaultUser } from "../lib/defaults";
import { recallMemories } from "../lib/memory-recall";

export const memoryRecallRouter = Router();

memoryRecallRouter.post("/", async (req, res) => {
  const user = await ensureDefaultUser();
  const { query = "", limit = 30 } = req.body as { query?: string; limit?: number };
  try {
    const result = recallMemories({ userId: user.id, query, limit });
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
});
