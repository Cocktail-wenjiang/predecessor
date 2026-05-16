// 记忆导入管线 —— 解析图片、文档、表格为结构化记忆条目

import fs from "fs";
import path from "path";
import crypto from "crypto";
import * as jschardet from "jschardet";
import XLSX from "xlsx";
import mammoth from "mammoth";
import { batchUpsertMemoriesByKey } from "./memory-store";

const iconv = (() => { try { return require("iconv-lite"); } catch { return null; } })();

// Fix filenames that have been corrupted by UTF-8 → Latin-1 misinterpretation.
// Uses segment-by-segment recovery to handle mixed valid+garbled text.
function recoverGarbledName(name: string): string {
  if (/[一-鿿]/.test(name)) return name;

  // Find sequences of 2+ high-byte characters (UTF-8 bytes misread as Latin-1)
  const GARBLED_RE = /[\x80-\xFF]{2,}/g;
  const segments = name.match(GARBLED_RE);
  if (!segments) return name;

  const uniqueSegments = [...new Set(segments)];
  let result = name;

  for (const segment of uniqueSegments) {
    try {
      const buffer = Buffer.from(segment, "latin1");
      const recovered = buffer.toString("utf8");
      if (/[一-鿿]/.test(recovered)) {
        result = result.split(segment).join(recovered);
      }
    } catch {
      // Recovery failed for this segment, keep original
    }
  }

  return result;
}

// Extract sender from various WeChat export JSON formats.
// WeChat/WeFlow/ChatLab exports use different field names.
function extractSender(item: Record<string, unknown>): string {
  // Common WeChat export fields (按优先级)
  const senderFields = [
    "talker",           // WeChat DB dump
    "talkerId",
    "sender",
    "user",
    "name",
    "from",
    "speaker",
    "nickName",
    "displayName",
    "m_nsRealChatUsr",  // WeFlow internal
    "m_nsFromUsr",
    "author",
    "contact_name",
    "person",
    "role",
  ];

  for (const field of senderFields) {
    const val = item[field];
    if (typeof val === "string" && val.trim()) return val.trim();
    if (typeof val === "number" && val > 0) return String(val);
  }

  // Some WeChat formats store sender in a nested object
  const nestedFields = ["user", "sender", "from", "author"];
  for (const field of nestedFields) {
    const nested = item[field];
    if (nested && typeof nested === "object") {
      const inner = nested as Record<string, unknown>;
      for (const subField of ["name", "nickname", "nickName", "displayName", "id", "talker"]) {
        const subVal = inner[subField];
        if (typeof subVal === "string" && subVal.trim()) return subVal.trim();
      }
    }
  }

  return "未知";
}

export interface ParsedContent {
  type: "image" | "document" | "spreadsheet" | "table";
  source: string;
  chunks: Array<{
    content: string;
    summary: string;
    index: number;
    metadata?: Record<string, unknown>;
  }>;
  totalSize: number;
  originalFilePath?: string;
}

function readFileSafe(filePath: string): string {
  const buffer = fs.readFileSync(filePath);

  // Prefer UTF-8; Node's TextDecoder handles it best.
  try {
    const utf8 = buffer.toString("utf8");
    const replacementRatio = (utf8.match(/�/g) || []).length / Math.max(utf8.length, 1);
    if (replacementRatio < 0.005) return utf8;
  } catch {
    // Continue to detection
  }

  // Use jschardet to guess encoding
  const detected = jschardet.detect(buffer);
  if (detected?.encoding) {
    const enc = detected.encoding.toLowerCase().replace(/^gb2312$/, "gbk");
    if (enc !== "utf-8" && enc !== "ascii") {
      if (iconv) {
        try {
          const decoded = iconv.decode(buffer, enc);
          if (!hasExcessiveGarbling(decoded)) return decoded;
        } catch {
          // fall through
        }
      }
      try {
        const decoded = new TextDecoder(enc).decode(buffer);
        if (!hasExcessiveGarbling(decoded)) return decoded;
      } catch {
        // fall through
      }
    }
  }

  // Try common Chinese encodings as fallback (never Latin-1 for text files)
  for (const enc of ["gbk", "gb18030"]) {
    try {
      if (iconv) {
        const decoded = iconv.decode(buffer, enc);
        if (!hasExcessiveGarbling(decoded)) return decoded;
      }
      const decoded = new TextDecoder(enc).decode(buffer);
      if (!hasExcessiveGarbling(decoded)) return decoded;
    } catch {
      // continue
    }
  }

  // Final fallback: return UTF-8 with replacements rather than corrupting to Latin-1
  return buffer.toString("utf8");
}

