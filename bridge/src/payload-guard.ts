import type { ChatPayload } from "./connection";

const MAX_TEXT_LENGTH = 20_000;
const INLINE_NOISE_PATTERNS = [
  "invalid tool parameters",
  "tool error",
  "request failed",
  "bad request",
];
const TOOL_SCHEMA_ERROR_LINES = [
  /inputvalidationerror/iu,
  /taskcreate failed due to the following issues/iu,
  /the required parameter .* is missing/iu,
  /an unexpected parameter .* was provided/iu,
  /this tool'?s schema was not sent to the api/iu,
  /it was not in the discovered-tool set/iu,
  /typed parameters .* get emitted as strings/iu,
  /client-side parser rejects them/iu,
  /load the tool first: call toolsearch/iu,
  /select:taskcreate/iu,
];

function sanitizeText(value: string, aggressive = false): string {
  let text = value.normalize("NFKC");
  text = text.replace(/\uFEFF/g, "");
  text = text.replace(/\r\n?/g, "\n");
  text = text.replace(/[\u2022\u25CF\u25A0\u25A3\u25B7\u25BD\u23BF\u23BE\u27A2\u2043\u2219]/gu, " ");
  text = text.replace(/^[^\p{L}\p{N}]*(API Error|Error|Invalid|Traceback|Exception|WARNING|⚠️|❌).*?$/gimu, "");
  text = text.replace(/^\s*⎿.*?$/gmu, "");
  text = text.replace(/\s*⎿\s*/gu, " ");
  text = text.replace(/^\s*at\s+.+?$/gmu, "");

  text = text
    .split("\n")
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) return true;
      return !TOOL_SCHEMA_ERROR_LINES.some((pattern) => pattern.test(trimmed));
    })
    .join("\n");

  for (const pattern of INLINE_NOISE_PATTERNS) {
    const inline = new RegExp(`\\b${pattern}\\b`, "giu");
    const lineOnly = new RegExp(`^\\s*${pattern}\\s*$`, "gimu");
    text = text.replace(inline, "");
    text = text.replace(lineOnly, "");
  }

  const punctuationMap: Record<string, string> = {
    "，": ",",
    "。": ".",
    "：": ":",
    "；": ";",
    "（": "(",
    "）": ")",
    "【": "[",
    "】": "]",
    "“": "\"",
    "”": "\"",
    "‘": "'",
    "’": "'",
    "！": "!",
    "？": "?",
  };

  text = Array.from(text, (char) => punctuationMap[char] ?? char).join("");
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  text = text.replace(/[ \t]+/g, " ");
  text = text.replace(/\n[ \t]+/g, "\n");
  text = text.replace(/\n\s*\n\s*\n+/g, "\n\n");
  text = text.trim();

  if (aggressive) {
    text = text.replace(/[^\p{L}\p{N}\p{P}\p{Zs}\n\t]/gu, "");
    text = text.replace(/\s+/g, " ").trim();
  }

  if (text.length > MAX_TEXT_LENGTH) {
    text = text.slice(0, MAX_TEXT_LENGTH).trimEnd();
  }

  return text;
}

function sanitizeUnknownAsText(value: unknown, aggressive = false): string {
  if (typeof value === "string") {
    return sanitizeText(value, aggressive);
  }

  if (value == null) {
    return "";
  }

  if (typeof value === "object") {
    try {
      return sanitizeText(JSON.stringify(value), aggressive);
    } catch {
      return "";
    }
  }

  return sanitizeText(String(value), aggressive);
}

function sanitizeContentBlocks(blocks: unknown[], aggressive = false): Array<Record<string, unknown>> {
  const sanitized: Array<Record<string, unknown>> = [];

  for (const rawBlock of blocks) {
    if (!rawBlock || typeof rawBlock !== "object" || Array.isArray(rawBlock)) {
      continue;
    }

    const block = rawBlock as Record<string, unknown>;
    const type = typeof block.type === "string" ? block.type : "text";

    if (type === "text") {
      const text = sanitizeUnknownAsText(block.text ?? block.content ?? "", aggressive);
      if (!text) continue;
      sanitized.push({ ...block, type: "text", text });
      continue;
    }

    if (type === "tool_result") {
      const toolUseId = typeof block.tool_use_id === "string" ? block.tool_use_id : "";
      if (!toolUseId) continue;

      let content: unknown = block.content;
      if (typeof content === "string") {
        content = sanitizeText(content, aggressive);
      } else if (Array.isArray(content)) {
        content = sanitizeContentBlocks(content, aggressive);
      } else if (content && typeof content === "object") {
        content = sanitizeUnknownAsText(content, aggressive);
      } else {
        content = "";
      }

      if ((typeof content === "string" && !content) || (Array.isArray(content) && content.length === 0)) {
        continue;
      }

      sanitized.push({
        ...block,
        type: "tool_result",
        tool_use_id: toolUseId,
        content,
      });
      continue;
    }

    if (type === "tool_use") {
      const id = typeof block.id === "string" ? block.id.trim() : "";
      const name = typeof block.name === "string" ? block.name.trim() : "";
      if (!id || !name) continue;

      sanitized.push({
        ...block,
        type: "tool_use",
        id,
        name,
        input: block.input && typeof block.input === "object" ? block.input : {},
      });
      continue;
    }

    sanitized.push(block);
  }

  return sanitized;
}

