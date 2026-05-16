"use client";

import { useRef, useState } from "react";
import { Send, Square, Paperclip, Smile } from "lucide-react";
import { useAppStore } from "@/store";

interface ChatInputProps {
  onSend: (content: string) => void;
  onCancel: () => void;
  onUploadClick: () => void;
}

const EMOJI_CATEGORIES = [
  {
    label: "表情",
    list: [
      "😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂", "🙂", "🙃",
      "😉", "😊", "😇", "🥰", "😍", "🤩", "😘", "😗", "😚", "😋",
      "😛", "😜", "🤪", "😝", "🤑", "🤗", "🤭", "🫢", "🤫", "🤔",
      "🫡", "🤐", "🤨", "😐", "😑", "😶", "🫥", "😏", "😒", "🙄",
      "😬", "🤥", "😌", "😔", "😪", "🤤", "😴", "😷", "🤒", "🤕",
      "🤢", "🤮", "🤧", "🥵", "🥶", "🥴", "😵", "🤯", "🤠", "🥳",
      "🥸", "😎", "🤓", "🧐", "😕", "😟", "🙁", "😮", "😯", "😲",
      "😳", "🥺", "🥹", "😦", "😧", "😨", "😰", "😥", "😢", "😭",
      "😱", "😖", "😣", "😞", "😓", "😩", "😫", "🥱", "😤", "😡",
      "😠", "🤬", "😈", "👿", "💀", "☠️", "💩", "🤡", "👹", "👺",
      "👻", "👽", "🤖", "🎃", "😺", "😸", "😹", "😻", "😼", "😽",
    ],
  },
  {
    label: "手势",
    list: [
      "👍", "👎", "👌", "🤌", "🤏", "✌️", "🤞", "🫰", "🤟", "🤘",
      "🤙", "👈", "👉", "👆", "🖕", "👇", "☝️", "🫵", "💪", "🦾",
      "🤝", "👏", "🙌", "👐", "🤲", "🙏", "✍️", "💅", "🤳", "🦵",
      "🦶", "👂", "🦻", "👃", "🧠", "🫀", "🫁", "🦷", "👀", "👁️",
      "👅", "👄", "🫦", "🧏", "🦿", "🫄",
    ],
  },
  {
    label: "爱心",
    list: [
      "❤️", "🩷", "🧡", "💛", "💚", "💙", "🩵", "💜", "🤎", "🖤",
      "🩶", "🤍", "❤️‍🔥", "❤️‍🩹", "💔", "❣️", "💕", "💞", "💓", "💗",
      "💖", "💘", "💝", "💟", "💌", "💢", "💋", "💄", "💍", "💎",
    ],
  },
  {
    label: "自然",
    list: [
      "🔥", "⭐", "🌟", "✨", "💫", "🎉", "🎊", "🎈", "💯", "✅",
      "❌", "❓", "💤", "🫧", "🌸", "🌺", "🌹", "💐", "🎀", "🌻",
      "🌷", "🌼", "💮", "🏵️", "🍀", "🌈", "☀️", "🌙", "⚡", "☁️",
      "🌧️", "❄️", "💧", "🌊", "⛄", "🌪️", "🌍", "🌎", "🌏", "🪐",
      "🌌", "☄️", "🌠", "🌅", "🌄", "🎆", "🎇", "🧨", "🕯️", "💥",
    ],
  },
  {
    label: "动物",
    list: [
      "🐱", "🐶", "🐰", "🐻", "🐼", "🐨", "🐸", "🦊", "🐣", "🦋",
      "🐙", "🦄", "🐷", "🐮", "🐵", "🐔", "🐧", "🐦", "🐤", "🦉",
      "🐺", "🐗", "🐴", "🦝", "🐭", "🐹", "🐢", "🐍", "🦎", "🐳",
      "🐬", "🦭", "🐟", "🐠", "🐡", "🦈", "🐝", "🐞", "🦗", "🕷️",
      "🦂", "🐜", "🐌", "🐛", "🦟", "🐊", "🦖", "🐉", "🐲", "🦕",
    ],
  },
  {
    label: "吃喝",
    list: [
      "🍕", "🍔", "🍟", "🍩", "🍰", "🎂", "🍪", "🍫", "🍬", "🍭",
      "🍵", "☕", "🧋", "🥤", "🍺", "🍷", "🥂", "🍾", "🧊", "🍉",
      "🍎", "🍓", "🍑", "🍒", "🥑", "🌮", "🍜", "🍣", "🍿", "🥡",
      "🍇", "🍊", "🍋", "🍌", "🍍", "🥭", "🍐", "🍈", "🥝", "🫐",
      "🥐", "🍞", "🥖", "🧀", "🥚", "🍳", "🥞", "🧇", "🥩", "🍗",
      "🍖", "🌭", "🥪", "🧆", "🥗", "🥙", "🌯", "🥘", "🍲", "🍛",
      "🍝", "🥟", "🍱", "🥮", "🍡", "🍦", "🍧", "🍨", "🥧", "🧁",
    ],
  },
  {
    label: "日常",
    list: [
      "⌚", "📱", "💻", "⌨️", "🖥️", "🖨️", "🖱️", "🎮", "📷", "📹",
      "🎥", "📺", "📻", "🎵", "🎶", "🎧", "🎤", "🎹", "🎸", "🎺",
      "🎷", "🥁", "🎻", "📚", "📖", "✏️", "📝", "💼", "🎒", "👟",
      "👠", "👗", "👔", "🕶️", "🧢", "🎩", "🧣", "🧤", "🧥", "👚",
      "🛏️", "🛋️", "🚿", "🛁", "🧴", "🔑", "🗝️", "💰", "💳", "🧧",
      "🎁", "🎀", "🔮", "🪞", "🪥", "🧻", "🧸", "🖼️", "🪴", "⏰",
      "💡", "🔦", "🕰️", "📅", "📌", "✂️", "🧲", "🔨", "🔧", "🧰",
    ],
  },
  {
    label: "出行",
    list: [
      "🚗", "🚕", "🚙", "🚌", "🚎", "🏎️", "🚓", "🚑", "🚒", "🛻",
      "🚚", "🚜", "🏍️", "🛵", "🚲", "🛴", "🛹", "🚂", "🚆", "🚇",
      "✈️", "🛫", "🛬", "🚀", "🛸", "🚁", "⛵", "🛳️", "🚤", "⚓",
      "🏠", "🏡", "🏢", "🏪", "🏫", "🏥", "🏦", "🏨", "🏩", "🏰",
      "⛪", "🕌", "🛕", "🕍", "⛩️", "🗼", "🗽", "🎠", "🎡", "🎢",
      "🏖️", "🏝️", "🏔️", "⛰️", "🌋", "🏕️", "🏟️", "🎪", "🎭", "🎨",
    ],
  },
];

