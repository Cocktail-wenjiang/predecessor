import fs from "fs";
import path from "path";
import crypto from "crypto";
import multer from "multer";
import { Router } from "express";
import { ensureDefaultUser } from "../lib/defaults";
import {
  analyzeWechatImport,
  applyDraft,
  cleanupUploadedFiles,
  getClientPaths,
  previewWechatImport
} from "../lib/ex-skill";
import {
  parseFileForMemory
} from "../lib/memory-import";
import { batchUpsertMemoriesByKey, clearImportedMemories } from "../lib/memory-store";
import {
  generatePersonaFiles,
  trackPersonaFile,
  writePersonaFiles,
} from "../lib/persona-file";
import type { BatchUpsertItem } from "../lib/memory-store";

const uploadsDir = path.resolve(process.cwd(), "..", "workspace-data", "uploads");
const persistentUploadsDir = path.resolve(process.cwd(), "..", "workspace-data", "persistent-files");
fs.mkdirSync(uploadsDir, { recursive: true });
fs.mkdirSync(persistentUploadsDir, { recursive: true });

const upload = multer({
  dest: uploadsDir,
  limits: {
    files: 2000,
    fileSize: 512 * 1024 * 1024, // 512 MB per file
    fieldSize: 10 * 1024 * 1024,  // 10 MB field value
  }
});

function getUploadedFiles(files: Express.Multer.File[] | { [fieldname: string]: Express.Multer.File[] } | undefined) {
  if (!files) return [];
  if (Array.isArray(files)) return files;
  return Object.values(files).flat();
}

export const importRouter = Router();

importRouter.post("/wechat/preview", upload.array("files"), async (req, res) => {
  const files = getUploadedFiles(req.files);
  if (!files.length) {
    res.status(400).json({ error: "Missing files" });
    return;
  }

  try {
    const clientPaths = getClientPaths(req.body as Record<string, unknown>, files.length);
    const preview = await previewWechatImport(files, clientPaths);

    if (!preview.parsedFiles) {
      res.status(400).json({
        error: "No chat messages parsed from the uploaded files. Supported formats: .txt, .json, .html"
      });
      return;
    }

    res.json(preview);
  } finally {
    cleanupUploadedFiles(files);
  }
});

importRouter.post("/wechat/analyze", upload.array("files"), async (req, res) => {
  const files = getUploadedFiles(req.files);
  if (!files.length) {
    res.status(400).json({ error: "Missing files" });
    return;
  }

  const user = await ensureDefaultUser();

  try {
    const clientPaths = getClientPaths(req.body as Record<string, unknown>, files.length);
    const draft = await analyzeWechatImport({
      userId: user.id,
      files,
      clientPaths,
      selectedContactId: String(req.body.selectedContactId || "").trim() || undefined,
      intake: {
        personaId: String(req.body.personaId || "").trim() || undefined,
        personaName: String(req.body.personaName || "").trim() || undefined,
        basicInfo: String(req.body.basicInfo || "").trim() || undefined,
        personalityProfile: String(req.body.personalityProfile || "").trim() || undefined,
        notes: String(req.body.notes || "").trim() || undefined
      }
    });

    res.json({
      draftId: draft.id,
      persona: {
        id: draft.personaId,
        name: draft.personaName
      },
      contact: draft.contact,
      analysis: draft.analysis
    });
  } finally {
    cleanupUploadedFiles(files);
  }
});

importRouter.post("/wechat/apply", async (req, res) => {
  const draftId = String(req.body.draftId || "").trim();
  if (!draftId) {
    res.status(400).json({ error: "Missing draftId" });
    return;
  }

  const result = await applyDraft(draftId);
  res.json(result);
});

importRouter.post("/wechat", upload.array("files"), async (req, res) => {
  const files = getUploadedFiles(req.files);
  if (!files.length) {
    res.status(400).json({ error: "Missing files" });
    return;
  }

  const user = await ensureDefaultUser();

  try {
    const clientPaths = getClientPaths(req.body as Record<string, unknown>, files.length);
    const draft = await analyzeWechatImport({
      userId: user.id,
      files,
      clientPaths,
      selectedContactId: String(req.body.selectedContactId || "").trim() || undefined,
      intake: {
        personaId: String(req.body.personaId || "").trim() || undefined,
        personaName: String(req.body.personaName || "").trim() || undefined,
        basicInfo: String(req.body.basicInfo || "").trim() || undefined,
        personalityProfile: String(req.body.personalityProfile || "").trim() || undefined,
        notes: String(req.body.notes || "").trim() || undefined
      }
    });

    const applied = await applyDraft(draft.id);

    res.json({
      import: applied.import,
      analysis: applied.snapshot.analysis,
      persona: {
        id: applied.snapshot.personaId,
        name: applied.snapshot.personaName
      },
      contact: draft.contact,
      draftId: draft.id,
      snapshotVersion: applied.snapshot.version
    });
  } finally {
    cleanupUploadedFiles(files);
  }
});

