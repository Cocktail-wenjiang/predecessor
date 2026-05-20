"use client";

import { RefreshCw } from "lucide-react";
import { useAppStore } from "@/store";

export function ToolLoopStatus() {
  const iteration = useAppStore((s) => s.toolLoopIteration);

  return (
    <div className="my-2 flex items-center gap-2 rounded-full bg-[var(--warning-bg)] px-3 py-1 text-xs text-[var(--warning-text)]">
      <RefreshCw className="h-3 w-3 animate-spin" />
      正在执行工具... {iteration > 0 ? `(第 ${iteration} 轮)` : ""}
    </div>
  );
}
