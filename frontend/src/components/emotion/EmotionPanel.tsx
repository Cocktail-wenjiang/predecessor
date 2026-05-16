"use client";

import { useMemo } from "react";
import { motion } from "framer-motion";
import {
  Smile,
  Frown,
  Angry,
  HeartPulse,
  Meh,
  Sparkles,
  Brain,
  Activity,
  TrendingUp,
  TrendingDown,
  Radio,
} from "lucide-react";
import { useAppStore, type ChatMessage, type EmotionSignal } from "@/store";

interface EmotionItem {
  key: string;
  label: string;
  icon: typeof Smile;
  color: string;
  bgColor: string;
}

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

const EMOTIONS: EmotionItem[] = [
  { key: "happy", label: "快乐", icon: Smile, color: "#f59e0b", bgColor: "bg-amber-100" },
  { key: "sad", label: "低落", icon: Frown, color: "#3b82f6", bgColor: "bg-blue-100" },
  { key: "angry", label: "生气", icon: Angry, color: "#ef4444", bgColor: "bg-red-100" },
  { key: "fear", label: "紧张", icon: HeartPulse, color: "#8b5cf6", bgColor: "bg-violet-100" },
  { key: "disgust", label: "排斥", icon: Meh, color: "#84cc16", bgColor: "bg-lime-100" },
  { key: "surprise", label: "惊讶", icon: Sparkles, color: "#06b6d4", bgColor: "bg-cyan-100" },
  { key: "loving", label: "亲近", icon: Smile, color: "#ec4899", bgColor: "bg-pink-100" },
];

const EMOTION_KEYWORDS: Record<string, string[]> = {
  happy: ["开心", "高兴", "快乐", "幸福", "哈哈", "好耶", "太好了", "nice", "great", "love"],
  sad: ["难过", "伤心", "失落", "委屈", "想你", "sad", "miss", "lonely", "upset"],
  angry: ["生气", "讨厌", "烦", "火大", "angry", "mad", "hate"],
  fear: ["担心", "焦虑", "紧张", "不安", "怕", "worried", "anxious", "nervous"],
  disgust: ["恶心", "反感", "无语", "尴尬", "gross", "eww", "awkward"],
  surprise: ["惊讶", "震惊", "意外", "天哪", "wow", "shocked", "amazing"],
  loving: ["想你", "爱你", "抱抱", "晚安", "早安", "亲亲"],
};

function createBaseScores(): Record<string, number> {
  return Object.fromEntries(EMOTIONS.map((emotion) => [emotion.key, 8]));
}

function countHits(text: string, keywords: string[]): number {
  return keywords.reduce((total, keyword) => total + (text.includes(keyword) ? 1 : 0), 0);
}

function normalizeScores(scores: Record<string, number>): Record<string, number> {
  const entries = EMOTIONS.map((emotion) => ({
    key: emotion.key,
    value: Math.max(0.01, scores[emotion.key] || 0.01),
  }));

  const total = entries.reduce((sum, item) => sum + item.value, 0) || 1;
  const normalized: Record<string, number> = {};

  for (const item of entries) {
    normalized[item.key] = Math.round((item.value / total) * 100);
  }

  const currentTotal = Object.values(normalized).reduce((sum, value) => sum + value, 0);
  if (currentTotal !== 100) {
    normalized[entries[0].key] += 100 - currentTotal;
  }

  return normalized;
}

function analyzeLocalEmotion(messages: ChatMessage[]): EmotionAnalysis {
  const recentMessages = messages.filter((message) => message.content.trim()).slice(-18);
  const rolling = createBaseScores();
  let previousScores = normalizeScores(rolling);

  if (recentMessages.length === 0) {
    return {
      scores: normalizeScores(rolling),
      dominant: "happy",
      intensity: 0,
      sampleSize: 0,
      shiftKey: "happy",
      shiftDelta: 0,
      source: "local",
    };
  }

  recentMessages.forEach((message, index) => {
    if (index === recentMessages.length - 1) {
      previousScores = normalizeScores(rolling);
    }

    const text = message.content.toLowerCase().trim();
    const recencyWeight = 0.7 + ((index + 1) / recentMessages.length) * 0.9;
    const roleWeight = message.role === "assistant" ? 1.1 : 1;
    const punctuationBoost = 1 + Math.min((text.match(/[!?？！]/g) || []).length, 3) * 0.08;
    const messageWeight = recencyWeight * roleWeight * punctuationBoost;

    for (const emotion of EMOTIONS) {
      rolling[emotion.key] *= 0.92;
      rolling[emotion.key] += countHits(text, EMOTION_KEYWORDS[emotion.key] || []) * 1.35 * messageWeight;
    }
  });

  const scores = normalizeScores(rolling);
  const dominant = Object.entries(scores).sort((a, b) => b[1] - a[1])[0]?.[0] || "happy";
  const shift = EMOTIONS.map((emotion) => ({
    key: emotion.key,
    delta: (scores[emotion.key] || 0) - (previousScores[emotion.key] || 0),
  })).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0] || { key: dominant, delta: 0 };

  const even = 100 / EMOTIONS.length;
  const spread = Object.values(scores).reduce((sum, value) => sum + Math.abs(value - even), 0);

  return {
    scores,
    dominant,
    intensity: Math.max(0, Math.min(100, Math.round(spread * 1.1))),
    sampleSize: recentMessages.length,
    shiftKey: shift.key,
    shiftDelta: shift.delta,
    source: "local",
  };
}