function hasExcessiveGarbling(text: string): boolean {
  // Garbled CJK text often has clusters of high-byte Latin-1 chars (À-ÿ) or
  // replacement characters
  const replacementCount = (text.match(/�/g) || []).length;
  const extendedLatin = (text.match(/[À-ÿ]/g) || []).length;
  const total = Math.max(text.length, 1);
  return (replacementCount + extendedLatin) / total > 0.02;
}

export async function parseFileForMemory(filePath: string, fileName: string): Promise<ParsedContent> {
  // Recover from UTF-8 → Latin-1 corruption in filenames (common on Windows multer)
  const safeFileName = recoverGarbledName(fileName);
  const ext = path.extname(safeFileName).toLowerCase();
  const stats = fs.statSync(filePath);

  // 图片：二进制处理
  if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"].includes(ext)) {
    return parseImage(filePath, safeFileName, stats.size);
  }

  // CSV / 表格
  if ([".csv"].includes(ext)) {
    const fileContent = readFileSafe(filePath);
    return parseSpreadsheetCsv(safeFileName, fileContent, stats.size);
  }

  // xlsx
  if ([".xlsx", ".xls"].includes(ext)) {
    return parseXlsx(filePath, safeFileName, stats.size);
  }

  // pptx / ppt — binary formats, store metadata only
  if ([".pptx", ".ppt"].includes(ext)) {
    return {
      type: "document",
      source: safeFileName,
      totalSize: stats.size,
      chunks: [{
        content: `[演示文稿] ${safeFileName}\n大小: ${formatSize(stats.size)}`,
        summary: `演示文稿: ${safeFileName}`,
        index: 0,
        metadata: { extension: ext, fileSize: stats.size }
      }]
    };
  }

  // pdf — store metadata only
  if ([".pdf"].includes(ext)) {
    return {
      type: "document",
      source: safeFileName,
      totalSize: stats.size,
      chunks: [{
        content: `[PDF文件] ${safeFileName}\n大小: ${formatSize(stats.size)}`,
        summary: `PDF: ${safeFileName}`,
        index: 0,
        metadata: { extension: ext, fileSize: stats.size }
      }]
    };
  }

  // docx / doc
  if ([".docx", ".doc"].includes(ext)) {
    return await parseDocx(filePath, safeFileName, stats.size);
  }

  // JSON 对话识别
  if ([".json"].includes(ext)) {
    const fileContent = readFileSafe(filePath);
    return parseJsonChat(safeFileName, fileContent, stats.size);
  }

  // 音频文件暂不支持解析，跳过
  // 文本类
  const textExts = [".txt", ".md", ".markdown", ".text", ".yaml", ".yml", ".xml", ".html", ".htm", ".css", ".js", ".ts", ".tsx", ".jsx", ".py", ".rs", ".go", ".java", ".c", ".cpp", ".h", ".sh", ".bat", ".ps1", ".ini", ".cfg", ".conf", ".log", ".sql", ".env", ".gitignore", ".prisma"];
  if (textExts.includes(ext) || ext === "" || !ext) {
    const fileContent = readFileSafe(filePath);
    return parseTextDocument(safeFileName, fileContent, stats.size);
  }

  // 未知格式：尝试文本，失败则标记为二进制
  try {
    const fileContent = readFileSafe(filePath);
    return parseTextDocument(safeFileName, fileContent, stats.size);
  } catch {
    return {
      type: "document",
      source: safeFileName,
      totalSize: stats.size,
      chunks: [{
        content: `[文件] ${safeFileName}\n类型: ${ext || "未知"}\n大小: ${formatSize(stats.size)}`,
        summary: `文件: ${safeFileName}`,
        index: 0,
        metadata: { extension: ext, fileSize: stats.size }
      }]
    };
  }
}

