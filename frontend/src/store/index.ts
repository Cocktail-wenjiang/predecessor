"use client";

import { create } from "zustand";
import type { Socket } from "socket.io-client";
import { getSocket, disconnectSocket } from "@/lib/socket";
import { api } from "@/lib/api";
import { ContentBlock, TokenUsage, ToolResult, createEmptyBlock } from "@/lib/streaming";

// ============ Types ============

export interface BridgeState {
  connected: boolean;
  providerName: string;
  providerId?: string;
  endpoint?: string;
  proxyPort?: number;
  websocketPort?: number;
  mcpPort?: number;
  model?: string;
  redactedApiKey?: string;
  runtimePorts: number[];
  scannedPaths: string[];
  errors: string[];
  providers: Array<{
    providerName: string;
    providerId?: string;
    endpoint?: string;
    model?: string;
    proxyPort?: number;
    websocketPort?: number;
    mcpPort?: number;
    source: string;
    redactedApiKey?: string;
  }>;
}

export interface Persona {
  id: string;
  name: string;
  description?: string | null;
  moodBaseline?: string;
  corePrompt?: string | null;
  traits?: Record<string, number>;
  commonWords?: Array<{ word: string; count: number }>;
  speechHabits?: Record<string, number | string>;
  loveStyle?: Record<string, number | string>;
  frequencyWords?: Array<{ word: string; count: number }>;
  summary?: string | null;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  contentBlocks?: ContentBlock[];
  timestamp: number;
  status?: string;
  mediaUrl?: string | null;
  mediaType?: string | null;
}

export interface Memory {
  id: string;
  type: string;
  content: string;
  summary?: string | null;
  emotionalTag?: string | null;
  importance: number;
  createdAt: string;
  metadata?: Record<string, unknown> | null;
}

export interface PresenceInfo {
  state: string;
  label: string;
  description: string;
  updatedAt: number;
}

export interface EmotionSignal {
  primary: string;
  intensity: number;
  trend: "rising" | "falling" | "stable";
  scores: Record<string, number>;
  guidance: string;
  updatedAt: number;
}

export interface RelationshipSignal {
  stage: "distant" | "warming" | "close" | "tense" | "volatile";
  closeness: number;
  tension: number;
  stability: number;
  pursuitBalance: number;
  signals: string[];
  guidance: string;
  updatedAt: number;
}

export interface FileEntry {
  name: string;
  path: string;
  kind: "file" | "directory";
  size: number;
  modifiedAt: string;
}

export interface ToolExecution {
  id: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  toolOutput: Record<string, unknown>;
  status: string;
  durationMs: number | null;
  createdAt: string;
}

export interface Chat {
  id: string;
  title: string;
  personaId?: string | null;
  lastMessagePreview?: string | null;
  lastMessageAt?: string | null;
  unreadCount?: number;
  messages: Array<{
    id: string;
    role: string;
    content: string;
    createdAt?: string;
    status?: string;
  }>;
}

// ============ Store ============

interface AppState {
  // Connection
  socket: Socket | null;
  bridge: BridgeState;
  isConnecting: boolean;
  connectSocket: () => void;
  disconnectSocket: () => void;

  // Chat
  messages: ChatMessage[];
  currentBlocks: ContentBlock[];
  streamingText: string;
  isStreaming: boolean;
  toolLoopActive: boolean;
  toolLoopIteration: number;

  addMessage: (msg: ChatMessage) => void;
  clearMessages: () => void;
  appendStreamingText: (text: string) => void;
  addContentBlock: (block: ContentBlock) => void;
  updateContentBlock: (index: number, patch: Partial<ContentBlock>) => void;
  appendToBlockText: (index: number, text: string) => void;
  finalizeToolUseBlock: (index: number, name: string, input: Record<string, unknown>) => void;
  finalizeBlock: (index: number) => void;
  onStreamStart: () => void;
  onStreamEnd: () => void;
  onToolLoopStart: (iteration: number) => void;
  onToolLoopEnd: () => void;

  // Model
  availableModels: string[];
  selectedModel: string;
  tokenUsage: TokenUsage;

  setAvailableModels: (models: string[]) => void;
  setSelectedModel: (model: string) => void;
  updateTokenUsage: (usage: Partial<TokenUsage>) => void;
  setBridge: (state: Partial<BridgeState>) => void;

  // Persona & Memory
  personas: Persona[];
  activePersonaId: string | null;
  memories: Memory[];
  liveEmotion: EmotionSignal | null;
  liveRelationship: RelationshipSignal | null;
  aiEmotion: EmotionSignal | null;
  aiDynamicMood: EmotionSignal | null;
  aiPresence: PresenceInfo | null;

