"use client";

import { useAppStore } from "@/store";
import { ThemeToggle } from "@/components/theme/ThemeToggle";

export function StatusBar() {
  const bridge = useAppStore((s) => s.bridge);
  const tokenUsage = useAppStore((s) => s.tokenUsage);
  const isStreaming = useAppStore((s) => s.isStreaming);

  return (
    <div className="flex items-center justify-between px-6 py-1.5 text-[10px] text-[var(--text-faint)] bg-[var(--surface-faint)] border-t border-[var(--line)]">
      <div className="flex items-center gap-4">
        <span>{bridge.connected ? `${bridge.providerName} (${bridge.model || "auto"})` : "未连接"}</span>
        {bridge.endpoint ? <span>{bridge.endpoint}</span> : null}
      </div>
      <div className="flex items-center gap-4">
        {isStreaming ? (
          <span className="flex items-center gap-1 text-amber-500">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
            生成中
          </span>
        ) : null}
        <span>token: {tokenUsage.inputTokens + tokenUsage.outputTokens}</span>
        <ThemeToggle />
      </div>
    </div>
  );
}