function parseImage(filePath: string, fileName: string, size: number): ParsedContent {
  const buffer = fs.readFileSync(filePath);
  const base64 = buffer.toString("base64");
  const mimeType = getImageMime(path.extname(fileName));
  const hash = crypto.createHash("md5").update(buffer).digest("hex").slice(0, 12);

  return {
    type: "image",
    source: fileName,
    totalSize: size,
    chunks: [{
      content: `[图片] ${fileName}\nMIME: ${mimeType}\n大小: ${formatSize(size)}\nHash: ${hash}`,
      summary: `图片: ${fileName} (${formatSize(size)})`,
      index: 0,
      metadata: { mimeType, fileSize: size, imageHash: hash }
      // base64 不存入 metadata，避免内存文件膨胀（需要时从原文件重新读取）
    }]
  };
}

function parseJsonChat(fileName: string, content: string, size: number): ParsedContent {
  try {
    const parsed = JSON.parse(content) as unknown;
    const chunks: ParsedContent["chunks"] = [];

    // 路径1: 数组格式 [{sender, content, timestamp}]
    if (Array.isArray(parsed)) {
      const messages = parsed.map((item: Record<string, unknown>, i: number) => {
        // 支持多种 WeChat/聊天 JSON 导出格式的发送者字段
        const sender = extractSender(item);
        const text = String(item.content || item.text || item.message || item.body || "");
        const time = String(item.timestamp || item.time || item.date || item.createdAt || item.createTime || i);
        return { sender, text, time };
      }).filter((m) => m.text.trim());

      if (messages.length > 0) {
        const summary = `JSON 对话: ${fileName}\n消息数: ${messages.length}`;
        const formatted = messages.map((m) => `[${m.time}] ${m.sender}: ${m.text}`).join("\n");
        chunks.push({
          content: `${summary}\n\n${formatted}`,
          summary,
          index: 0,
          metadata: { format: "json-array", messageCount: messages.length }
        });
      }
    }

    // 路径2: {messages: [...]} / {data: {messages: [...]}} 格式
    if (chunks.length === 0) {
      const findMessages = (obj: unknown): Array<Record<string, unknown>> | null => {
        if (!obj || typeof obj !== "object") return null;
        const o = obj as Record<string, unknown>;
        if (Array.isArray(o.messages)) return o.messages as Array<Record<string, unknown>>;
        if (Array.isArray(o.data)) return o.data as Array<Record<string, unknown>>;
        if (o.data && typeof o.data === "object" && Array.isArray((o.data as Record<string, unknown>).messages)) {
          return (o.data as Record<string, unknown>).messages as Array<Record<string, unknown>>;
        }
        return null;
      };

      const msgList = findMessages(parsed);
      if (msgList && msgList.length > 0) {
        const messages = msgList.map((item: Record<string, unknown>, i: number) => {
          const sender = String(item.sender || item.user || item.name || item.from || "未知");
          const text = String(item.content || item.text || item.message || item.body || "");
          const time = String(item.timestamp || item.time || item.date || item.createdAt || i);
          return { sender, text, time };
        }).filter((m) => m.text.trim());

        if (messages.length > 0) {
          const summary = `JSON 对话: ${fileName}\n消息数: ${messages.length}`;
          const formatted = messages.map((m) => `[${m.time}] ${m.sender}: ${m.text}`).join("\n");
          chunks.push({
            content: `${summary}\n\n${formatted}`,
            summary,
            index: 0,
            metadata: { format: "json-messages", messageCount: messages.length }
          });
        }
      }
    }

    // 路径3: 通用的键值对格式，尝试转成可读文本
    if (chunks.length === 0) {
      const flatJson = JSON.stringify(parsed, null, 2);
      const summary = `JSON 文件: ${fileName}`;
      // 如果 JSON 很小就直接装，大的话就存格式化版本
      if (flatJson.length <= 5000) {
        chunks.push({
          content: `${summary}\n\n${flatJson}`,
          summary,
          index: 0,
          metadata: { format: "json-raw", size: flatJson.length }
        });
      } else {
        // 大 JSON 分段存储
        const lines = flatJson.split("\n");
        const partSize = 200;
        for (let i = 0; i < lines.length; i += partSize) {
          const part = lines.slice(i, i + partSize).join("\n");
          chunks.push({
            content: `${summary} (第${Math.floor(i / partSize) + 1}段)\n\n${part}`,
            summary: `${summary} 第${Math.floor(i / partSize) + 1}段`,
            index: chunks.length,
            metadata: { format: "json-raw", totalSize: flatJson.length, partIndex: Math.floor(i / partSize) }
          });
        }
      }
    }

    return {
      type: "document",
      source: fileName,
      totalSize: size,
      chunks: chunks.length ? chunks : [{
        content: `[JSON 文件] ${fileName} (${formatSize(size)})\n内容为空或无数据。`,
        summary: `JSON: ${fileName}`,
        index: 0,
        metadata: { extension: ".json" }
      }]
    };
  } catch {
    // JSON 解析失败，回退到普通文本解析
    return parseTextDocument(fileName, content, size);
  }
}

