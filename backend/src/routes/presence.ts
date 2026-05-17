import { Router } from "express";
import { updatePresenceState, getPresenceState } from "../lib/presence-state";

export const presenceRouter = Router();

presenceRouter.get("/", async (_req, res) => {
  try {
    const state = await getPresenceState();
    res.json(state);
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
});

presenceRouter.post("/", async (req, res) => {
  try {
    const state = await updatePresenceState(req.body as {
      moodPrimary?: string;
      moodIntensity?: number;
      relationshipTension?: number;
      lastMsgMinutesAgo?: number;
      forceState?: "online" | "busy" | "sleeping" | "low_mood" | "away" | "offline";
    });
    res.json(state);
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
});
