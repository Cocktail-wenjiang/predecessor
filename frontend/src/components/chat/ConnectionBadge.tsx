"use client";

import { Wifi, WifiOff } from "lucide-react";
import { useAppStore } from "@/store";

export function ConnectionBadge() {
  const bridge = useAppStore((s) => s.bridge);

  if (bridge.connected) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--success-bg)] px-2.5 py-1 text-xs font-medium text-[var(--success-text)]">
        <Wifi className="h-3 w-3" />
        {bridge.providerName}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--error-bg)] px-2.5 py-1 text-xs font-medium text-[var(--error-text)]">
      <WifiOff className="h-3 w-3" />
      未连接
    </span>
  );
}
