"use client";

import { useAppStore } from "@/store";

export function ShellTerminal() {
  const shellOutput = useAppStore((s) => s.shellOutput);
  const clearShellOutput = useAppStore((s) => s.clearShellOutput);

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-gray-200">
        <span className="text-[11px] text-[var(--text-faint)] uppercase tracking-wide">终端</span>
        {shellOutput ? (
          <button
            onClick={clearShellOutput}
            className="text-[10px] text-[var(--text-faint)] hover:text-[var(--text)]"
          >
            清空
          </button>
        ) : null}
      </div>
      <div className="flex-1 overflow-auto p-3 font-mono text-xs bg-gray-900 text-green-400">
        {shellOutput ? (
          <pre className="whitespace-pre-wrap">{shellOutput}</pre>
        ) : (
          <div className="text-gray-600">等待命令执行...</div>
        )}
      </div>
    </div>
  );
}
