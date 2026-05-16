// 简化工具定义 —— AI 仅允许聊天和记忆操作，不可操作文件、执行命令
// 工具集只保留：read_memory、write_memory

export interface ClaudeTool {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, { type: string; description: string }>;
    required?: string[];
  };
}

export const CLAUDE_TOOLS: ClaudeTool[] = [
  {
    name: "read_memory",
    description: "搜索用户的记忆库，获取相关上下文",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "搜索记忆的关键词" }
      },
      required: ["query"]
    }
  },
  {
    name: "write_memory",
    description: "将重要信息写入用户的记忆库",
    input_schema: {
      type: "object",
      properties: {
        content: { type: "string", description: "要记录的记忆内容" },
        summary: { type: "string", description: "记忆摘要（可选）" },
        importance: { type: "number", description: "重要程度 1-5（默认 1）" },
        emotionalTag: { type: "string", description: "情感标签：happy/sad/nostalgic/angry/neutral" }
      },
      required: ["content"]
    }
  }
];
