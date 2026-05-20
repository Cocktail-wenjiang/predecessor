"use client";

import { useEffect } from "react";
import { Clock, CheckCircle2, XCircle } from "lucide-react";
import { useAppStore } from "@/store";

export function ToolHistory() {
  const executions = useAppStore((s) => s.recentToolExecutions);
  const loadToolExecutions = useAppStore((s) => s.loadToolExecutions);

  useEffect(() => {
    loadToolExecutions();
  }, []);

  return (
    <div className="p-2">
      <div className="mb-2 text-[11px] text-[var(--text-faint)] uppercase tracking-wide">最近工具执行</div>
      <div className="space-y-1">
        {executions.map((exe) => (
          <div
            key={exe.id}
            className="rounded-lg bg-[var(--surface-faint)] px-2 py-1.5 text-xs"
          >
            <div className="flex items-center gap-1.5">
              {exe.status === "completed" ? (
                <CheckCircle2 className="h-3 w-3 text-green-500" />
              ) : (
                <XCircle className="h-3 w-3 text-red-400" />
              )}
              <span className="font-mono text-[var(--text)]">{exe.toolName}</span>
              {exe.durationMs ? (
                <span className="ml-auto flex items-center gap-0.5 text-[10px] text-[var(--text-faint)]">
                  <Clock className="h-2.5 w-2.5" />
                  {exe.durationMs}ms
                </span>
              ) : null}
            </div>
          </div>
        ))}
        {executions.length === 0 ? (
          <div className="py-3 text-center text-xs text-[var(--text-faint)]">暂无记录</div>
        ) : null}
      </div>
    </div>
  );
}
