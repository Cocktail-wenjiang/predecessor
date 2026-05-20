"use client";

import { useMemo } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  TrendingUp,
  TrendingDown,
  Bot,
  Brain,
  Wifi,
  WifiOff,
  Moon,
  Zap,
  CloudRain,
  Cloud,
} from "lucide-react";
import { useAppStore, type EmotionSignal } from "@/store";

interface EmotionAnalysis {
  scores: Record<string, number>;
  dominant: string;
  intensity: number;
  sampleSize: number;
  shiftKey: string;
  shiftDelta: number;
  guidance?: string;
  source: "backend" | "local";
}

function analyzeBackendEmotion(signal: EmotionSignal): EmotionAnalysis {
  const scores = signal.scores || {};
  const entries = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const dominant = signal.primary || entries[0]?.[0] || "happy";
  const shiftDelta = signal.trend === "rising" ? 8 : signal.trend === "falling" ? -8 : 0;

  return {
    scores,
    dominant,
    intensity: signal.intensity,
    sampleSize: 0,
    shiftKey: dominant,
    shiftDelta,
    guidance: signal.guidance,
    source: "backend",
  };
}

function EmotionCard({
  analysis,
  icon: Icon,
  label,
}: {
  analysis: EmotionAnalysis;
  icon: typeof Bot;
  label: string;
}) {
  const colors: Record<string, { emoji: string; color: string; bgClass: string }> = {
    happy:    { emoji: "😄", color: "#f59e0b", bgClass: "bg-[var(--emotion-happy-bg)]" },
    sad:      { emoji: "😢", color: "#3b82f6", bgClass: "bg-[var(--emotion-sad-bg)]" },
    angry:    { emoji: "😠", color: "#ef4444", bgClass: "bg-[var(--emotion-angry-bg)]" },
    fear:     { emoji: "😰", color: "#8b5cf6", bgClass: "bg-[var(--emotion-fear-bg)]" },
    disgust:  { emoji: "😒", color: "#84cc16", bgClass: "bg-[var(--emotion-disgust-bg)]" },
    surprise: { emoji: "😲", color: "#06b6d4", bgClass: "bg-[var(--emotion-surprise-bg)]" },
    loving:   { emoji: "🥰", color: "#ec4899", bgClass: "bg-[var(--emotion-loving-bg)]" },
  };
  const info = colors[analysis.dominant] || colors.happy;
  const ShiftIcon = analysis.shiftDelta >= 0 ? TrendingUp : TrendingDown;

  return (
    <div className="rounded-2xl bg-[var(--card-strong)] p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Icon className="h-4 w-4" style={{ color: info.color }} />
          <span className="text-xs font-medium text-[var(--text-faint)]">{label}</span>
        </div>
        <div className={`flex h-10 w-10 items-center justify-center rounded-full ${info.bgClass}`}>
          <span className="text-lg">{info.emoji}</span>
        </div>
      </div>

      <div className="mb-2 text-base font-semibold text-[var(--text)]">
        {analysis.dominant === "happy" ? "开心" :
         analysis.dominant === "sad" ? "低落" :
         analysis.dominant === "angry" ? "生气" :
         analysis.dominant === "fear" ? "紧张" :
         analysis.dominant === "disgust" ? "排斥" :
         analysis.dominant === "surprise" ? "惊讶" :
         analysis.dominant === "loving" ? "亲近" : analysis.dominant}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-[var(--chip-rose)] px-2.5 py-1.5">
          <div className="flex items-center gap-1.5 text-[10px] text-[var(--chip-rose-text)]">
            <Activity className="h-3 w-3" />
            强度
          </div>
          <div className="text-base font-semibold text-[var(--text)]">{analysis.intensity}</div>
        </div>

        <div className="rounded-xl bg-[var(--chip-sky)] px-2.5 py-1.5">
          <div className="flex items-center gap-1.5 text-[10px] text-[var(--chip-sky-text)]">
            <ShiftIcon className="h-3 w-3" />
            趋势
          </div>
          <div className="text-sm font-semibold text-[var(--text)]">
            {analysis.shiftDelta >= 0 ? "+" : ""}{analysis.shiftDelta}%
          </div>
        </div>
      </div>

      {/* 微分布条 */}
      <div className="mt-3 space-y-1.5">
        {Object.entries(colors).map(([key, c]) => {
          const percent = analysis.scores[key] || 0;
          const labelMap: Record<string, string> = {
            happy: "快乐", sad: "低落", angry: "生气", fear: "紧张",
            disgust: "排斥", surprise: "惊讶", loving: "亲近",
          };
          return (
            <div key={key} className="space-y-0.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1">
                  <span className="text-[10px]">{c.emoji}</span>
                  <span className="text-[10px] font-medium text-[var(--text)]">{labelMap[key] || key}</span>
                </div>
                <span className="text-[10px] font-mono text-[var(--text-faint)]">{percent.toFixed(1)}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
                <motion.div
                  className="h-full rounded-full"
                  style={{ backgroundColor: c.color }}
                  initial={{ width: 0 }}
                  animate={{ width: `${percent}%` }}
                  transition={{ duration: 0.45, ease: "easeOut" }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {analysis.guidance ? (
        <div className="mt-2 rounded-xl bg-[var(--chip-amber)] px-2.5 py-1.5">
          <div className="text-[10px] leading-relaxed text-[var(--chip-amber-text)]">{analysis.guidance}</div>
        </div>
      ) : null}
    </div>
  );
}

const PRESENCE_ICONS: Record<string, { icon: typeof Wifi; color: string; bgClass: string }> = {
  online:    { icon: Wifi,     color: "#10b981", bgClass: "bg-[var(--presence-online-bg)]" },
  busy:      { icon: Zap,      color: "#f59e0b", bgClass: "bg-[var(--presence-busy-bg)]" },
  sleeping:  { icon: Moon,     color: "#6366f1", bgClass: "bg-[var(--presence-sleeping-bg)]" },
  low_mood:  { icon: CloudRain,color: "#64748b", bgClass: "bg-[var(--presence-low-bg)]" },
  away:      { icon: Cloud,    color: "#94a3b8", bgClass: "bg-[var(--presence-away-bg)]" },
  offline:   { icon: WifiOff,  color: "#9ca3af", bgClass: "bg-[var(--presence-offline-bg)]" },
};

export function EmotionPanel() {
  const aiEmotion = useAppStore((state) => state.aiEmotion);
  const aiPresence = useAppStore((state) => state.aiPresence);

  function PresenceCard() {
    const presence = aiPresence;
    if (!presence) {
      return (
        <div className="rounded-2xl bg-[var(--surface-faint)] p-4 text-center">
          <Wifi className="mx-auto mb-1 h-5 w-5 text-[var(--text-faint)]" />
          <div className="text-xs text-[var(--text-faint)]">状态待定</div>
        </div>
      );
    }

    const info = PRESENCE_ICONS[presence.state] || PRESENCE_ICONS.offline;
    const Icon = info.icon;

    return (
      <div className="rounded-2xl bg-[var(--card-strong)] p-4">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Icon className="h-4 w-4" style={{ color: info.color }} />
            <span className="text-xs font-medium text-[var(--text-faint)]">当前状态</span>
          </div>
          <div className={`flex h-8 w-8 items-center justify-center rounded-full ${info.bgClass}`}>
            <Icon className="h-4 w-4" style={{ color: info.color }} />
          </div>
        </div>
        <div className="text-base font-semibold text-[var(--text)]">{presence.label}</div>
        <div className="text-xs text-[var(--text-faint)]">{presence.description}</div>
      </div>
    );
  }

  const aiAnalysis = useMemo(() => {
    if (aiEmotion) {
      return analyzeBackendEmotion(aiEmotion);
    }
    return null;
  }, [aiEmotion]);

  return (
    <div className="glass-panel relative z-10 flex w-[360px] shrink-0 flex-col overflow-hidden rounded-[30px]">
      <div className="p-4 pb-2">
        <div className="mb-2 text-[11px] uppercase tracking-[0.3em] text-[var(--text-faint)]">
          <Brain className="mr-1 inline-block h-4 w-4" />
          Emotion Analysis
        </div>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[var(--text)]">情绪联动</h2>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-auto px-4 pb-4">
        <PresenceCard />

        {aiAnalysis ? (
          <EmotionCard
            analysis={aiAnalysis}
            icon={Bot}
            label="AI 自身情绪"
          />
        ) : (
          <div className="rounded-2xl bg-[var(--surface-faint)] p-4 text-center">
            <Bot className="mx-auto mb-1 h-5 w-5 text-[var(--text-faint)]" />
            <div className="text-xs text-[var(--text-faint)]">等待 AI 回复后显示其情绪状态</div>
          </div>
        )}
      </div>
    </div>
  );
}