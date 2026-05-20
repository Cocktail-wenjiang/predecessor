"use client";

import { useEffect } from "react";
import { Sparkles } from "lucide-react";
import { useAppStore, type Persona, type Memory } from "@/store";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { EmotionPanel } from "@/components/emotion/EmotionPanel";
import { MemoryPanel } from "@/components/memory/MemoryPanel";
import { MemoryUploadModal } from "@/components/memory/MemoryUploadModal";
import { StatusBar } from "./StatusBar";

export function DesktopShell() {
  const connectSocket = useAppStore((state) => state.connectSocket);
  const leftSidebarOpen = useAppStore((state) => state.leftSidebarOpen);
  const rightPanelOpen = useAppStore((state) => state.rightPanelOpen);

  useEffect(() => {
    connectSocket();

    const init = async () => {
      const { api } = await import("@/lib/api");

      const [providerData, modelsData, workspaceData, personaData, memoryData] = await Promise.all([
        api.getProvider().catch(() => null),
        api.getModels().catch(() => null),
        api.getWorkspaces().catch(() => null),
        api.getPersonas().catch(() => null),
        api.getMemories(50, 0).catch(() => null),
      ]);

      if (providerData) {
        useAppStore.getState().setBridge(providerData as Record<string, unknown>);
      }

      const models = (modelsData as { data?: Array<{ id: string }> })?.data?.map((item) => item.id) || [];
      if (models.length > 0) {
        useAppStore.getState().setAvailableModels(models);
      }

      const workspaces = (workspaceData as { workspaces?: Array<{ id: string }> })?.workspaces || [];
      if (workspaces.length > 0) {
        useAppStore.getState().setWorkspaceId(workspaces[0].id);
      }

      const personas = (personaData as { personas?: Array<{ id: string; name?: string; corePrompt?: string | null }> })?.personas || [];
      if (personas.length > 0) {
        useAppStore.getState().setPersonas(personas.map(p => ({ ...p, name: p.name || p.id })) as Persona[]);
        const preferredPersona = personas.find((p) => p.corePrompt?.trim()) || personas[0];
        useAppStore.getState().setActivePersonaId(preferredPersona.id);
      }

      const memories = (memoryData as { memories?: unknown[] })?.memories || [];
      useAppStore.getState().setMemories((memories as Memory[]) || []);
    };

    void init();
  }, [connectSocket]);

  return (
    <main className="relative flex h-screen overflow-hidden bg-[var(--gradient-main)] p-4">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute left-[-5%] top-[-10%] h-72 w-72 rounded-full bg-[var(--deco-blob-1)] blur-3xl" />
        <div className="absolute right-[-3%] top-[8%] h-80 w-80 rounded-full bg-[var(--deco-blob-2)] blur-3xl" />
        <div className="absolute bottom-[-8%] left-[28%] h-96 w-96 rounded-full bg-[var(--deco-blob-3)] blur-3xl" />
      </div>

      {leftSidebarOpen ? (
        <aside className="glass-panel relative z-10 flex w-[280px] shrink-0 flex-col rounded-[30px] p-4">
          <div className="mb-4 shrink-0">
            <div className="mb-2 text-[11px] uppercase tracking-[0.3em] text-[var(--text-faint)]">Claude Code Style</div>
            <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight text-[var(--text)]">
              <Sparkles className="h-5 w-5 text-[var(--accent)]" />
              Predecessor
            </h1>
          </div>
          <div className="min-h-0 flex-1">
            <MemoryPanel />
          </div>
        </aside>
      ) : null}

      <ChatPanel />

      {rightPanelOpen ? <EmotionPanel /> : null}

      <div className="fixed bottom-0 left-0 right-0 z-10">
        <StatusBar />
      </div>

      <MemoryUploadModal />
    </main>
  );
}
