"use client";

import { useState, useRef } from "react";
import { X, Upload, Folder, FileText, Image, Table2, CheckCircle2 } from "lucide-react";
import { useAppStore, type Memory } from "@/store";

interface FolderFile {
  file: File;
  relativePath: string;
}

function xhrUpload(
  url: string,
  formData: FormData,
  onProgress?: (pct: number) => void
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.timeout = 600_000; // 10 分钟超时，适配大文件/多文件
    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable) {
        onProgress?.(Math.round((e.loaded / e.total) * 100));
      } else {
        onProgress?.(50);
      }
    });
    xhr.addEventListener("load", () => {
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data);
        } else {
          reject(new Error(data?.error || `HTTP ${xhr.status}`));
        }
      } catch {
        reject(new Error(xhr.responseText || "响应解析失败"));
      }
    });
    xhr.addEventListener("error", () => reject(new Error("网络异常，请检查后端是否运行")));
    xhr.addEventListener("timeout", () => reject(new Error("上传超时，文件过大或网络过慢")));
    xhr.addEventListener("abort", () => reject(new Error("上传已取消")));
    xhr.send(formData);
  });
}

export function MemoryUploadModal() {
  const open = useAppStore((s) => s.memoryUploadOpen);
  const setMemoryUploadOpen = useAppStore((s) => s.setMemoryUploadOpen);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"folder" | "files">("folder");
  const [folderFiles, setFolderFiles] = useState<FolderFile[]>([]);
  const [folderName, setFolderName] = useState("");
  const [importance, setImportance] = useState(3);
  const [emotionalTag, setEmotionalTag] = useState("");
  const [result, setResult] = useState<string | null>(null);

  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState("");
  const [importedCount, setImportedCount] = useState(0);
  const [totalFileCount, setTotalFileCount] = useState(0);

  if (!open) return null;

  const API_URL = process.env.NEXT_PUBLIC_API_URL?.trim() || "";

  const handleFolderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    if (selected.length === 0) return;

    const items: FolderFile[] = [];
    let rootFolder = "";
    for (const f of selected) {
      const rp = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
      if (!rootFolder) rootFolder = rp.split("/")[0];
      items.push({ file: f, relativePath: rp });
    }
    setFolderName(rootFolder);
    setFolderFiles(items);
    setResult(null);
    setProgress(0);
    setProgressLabel("");
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    const items: FolderFile[] = selected.map((f) => ({ file: f, relativePath: f.name }));
    setFolderName("");
    setFolderFiles(items);
    setResult(null);
    setProgress(0);
    setProgressLabel("");
  };

  const handleUpload = async () => {
    if (folderFiles.length === 0) return;
    setUploading(true);
    setProgress(0);
    setProgressLabel("准备上传...");
    setImportedCount(0);
    setTotalFileCount(folderFiles.length);

    // 让 React 先渲染初始状态
    await new Promise((r) => setTimeout(r, 50));

    try {
      const formData = new FormData();
      for (const { file, relativePath } of folderFiles) {
        formData.append("files", file, relativePath);
      }
      formData.append("importance", String(importance));
      if (emotionalTag) formData.append("emotionalTag", emotionalTag);

      setProgressLabel(`正在上传 ${folderFiles.length} 个文件...`);

      const data = await xhrUpload(`/api/import/memory`, formData, (pct) => {
        setProgress(Math.max(pct - 1, 1));
        setProgressLabel(`正在上传 ${folderFiles.length} 个文件... (${pct}%)`);
      });

      const results = (data as { imported?: unknown[] })?.imported || [];
      setImportedCount(folderFiles.length);

      const totalMemories = results.reduce(
        (sum: number, r) => sum + ((r as { memoryIds?: string[] }).memoryIds?.length || 0), 0
      );

      setProgress(100);
      setProgressLabel("导入完成！刷新记忆中...");

      const { api } = await import("@/lib/api");
      const memoriesData = (await api.getMemories()) as { memories: unknown[] };
      useAppStore.getState().setMemories((memoriesData.memories as Memory[]) || []);

      setResult(
        `成功导入 ${folderName || folderFiles.length + " 个文件"}，共创建 ${totalMemories} 条记忆。AI 已自动读取所有新记忆。`
      );

      setTimeout(() => {
        setFolderFiles([]);
        setFolderName("");
      }, 1500);
    } catch (err) {
      setProgress(0);
      setProgressLabel("");
      setResult(`导入失败: ${(err as Error).message}`);
    } finally {
      setUploading(false);
    }
  };

  const getFileIcon = (fileName: string) => {
    const ext = fileName.split(".").pop()?.toLowerCase();
    if (["png", "jpg", "jpeg", "gif", "webp", "bmp"].includes(ext || "")) return Image;
    if (["csv", "xlsx", "xls"].includes(ext || "")) return Table2;
    return FileText;
  };

  const displayFiles = folderFiles.slice(0, 100);
  const hiddenCount = folderFiles.length - displayFiles.length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-sm">
      <div className="w-[520px] max-h-[85vh] overflow-auto rounded-[28px] bg-[var(--card)] p-6 shadow-xl">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-[var(--text)]">导入记忆</h3>
          <button
            onClick={() => {
              if (uploading) return;
              setMemoryUploadOpen(false);
              setFolderFiles([]);
              setFolderName("");
              setResult(null);
              setProgress(0);
              setProgressLabel("");
            }}
            className="rounded-full p-1 hover:bg-[var(--surface-hover)] disabled:opacity-30"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4">
          {/* 模式切换 */}
          <div className="flex gap-2">
            <button
              onClick={() => { setMode("folder"); setFolderFiles([]); setFolderName(""); setResult(null); setProgress(0); }}
              disabled={uploading}
              className={`flex-1 rounded-xl px-3 py-2 text-xs transition ${
                mode === "folder" ? "bg-[var(--accent-pale)] text-[var(--accent-strong)] font-medium" : "bg-[var(--surface-faint)] text-[var(--text-faint)]"
              } disabled:opacity-50`}
            >
              上传整个文件夹
            </button>
            <button
              onClick={() => { setMode("files"); setFolderFiles([]); setFolderName(""); setResult(null); setProgress(0); }}
              disabled={uploading}
              className={`flex-1 rounded-xl px-3 py-2 text-xs transition ${
                mode === "files" ? "bg-[var(--accent-pale)] text-[var(--accent-strong)] font-medium" : "bg-[var(--surface-faint)] text-[var(--text-faint)]"
              } disabled:opacity-50`}
            >
              选择多个文件
            </button>
          </div>

          {/* 上传区域 */}
          {!uploading ? (
            <div
              onClick={() => {
                if (mode === "folder") folderInputRef.current?.click();
                else fileInputRef.current?.click();
              }}
              className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[var(--border-subtle)] px-4 py-8 text-[var(--text-faint)] hover:border-[var(--line)] hover:text-[var(--text-soft)] cursor-pointer transition-colors"
            >
              {mode === "folder" ? (
                <>
                  <Folder className="h-8 w-8" />
                  <span className="text-sm">点击选择整个文件夹</span>
                  <span className="text-xs">将递归导入文件夹内所有支持的格式</span>
                </>
              ) : (
                <>
                  <Upload className="h-8 w-8" />
                  <span className="text-sm">点击选择多个文件</span>
                  <span className="text-xs">支持图片、CSV、TXT、MD 等格式</span>
                </>
              )}
            </div>
          ) : null}

          <input
            ref={folderInputRef}
            type="file"
            /* @ts-expect-error webkitdirectory */
            webkitdirectory=""
            directory=""
            multiple
            onChange={handleFolderChange}
            className="hidden"
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={handleFileChange}
            className="hidden"
          />

          {/* 进度条 */}
          {uploading ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-soft)]">{progressLabel}</span>
                <span className="font-mono font-medium text-[var(--accent)]">{progress}%</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
                <div
                  className="h-full rounded-full bg-[var(--gradient-progress)] transition-all duration-300 ease-out"
                  style={{ width: `${Math.max(progress, 2)}%` }}
                />
              </div>
              {totalFileCount > 1 ? (
                <div className="flex gap-1 flex-wrap">
                  {Array.from({ length: Math.min(totalFileCount, 50) }).map((_, i) => (
                    <div
                      key={i}
                      className={`h-1 w-1.5 rounded-full transition-colors duration-300 ${
                        i < importedCount
                          ? "bg-[var(--accent)]"
                          : "bg-[var(--border-subtle)]"
                      }`}
                    />
                  ))}
                  {totalFileCount > 50 ? (
                    <span className="text-[10px] text-[var(--text-faint)] ml-1">+{totalFileCount - 50}</span>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 文件列表 */}
          {folderFiles.length > 0 && !uploading ? (
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs text-[var(--text-faint)]">
                <span className="flex items-center gap-1">
                  <Folder className="h-3 w-3" />
                  {folderName || `${folderFiles.length} 个文件`}
                </span>
                <span>{folderFiles.length} 项</span>
              </div>
              <div className="max-h-40 space-y-0.5 overflow-auto rounded-xl bg-[var(--surface-faint)] p-2">
                {displayFiles.map(({ relativePath, file }, i) => {
                  const Icon = getFileIcon(file.name);
                  return (
                    <div key={i} className="flex items-center gap-2 rounded-lg bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text-soft)]">
                      <Icon className="h-3 w-3 shrink-0" />
                      <span className="truncate">{relativePath}</span>
                      <span className="ml-auto shrink-0 text-[10px] text-[var(--text-faint)]">
                        {formatSize(file.size)}
                      </span>
                    </div>
                  );
                })}
                {hiddenCount > 0 ? (
                  <div className="px-2 py-1 text-[10px] text-[var(--text-faint)]">
                    ... 还有 {hiddenCount} 个文件未显示
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* 选项 */}
          {!uploading ? (
            <div className="flex gap-3">
              <div className="flex-1">
                <label className="text-[11px] text-[var(--text-faint)]">重要程度</label>
                <select
                  value={importance}
                  onChange={(e) => setImportance(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-[var(--border-subtle)] px-3 py-1.5 text-xs outline-none"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} - {n >= 4 ? "很重要" : n >= 3 ? "中等" : "参考"}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex-1">
                <label className="text-[11px] text-[var(--text-faint)]">情感标签</label>
                <select
                  value={emotionalTag}
                  onChange={(e) => setEmotionalTag(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[var(--border-subtle)] px-3 py-1.5 text-xs outline-none"
                >
                  <option value="">无</option>
                  <option value="happy">开心</option>
                  <option value="sad">低落</option>
                  <option value="angry">生气</option>
                  <option value="fear">紧张</option>
                  <option value="disgust">排斥</option>
                  <option value="surprise">惊讶</option>
                  <option value="loving">亲近</option>
                  <option value="nostalgic">怀旧</option>
                  <option value="neutral">中性</option>
                </select>
              </div>
            </div>
          ) : null}

          {!uploading ? (
            <button
              onClick={handleUpload}
              disabled={folderFiles.length === 0}
              className="w-full rounded-2xl bg-[var(--gradient-btn)] py-2.5 text-sm text-white disabled:opacity-50 hover:shadow-lg transition-shadow"
            >
              导入 {folderName || folderFiles.length + " 个文件"}
            </button>
          ) : null}

          {/* 完成提示 */}
          {result ? (
            <div className={`rounded-xl px-3 py-2 text-xs flex items-start gap-2 ${
              result.includes("失败") ? "bg-[var(--error-bg)] text-[var(--error-text)]" : "bg-[var(--success-bg)] text-[var(--success-text)]"
            }`}>
              {!result.includes("失败") ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" /> : null}
              <span>{result}</span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}
