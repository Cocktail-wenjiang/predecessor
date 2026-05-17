import { redisGet, redisSetEx } from "./redis";

export type PresenceState =
  | "online"
  | "busy"
  | "sleeping"
  | "low_mood"
  | "away"
  | "offline";

export interface PresenceInfo {
  state: PresenceState;
  label: string;
  description: string;
  updatedAt: number;
}

const PRESENCE_REDIS_KEY = "presence:state";
const PRESENCE_TTL = 3600; // 1 hour

const STATE_LABELS: Record<PresenceState, { label: string; description: string }> = {
  online:     { label: "在线", description: "看到了，准备聊天" },
  busy:       { label: "忙碌", description: "在忙，可能回得慢" },
  sleeping:   { label: "睡觉", description: "已休息，看到会回" },
  low_mood:   { label: "情绪低落", description: "今天心情不太好" },
  away:       { label: "离开", description: "暂时不在" },
  offline:    { label: "离线", description: "不在线" },
};

function getHour(): number {
  return new Date().getHours();
}

function decideState(
  moodPrimary: string,
  moodIntensity: number,
  tension: number,
  lastMsgMinutesAgo: number,
): PresenceState {
  const hour = getHour();

  // 深夜自动低在线
  if (hour >= 1 && hour < 6) {
    return Math.random() < 0.7 ? "sleeping" : "offline";
  }
  if (hour >= 6 && hour < 8) {
    return Math.random() < 0.5 ? "sleeping" : "online";
  }

  // 情绪强烈低落 → 直接 low_mood
  if ((moodPrimary === "sad" || moodPrimary === "angry") && moodIntensity >= 60) {
    return "low_mood";
  }
  if (moodPrimary === "disgust" && moodIntensity >= 40) {
    return Math.random() < 0.6 ? "away" : "low_mood";
  }

  // 很久没理 → away
  if (lastMsgMinutesAgo >= 120) {
    return Math.random() < 0.4 ? "away" : "online";
  }
  if (lastMsgMinutesAgo >= 60) {
    return Math.random() < 0.5 ? "busy" : "online";
  }

  // 关系紧张 → 随机 busy/away
  if (tension >= 50 && Math.random() < 0.3) {
    return Math.random() < 0.5 ? "busy" : "away";
  }

  // fear → 可能 busy（在小心翼翼）
  if (moodPrimary === "fear" && Math.random() < 0.4) {
    return "busy";
  }

  // 一般在线
  return "online";
}

async function loadState(): Promise<PresenceInfo> {
  try {
    const raw = await redisGet(PRESENCE_REDIS_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch { /* ignore */ }
  return {
    state: "online",
    ...STATE_LABELS.online,
    updatedAt: Date.now(),
  };
}

async function saveState(info: PresenceInfo): Promise<void> {
  try {
    await redisSetEx(PRESENCE_REDIS_KEY, PRESENCE_TTL, JSON.stringify(info));
  } catch { /* ignore */ }
}

export async function getPresenceState(): Promise<PresenceInfo> {
  return loadState();
}

export async function updatePresenceState(args: {
  moodPrimary?: string;
  moodIntensity?: number;
  relationshipTension?: number;
  lastMsgMinutesAgo?: number;
  forceState?: PresenceState;
}): Promise<PresenceInfo> {
  const rawState = args.forceState
    ? args.forceState
    : decideState(
        args.moodPrimary || "neutral",
        args.moodIntensity || 0,
        args.relationshipTension || 0,
        args.lastMsgMinutesAgo || 0,
      );
  const info: PresenceInfo = {
    state: rawState,
    ...STATE_LABELS[rawState],
    updatedAt: Date.now(),
  };

  await saveState(info);
  return info;
}
