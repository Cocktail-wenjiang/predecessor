"use client";

import dynamic from "next/dynamic";
import { useAppStore } from "@/store";

const MonacoEditor = dynamic(() => import("@monaco-editor/react").then((m) => m.default), {
  ssr: false,
  loading: () => <div className="flex items-center justify-center h-full text-xs text-[var(--text-faint)]">加载编辑器...</div>
});

export function FileEditor() {
  const activeFilePath = useAppStore((s) => s.activeFilePath);
  const activeFileContent = useAppStore((s) => s.activeFileContent);
  const saveFile = useAppStore((s) => s.saveFile);

  const handleSave = () => {
    if (activeFilePath && activeFileContent != null) {
      saveFile(activeFilePath, activeFileContent);
    }
  };

  if (!activeFilePath) {
    return (
      <div className="flex items-center justify-center h-full text-xs text-[var(--text-faint)]">
        点击文件树的文件开始编辑
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--border-subtle)]">
        <span className="text-[11px] text-[var(--text-faint)] truncate">{activeFilePath}</span>
        <button
          onClick={handleSave}
          className="rounded-full bg-[var(--accent-pale)] px-3 py-0.5 text-[11px] text-[var(--accent-strong)] hover:bg-[var(--accent-pale)]"
        >
          保存
        </button>
      </div>
      <div className="flex-1">
        <MonacoEditor
          height="100%"
          language={getLanguage(activeFilePath)}
          value={activeFileContent || ""}
          onChange={(value) => {
            useAppStore.setState({ activeFileContent: value || "" });
          }}
          theme="light"
          options={{
            fontSize: 12,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            wordWrap: "on"
          }}
        />
      </div>
    </div>
  );
}

function getLanguage(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase();
  const map: Record<string, string> = {
    ts: "typescript",
    tsx: "typescript",
    js: "javascript",
    jsx: "javascript",
    json: "json",
    css: "css",
    html: "html",
    md: "markdown",
    py: "python",
    rs: "rust",
    go: "go",
    yaml: "yaml",
    yml: "yaml",
    sql: "sql",
    sh: "shell",
    txt: "plaintext"
  };
  return map[ext || ""] || "plaintext";
}
