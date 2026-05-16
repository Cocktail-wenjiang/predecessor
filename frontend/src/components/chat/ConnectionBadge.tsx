"use client";

import { Wifi, WifiOff } from "lucide-react";
import { useAppStore } from "@/store";

export function ConnectionBadge() {
  const bridge = useAppStore((s) => s.bridge);

  if (bridge.connected) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
        <Wifi className="h-3 w-3" />
        {bridge.providerName}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-600">
      <WifiOff className="h-3 w-3" />
      未连接
    </span>
  );
}