function sanitizeMessages(
  messages: Array<Record<string, unknown>>,
  aggressive = false,
): Array<Record<string, unknown>> {
  const sanitized = messages
    .map((message) => {
      const role = typeof message.role === "string" ? message.role : "user";
      const normalizedRole =
        role === "assistant" || role === "user" ? role : role === "system" ? "user" : "user";

      let content: string | Array<Record<string, unknown>> = "";
      if (typeof message.content === "string") {
        content = sanitizeText(message.content, aggressive);
      } else if (Array.isArray(message.content)) {
        content = sanitizeContentBlocks(message.content, aggressive);
      } else {
        content = sanitizeUnknownAsText(message.content, aggressive);
      }

      if ((typeof content === "string" && !content) || (Array.isArray(content) && content.length === 0)) {
        return null;
      }

      return {
        ...message,
        role: normalizedRole,
        content,
      };
    })
    .filter((message): message is NonNullable<typeof message> => message !== null);

  return sanitized;
}

function sanitizeSystem(system: ChatPayload["system"], aggressive = false): ChatPayload["system"] {
  if (typeof system === "string") {
    const text = sanitizeText(system, aggressive);
    return text || undefined;
  }

  if (Array.isArray(system)) {
    const items = system
      .map((item) => sanitizeText(String(item || ""), aggressive))
      .filter(Boolean);
    return items.length > 0 ? items : undefined;
  }

  return undefined;
}

export function sanitizeChatPayload(payload: ChatPayload, aggressive = false): ChatPayload {
  const messages = sanitizeMessages(payload.messages || [], aggressive);

  if (messages.length === 0) {
    throw new Error("Blocked invalid upstream payload: all messages became empty after sanitization.");
  }

  const system = sanitizeSystem(payload.system, aggressive);
  const tools = Array.isArray(payload.tools)
    ? payload.tools.filter((tool) => tool && typeof tool === "object")
    : payload.tools;

  return {
    ...payload,
    messages,
    ...(system ? { system } : {}),
    ...(tools ? { tools } : {}),
  };
}

export function isInvalidInputError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || "");
  return /400/i.test(message) && /(invalid input|input you provided is invalid|invalid_request_error)/i.test(message);
}

export function isToolSchemaCompatibilityError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || "");
  return (
    /inputvalidationerror/iu.test(message) ||
    /schema was not sent to the api/iu.test(message) ||
    /discovered-tool set/iu.test(message) ||
    /unexpected parameter/iu.test(message) ||
    /required parameter .* is missing/iu.test(message) ||
    /load the tool first: call toolsearch/iu.test(message) ||
    /select:taskcreate/iu.test(message) ||
    /taskcreate failed due to the following issues/iu.test(message)
  );
}

function blocksToPlainText(blocks: unknown[], aggressive = false): string {
  const parts: string[] = [];

  for (const rawBlock of blocks) {
    if (!rawBlock || typeof rawBlock !== "object" || Array.isArray(rawBlock)) {
      continue;
    }

    const block = rawBlock as Record<string, unknown>;
    const type = typeof block.type === "string" ? block.type : "text";

    if (type === "text") {
      const text = sanitizeUnknownAsText(block.text ?? block.content ?? "", aggressive);
      if (text) {
        parts.push(text);
      }
      continue;
    }

    if (type === "tool_result") {
      const content = Array.isArray(block.content)
        ? blocksToPlainText(block.content, aggressive)
        : sanitizeUnknownAsText(block.content ?? "", aggressive);
      if (content) {
        parts.push(content);
      }
    }
  }

  return parts.join("\n\n").trim();
}

export function downgradeToTextOnlyPayload(payload: ChatPayload, aggressive = false): ChatPayload {
  const sanitized = sanitizeChatPayload(payload, aggressive);

  const textOnlyMessages = sanitized.messages
    .map((message) => {
      let content = "";

      if (typeof message.content === "string") {
        content = sanitizeText(message.content, aggressive);
      } else if (Array.isArray(message.content)) {
        content = blocksToPlainText(message.content, aggressive);
      } else {
        content = sanitizeUnknownAsText(message.content, aggressive);
      }

      if (!content) {
        return null;
      }

      return {
        role: typeof message.role === "string" && message.role === "assistant" ? "assistant" : "user",
        content,
      };
    })
    .filter((message): message is { role: "user" | "assistant"; content: string } => message !== null);

  if (textOnlyMessages.length === 0) {
    throw new Error("Blocked invalid upstream payload: no text content remained after tool downgrade.");
  }

  return {
    ...sanitized,
    messages: textOnlyMessages,
    tools: undefined,
    tool_choice: undefined,
  };
}
