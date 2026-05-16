import fs from "fs";
import path from "path";
import multer from "multer";
import { Router } from "express";
import { ensureDefaultUser } from "../lib/defaults";
import {
  applyCorrection,
  cleanupUploadedFiles,
  getClientPaths,
  listSnapshotVersions,
  mergeWechatIntoPersona,
  readCurrentSnapshot,
  readDraft,
  rollbackSnapshot
} from "../lib/ex-skill";

const uploadsDir = path.resolve(process.cwd(), "..", "workspace-data", "uploads");
fs.mkdirSync(uploadsDir, { recursive: true });

const upload = multer({
  dest: uploadsDir,
  limits: {
    files: 500
  }
});

function getUploadedFiles(files: Express.Multer.File[] | { [fieldname: string]: Express.Multer.File[] } | undefined) {
  if (!files) return [];
  if (Array.isArray(files)) return files;
  return Object.values(files).flat();
}

export const exSkillRouter = Router();

exSkillRouter.get("/drafts/:id", async (req, res) => {
  const draft = readDraft(String(req.params.id));
  if (!draft) {
    res.status(404).json({ error: "Draft not found" });
    return;
  }

  res.json({ draft });
});

exSkillRouter.get("/personas/:personaId", async (req, res) => {
  const personaId = String(req.params.personaId);
  const snapshot = readCurrentSnapshot(personaId);
  if (!snapshot) {
    res.status(404).json({ error: "Ex-skill snapshot not found for this persona" });
    return;
  }

  res.json({
    snapshot,
    versions: listSnapshotVersions(personaId)
  });
});

exSkillRouter.post("/personas/:personaId/merge/wechat", upload.array("files"), async (req, res) => {
  const files = getUploadedFiles(req.files);
  if (!files.length) {
    res.status(400).json({ error: "Missing files" });
    return;
  }

  const user = await ensureDefaultUser();
  const personaId = String(req.params.personaId);

  try {
    const clientPaths = getClientPaths(req.body as Record<string, unknown>, files.length);
    const result = await mergeWechatIntoPersona({
      userId: user.id,
      personaId,
      files,
      clientPaths,
      selectedContactId: String(req.body.selectedContactId || "").trim() || undefined,
      intake: {
        basicInfo: String(req.body.basicInfo || "").trim() || undefined,
        personalityProfile: String(req.body.personalityProfile || "").trim() || undefined,
        notes: String(req.body.notes || "").trim() || undefined
      }
    });

    res.json(result);
  } finally {
    cleanupUploadedFiles(files);
  }
});

exSkillRouter.post("/personas/:personaId/corrections", async (req, res) => {
  const user = await ensureDefaultUser();
  const personaId = String(req.params.personaId);
  const scene = String(req.body.scene || "").trim();
  const wrong = String(req.body.wrong || "").trim();
  const correct = String(req.body.correct || "").trim();
  const targetValue = Array.isArray(req.body.target) ? req.body.target[0] : req.body.target;

  if (!wrong || !correct) {
    res.status(400).json({ error: "Both wrong and correct are required" });
    return;
  }

  const result = await applyCorrection({
    userId: user.id,
    personaId,
    scene: scene || "General",
    wrong,
    correct,
    target: targetValue === "memories" || targetValue === "persona" ? targetValue : undefined
  });

  res.json(result);
});

exSkillRouter.get("/personas/:personaId/versions", async (req, res) => {
  const personaId = String(req.params.personaId);
  res.json({
    versions: listSnapshotVersions(personaId)
  });
});

exSkillRouter.post("/personas/:personaId/rollback", async (req, res) => {
  const user = await ensureDefaultUser();
  const personaId = String(req.params.personaId);
  const version = String(req.body.version || "").trim();

  if (!version) {
    res.status(400).json({ error: "Missing version" });
    return;
  }

  const result = await rollbackSnapshot({
    userId: user.id,
    personaId,
    version
  });

  res.json(result);
});