function parseTextDocument(fileName: string, content: string, size: number): ParsedContent {
  const lines = content.split(/\r?\n/).filter((line) => line.trim());
  const chunks: ParsedContent["chunks"] = [];

  if (lines.length <= 3) {
    chunks.push({
      content: content.trim(),
      summary: content.trim().slice(0, 200),
      index: 0,
      metadata: { lineCount: lines.length }
    });
  } else {
    const paragraphs = content.split(/\n\n+/).filter((p) => p.trim());
    for (let i = 0; i < paragraphs.length; i++) {
      const paragraph = paragraphs[i].trim();
      if (!paragraph) continue;
      chunks.push({
        content: paragraph,
        summary: paragraph.slice(0, 200),
        index: i,
        metadata: { paragraphIndex: i, totalParagraphs: paragraphs.length }
      });
    }
  }

  return {
    type: "document",
    source: fileName,
    totalSize: size,
    chunks
  };
}

function parseSpreadsheetCsv(fileName: string, content: string, size: number): ParsedContent {
  const lines = content.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) {
    return { type: "spreadsheet", source: fileName, totalSize: size, chunks: [] };
  }

  const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  const rows = lines.slice(1).map((line) => {
    const cells = line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    const row: Record<string, string> = {};
    headers.forEach((header, i) => { row[header] = cells[i] || ""; });
    return row;
  });

  const summary = `CSV 表格: ${fileName}\n标题行: ${headers.join(", ")}\n数据行数: ${rows.length}`;
  const sample = rows.slice(0, 5).map((r) => JSON.stringify(r)).join("\n");

  return {
    type: "spreadsheet",
    source: fileName,
    totalSize: size,
    chunks: [{
      content: `${summary}\n\n前5行数据:\n${sample}${rows.length > 5 ? "\n... (更多数据已省略)" : ""}`,
      summary,
      index: 0,
      metadata: { headers, rowCount: rows.length, allRows: rows.slice(0, 100) }
    }]
  };
}

