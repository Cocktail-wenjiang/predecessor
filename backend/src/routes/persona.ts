import { Router } from "express";
import { prisma } from "../lib/prisma";
import { ensureDefaultUser } from "../lib/defaults";

export const personaRouter = Router();

personaRouter.get("/", async (_req, res) => {
  const user = await ensureDefaultUser();
  const personas = await prisma.persona.findMany({
    where: { userId: user.id },
    include: {
      imports: {
        orderBy: { importedAt: "desc" }
      }
    },
    orderBy: { updatedAt: "desc" }
  });

  res.json({ personas });
});

personaRouter.post("/", async (req, res) => {
  const user = await ensureDefaultUser();
  const persona = await prisma.persona.create({
    data: {
      userId: user.id,
      name: req.body.name,
      avatar: req.body.avatar,
      description: req.body.description,
      corePrompt: req.body.corePrompt,
      moodBaseline: req.body.moodBaseline || "nostalgic",
      traits: req.body.traits || {},
      emotionalModel: req.body.emotionalModel || {},
      commonWords: req.body.commonWords || [],
      speechHabits: req.body.speechHabits || {},
      loveStyle: req.body.loveStyle || {},
      frequencyWords: req.body.frequencyWords || [],
      summary: req.body.summary
    }
  });

  res.json({ persona });
});

personaRouter.put("/:id", async (req, res) => {
  const persona = await prisma.persona.update({
    where: { id: req.params.id },
    data: {
      name: req.body.name,
      avatar: req.body.avatar,
      description: req.body.description,
      corePrompt: req.body.corePrompt,
      moodBaseline: req.body.moodBaseline,
      traits: req.body.traits,
      emotionalModel: req.body.emotionalModel,
      commonWords: req.body.commonWords,
      speechHabits: req.body.speechHabits,
      loveStyle: req.body.loveStyle,
      frequencyWords: req.body.frequencyWords,
      summary: req.body.summary
    }
  });

  res.json({ persona });
});

personaRouter.delete("/:id", async (req, res) => {
  await prisma.persona.delete({
    where: { id: req.params.id }
  });

  res.json({ ok: true });
});
