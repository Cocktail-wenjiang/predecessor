import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { ensureDefaultUser, ensureDefaultWorkspace } from "../lib/defaults";
import {
  deleteWorkspaceEntry,
  listWorkspaceEntries,
  readWorkspaceFile,
  resolveWorkspacePath,
  runWorkspaceCommand,
  searchWorkspace,
  writeWorkspaceFile
} from "../lib/workspace";

export const workspaceRouter = Router();

workspaceRouter.get("/", async (_req, res) => {
  const user = await ensureDefaultUser();
  await ensureDefaultWorkspace(user.id);
  const workspaces = await prisma.workspace.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" }
  });

  res.json({ workspaces });
});

workspaceRouter.post("/", async (req, res) => {
  const user = await ensureDefaultUser();
  const workspace = await prisma.workspace.create({
    data: {
      userId: user.id,
      name: req.body.name,
      rootPath: resolveWorkspacePath(process.cwd(), req.body.rootPath || `../workspace-data/${req.body.name}`),
      shell: process.platform === "win32" ? "powershell" : "bash"
    }
  });

  res.json({ workspace });
});

workspaceRouter.get("/:id/tree", async (req, res) => {
  const workspace = await prisma.workspace.findUnique({ where: { id: req.params.id } });
  if (!workspace) {
    res.status(404).json({ error: "Workspace not found" });
    return;
  }

  res.json({
    rootPath: workspace.rootPath,
    entries: listWorkspaceEntries(workspace.rootPath, String(req.query.path || ""))
  });
});

workspaceRouter.get("/:id/file", async (req, res) => {
  const workspace = await prisma.workspace.findUnique({ where: { id: req.params.id } });
  if (!workspace) {
    res.status(404).json({ error: "Workspace not found" });
    return;
  }

  res.json(readWorkspaceFile(workspace.rootPath, String(req.query.path || "")));
});

workspaceRouter.post("/:id/file", async (req, res) => {
  const workspace = await prisma.workspace.findUnique({ where: { id: req.params.id } });
  if (!workspace) {
    res.status(404).json({ error: "Workspace not found" });
    return;
  }

  res.json(writeWorkspaceFile(workspace.rootPath, String(req.body.path || ""), String(req.body.content || "")));
});

workspaceRouter.delete("/:id/file", async (req, res) => {
  const workspace = await prisma.workspace.findUnique({ where: { id: req.params.id } });
  if (!workspace) {
    res.status(404).json({ error: "Workspace not found" });
    return;
  }

  res.json(deleteWorkspaceEntry(workspace.rootPath, String(req.query.path || "")));
});

workspaceRouter.get("/:id/search", async (req, res) => {
  const workspace = await prisma.workspace.findUnique({ where: { id: req.params.id } });
  if (!workspace) {
    res.status(404).json({ error: "Workspace not found" });
    return;
  }

  res.json({
    results: searchWorkspace(workspace.rootPath, String(req.query.q || ""))
  });
});

workspaceRouter.post("/:id/shell", async (req, res) => {
  const workspace = await prisma.workspace.findUnique({ where: { id: req.params.id } });
  if (!workspace) {
    res.status(404).json({ error: "Workspace not found" });
    return;
  }

  const result = await runWorkspaceCommand(workspace.rootPath, String(req.body.command || ""), Number(req.body.timeout || 30000));

  await prisma.toolExecution.create({
    data: {
      workspaceId: workspace.id,
      toolName: "shell",
      toolInput: { command: req.body.command } as Prisma.InputJsonValue,
      toolOutput: result as Prisma.InputJsonValue,
      status: "completed"
    }
  });

  res.json(result);
});

workspaceRouter.post("/:id/git", async (req, res) => {
  const workspace = await prisma.workspace.findUnique({ where: { id: req.params.id } });
  if (!workspace) {
    res.status(404).json({ error: "Workspace not found" });
    return;
  }

  const action = String(req.body.action || "status");
  const arg = String(req.body.arg || "");
  const commandMap: Record<string, string> = {
    status: "git status --short",
    diff: "git diff",
    log: "git log --oneline -20",
    branch: "git branch",
    pull: "git pull",
    push: "git push",
    add: `git add ${arg}`.trim(),
    commit: `git commit -m "${arg.replace(/"/g, '\\"')}"`.trim()
  };

  const command = commandMap[action];
  if (!command) {
    res.status(400).json({ error: "Unsupported git action" });
    return;
  }

  const result = await runWorkspaceCommand(workspace.rootPath, command, 60000);

  await prisma.toolExecution.create({
    data: {
      workspaceId: workspace.id,
      toolName: "git",
      toolInput: { action, arg } as Prisma.InputJsonValue,
      toolOutput: result as Prisma.InputJsonValue,
      status: "completed"
    }
  });

  res.json(result);
});

workspaceRouter.post("/:id/npm", async (req, res) => {
  const workspace = await prisma.workspace.findUnique({ where: { id: req.params.id } });
  if (!workspace) {
    res.status(404).json({ error: "Workspace not found" });
    return;
  }

  const action = String(req.body.action || "install");
  const pkg = String(req.body.package || "");
  const commandMap: Record<string, string> = {
    install: "npm install",
    update: "npm update",
    add: `npm install ${pkg}`.trim(),
    remove: `npm uninstall ${pkg}`.trim(),
    run: `npm run ${pkg}`.trim()
  };

  const command = commandMap[action];
  if (!command) {
    res.status(400).json({ error: "Unsupported npm action" });
    return;
  }

  const result = await runWorkspaceCommand(workspace.rootPath, command, 180000);

  await prisma.toolExecution.create({
    data: {
      workspaceId: workspace.id,
      toolName: "npm",
      toolInput: { action, package: pkg } as Prisma.InputJsonValue,
      toolOutput: result as Prisma.InputJsonValue,
      status: "completed"
    }
  });

  res.json(result);
});
