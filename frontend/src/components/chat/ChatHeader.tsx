"use client";

import { Heart, RefreshCw } from "lucide-react";
import { useAppStore } from "@/store";
import { ConnectionBadge } from "./ConnectionBadge";
import { ModelSelector } from "./ModelSelector";
import { TokenUsageDisplay } from "./TokenUsageDisplay";

const STAGE_LABELS: Record<string, string> = {
  distant: "普通关系",
  warming: "关系升温",
  close: "亲近状态",
  tense: "有点拧巴",
  volatile: "高张力",
};

export function ChatHeader() {
  const liveRelationship = useAppStore((state) => state.liveRelationship);

  const title = "你记忆深处的ta";

  const refreshBridge = async () => {
    const { api } = await import("@/lib/api");
    const data = await api.rescan().catch(() => null);
    if (data) {
      useAppStore.getState().setBridge(data as Record<string, unknown>);
    }
  };

  return (
    <div className="border-b border-[var(--line)] px-6 py-5">
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-[0.28em] text-[var(--text-faint)]">Chat</div>
          <h2 className="mt-2 flex items-center gap-3 text-2xl font-semibold text-[var(--text)]">
            <Heart className="h-5 w-5 text-[var(--accent)]" />
            <span className="truncate">{title}</span>
          </h2>
          {liveRelationship ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-faint)]">
              <span className="rounded-full bg-[var(--surface-faint)] px-2.5 py-1 text-[var(--text-soft)]">
                {STAGE_LABELS[liveRelationship.stage] || liveRelationship.stage}
              </span>
              <span className="rounded-full bg-[var(--accent-pale)] px-2.5 py-1 text-[var(--accent-strong)]">
                亲近 {liveRelationship.closeness}
              </span>
              <span className="rounded-full bg-[var(--info-bg)] px-2.5 py-1 text-[var(--info-text)]">
                稳定 {liveRelationship.stability}
              </span>
              <span className="rounded-full bg-[var(--warning-bg)] px-2.5 py-1 text-[var(--warning-text)]">
                张力 {liveRelationship.tension}
              </span>
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-3">
          <ConnectionBadge />
          <button
            onClick={refreshBridge}
            className="rounded-full p-1.5 hover:bg-[var(--accent-pale)]"
            title="刷新连接"
          >
            <RefreshCw className="h-4 w-4 text-[var(--text-faint)]" />
          </button>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-4">
        <div />

        <div className="flex items-center gap-3">
          <ModelSelector />
          <TokenUsageDisplay />
        </div>
      </div>
    </div>
  );
}
