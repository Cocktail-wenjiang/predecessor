import { upsertMemoryByKey } from "./memory-store";

export interface RelationshipState {
  stage: "distant" | "warming" | "close" | "tense" | "volatile";
  closeness: number;
  tension: number;
  stability: number;
  pursuitBalance: number;
  signals: string[];
  guidance: string;
  updatedAt: string;
}

export function deriveRelationshipState(args: {
  userId: string;
  personaId?: string | null;
  personaName?: string | null;
  messages: Array<{ role: string; content: string }>;
  personaLoveStyle?: Record<string, string | number> | null;
}): RelationshipState {
  const recent = args.messages.slice(-20);
  let closeness = 25;
  let tension = 10;
  let pursuitBalance = 0;
  const signals: string[] = [];

  for (const message of recent) {
    const text = message.content.toLowerCase();
    const isUser = message.role === "user";
    const weight = isUser ? 1 : 0.8;

    closeness += countMatches(text, ["想你", "爱你", "抱抱", "晚安", "早安", "宝宝", "宝贝", "亲", "miss", "love"]) * 6 * weight;
    closeness += countMatches(text, ["谢谢", "辛苦", "陪我", "记得", "在吗"]) * 2 * weight;
    tension += countMatches(text, ["烦", "别烦", "讨厌", "生气", "滚", "不想", "算了", "无语", "气死", "hate"]) * 7 * weight;
    tension += countMatches(text, ["为什么不回", "不理我", "又这样", "怎么又", "你每次都"]) * 5 * weight;

    if (isUser) {
      pursuitBalance += countMatches(text, ["在吗", "回我", "你人呢", "快回", "想你"]) * 2;
    } else {
      pursuitBalance -= countMatches(text, ["在吗", "回我", "你人呢", "快回", "想你"]) * 1.5;
    }
  }

  const intimacy = Number(args.personaLoveStyle?.intimacy || 0);
  const reassurance = Number(args.personaLoveStyle?.reassurance || 0);
  closeness += intimacy * 18 + reassurance * 10;

  closeness = clamp(Math.round(closeness), 0, 100);
  tension = clamp(Math.round(tension), 0, 100);
  const stability = clamp(100 - Math.abs(closeness - 55) - tension / 2, 0, 100);
  pursuitBalance = clamp(Math.round(pursuitBalance * 6), -100, 100);

  const stage = resolveStage(closeness, tension);
  pushSignal(signals, closeness >= 65, "互动里有明显亲近和依赖信号");
  pushSignal(signals, tension >= 45, "最近对话里有明显拉扯或不满");
  pushSignal(signals, Math.abs(pursuitBalance) >= 30, pursuitBalance > 0 ? "用户更主动追近" : "对方更主动维系");
  pushSignal(signals, stability >= 65, "整体节奏比较稳");

  return {
    stage,
    closeness,
    tension,
    stability,
    pursuitBalance,
    signals,
    guidance: buildGuidance(stage, closeness, tension),
    updatedAt: new Date().toISOString(),
  };
}

export function persistRelationshipState(args: {
  userId: string;
  personaId?: string | null;
  personaName?: string | null;
  state: RelationshipState;
}): void {
  const key = `relationship:${args.personaId || "default"}`;
  const name = args.personaName || "当前关系";

  upsertMemoryByKey(args.userId, key, {
    type: "relationship_state",
    summary: `${name} 关系状态: ${args.state.stage}`,
    content: JSON.stringify(args.state, null, 2),
    importance: 7,
    emotionalTag: args.state.tension >= 45 ? "tense" : args.state.closeness >= 60 ? "warm" : "neutral",
    metadata: {
      personaId: args.personaId || null,
      personaName: args.personaName || null,
      source: "relationship-state",
    },
  });
}

function resolveStage(closeness: number, tension: number): RelationshipState["stage"] {
  if (tension >= 65) return "volatile";
  if (tension >= 40) return "tense";
  if (closeness >= 70) return "close";
  if (closeness >= 45) return "warming";
  return "distant";
}

function buildGuidance(stage: RelationshipState["stage"], closeness: number, tension: number): string {
  if (stage === "volatile") {
    return "这轮关系张力很高，先降火，少辩解，多接情绪。";
  }
  if (stage === "tense") {
    return "关系有点拧着，回复别太甜，也别太冷，先稳住。";
  }
  if (stage === "close") {
    return "可以更自然地亲近一点，但别油腻，保持像熟人私聊。";
  }
  if (stage === "warming") {
    return "关系在变热，适合温柔接近，但不要越界式亲密。";
  }
  if (closeness < 30 && tension < 20) {
    return "更像普通关系，保持自然礼貌和轻度关心即可。";
  }
  return "按当前关系边界回复，不要突然切到过度亲密或过度疏离。";
}

function countMatches(text: string, phrases: string[]): number {
  return phrases.reduce((count, phrase) => count + (text.includes(phrase) ? 1 : 0), 0);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function pushSignal(target: string[], condition: boolean, line: string): void {
  if (condition) {
    target.push(line);
  }
}
