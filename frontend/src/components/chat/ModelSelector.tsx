"use client";

import { useAppStore } from "@/store";

export function ModelSelector() {
  const availableModels = useAppStore((s) => s.availableModels);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const setSelectedModel = useAppStore((s) => s.setSelectedModel);
  const bridge = useAppStore((s) => s.bridge);

  if (availableModels.length === 0) {
    return (
      <span className="text-xs text-[var(--text-faint)]">
        {bridge.model || "auto"}
      </span>
    );
  }

  return (
    <select
      value={selectedModel}
      onChange={(e) => setSelectedModel(e.target.value)}
      className="rounded-full bg-[var(--card)] px-3 py-1.5 text-xs outline-none focus:ring-2 focus:ring-pink-300"
    >
      {availableModels.map((m) => (
        <option key={m} value={m}>{m}</option>
      ))}
    </select>
  );
}