export function ChatInput({ onSend, onCancel, onUploadClick }: ChatInputProps) {
  const isStreaming = useAppStore((s) => s.isStreaming);
  const bridgeConnected = useAppStore((s) => s.bridge.connected);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiTab, setEmojiTab] = useState(0);

  const insertEmoji = (emoji: string) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const before = ta.value.slice(0, start);
    const after = ta.value.slice(end);
    ta.value = before + emoji + after;
    ta.selectionStart = ta.selectionEnd = start + emoji.length;
    ta.focus();
    setEmojiOpen(false);
  };

  const doSend = () => {
    const value = textareaRef.current?.value.trim();
    if (value && !isStreaming) {
      onSend(value);
      if (textareaRef.current) {
        textareaRef.current.value = "";
        textareaRef.current.focus();
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      doSend();
    }
  };

  return (
    <div className="border-t border-[var(--line)] px-6 py-4">
      <div className="mb-2 flex items-center gap-3 text-xs text-[var(--text-faint)]">
        <span>
          {bridgeConnected ? "已接入 Claude Code" : "请先连接 Claude Code"}
        </span>
      </div>
      <div className="flex gap-3">
        <textarea
          ref={textareaRef}
          rows={3}
          className="min-h-[72px] flex-1 rounded-[24px] border border-[var(--line)] bg-white px-4 py-3 text-sm outline-none resize-none focus:ring-2 focus:ring-pink-200"
          placeholder="输入消息... (Enter 发送, Shift+Enter 换行)"
          onKeyDown={handleKeyDown}
          disabled={isStreaming}
        />
        <div className="flex flex-col gap-2">
          {isStreaming ? (
            <button
              onClick={onCancel}
              className="flex w-[120px] flex-1 items-center justify-center gap-2 rounded-[24px] bg-rose-500 text-white hover:bg-rose-600"
            >
              <Square className="h-4 w-4" />
              停止
            </button>
          ) : (
            <button
              onClick={doSend}
              disabled={!bridgeConnected}
              className="flex w-[120px] flex-1 items-center justify-center gap-2 rounded-[24px] bg-[linear-gradient(180deg,#ff91b3,#ff5d95)] text-white disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              发送
            </button>
          )}
          <div className="flex gap-2">
            <button
              onClick={onUploadClick}
              className="flex flex-1 items-center justify-center gap-1 rounded-[24px] bg-white/70 px-2 py-2 text-xs text-[var(--text-soft)] hover:bg-white"
            >
              <Paperclip className="h-3.5 w-3.5" />
              记忆
            </button>
            <div className="relative">
              <button
                onClick={() => setEmojiOpen(!emojiOpen)}
                className="flex flex-1 items-center justify-center rounded-[24px] bg-white/70 px-2 py-2 text-xs text-[var(--text-soft)] hover:bg-white"
              >
                <Smile className="h-3.5 w-3.5" />
              </button>
              {emojiOpen ? (
                <div className="absolute bottom-full right-0 mb-2 rounded-2xl bg-white p-3 shadow-lg border border-[var(--line)] w-[320px]">
                  <div className="flex gap-1 mb-2 pb-2 border-b border-gray-100 overflow-x-auto">
                    {EMOJI_CATEGORIES.map((cat, idx) => (
                      <button
                        key={cat.label}
                        onClick={() => setEmojiTab(idx)}
                        className={`shrink-0 px-2.5 py-1 rounded-full text-xs whitespace-nowrap transition-colors ${
                          idx === emojiTab
                            ? "bg-pink-100 text-pink-700 font-medium"
                            : "text-[var(--text-faint)] hover:bg-gray-50"
                        }`}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-10 gap-1 max-h-[200px] overflow-y-auto">
                    {EMOJI_CATEGORIES[emojiTab]?.list.map((emoji) => (
                      <button
                        key={emoji}
                        onClick={() => insertEmoji(emoji)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-lg hover:bg-gray-100 transition-colors"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