// 记忆导入端点：上传图片、文档、表格，解析为记忆条目
importRouter.post("/memory", (req, res, next) => {
  upload.array("files")(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        res.status(413).json({ error: `上传错误: ${err.message} (${err.code})` });
      } else {
        next(err);
      }
      return;
    }
    next();
  });
}, async (req, res) => {
  const files = getUploadedFiles(req.files);
  if (!files.length) {
    res.status(400).json({ error: "Missing files" });
    return;
  }

  const user = await ensureDefaultUser();
  const importance = Number(req.body.importance || 3);
  const emotionalTag = String(req.body.emotionalTag || "").trim() || undefined;

  try {
    // Phase 0: clear previous imported memories so old and new imports don't mix
    await clearImportedMemories(user.id);

    // Phase 1: copy files to persistent dir (fast, synchronous)
    const persistentPaths: Array<{ filePath: string; fileName: string }> = [];
    for (const [i, file] of files.entries()) {
      const safeExt = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, "");
      const persistentPath = path.join(persistentUploadsDir, `${Date.now()}_${i}${safeExt || ".bin"}`);
      fs.copyFileSync(file.path, persistentPath);
      persistentPaths.push({ filePath: persistentPath, fileName: file.originalname });
    }

    // Phase 2: parse all files in parallel
    const parsedResults = await Promise.all(
      persistentPaths.map(({ filePath, fileName }) => parseFileForMemory(filePath, fileName))
    );

    // Phase 3: build batch upsert items from all parsed results
    const allItems: BatchUpsertItem[] = [];
    const results: Array<{
      fileName: string;
      type: string;
      memoryIds: string[];
      chunks: number;
    }> = [];

    for (const parsed of parsedResults) {
      const sourceKey = crypto.createHash("sha1").update(parsed.source).digest("hex");
      const items: BatchUpsertItem[] = parsed.chunks.map((chunk, j) => {
        const memoryKey = `${sourceKey}-chunk-${j}`;
        return {
          key: memoryKey,
          input: {
            type: `imported_${parsed.type}`,
            content: chunk.content,
            summary: chunk.summary,
            metadata: {
              source: parsed.source,
              type: parsed.type,
              chunkIndex: j,
              totalChunks: parsed.chunks.length,
              totalSize: parsed.totalSize,
              importedAt: new Date().toISOString(),
              ...chunk.metadata,
              key: memoryKey,
            },
            importance,
            emotionalTag,
          },
        };
      });
      allItems.push(...items);
    }

    // Phase 4: single batch write to store + DB
    const memories = batchUpsertMemoriesByKey(user.id, allItems);

    // Phase 5: map results back to files
    let offset = 0;
    for (const parsed of parsedResults) {
      const fileMemories = memories.slice(offset, offset + parsed.chunks.length);
      results.push({
        fileName: parsed.source,
        type: parsed.type,
        memoryIds: fileMemories.map((m) => m.id),
        chunks: parsed.chunks.length,
      });
      offset += parsed.chunks.length;
    }

    res.json({ imported: results });

    // Phase 6: generate persona.md + memories.md from uploaded content
    try {
      const result = await generatePersonaFiles({
        userId: user.id,
        sourceType: "import",
        sourceId: `memory-import-${Date.now()}`,
        parsedResults: parsedResults.map((p) => ({
          type: p.type,
          source: p.source,
          chunks: p.chunks.map((c) => ({ content: c.content, summary: c.summary, metadata: c.metadata })),
        })),
      });
      await writePersonaFiles(result);
      await trackPersonaFile(user.id, {
        personaId: null,
        sourceType: "import",
        sourceId: result.analysis.contactName,
        personaFilePath: result.personaFilePath,
        memoriesFilePath: result.memoriesFilePath,
        personaMd: result.personaMd,
      });
    } catch (e) {
      console.warn("Persona file generation failed:", (e as Error).message);
    }

    // 导入完成后清理临时副本 —— 内容已存入记忆区，不再需要持久副本
    for (const { filePath } of persistentPaths) {
      try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch { /* ignore */ }
    }
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  } finally {
    cleanupUploadedFiles(files);
  }
});
