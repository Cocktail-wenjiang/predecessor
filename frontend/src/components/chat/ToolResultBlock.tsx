"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, FileText } from "lucide-react";

export function ToolResultBlock({ toolUseId, output, isError }: { toolUseId: string; output: string; isError: boolean }) {
  const [expanded, setExpanded] = useState(false);

  const preview = output.length > 500 ? output.slice(0, 500) + "\n... (展开查看完整输出)" : output;

  return (
    <div className={`my-2 rounded-2xl ${isError ? "bg-red-50" : "bg-green-50"}`}>
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-[var(--text-soft)]"
      >
        {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        <FileText className={`h-3.5 w-3.5 ${isError ? "text-red-500" : "text-green-500"}`} />
        工具结果
        {isError ? <span className="text-red-500 ml-1">(错误)</span> : null}
      </button>
      {expanded ? (
        <div className="border-t border-white/50 px-3 py-2">
          <pre className={`whitespace-pre-wrap text-xs max-h-52 overflow-auto ${isError ? "text-red-700" : "text-green-800"}`}>
            {output}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