  setPersonas: (personas: Persona[]) => void;
  setActivePersonaId: (id: string | null) => void;
  setMemories: (memories: Memory[]) => void;
  setLiveEmotion: (emotion: EmotionSignal | null) => void;
  setLiveRelationship: (relationship: RelationshipSignal | null) => void;
  setAIEmotion: (emotion: EmotionSignal | null) => void;
  setAIDynamicMood: (mood: EmotionSignal | null) => void;
  setAIPresence: (presence: PresenceInfo | null) => void;

  // Workspace
  workspaceId: string | null;
  fileTree: FileEntry[];
  fileTreePath: string;
  activeFilePath: string | null;
  activeFileContent: string | null;
  shellOutput: string;
  recentToolExecutions: ToolExecution[];

  setWorkspaceId: (id: string) => void;
  loadFileTree: (subPath?: string) => Promise<void>;
  loadFile: (filePath: string) => Promise<void>;
  saveFile: (filePath: string, content: string) => Promise<void>;
  appendShellOutput: (output: string) => void;
  clearShellOutput: () => void;
  loadToolExecutions: () => Promise<void>;

  // UI
  leftSidebarOpen: boolean;
  rightPanelOpen: boolean;
  rightPanelTab: "files" | "editor" | "terminal" | "history";
  memoryUploadOpen: boolean;
  theme: "light" | "dark";

  toggleLeftSidebar: () => void;
  toggleRightPanel: () => void;
  setRightPanelTab: (tab: "files" | "editor" | "terminal" | "history") => void;
  setMemoryUploadOpen: (open: boolean) => void;
  toggleTheme: () => void;
  setTheme: (theme: "light" | "dark") => void;
}

const initialBridge: BridgeState = {
  connected: false,
  providerName: "未连接",
  runtimePorts: [],
  scannedPaths: [],
  errors: [],
  providers: []
};

