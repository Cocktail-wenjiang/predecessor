// Mapping from WeChat bracket-emoji (text format) to Unicode emoji.
// Used by the chat renderer so that bracket-emoji in message text displays
// as actual emoji instead of raw "[捂脸]" text.
// Actions (non-emotional bracket-emoji) should NOT be mapped — they are
// left as plain text so the reader understands it as a narrative action.

export const WECHAT_EMOJI_MAP: Record<string, string> = {
  // Emotions
  "[微笑]": "🙂",
  "[撇嘴]": "😒",
  "[色]": "😍",
  "[发呆]": "😶",
  "[得意]": "😏",
  "[流泪]": "😢",
  "[害羞]": "😊",
  "[闭嘴]": "🤐",
  "[睡]": "😴",
  "[大哭]": "😭",
  "[尴尬]": "😅",
  "[发怒]": "😠",
  "[调皮]": "😜",
  "[呲牙]": "😁",
  "[惊讶]": "😲",
  "[难过]": "🙁",
  "[开心]": "😄",
  "[酷]": "😎",
  "[冷汗]": "😰",
  "[抓狂]": "😫",
  "[吐]": "🤮",
  "[偷笑]": "🤭",
  "[可爱]": "🥰",
  "[白眼]": "🙄",
  "[傲慢]": "😤",
  "[饥饿]": "🤤",
  "[困]": "😪",
  "[惊恐]": "😱",
  "[流汗]": "😓",
  "[憨笑]": "😆",
  "[奋斗]": "💪",
  "[咒骂]": "🤬",
  "[疑问]": "❓",
  "[嘘]": "🤫",
  "[晕]": "😵",
  "[折磨]": "😣",
  "[衰]": "😞",
  "[骷髅]": "💀",
  "[再见]": "👋",
  "[擦汗]": "😅",
  "[抠鼻]": "🤏",
  "[鼓掌]": "👏",
  "[坏笑]": "😈",
  "[左哼哼]": "😤",
  "[右哼哼]": "😤",
  "[哈欠]": "🥱",
  "[鄙视]": "🙄",
  "[委屈]": "🥺",
  "[快哭了]": "🥹",
  "[阴险]": "😏",
  "[吓]": "😨",
  "[可怜]": "🥺",
  "[菜刀]": "🔪",
  "[西瓜]": "🍉",
  "[啤酒]": "🍺",
  "[篮球]": "🏀",
  "[乒乓]": "🏓",
  "[咖啡]": "☕",
  "[饭]": "🍚",
  "[猪头]": "🐷",
  "[玫瑰]": "🌹",
  "[凋谢]": "🥀",
  "[示爱]": "💌",
  "[爱心]": "❤️",
  "[心碎]": "💔",
  "[蛋糕]": "🎂",
  "[闪电]": "⚡",
  "[炸弹]": "💣",
  "[刀]": "🔪",
  "[足球]": "⚽",
  "[瓢虫]": "🐞",
  "[便便]": "💩",
  "[月亮]": "🌙",
  "[太阳]": "☀️",
  "[礼物]": "🎁",
  "[拥抱]": "🤗",
};

export const WECHAT_EMOJI_KEYS = Object.keys(WECHAT_EMOJI_MAP);

// Check whether a bracket-emoji string is a known emotional emoji that should
// be rendered as Unicode, as opposed to an action/phrase like [笑了笑].
export function isWechatEmoji(text: string): boolean {
  return WECHAT_EMOJI_KEYS.includes(text);
}

// Escape HTML in text to prevent XSS when rendering user/AI messages.
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Convert known bracket-emoji tokens to Unicode emoji and escape the rest.
 * Non-emotional bracket-emoji (actions) are left as plain text.
 *
 * Example:
 *   "哈哈 [捂脸] [笑了笑]"  →  "哈哈 😂 笑了笑"
 */
export function renderBracketEmoji(text: string): string {
  return escapeHtml(text).replace(/\[([^\]]+)\]/g, (_, inner) => {
    const key = `[${inner}]`;
    return isWechatEmoji(key) ? WECHAT_EMOJI_MAP[key] : key;
  });
}
