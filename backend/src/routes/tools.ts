import { Router } from "express";
import { discoverPerkflySkill, installRepoSkill } from "../lib/github-skill";
import { prisma } from "../lib/prisma";

export const toolsRouter = Router();

toolsRouter.get("/", async (_req, res) => {
  res.json({
    tools: [
      { id: "chat", name: "Claude Compatible Chat", category: "llm" },
      { id: "shell", name: "Shell Execution", category: "workspace" },
      { id: "filesystem", name: "Filesystem", category: "workspace" },
      { id: "git", name: "Git", category: "workspace" },
      { id: "npm", name: "Package Manager", category: "workspace" },
      { id: "skill-installer", name: "Perkfly Skill Installer", category: "integration" }
    ]
  });
});

toolsRouter.get("/skills/perkfly", async (_req, res) => {
  res.json(await discoverPerkflySkill());
});

toolsRouter.post("/skills/perkfly/install", async (_req, res) => {
  const search = await discoverPerkflySkill();
  if (!search.bestMatch) {
    res.status(404).json({
      error: "No perkfly skill repository matched the configured keywords",
      candidates: search.candidates
    });
    return;
  }

  res.json(await installRepoSkill(search.bestMatch));
});

toolsRouter.get("/executions", async (req, res) => {
  const take = Math.min(Number(req.query.limit || 20), 100);
  const executions = await prisma.toolExecution.findMany({
    take,
    orderBy: { createdAt: "desc" },
    include: {
      workspace: {
        select: {
          id: true,
          name: true
        }
      }
    }
  });

  res.json({ executions });
});