export const useAppStore = create<AppState>((set, get) => ({
  // ===== Connection =====
  socket: null,
  bridge: initialBridge,
  isConnecting: false,

  connectSocket: () => {
    if (get().socket) return;

    const socket = getSocket();
    socket.off("bridge:state");
    socket.off("bridge:error");
    socket.off("chat:token");
    socket.off("chat:content_block_start");
    socket.off("chat:content_block_delta");
    socket.off("chat:content_block_stop");
    socket.off("chat:tool_use");
    socket.off("chat:tool_result");
    socket.off("chat:tool_loop_iteration");
    socket.off("chat:tool_executing");
    socket.off("chat:thinking");
    socket.off("chat:usage");
    socket.off("chat:done");
    socket.off("chat:error");
    socket.off("chat:tool_loop_start");
    socket.off("chat:emotion");
    socket.off("chat:memories_updated");
    socket.off("chat:relationship");

    socket.on("bridge:state", (bridgeState: BridgeState) => {
      set({ bridge: bridgeState, isConnecting: false });
    });

    socket.on("bridge:error", ({ error }: { error: string }) => {
      set((s) => ({
        bridge: { ...s.bridge, connected: false, errors: [...s.bridge.errors, error].slice(-5) },
        isConnecting: false
      }));
    });

    // Chat events
    socket.on("chat:token", ({ text }: { text: string }) => {
      get().appendStreamingText(text);
    });

    socket.on("chat:content_block_start", (block: { type: string; index: number; id: string; name?: string }) => {
      const newBlock = createEmptyBlock(block.type as ContentBlock["type"], block.index, block.id, block.name);
      get().addContentBlock(newBlock);
    });

    socket.on("chat:content_block_delta", (block: { index: number; type: string; text?: string }) => {
      if (block.text) {
        get().appendToBlockText(block.index, block.text);
      }
    });

    socket.on("chat:content_block_stop", (block: { index: number }) => {
      get().finalizeBlock(block.index);
    });

    socket.on("chat:tool_use", (block: { id: string; name: string; input: Record<string, unknown> }) => {
      const blocks = get().currentBlocks;
      const idx = blocks.findIndex((b) => b.id === block.id);
      if (idx >= 0) {
        get().finalizeToolUseBlock(idx, block.name, block.input);
      }
    });

    socket.on("chat:tool_result", (result: ToolResult) => {
      // 添加 tool_result 作为内容块
      const resultBlock: ContentBlock = {
        type: "text",
        id: `tool-result-${result.toolUseId}`,
        text: `**工具结果** (${result.durationMs}ms):\n\`\`\`\n${result.output}\n\`\`\``,
        status: "done",
        index: get().currentBlocks.length
      };
      get().addContentBlock(resultBlock);
    });

    socket.on("chat:tool_loop_iteration", ({ iteration }: { iteration: number; maxIterations: number }) => {
      set({ toolLoopIteration: iteration });
    });

    socket.on("chat:tool_executing", ({ toolUseId }: { toolUseId: string; name: string }) => {
      const blocks = get().currentBlocks;
      const idx = blocks.findIndex((b) => b.id === toolUseId);
      if (idx >= 0) {
        get().updateContentBlock(idx, { status: "done" });
      }
    });

    socket.on("chat:thinking", () => {
      // 可以追加到专门的思考块
    });

    socket.on("chat:usage", (usage: TokenUsage) => {
      get().updateTokenUsage(usage);
    });

    socket.on("chat:done", () => {
      get().onStreamEnd();
    });

    socket.on("chat:emotion", (emotion: Omit<EmotionSignal, "updatedAt">) => {
      get().setLiveEmotion({ ...emotion, updatedAt: Date.now() });
    });

    socket.on("chat:relationship", (relationship: Omit<RelationshipSignal, "updatedAt">) => {
      get().setLiveRelationship({ ...relationship, updatedAt: Date.now() });
    });

    socket.on("chat:ai_emotion", (emotion: Omit<EmotionSignal, "updatedAt">) => {
      get().setAIEmotion({ ...emotion, updatedAt: Date.now() });
    });

    socket.on("chat:dynamic_emotion", (emotion: Omit<EmotionSignal, "updatedAt">) => {
      get().setAIDynamicMood({ ...emotion, updatedAt: Date.now() });
    });

    socket.on("chat:presence", (presence: { state: string; label: string; description: string }) => {
      get().setAIPresence({ ...presence, updatedAt: Date.now() });
    });

    socket.on("chat:memories_updated", async () => {
      try {
        const data = await api.getMemories() as { memories: Memory[] };
        get().setMemories(data.memories || []);
      } catch {
        // Ignore refresh failures and keep the current list.
      }
    });

    socket.on("chat:error", () => {
      set({
        isStreaming: false,
        toolLoopActive: false,
        // Keep streamingText — error may fire after partial text was received.
        // onStreamEnd still runs on chat:done and needs whatever accumulated.
      });
    });

    socket.on("chat:tool_loop_start", () => {
      set({ toolLoopActive: true, toolLoopIteration: 0 });
    });

    set({ socket, isConnecting: true });
  },

  disconnectSocket: () => {
    disconnectSocket();
    set({ socket: null, bridge: initialBridge });
  },

  // ===== Chat =====
  messages: [],
  currentBlocks: [],
  streamingText: "",
  isStreaming: false,
  toolLoopActive: false,
  toolLoopIteration: 0,

  addMessage: (msg) => set((s) => ({ messages: [...s.messages, msg] })),
  clearMessages: () => set({ messages: [], currentBlocks: [], streamingText: "" }),

  appendStreamingText: (text) => set((s) => ({ streamingText: s.streamingText + text })),

  addContentBlock: (block) =>
    set((s) => ({ currentBlocks: [...s.currentBlocks, block] })),

  updateContentBlock: (index, patch) =>
    set((s) => ({
      currentBlocks: s.currentBlocks.map((b, i) => (i === index ? { ...b, ...patch } : b))
    })),

  appendToBlockText: (index, text) =>
    set((s) => ({
      currentBlocks: s.currentBlocks.map((b, i) =>
        i === index ? { ...b, text: (b.text || "") + text, status: "streaming" as const } : b
      )
    })),

  finalizeToolUseBlock: (index, name, input) =>
    set((s) => ({
      currentBlocks: s.currentBlocks.map((b, i) =>
        i === index ? { ...b, name, input, status: "done" as const } : b
      )
    })),

  finalizeBlock: (index) =>
    set((s) => ({
      currentBlocks: s.currentBlocks.map((b, i) =>
        i === index ? { ...b, status: "done" as const } : b
      )
    })),

  onStreamStart: () => set({ isStreaming: true, streamingText: "", currentBlocks: [], toolLoopActive: false, toolLoopIteration: 0 }),

  onStreamEnd: () => {
    const { streamingText, currentBlocks } = get();
    // If there is any content (text or blocks) we create a normal assistant message.
    // If the backend ends the stream without any payload, we still insert a minimal placeholder
    // so the UI does not remove the bubble entirely.
    if (streamingText.trim() || currentBlocks.length > 0) {
      const assistantMsg: ChatMessage = {
        id: `assistant-${Date.now()}`,
        role: "assistant",
        content: streamingText,
        contentBlocks: currentBlocks.length > 0 ? currentBlocks : undefined,
        timestamp: Date.now(),
        status: "sent"
      };
      get().addMessage(assistantMsg);
    } else {
      // Stream ended with no content — skip, no fake placeholder.
    }
    set({ isStreaming: false, streamingText: "", currentBlocks: [], toolLoopActive: false, toolLoopIteration: 0 });
  },

  onToolLoopStart: (iteration) => set({ toolLoopActive: true, toolLoopIteration: iteration }),
  onToolLoopEnd: () => set({ toolLoopActive: false }),

  // ===== Model =====
  availableModels: [],
  selectedModel: "auto",
  tokenUsage: { inputTokens: 0, outputTokens: 0 },

  setAvailableModels: (models) => set({ availableModels: models }),
  setSelectedModel: (model) => set({ selectedModel: model }),
  updateTokenUsage: (usage) =>
    set((s) => ({
      tokenUsage: { ...s.tokenUsage, ...usage }
    })),
  setBridge: (bridge) => set((s) => ({ bridge: { ...s.bridge, ...bridge } })),

  // ===== Persona & Memory =====
  personas: [],
  activePersonaId: null,
  memories: [],
  liveEmotion: null,
  liveRelationship: null,
  aiEmotion: null,
  aiDynamicMood: null,
  aiPresence: null,

  setPersonas: (personas) => set({ personas }),
  setActivePersonaId: (id) => set({ activePersonaId: id }),
  setMemories: (memories) => set({ memories }),
  setLiveEmotion: (emotion) => set({ liveEmotion: emotion }),
  setLiveRelationship: (relationship) => set({ liveRelationship: relationship }),
  setAIEmotion: (emotion) => set({ aiEmotion: emotion }),
  setAIDynamicMood: (mood) => set({ aiDynamicMood: mood }),
  setAIPresence: (presence) => set({ aiPresence: presence }),

  // ===== Workspace =====
  workspaceId: null,
  fileTree: [],
  fileTreePath: "",
  activeFilePath: null,
  activeFileContent: null,
  shellOutput: "",
  recentToolExecutions: [],

  setWorkspaceId: (id) => set({ workspaceId: id }),

  loadFileTree: async (subPath = "") => {
    const wsId = get().workspaceId;
    if (!wsId) {
      const workspacesData = await api.getWorkspaces() as { workspaces: Array<{ id: string }> };
      if (workspacesData.workspaces?.length > 0) {
        set({ workspaceId: workspacesData.workspaces[0].id });
      }
    }
    const id = get().workspaceId;
    if (!id) return;
    try {
      const data = await api.getFileTree(id, subPath) as { entries: FileEntry[] };
      set({ fileTree: data.entries || [], fileTreePath: subPath });
    } catch {
      // ignore
    }
  },

  loadFile: async (filePath) => {
    const id = get().workspaceId;
    if (!id) return;
    try {
      const data = await api.getFile(id, filePath) as { content: string; path: string };
      set({ activeFilePath: data.path, activeFileContent: data.content, rightPanelTab: "editor" });
    } catch {
      // ignore
    }
  },

  saveFile: async (filePath, content) => {
    const id = get().workspaceId;
    if (!id) return;
    try {
      await api.saveFile(id, filePath, content);
    } catch {
      // ignore
    }
  },

  appendShellOutput: (output) => set((s) => ({ shellOutput: s.shellOutput + output })),
  clearShellOutput: () => set({ shellOutput: "" }),

  loadToolExecutions: async () => {
    try {
      const data = await api.getToolExecutions() as { executions: ToolExecution[] };
      set({ recentToolExecutions: data.executions || [] });
    } catch {
      // ignore
    }
  },

  // ===== UI =====
  leftSidebarOpen: true,
  rightPanelOpen: true,
  rightPanelTab: "files",
  memoryUploadOpen: false,
  theme: "light",

  toggleLeftSidebar: () => set((s) => ({ leftSidebarOpen: !s.leftSidebarOpen })),
  toggleRightPanel: () => set((s) => ({ rightPanelOpen: !s.rightPanelOpen })),
  setRightPanelTab: (tab) => set({ rightPanelTab: tab }),
  setMemoryUploadOpen: (open) => set({ memoryUploadOpen: open }),
  toggleTheme: () => set((s) => ({ theme: s.theme === "dark" ? "light" : "dark" })),
  setTheme: (theme) => set({ theme })
}));
