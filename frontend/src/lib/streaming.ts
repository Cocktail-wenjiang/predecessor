// 客户端 content block 解析（与服务端 streaming-content.ts 对应）

export type ContentBlockType = "text" | "tool_use" | "thinking";

export interface ContentBlock {
  type: ContentBlockType;
  id: string;
  name?: string;
  text?: string;
  input?: Record<string, unknown>;
  status: "pending" | "streaming" | "done";
  index: number;
}

export interface ToolResult {
  toolUseId: string;
  output: string;
  isError: boolean;
  durationMs: number;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export function createEmptyBlock(type: ContentBlockType, index: number, id?: string, name?: string): ContentBlock {
  return {
    type,
    id: id || `${type}-${index}-${Date.now()}`,
    name,
    text: "",
    input: undefined,
    status: "pending",
    index
  };
}