function analyzeBackendEmotion(signal: EmotionSignal): EmotionAnalysis {
  const scores = normalizeScores(signal.scores || createBaseScores());
  const dominant = signal.primary || Object.entries(scores).sort((a, b) => b[1] - a[1])[0]?.[0] || "happy";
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

export function EmotionPanel() {
  const messages = useAppStore((state) => state.messages);
  const isStreaming = useAppStore((state) => state.isStreaming);
  const streamingText = useAppStore((state) => state.streamingText);
  const liveEmotion = useAppStore((state) => state.liveEmotion);

  const analysis = useMemo(() => {
    const virtualMessages = [...messages];
    if (isStreaming && streamingText.trim()) {
      virtualMessages.push({
        id: "live-streaming-message",
        role: "assistant",
        content: streamingText,
        timestamp: Date.now(),
      });
    }

    const localAnalysis = analyzeLocalEmotion(virtualMessages);
    const backendFresh = liveEmotion && Date.now() - liveEmotion.updatedAt < 5 * 60 * 1000;
    return backendFresh ? analyzeBackendEmotion(liveEmotion) : localAnalysis;
  }, [isStreaming, liveEmotion, messages, streamingText]);

  const dominantEmotion = EMOTIONS.find((emotion) => emotion.key === analysis.dominant) || EMOTIONS[0];
  const shiftEmotion = EMOTIONS.find((emotion) => emotion.key === analysis.shiftKey) || dominantEmotion;
  const ShiftIcon = analysis.shiftDelta >= 0 ? TrendingUp : TrendingDown;

  return (
    <div className="glass-panel relative z-10 flex w-[360px] shrink-0 flex-col overflow-hidden rounded-[30px]">
      <div className="p-4 pb-2">
        <div className="mb-2 text-[11px] uppercase tracking-[0.3em] text-[var(--text-faint)]">Emotion Analysis</div>
        <div className="flex items-center gap-2">
          <Brain className="h-5 w-5 text-[var(--accent)]" />
          <h2 className="text-lg font-semibold text-[var(--text)]">情绪联动</h2>
          <div className="ml-auto flex items-center gap-1 text-[10px] text-[var(--text-faint)]">
            <Radio className="h-3 w-3" />
            {analysis.source === "backend" ? "后端实时" : "本地估算"}
          </div>
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-auto px-4 pb-4">
        <div className="rounded-2xl bg-white/80 p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <div className="text-xs text-[var(--text-faint)]">当前主情绪</div>
              <div className="mt-1 text-lg font-semibold text-[var(--text)]">{dominantEmotion.label}</div>
            </div>
            <div className={`flex h-14 w-14 items-center justify-center rounded-full ${dominantEmotion.bgColor}`}>
              <dominantEmotion.icon className="h-7 w-7" style={{ color: dominantEmotion.color }} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-rose-50 px-3 py-2">
              <div className="flex items-center gap-2 text-[11px] text-rose-500">
                <Activity className="h-3.5 w-3.5" />
                情绪强度
              </div>
              <div className="mt-1 text-xl font-semibold text-[var(--text)]">{analysis.intensity}</div>
            </div>

            <div className="rounded-2xl bg-sky-50 px-3 py-2">
              <div className="flex items-center gap-2 text-[11px] text-sky-500">
                <ShiftIcon className="h-3.5 w-3.5" />
                最近变化
              </div>
              <div className="mt-1 text-sm font-semibold text-[var(--text)]">
                {shiftEmotion.label} {analysis.shiftDelta >= 0 ? "+" : ""}
                {analysis.shiftDelta}%
              </div>
            </div>
          </div>

          <div className="mt-3 text-[11px] text-[var(--text-faint)]">
            {analysis.source === "backend"
              ? "本轮回复已使用后端情绪判断参与生成。"
              : `基于最近 ${analysis.sampleSize} 条对话做本地估算。`}
          </div>
        </div>

        {analysis.guidance ? (
          <div className="rounded-2xl bg-white/80 p-4">
            <div className="mb-2 text-xs font-medium text-[var(--text)]">当前回复策略</div>
            <div className="text-sm leading-6 text-[var(--text-soft)]">{analysis.guidance}</div>
          </div>
        ) : null}

        <div className="space-y-3">
          {EMOTIONS.map((emotion) => {
            const percent = analysis.scores[emotion.key] || 0;
            return (
              <div key={emotion.key} className="space-y-1">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <div className={`flex h-6 w-6 items-center justify-center rounded-full ${emotion.bgColor}`}>
                      <emotion.icon className="h-3.5 w-3.5" style={{ color: emotion.color }} />
                    </div>
                    <span className="text-xs font-medium text-[var(--text)]">{emotion.label}</span>
                  </div>
                  <span className="text-xs font-mono text-[var(--text-faint)]">{percent}%</span>
                </div>

                <div className="h-2.5 w-full overflow-hidden rounded-full bg-gray-100">
                  <motion.div
                    className="h-full rounded-full"
                    style={{ backgroundColor: emotion.color }}
                    initial={{ width: 0 }}
                    animate={{ width: `${percent}%` }}
                    transition={{ duration: 0.45, ease: "easeOut" }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
