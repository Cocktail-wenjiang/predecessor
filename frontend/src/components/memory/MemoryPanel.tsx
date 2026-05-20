"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { Brain, Upload, ChevronDown, Trash2, CheckSquare, Square, ChevronRight } from "lucide-react";
import { useAppStore, Memory } from "@/store";
import { MemoryCard } from "./MemoryCard";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "";

type CategoryGroup = {
  category: string;
  label: string;
  items: Memory[];
};

const CATEGORY_LABELS: Record<string, string> = {
  profile: "个人信息",
  preference: "偏好",
  habit: "习惯",
  conflict: "吵架记录",
  special_date: "特殊日期",
  relationship: "关系线索",
  shared_fact: "共享信息",
  emotion_shift: "情绪变化",
};

const CATEGORY_COLORS: Record<string, string> = {
  profile: "bg-[var(--cat-profile)] text-[var(--cat-profile-text)]",
  preference: "bg-[var(--cat-preference)] text-[var(--cat-preference-text)]",
  habit: "bg-[var(--cat-habit)] text-[var(--cat-habit-text)]",
  conflict: "bg-[var(--cat-conflict)] text-[var(--cat-conflict-text)]",
  special_date: "bg-[var(--cat-special)] text-[var(--cat-special-text)]",
  relationship: "bg-[var(--cat-relationship)] text-[var(--cat-relationship-text)]",
  shared_fact: "bg-[var(--cat-shared)] text-[var(--cat-shared-text)]",
  emotion_shift: "bg-[var(--cat-emotion)] text-[var(--cat-emotion-text)]",
};

