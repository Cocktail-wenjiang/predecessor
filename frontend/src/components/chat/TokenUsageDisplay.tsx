"use client";

import { useAppStore } from "@/store";

export function TokenUsageDisplay() {
  const usage = useAppStore((s) => s.tokenUsage);

  if (usage.inputTokens === 0 && usage.outputTokens === 0) return null;

  const total = usage.inputTokens + usage.outputTokens;

  return (
    <div className="flex items-center gap-3 text-[11px] text-[var(--text-faint)]">
      <span>输入 {usage.inputTokens.toLocaleString()}</span>
      <span>输出 {usage.outputTokens.toLocaleString()}</span>
      <span className="font-medium text-[var(--text-soft)]">共 {total.toLocaleString()} tokens</span>
    </div>
  );
}
