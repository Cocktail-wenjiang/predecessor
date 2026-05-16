// Anthropic SSE delta 事件解析为结构化 content blocks
// 参考: https://docs.anthropic.com/en/api/messages-streaming

export type ContentBlock =
  | TextBlock
  | ToolUseBlock
  | ThinkingBlock;

export interface TextBlock {
  type: "text";
  id: string;
  text: string;
  complete: boolean;
}

export interface ToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
  complete: boolean;
}

export interface ThinkingBlock {
  type: "thinking";
  id: string;
  text: string;
  complete: boolean;
}

export interface ToolResult {
  toolUseId: string;
  output: string;
  isError: boolean;
  durationMs: number;
}

interface RawBlock {
  type: string;
  index: number;
  id: string;
  name?: string;
  text: string;
  inputJson: string;
  complete: boolean;
}

export interface StreamCallbacks {
  onContentBlockStart: (block: { type: string; index: number; id: string; name?: string }) => void;
  onContentBlockDelta: (block: { index: number; type: string; text?: string; partialJson?: string }) => void;
  onContentBlockStop: (block: ContentBlock) => void;
  onToolUse: (block: ToolUseBlock) => void;
  onThinking: (text: string) => void;
  onText: (text: string) => void;
  onUsage: (usage: { inputTokens: number; outputTokens: number }) => void;
  onDone: () => void;
  onError: (error: Error) => void;
}

export class ContentAccumulator {
  private blocks = new Map<number, RawBlock>();
  private currentBlockIndex = -1;

  processEvent(event: Record<string, unknown>, callbacks: StreamCallbacks): void {
    const eventType = event.type as string | undefined;

    switch (eventType) {
      case "content_block_start": {
        const block = event.content_block as Record<string, unknown> | undefined;
        if (!block) return;
        const index = (event.index as number) ?? 0;
        const blockType = block.type as string;
        const id = (block.id as string) || `${blockType}-${index}`;
        const name = block.name as string | undefined;

        this.currentBlockIndex = index;
        this.blocks.set(index, {
          type: blockType,
          index,
          id,
          name,
          text: "",
          inputJson: "",
          complete: false,
        });

        callbacks.onContentBlockStart({ type: blockType, index, id, name });
        break;
      }

      case "content_block_delta": {
        const index = (event.index as number) ?? this.currentBlockIndex;
        const delta = event.delta as Record<string, unknown> | undefined;
        if (!delta) return;

        const deltaType = delta.type as string;
        const rawBlock = this.blocks.get(index);
        if (!rawBlock) return;

        callbacks.onContentBlockDelta({ index, type: deltaType });

        if (deltaType === "text_delta") {
          const text = (delta.text as string) || "";
          rawBlock.text += text;
          callbacks.onText(text);
        } else if (deltaType === "input_json_delta") {
          const partialJson = (delta.partial_json as string) || "";
          rawBlock.inputJson += partialJson;
          callbacks.onContentBlockDelta({ index, type: deltaType, partialJson });
        } else if (deltaType === "thinking_delta") {
          const thinking = (delta.thinking as string) || "";
          rawBlock.text += thinking;
          callbacks.onThinking(thinking);
        } else if (deltaType === "signature_delta") {
          // 思维签名，不需要处理
        }
        break;
      }

      case "content_block_stop": {
        const index = (event.index as number) ?? this.currentBlockIndex;
        const rawBlock = this.blocks.get(index);
        if (!rawBlock) return;
        rawBlock.complete = true;

        let contentBlock: ContentBlock;
        if (rawBlock.type === "tool_use") {
          const input = rawBlock.inputJson ? safeParseJson(rawBlock.inputJson) : {};
          contentBlock = {
            type: "tool_use",
            id: rawBlock.id,
            name: rawBlock.name || "unknown_tool",
            input,
            complete: true,
          };
          callbacks.onToolUse(contentBlock as ToolUseBlock);
        } else if (rawBlock.type === "thinking") {
          contentBlock = {
            type: "thinking",
            id: rawBlock.id,
            text: rawBlock.text,
            complete: true,
          };
        } else {
          contentBlock = {
            type: "text",
            id: rawBlock.id,
            text: rawBlock.text,
            complete: true,
          };
        }

        callbacks.onContentBlockStop(contentBlock);
        break;
      }

      case "message_delta": {
        const delta = event.delta as Record<string, unknown> | undefined;
        const usage = event.usage as Record<string, unknown> | undefined;
        if (usage) {
          callbacks.onUsage({
            inputTokens: (usage.input_tokens as number) || 0,
            outputTokens: (usage.output_tokens as number) || 0,
          });
        }
        if (delta?.stop_reason) {
          // AI 决定停止（end_turn, tool_use 等）
        }
        break;
      }

      case "message_stop": {
        callbacks.onDone();
        this.reset();
        break;
      }

      case "ping":
        break;

      case "error": {
        callbacks.onError(new Error(String(event.error || "Unknown streaming error")));
        break;
      }
    }
  }

  reset(): void {
    this.blocks.clear();
    this.currentBlockIndex = -1;
  }
}

function safeParseJson(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}
