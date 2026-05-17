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
  Activity,
  TrendingUp,
  TrendingDown,
  Radio,
  User,
  Bot,
  Brain,
  Wifi,
  WifiOff,
  Moon,
  Coffee,
  Zap,
  Cloud,
  CloudRain,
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
  const count = EMOTIONS.length;
  const even = 100 / count;
  const result: Record<string, number> = {};
  EMOTIONS.forEach((e, i) => {
    result[e.key] = i === 0 ? Math.round((100 - even * (count - 1)) * 100) / 100 : Math.round(even * 100) / 100;
  });
  return result;
}

function countHits(text: string, keywords: string[]): number {
  return keywords.reduce((total, keyword) => total + (text.includes(keyword) ? 1 : 0), 0);
}

function normalizeScores(scores: Record<string, number>): Record<string, number> {
  const entries = EMOTIONS.map((e) => ({
    key: e.key,
    value: Math.max(0, scores[e.key] || 0),
  }));
  const total = entries.reduce((sum, item) => sum + item.value, 0) || 1;

  let allocated = 0;
  const rounded: { key: string; value: number }[] = [];
  for (const item of entries) {
    const v = Math.round((item.value / total) * 10000) / 100;
    rounded.push({ key: item.key, value: v });
    allocated += v;
  }
  const drift = Math.round((100 - allocated) * 100) / 100;
  if (drift !== 0) {
    const largest = rounded.reduce((a, b) => (b.value > a.value ? b : a));
    largest.value = Math.round((largest.value + drift) * 100) / 100;
  }

  const normalized: Record<string, number> = {};
  for (const item of rounded) {
    normalized[item.key] = item.value;
  }
  return normalized;
}