export function MemoryPanel() {
  const memories = useAppStore((state) => state.memories);
  const setMemories = useAppStore((state) => state.setMemories);
  const setMemoryUploadOpen = useAppStore((state) => state.setMemoryUploadOpen);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showScrollHint, setShowScrollHint] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set<string>());
  const [deleting, setDeleting] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const refreshMemories = useCallback(async () => {
    try {
      const { api } = await import("@/lib/api");
      const data = await api.getMemories() as { memories: Memory[] };
      setMemories(data.memories || []);
    } catch (error) {
      console.error("加载记忆失败:", error);
    }
  }, [setMemories]);

  useEffect(() => {
    void refreshMemories();
  }, [refreshMemories]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const check = () => {
      const needsScroll = el.scrollHeight > el.clientHeight;
      if (!needsScroll) setShowScrollHint(false);
      else setShowScrollHint(true);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [memories]);

  useEffect(() => {
    const ids = new Set(memories.map((m) => m.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of prev) {
        if (!ids.has(id)) next.delete(id);
      }
      return next;
    });
  }, [memories]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const toggleGroup = useCallback((category: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(category) ? next.delete(category) : next.add(category);
      return next;
    });
  }, []);

  const toggleAll = useCallback(() => {
    const allSelected = memories.length > 0 && selectedIds.size === memories.length;
    setSelectedIds(allSelected ? new Set() : new Set(memories.map((m) => m.id)));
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
        setMemories(memories.filter((m) => !selectedIds.has(m.id)));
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
    } finally {
      setDeleting(false);
    }
  };

  const allSelected = memories.length > 0 && selectedIds.size === memories.length;

  // Split memories into short-term and long-term
  const shortTermMemories = memories.filter((m) => m.type === "short_term");
  const longTermMemories = memories.filter((m) => m.type !== "short_term");

  function groupByCategory(mems: Memory[]): CategoryGroup[] {
    const groups = new Map<string, Memory[]>();
    for (const m of mems) {
      const cat = (m.metadata as any)?.category || "relationship";
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat)!.push(m);
    }
    return [...groups.entries()]
      .map(([category, items]) => ({ category, label: CATEGORY_LABELS[category] || category, items }))
      .sort((a, b) => b.items.length - a.items.length);
  }

  function renderMemoryGroup(group: CategoryGroup, isLongTerm: boolean) {
    const isCollapsed = collapsed.has(`${isLongTerm ? "lt" : "st"}:${group.category}`);
    const colorClass = CATEGORY_COLORS[group.category] || "bg-[var(--cat-default)] text-[var(--cat-default-text)]";

    return (
      <div key={group.category} className="rounded-xl overflow-hidden bg-[var(--surface-faint)]">
        <button
          onClick={() => toggleGroup(`${isLongTerm ? "lt" : "st"}:${group.category}`)}
          className="flex w-full items-center justify-between px-2.5 py-1.5 text-[10px] transition-colors hover:bg-[var(--surface-hover)]"
        >
          <span className="flex items-center gap-1.5">
            <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-medium ${colorClass}`}>
              {group.label}
            </span>
            <span className="text-[var(--text-faint)]">{group.items.length}</span>
          </span>
          <ChevronRight
            className={`h-3 w-3 text-[var(--text-faint)] transition-transform ${isCollapsed ? "" : "rotate-90"}`}
          />
        </button>
        {!isCollapsed ? (
          <div className="space-y-1 px-1.5 pb-2">
            {group.items.map((memory) => (
              <MemoryCard
                key={memory.id}
                memory={memory}
                showCheckbox
                checked={selectedIds.has(memory.id)}
                onToggle={() => toggleSelect(memory.id)}
              />
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-1 pb-2 shrink-0">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text)]">
          <Brain className="h-4 w-4 text-[var(--accent)]" />
          记忆
          {memories.length > 0 && (
            <span className="text-[10px] font-normal text-[var(--text-faint)]">{memories.length} 条</span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {showScrollHint ? (
            <button
              onClick={() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })}
              className="animate-bounce rounded-full p-1 hover:bg-[var(--surface)]"
              title="滚动到底部"
            >
              <ChevronDown className="h-3 w-3 text-[var(--accent)]" />
            </button>
          ) : null}
          <button
            onClick={() => setMemoryUploadOpen(true)}
            className="rounded-full p-1.5 transition hover:bg-[var(--surface)]"
            title="导入记忆"
          >
            <Upload className="h-3.5 w-3.5 text-[var(--text-faint)]" />
          </button>
        </div>
      </div>

      {/* Batch actions */}
      {memories.length > 0 ? (
        <div className="flex items-center justify-between px-1 pb-1.5 shrink-0">
          <button
            onClick={toggleAll}
            className="flex items-center gap-1 text-[10px] text-[var(--text-faint)] transition-colors hover:text-[var(--accent)]"
          >
            {allSelected ? <CheckSquare className="h-3.5 w-3.5 text-[var(--accent)]" /> : <Square className="h-3.5 w-3.5" />}
            {allSelected ? "取消全选" : "全选"}
            {selectedIds.size > 0 && <span className="text-[var(--accent)]">({selectedIds.size})</span>}
          </button>
          <div className="flex items-center gap-1">
            {selectedIds.size > 0 ? (
              <button
                onClick={handleDeleteSelected}
                disabled={deleting}
                className="flex items-center gap-1 rounded-lg bg-[var(--error-bg)] px-2 py-1 text-[10px] text-[var(--error-text)] transition hover:bg-[var(--error-bg)]"
              >
                <Trash2 className="h-3 w-3" />
                删除选中
              </button>
            ) : null}
            <button
              onClick={handleClearAll}
              disabled={deleting}
              className="flex items-center gap-1 rounded-lg bg-[var(--surface-faint)] px-2 py-1 text-[10px] text-[var(--text-faint)] transition hover:bg-[var(--error-bg)] hover:text-[var(--error-text)]"
            >
              <Trash2 className="h-3 w-3" />
              清空全部
            </button>
          </div>
        </div>
      ) : null}

      {/* Memory list */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto pr-1 scroll-smooth"
        style={{
          scrollbarWidth: "thin",
          scrollbarColor: "rgba(255,143,177,0.35) transparent",
        }}
      >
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
        ) : (
          <>
            {/* Short-term section */}
            {shortTermMemories.length > 0 ? (
              <div className="space-y-1.5">
                <div className="px-1 text-[10px] font-medium text-[var(--text-faint)] uppercase tracking-wider">
                  最近短期记忆 ({shortTermMemories.length})
                </div>
                {groupByCategory(shortTermMemories).map((group) => renderMemoryGroup(group, false))}
              </div>
            ) : null}

            {/* Long-term section */}
            {longTermMemories.length > 0 ? (
              <div className="space-y-1.5">
                <div className="px-1 text-[10px] font-medium text-[var(--text-faint)] uppercase tracking-wider">
                  长期记忆 ({longTermMemories.length})
                </div>
                {groupByCategory(longTermMemories).map((group) => renderMemoryGroup(group, true))}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
