"use client";

import { useEffect } from "react";
import { Folder, File, ChevronRight, ChevronDown, FolderOpen } from "lucide-react";
import { useAppStore, FileEntry } from "@/store";

export function FileTree() {
  const fileTree = useAppStore((s) => s.fileTree);
  const fileTreePath = useAppStore((s) => s.fileTreePath);
  const loadFileTree = useAppStore((s) => s.loadFileTree);
  const loadFile = useAppStore((s) => s.loadFile);

  useEffect(() => {
    loadFileTree();
  }, []);

  const handleFileClick = (entry: FileEntry) => {
    if (entry.kind === "directory") {
      loadFileTree(entry.path);
    } else {
      loadFile(entry.path);
    }
  };

  return (
    <div className="p-2">
      <div className="mb-2 flex items-center gap-1 text-[11px] text-[var(--text-faint)]">
        {fileTreePath ? (
          <button onClick={() => loadFileTree("")} className="hover:text-[var(--text)]">
            根目录
          </button>
        ) : null}
        {fileTreePath ? <span>/ {fileTreePath}</span> : <span>工作区文件</span>}
      </div>
      <div className="space-y-0.5">
        {fileTree.map((entry) => (
          <button
            key={entry.path}
            onClick={() => handleFileClick(entry)}
            className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-[var(--text-soft)] hover:bg-white/50 text-left"
          >
            {entry.kind === "directory" ? (
              <>
                <Folder className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                <span className="truncate font-medium">{entry.name}/</span>
              </>
            ) : (
              <>
                <File className="h-3.5 w-3.5 shrink-0 text-[var(--text-faint)]" />
                <span className="truncate">{entry.name}</span>
                <span className="ml-auto shrink-0 text-[10px] text-[var(--text-faint)]">
                  {formatFileSize(entry.size)}
                </span>
              </>
            )}
          </button>
        ))}
        {fileTree.length === 0 ? (
          <div className="px-2 py-4 text-center text-xs text-[var(--text-faint)]">加载中...</div>
        ) : null}
      </div>
    </div>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes === 0) return "";
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}K`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}M`;
}
