"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { Brain, Upload, ChevronDown, Trash2, CheckSquare, Square } from "lucide-react";
import { useAppStore, Memory } from "@/store";
import { MemoryCard } from "./MemoryCard";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "";

export function MemoryPanel() {
  const memories = useAppStore((state) => state.memories);
  const setMemories = useAppStore((state) => state.setMemories);
  const setMemoryUploadOpen = useAppStore((state) => state.setMemoryUploadOpen);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showScrollHint, setShowScrollHint] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [summary, setSummary] = useState<Array<{ type: string; count: number }>>([]);

  const refreshMemories = useCallback(async () => {
    try {
      const { api } = await import("@/lib/api");
      const [data, summaryData] = await Promise.all([
        api.getMemories() as Promise<{ memories: Memory[] }>,
        api.getMemorySummary().catch(() => null) as Promise<{ byType?: Array<{ type: string; _count: { type: number } }> } | null>,
      ]);

      setMemories(data.memories || []);
      setSummary(
        summaryData?.byType?.slice(0, 4).map((item) => ({
          type: item.type,
          count: item._count.type,
        })) || []
      );
    } catch (error) {
      console.error("加载记忆失败:", error);
    }
  }, [setMemories]);

  useEffect(() => {
    void refreshMemories();
  }, [refreshMemories]);

  useEffect(() => {
    if (scrollRef.current && memories.length > 5) {
      setShowScrollHint(true);
    }
  }, [memories.length]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const check = () => {
      const needsScroll = el.scrollHeight > el.clientHeight;
      if (!needsScroll) setShowScrollHint(false);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const ids = new Set(memories.map((memory) => memory.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const id of prev) {
        if (!ids.has(id)) {
          next.delete(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [memories]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleAll = useCallback(() => {
    if (selectedIds.size === memories.length && memories.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(memories.map((memory) => memory.id)));
    }
  }, [memories, selectedIds.size]);

  const handleDeleteSelected = async () => {
    if (selectedIds.size === 0) return;
    if (!window.confirm(`确定要删除选中的 ${selectedIds.size} 条记忆吗？`)) return;

    setDeleting(true);
    try {
      const res = await fetch(`${API_URL}/api/memory`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [...selectedIds] }),
      });
      if (res.ok) {
        setMemories(memories.filter((memory) => !selectedIds.has(memory.id)));
        setSelectedIds(new Set());
        void refreshMemories();
      }
    } finally {
      setDeleting(false);
    }
  };

  const handleClearAll = async () => {
    if (!window.confirm("确定要清空所有记忆吗？AI 聊天将不再引用这些记忆。")) return;

    setDeleting(true);
    try {
      await fetch(`${API_URL}/api/memory`, { method: "DELETE" });
      setMemories([]);
      setSelectedIds(new Set());
      setSummary([]);
    } finally {
      setDeleting(false);
    }
  };

  const allSelected = memories.length > 0 && selectedIds.size === memories.length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between px-1 pb-2 shrink-0">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text)]">
          <Brain className="h-4 w-4 text-[var(--accent)]" />
          记忆
          {memories.length > 0 ? <span className="text-[10px] font-normal text-[var(--text-faint)]">{memories.length} 条</span> : null}
        </div>
        <div className="flex items-center gap-1">
          {showScrollHint ? (
            <button
              onClick={() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })}
              className="animate-bounce rounded-full p-1 hover:bg-white/50"
              title="滚动到底部"
            >
              <ChevronDown className="h-3 w-3 text-[var(--accent)]" />
            </button>
          ) : null}
          <button
            onClick={() => setMemoryUploadOpen(true)}
            className="rounded-full p-1.5 transition hover:bg-white/60"
            title="导入记忆"
          >
            <Upload className="h-3.5 w-3.5 text-[var(--text-faint)]" />
          </button>
        </div>
      </div>

      {summary.length > 0 ? (
        <div className="mb-2 flex flex-wrap gap-1 px-1 text-[10px] text-[var(--text-faint)]">
          {summary.map((item) => (
            <span key={item.type} className="rounded-full bg-white/65 px-2 py-1">
              {item.type}: {item.count}
            </span>
          ))}
        </div>
      ) : null}

      {memories.length > 0 ? (
        <div className="flex items-center justify-between px-1 pb-1.5 shrink-0">
          <button
            onClick={toggleAll}
            className="flex items-center gap-1 text-[10px] text-[var(--text-faint)] transition-colors hover:text-[var(--accent)]"
          >
            {allSelected ? <CheckSquare className="h-3.5 w-3.5 text-[var(--accent)]" /> : <Square className="h-3.5 w-3.5" />}
            {allSelected ? "取消全选" : "全选"}
            {selectedIds.size > 0 ? <span className="text-[var(--accent)]">({selectedIds.size})</span> : null}
          </button>
          <div className="flex items-center gap-1">
            {selectedIds.size > 0 ? (
              <button
                onClick={handleDeleteSelected}
                disabled={deleting}
                className="flex items-center gap-1 rounded-lg bg-red-50 px-2 py-1 text-[10px] text-red-500 transition hover:bg-red-100"
              >
                <Trash2 className="h-3 w-3" />
                删除选中
              </button>
            ) : null}
            <button
              onClick={handleClearAll}
              disabled={deleting}
              className="flex items-center gap-1 rounded-lg bg-gray-50 px-2 py-1 text-[10px] text-[var(--text-faint)] transition hover:bg-red-50 hover:text-red-400"
            >
              <Trash2 className="h-3 w-3" />
              清空全部
            </button>
          </div>
        </div>
      ) : null}

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-1.5 overflow-x-hidden overflow-y-auto pr-1 scroll-smooth"
        style={{
          scrollbarWidth: "thin",
          scrollbarColor: "rgba(255,143,177,0.35) transparent",
        }}
      >
        {memories.map((memory) => (
          <MemoryCard
            key={memory.id}
            memory={memory}
            showCheckbox
            checked={selectedIds.has(memory.id)}
            onToggle={() => toggleSelect(memory.id)}
          />
        ))}
        {memories.length === 0 ? (
          <div className="py-8 text-center">
            <div className="mb-2 text-[var(--text-faint)]">
              <Upload className="mx-auto mb-1.5 h-6 w-6 opacity-30" />
            </div>
            <div className="text-xs leading-relaxed text-[var(--text-faint)]">
              暂无记忆
              <br />
              点击右上角导入
              <br />
              文件夹或文档
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