function analyzeLocalEmotion(messages: ChatMessage[]): EmotionAnalysis {
  const recentMessages = messages.filter((message) => message.content.trim()).slice(-12);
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
      rolling[emotion.key] *= 0.95;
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
  const scores = ensureAllKeys(signal.scores || {}, 0);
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

function ensureAllKeys(scores: Record<string, number>, fallback: number): Record<string, number> {
  const result: Record<string, number> = {};
  for (const e of EMOTIONS) {
    result[e.key] = scores[e.key] ?? fallback;
  }
  return result;
}

function EmotionCard({
  analysis,
  icon: Icon,
  title,
  label,
}: {
  analysis: EmotionAnalysis;
  icon: typeof User | typeof Bot;
  title: string;
  label: string;
}) {
  const dominantEmotion = EMOTIONS.find((emotion) => emotion.key === analysis.dominant) || EMOTIONS[0];
  const shiftEmotion = EMOTIONS.find((emotion) => emotion.key === analysis.shiftKey) || dominantEmotion;
  const ShiftIcon = analysis.shiftDelta >= 0 ? TrendingUp : TrendingDown;

  return (
    <div className="rounded-2xl bg-white/80 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Icon className="h-4 w-4" style={{ color: dominantEmotion.color }} />
          <span className="text-xs font-medium text-[var(--text-faint)]">{label}</span>
        </div>
        <div className={`flex h-10 w-10 items-center justify-center rounded-full ${dominantEmotion.bgColor}`}>
          <dominantEmotion.icon className="h-5 w-5" style={{ color: dominantEmotion.color }} />
        </div>
      </div>

      <div className="mb-2 text-base font-semibold text-[var(--text)]">{dominantEmotion.label}</div>

      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-rose-50 px-2.5 py-1.5">
          <div className="flex items-center gap-1.5 text-[10px] text-rose-500">
            <Activity className="h-3 w-3" />
            强度
          </div>
          <div className="text-base font-semibold text-[var(--text)]">{analysis.intensity}</div>
        </div>

        <div className="rounded-xl bg-sky-50 px-2.5 py-1.5">
          <div className="flex items-center gap-1.5 text-[10px] text-sky-500">
            <ShiftIcon className="h-3 w-3" />
            趋势
          </div>
          <div className="text-sm font-semibold text-[var(--text)]">
            {shiftEmotion.label} {analysis.shiftDelta >= 0 ? "+" : ""}{analysis.shiftDelta}%
          </div>
        </div>
      </div>

      {/* 微分布条 */}
      <div className="mt-3 space-y-1.5">
        {EMOTIONS.map((emotion) => {
          const percent = analysis.scores[emotion.key] || 0;
          return (
            <div key={emotion.key} className="space-y-0.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1">
                  <emotion.icon className="h-3 w-3" style={{ color: emotion.color }} />
                  <span className="text-[10px] font-medium text-[var(--text)]">{emotion.label}</span>
                </div>
                <span className="text-[10px] font-mono text-[var(--text-faint)]">{percent.toFixed(1)}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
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

      {analysis.guidance ? (
        <div className="mt-2 rounded-xl bg-amber-50 px-2.5 py-1.5">
          <div className="text-[10px] leading-relaxed text-amber-700">{analysis.guidance}</div>
        </div>
      ) : null}
    </div>
  );
}

const PRESENCE_ICONS: Record<string, { icon: typeof Wifi; color: string; bgColor: string }> = {
  online:    { icon: Wifi,     color: "#10b981", bgColor: "bg-emerald-50" },
  busy:      { icon: Zap,      color: "#f59e0b", bgColor: "bg-amber-50" },
  sleeping:  { icon: Moon,     color: "#6366f1", bgColor: "bg-indigo-50" },
  low_mood:  { icon: CloudRain,color: "#64748b", bgColor: "bg-slate-100" },
  away:      { icon: Cloud,    color: "#94a3b8", bgColor: "bg-gray-100" },
  offline:   { icon: WifiOff,  color: "#9ca3af", bgColor: "bg-gray-100" },
};

export function EmotionPanel() {
  const messages = useAppStore((state) => state.messages);
  const isStreaming = useAppStore((state) => state.isStreaming);
  const streamingText = useAppStore((state) => state.streamingText);
  const liveEmotion = useAppStore((state) => state.liveEmotion);
  const aiEmotion = useAppStore((state) => state.aiEmotion);
  const aiDynamicMood = useAppStore((state) => state.aiDynamicMood);
  const aiPresence = useAppStore((state) => state.aiPresence);

  function PresenceCard() {
    const presence = aiPresence;
    if (!presence) {
      return (
        <div className="rounded-2xl bg-white/40 p-4 text-center">
          <Wifi className="mx-auto mb-1 h-5 w-5 text-[var(--text-faint)]" />
          <div className="text-xs text-[var(--text-faint)]">状态待定</div>
        </div>
      );
    }

    const info = PRESENCE_ICONS[presence.state] || PRESENCE_ICONS.offline;
    const Icon = info.icon;

    return (
      <div className="rounded-2xl bg-white/80 p-4">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Icon className="h-4 w-4" style={{ color: info.color }} />
            <span className="text-xs font-medium text-[var(--text-faint)]">当前状态</span>
          </div>
          <div className={`flex h-8 w-8 items-center justify-center rounded-full ${info.bgColor}`}>
            <Icon className="h-4 w-4" style={{ color: info.color }} />
          </div>
        </div>
        <div className="text-base font-semibold text-[var(--text)]">{presence.label}</div>
        <div className="text-xs text-[var(--text-faint)]">{presence.description}</div>
      </div>
    );
  }

  const dynamicMoodAnalysis = useMemo(() => {
    if (aiDynamicMood) {
      return analyzeBackendEmotion(aiDynamicMood);
    }
    return null;
  }, [aiDynamicMood]);

  const userAnalysis = useMemo(() => {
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
    const backendFresh = !!liveEmotion;
    return backendFresh ? analyzeBackendEmotion(liveEmotion) : localAnalysis;
  }, [isStreaming, liveEmotion, messages, streamingText]);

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
          <div className="flex items-center gap-1 text-[10px] text-[var(--text-faint)]">
            <Radio className="h-3 w-3" />
            {userAnalysis.source === "backend" ? "实时" : "本地估算"}
          </div>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-auto px-4 pb-4">
        {/* 用户情绪 */}
        <EmotionCard
          analysis={userAnalysis}
          icon={User}
          title="用户情绪"
          label="对方情绪"
        />

        {/* AI 当前状态 */}
        <PresenceCard />

        {/* AI 动态心情 */}
        {dynamicMoodAnalysis ? (
          <EmotionCard
            analysis={dynamicMoodAnalysis}
            icon={Brain}
            title="AI 当前心情"
            label="动态心情"
          />
        ) : (
          <div className="rounded-2xl bg-white/40 p-4 text-center">
            <Brain className="mx-auto mb-1 h-5 w-5 text-[var(--text-faint)]" />
            <div className="text-xs text-[var(--text-faint)]">心情待定</div>
          </div>
        )}

        {/* AI 自身情绪 */}
        {aiAnalysis ? (
          <EmotionCard
            analysis={aiAnalysis}
            icon={Bot}
            title="AI 情绪"
            label="AI 自身情绪"
          />
        ) : (
          <div className="rounded-2xl bg-white/40 p-4 text-center">
            <Bot className="mx-auto mb-1 h-5 w-5 text-[var(--text-faint)]" />
            <div className="text-xs text-[var(--text-faint)]">等待 AI 回复后显示其情绪状态</div>
          </div>
        )}
      </div>
    </div>
  );
}