// 多轮工具执行循环
// 发送消息 → AI 响应 → 如果有 tool_use → 执行工具 → 追加 tool_result → 再次发送 → 直到 AI 返回纯文本

import { BridgeClient } from "../services/bridge-client";
import { ContentAccumulator, ToolUseBlock, ToolResult as ToolResultInfo, StreamCallbacks } from "./streaming-content";
import { executeTool } from "./tool-executor";
import { CLAUDE_TOOLS } from "./claude-tools";
import { buildSystemPrompt } from "./system-prompt";

export interface Message {
  role: string;
  content: string | Array<Record<string, unknown>>;
}

export interface ToolLoopOptions {
  bridgeClient: BridgeClient;
  messages: Message[];
  model: string;
  systemPrompt?: string;
  maxTokens?: number;
  temperature?: number;
  workspaceId: string;
  userId: string;
  personaId?: string | null;
  maxIterations?: number;
}

const MAX_ITERATIONS = 10;
const MAX_TOOL_OUTPUT_CHARS = 100_000;

export async function runToolLoop(
  options: ToolLoopOptions,
  callbacks: {
    onText: (text: string) => void;
    onToolUse: (block: ToolUseBlock) => void;
    onToolResult: (result: ToolResultInfo) => void;
    onUsage: (usage: { inputTokens: number; outputTokens: number }) => void;
    onDone: (finalMessages: Message[]) => void;
    onError: (error: Error) => void;
    onLoopStart: (iteration: number) => void;
    onLoopEnd: (iteration: number) => void;
    signal?: AbortSignal;
  }
): Promise<void> {
  const { bridgeClient, messages, model, workspaceId, userId, personaId } = options;
  const maxIterations = options.maxIterations ?? MAX_ITERATIONS;

  let currentMessages = [...messages];
  let iteration = 0;

  try {
    while (iteration < maxIterations) {
      if (callbacks.signal?.aborted) {
        callbacks.onError(new Error("Stream cancelled"));
        return;
      }

      const systemPrompt =
        options.systemPrompt ||
        buildSystemPrompt({
          userId,
          personaId: personaId || undefined,
          workspaceContext: { workspaceId }
        });

      // 构建 payload
      const payload = {
        model,
        system: systemPrompt,
        messages: currentMessages,
        tools: CLAUDE_TOOLS,
        max_tokens: options.maxTokens || 4096,
        temperature: options.temperature ?? 0.7
      };

      const accumulator = new ContentAccumulator();
      const toolUseBlocks: ToolUseBlock[] = [];
      let hasToolUse = false;
      let hasTextResponse = false;

      const streamCallbacks: StreamCallbacks = {
        onContentBlockStart: () => {},
        onContentBlockDelta: () => {},

        onContentBlockStop: () => {},

        onToolUse: (block) => {
          hasToolUse = true;
          toolUseBlocks.push(block);
          callbacks.onToolUse(block);
        },

        onThinking: () => {},
        onText: (text) => {
          hasTextResponse = true;
          callbacks.onText(text);
        },

        onUsage: (usage) => {
          callbacks.onUsage(usage);
        },

        onDone: () => {},
        onError: (error) => {
          throw error;
        }
      };

      await bridgeClient.stream(payload, {
        onChunk: (event) => {
          accumulator.processEvent(event as Record<string, unknown>, streamCallbacks);
          if (callbacks.signal?.aborted) {
            throw new Error("Stream cancelled");
          }
        },
        onError: callbacks.onError,
        onDone: async () => {
          // This is called when the SSE stream ends
        }
      });

      // 如果没有工具调用，结束循环
      if (!hasToolUse || toolUseBlocks.length === 0) {
        callbacks.onDone(currentMessages);
        return;
      }

      // 通知开始工具循环
      iteration++;
      callbacks.onLoopStart(iteration);

      // 构建 assistant 消息的 content blocks
      const assistantContent: Array<Record<string, unknown>> = [];

      // 添加已累积的文本（如果有）
      // 文本通过 onText 回调已经在 UI 中显示，现在需要构建 assistant message
      // 我们直接构建 tool_use blocks（因为 text 不在 accumulator 中，只做 tool loop）

      // 找所有 tool_use blocks 并构建 assistant message
      for (const toolBlock of toolUseBlocks) {
        assistantContent.push({
          type: "tool_use",
          id: toolBlock.id,
          name: toolBlock.name,
          input: toolBlock.input
        });
      }

      // 追加 assistant 消息
      const assistantMessage: Message = {
        role: "assistant",
        content: assistantContent
      };
      currentMessages.push(assistantMessage);

      // 执行每个工具并追加 tool_result
      const toolResults: Array<Record<string, unknown>> = [];

      for (const toolBlock of toolUseBlocks) {
        const result = await executeTool(toolBlock.name, toolBlock.input, workspaceId);

        const truncatedOutput =
          result.output.length > MAX_TOOL_OUTPUT_CHARS
            ? result.output.slice(0, MAX_TOOL_OUTPUT_CHARS) + "\n... (output truncated)"
            : result.output;

        toolResults.push({
          type: "tool_result",
          tool_use_id: toolBlock.id,
          content: truncatedOutput,
          is_error: result.isError
        });

        const resultInfo: ToolResultInfo = {
          toolUseId: toolBlock.id,
          output: result.output,
          isError: result.isError,
          durationMs: result.durationMs
        };
        callbacks.onToolResult(resultInfo);
      }

      // 追加 user 消息包含 tool_results
      currentMessages.push({
        role: "user",
        content: toolResults
      });

      callbacks.onLoopEnd(iteration);

      // 继续循环，AI 会再次响应
    }

    // 达到最大迭代次数
    if (iteration >= maxIterations) {
      // 发送最终提示让 AI 总结
      currentMessages.push({
        role: "user",
        content: "你已经进行了多轮工具调用。请基于工具结果直接给出最终回答，不要再调用工具。"
      });

      // 再发一次，但这次的响应直接结束
      callbacks.onLoopStart(iteration + 1);
      const finalPayload = {
        model,
        system: "请给出简洁的总结。",
        messages: currentMessages,
        max_tokens: 1024,
        temperature: 0.5,
        tools: [] // 不给工具，强制文本回复
      };

      await bridgeClient.stream(finalPayload, {
        onChunk: (event) => {
          const data = event as Record<string, unknown>;
          if (data.type === "content_block_delta") {
            const delta = data.delta as Record<string, unknown> | undefined;
            if (typeof delta?.text === "string") {
              callbacks.onText(delta.text);
            }
          }
        },
        onError: callbacks.onError,
        onDone: () => {
          callbacks.onDone(currentMessages);
        }
      });
    }
  } catch (error) {
    callbacks.onError(error instanceof Error ? error : new Error(String(error)));
  }
}
