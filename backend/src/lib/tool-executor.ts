// 工具调用分发器 —— 仅支持记忆读写，不包含文件/命令/Git 操作

import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { ensureDefaultUser } from "./defaults";
import { createMemory, listMemories } from "./memory-store";

export interface ToolResult {
  toolUseId: string;
  output: string;
  isError: boolean;
  durationMs: number;
}

export async function executeTool(
  toolName: string,
  args: Record<string, unknown>,
  workspaceId: string
): Promise<ToolResult> {
  const startedAt = Date.now();

  try {
    let output: unknown;

    switch (toolName) {
      case "read_memory": {
        const user = await ensureDefaultUser();
        const memories = listMemories(user.id);
        const query = String(args.query || "").toLowerCase();
        const matched = memories.filter(
          (m) =>
            m.content.toLowerCase().includes(query) ||
            (m.summary && m.summary.toLowerCase().includes(query)) ||
            (m.metadata?.source && String(m.metadata.source).toLowerCase().includes(query))
        );
        output = {
          count: matched.length,
          memories: matched.map((m) => ({
            id: m.id,
            summary: m.summary || m.content.slice(0, 200),
            emotionalTag: m.emotionalTag,
            importance: m.importance,
            createdAt: m.createdAt
          }))
        };
        break;
      }

      case "write_memory": {
        const user = await ensureDefaultUser();
        const memory = createMemory(user.id, {
          content: String(args.content || ""),
          summary: args.summary ? String(args.summary) : undefined,
          importance: typeof args.importance === "number" ? args.importance : 1,
          emotionalTag: args.emotionalTag ? String(args.emotionalTag) : undefined,
          type: "long_term"
        });
        output = { id: memory.id, summary: memory.summary, createdAt: memory.createdAt };
        break;
      }

      default:
        throw new Error(`Unknown tool: ${toolName}`);
    }

    const outputStr = typeof output === "string" ? output : JSON.stringify(output, null, 2);

    // 记录到 ToolExecution 表
    await prisma.toolExecution.create({
      data: {
        workspaceId,
        toolName,
        toolInput: args as unknown as Prisma.InputJsonValue,
        toolOutput: output as unknown as Prisma.InputJsonValue,
        status: "completed",
        durationMs: Date.now() - startedAt
      }
    });

    return {
      toolUseId: "",
      output: outputStr,
      isError: false,
      durationMs: Date.now() - startedAt
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    try {
      await prisma.toolExecution.create({
        data: {
          workspaceId,
          toolName,
          toolInput: args as unknown as Prisma.InputJsonValue,
          toolOutput: { error: message } as unknown as Prisma.InputJsonValue,
          status: "failed",
          durationMs: Date.now() - startedAt
        }
      });
    } catch {
      // 忽略记录失败
    }

    return {
      toolUseId: "",
      output: `Error: ${message}`,
      isError: true,
      durationMs: Date.now() - startedAt
    };
  }
}
