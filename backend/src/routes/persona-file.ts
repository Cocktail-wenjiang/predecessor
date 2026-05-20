import { Router } from "express";
import { ensureDefaultUser } from "../lib/defaults";
import {
  deletePersonaFileRecord,
  getPersonaFileContent,
  listPersonaFilesForUser,
} from "../lib/persona-file";

export const personaFileRouter = Router();

personaFileRouter.get("/", async (req, res) => {
  const user = await ensureDefaultUser();
  try {
    const files = await listPersonaFilesForUser(user.id);
    res.json({ files });
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
});

personaFileRouter.get("/:id", async (req, res) => {
  const user = await ensureDefaultUser();
  try {
    const all = await listPersonaFilesForUser(user.id);
    const found = all.find((f: any) => f.id === req.params.id);
    if (!found) {
      res.status(404).json({ error: "Persona file not found" });
      return;
    }
    const content = await getPersonaFileContent(
      String(found.filePath),
      found.memoriesPath ? String(found.memoriesPath) : undefined
    );
    res.json({ id: found.id, ...content });
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
});

personaFileRouter.delete("/:id", async (req, res) => {
  const user = await ensureDefaultUser();
  try {
    const all = await listPersonaFilesForUser(user.id);
    const found = all.find((f: any) => f.id === req.params.id);
    if (!found) {
      res.status(404).json({ error: "Persona file not found" });
      return;
    }
    const deleted = await deletePersonaFileRecord(String(req.params.id));
    res.json({ ok: deleted, message: deleted ? "Persona file deleted" : "Failed to delete" });
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
});