function parseXlsx(filePath: string, fileName: string, size: number): ParsedContent {
  const workbook = XLSX.readFile(filePath);
  const sheetNames = workbook.SheetNames;
  const chunks: ParsedContent["chunks"] = [];

  // 单 sheet 或少量 sheet 全部解析，多则仅第一个和汇总
  const sheetsToParse = sheetNames.length <= 3 ? sheetNames : [sheetNames[0]];

  for (const sheetName of sheetsToParse) {
    const sheet = workbook.Sheets[sheetName];
    const csv = XLSX.utils.sheet_to_csv(sheet);
    const parsed = parseSpreadsheetCsv(`${fileName}/${sheetName}`, csv, size);
    chunks.push(...parsed.chunks.map((c, i) => ({
      ...c,
      metadata: { ...c.metadata, sheetName, sheetIndex: i }
    })));
  }

  // 多 sheet 时给出汇总
  if (sheetNames.length > 3) {
    chunks.push({
      content: `[Excel 多Sheet汇总] ${fileName}\n包含 ${sheetNames.length} 个工作表: ${sheetNames.join(", ")}\n已解析 ${sheetsToParse.length} 个。`,
      summary: `Excel: ${fileName} (${sheetNames.length} sheets)`,
      index: chunks.length,
      metadata: { sheetCount: sheetNames.length, allSheetNames: sheetNames }
    });
  }

  return {
    type: "spreadsheet",
    source: fileName,
    totalSize: size,
    chunks: chunks.length ? chunks : [{
      content: `[Excel 文件] ${fileName} (${formatSize(size)})\n无数据。`,
      summary: `Excel 表格: ${fileName}`,
      index: 0,
      metadata: {}
    }]
  };
}

async function parseDocx(filePath: string, fileName: string, size: number): Promise<ParsedContent> {
  try {
    const result = await mammoth.extractRawText({ path: filePath });
    const text = result.value;
    const warnings = result.messages;

    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const summary = `Word 文档: ${fileName}\n字数: ~${text.length} 字符`;

    if (lines.length <= 5) {
      return {
        type: "document",
        source: fileName,
        totalSize: size,
        chunks: [{
          content: text.trim(),
          summary,
          index: 0,
          metadata: { charCount: text.length, warnings: warnings.slice(0, 5).map(w => w.message) }
        }]
      };
    }

    const paragraphs = text.split(/\n\n+/).filter((p) => p.trim());
    const chunks: ParsedContent["chunks"] = paragraphs.map((p, i) => ({
      content: p.trim(),
      summary: `${fileName} - 第${i + 1}段: ${p.trim().slice(0, 150)}`,
      index: i,
      metadata: { paragraphIndex: i, totalParagraphs: paragraphs.length, charCount: text.length }
    }));

    return { type: "document", source: fileName, totalSize: size, chunks };
  } catch (err) {
    return {
      type: "document",
      source: fileName,
      totalSize: size,
      chunks: [{
        content: `[Word 文件] ${fileName} (${formatSize(size)})\n解析失败: ${err instanceof Error ? err.message : String(err)}`,
        summary: `Word 文档: ${fileName}`,
        index: 0,
        metadata: { parseError: true }
      }]
    };
  }
}

export function generateMemoriesFromParsed(
  parsed: ParsedContent,
  userId: string,
  options?: { sourceKey?: string; importance?: number; emotionalTag?: string }
): Array<{ id: string }> {
  const sourceKey = options?.sourceKey || crypto.createHash("sha1").update(parsed.source).digest("hex");

  const inputs = parsed.chunks.map((chunk, i) => {
    const memoryKey = `${sourceKey}-chunk-${i}`;
    return {
      key: memoryKey,
      input: {
        type: `imported_${parsed.type}` as string,
        content: chunk.content,
        summary: chunk.summary,
        metadata: {
          source: parsed.source,
          type: parsed.type,
          chunkIndex: i,
          totalChunks: parsed.chunks.length,
          totalSize: parsed.totalSize,
          importedAt: new Date().toISOString(),
          ...chunk.metadata,
          key: memoryKey,
        },
        importance: options?.importance || 3,
        emotionalTag: options?.emotionalTag || undefined,
      },
    };
  });

  const memories = batchUpsertMemoriesByKey(userId, inputs);
  return memories.map((m) => ({ id: m.id }));
}

function getImageMime(ext: string): string {
  const map: Record<string, string> = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp"
  };
  return map[ext] || "application/octet-stream";
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}
