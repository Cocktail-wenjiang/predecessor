// 深度语音画像分析测试脚本
// 从记忆文件中提取消息，分析人物语气、口头禅、性格特点

const fs = require("fs");
const path = require("path");

// 加载记忆数据
const memPath = path.resolve(
  __dirname,
  "..",
  "workspace-data",
  "memories",
  "cmp0phl5100004fx615gfi7m0.json",
);
const store = JSON.parse(fs.readFileSync(memPath, "utf8"));
const doc = store.memories.find(
  (m) => m.type === "imported_document" && m.content.includes("70537"),
);
const content = doc.content;

// 提取消息
const msgLines = content
  .split("\n")
  .filter((l) => /^\[\d+\]\s+\S+:\s+/.test(l));
const messages = msgLines
  .map((l) => {
    const match = l.match(/^\[\d+\]\s+(\S+):\s+(.*)$/);
    return { sender: match ? match[1] : "未知", content: match ? match[2] : "" };
  })
  .filter(
    (m) =>
      m.content &&
      !m.content.includes("../images/") &&
      !m.content.includes("../file/"),
  );

console.log("消息总数:", messages.length);

// ====== 语音画像分析 ======

// 1. 消息长度
const lengths = messages.map((m) => m.content.length).sort((a, b) => a - b);
const avg = Math.round(lengths.reduce((s, l) => s + l, 0) / lengths.length);
const p50 = lengths[Math.floor(lengths.length * 0.5)];
console.log(
  "\n消息长度: 中位" +
    p50 +
    "字, 均值" +
    avg +
    "字, P25=" +
    lengths[Math.floor(lengths.length * 0.25)] +
    "字, P75=" +
    lengths[Math.floor(lengths.length * 0.75)] +
    "字, P90=" +
    lengths[Math.floor(lengths.length * 0.9)] +
    "字",
);

// 2. 句尾语气词
const endings = {};
messages.forEach((m) => {
  const e = m.content.slice(-1);
  if (/^[啊吧呢吗哦呀嘛啦诶嘿唉哈嗯噢哟哒咩咧咯咳咳嘻呵哇啧哎哟]$/.test(e)) {
    endings[e] = (endings[e] || 0) + 1;
  }
});
console.log("\n句尾语气词:");
Object.entries(endings)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 10)
  .forEach(([c, n]) =>
    console.log("  " + c + ": " + Math.round((n / messages.length) * 100) + "%"),
  );

// 3. 口头禅提取
const phraseFreq = {};
const phraseCtx = {};
messages.forEach((m) => {
  const text = m.content;
  for (let len = 2; len <= 5; len++) {
    for (let i = 0; i <= text.length - len; i++) {
      const p = text.slice(i, i + len);
      if (!/^[一-鿿]+$/.test(p)) continue;
      if (
        /^(我们|你们|他们|这个|那个|因为|所以|然后|就是|如果|可以|什么|怎么|一个|现在|没有|不是|还是)$/.test(
          p,
        )
      )
        continue;
      phraseFreq[p] = (phraseFreq[p] || 0) + 1;
      if (!phraseCtx[p]) phraseCtx[p] = new Set();
      if (phraseCtx[p].size < 15) phraseCtx[p].add(text.slice(0, 30));
    }
  }
});

const scored = Object.entries(phraseFreq)
  .filter(([, c]) => c >= 20 && c >= messages.length * 0.0003)
  .map(([p, c]) => ({
    phrase: p,
    count: c,
    ctxDiv: (phraseCtx[p] || new Set()).size,
    score: c * (phraseCtx[p] || new Set()).size,
  }))
  .sort((a, b) => b.score - a.score)
  .slice(0, 20);

console.log("\n口头禅/习惯用语（综合评分=频率×上下文多样性）:");
scored.forEach((s) =>
  console.log("  " + s.phrase + ": " + s.count + "x (多样性:" + s.ctxDiv + ")"),
);

// 4. 表情使用
const emojiCount = messages.filter((m) => /\[[一-鿿\w·]{1,8}\]/.test(m.content))
  .length;
console.log(
  "\n表情/emoji使用率: " +
    Math.round((emojiCount / messages.length) * 100) +
    "%",
);

// 5. 问号/感叹号/省略号
console.log(
  "含?或？: " +
    Math.round(
      (messages.filter((m) => /[?？]/.test(m.content)).length /
        messages.length) *
        100,
    ) +
    "%",
);
console.log(
  "含!或！: " +
    Math.round(
      (messages.filter((m) => /[!！]/.test(m.content)).length /
        messages.length) *
        100,
    ) +
    "%",
);
console.log(
  "含省略号: " +
    Math.round(
      (messages.filter((m) => /\.{2,}|…/.test(m.content)).length /
        messages.length) *
        100,
    ) +
    "%",
);

// 6. 常见句首
const starters = {};
messages.forEach((m) => {
  const s = m.content.slice(0, 3);
  if (/^[一-鿿]+$/.test(s)) starters[s] = (starters[s] || 0) + 1;
});
console.log("\n常见句首:");
Object.entries(starters)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 10)
  .forEach(([s, n]) => console.log("  " + s + ": " + n + "x"));

// 7. 语气特征
const total = messages.length;
let cuteCount = 0,
  directCount = 0,
  gentleCount = 0;
messages.forEach((m) => {
  const t = m.content;
  if (/[～~]/.test(t) || /嘛$/.test(t) || /啦$/.test(t) || /呀$/.test(t))
    cuteCount++;
  if (/[!！]$/.test(t) || /嘛的|操|滚/.test(t)) directCount++;
  if (/没事|没关系|好啦|乖|抱抱|辛苦|谢谢/.test(t)) gentleCount++;
});
console.log("\n语气特征:");
console.log(
  "  撒娇/可爱: " + Math.round((cuteCount / total) * 100) + "%",
);
console.log(
  "  直接/强势: " + Math.round((directCount / total) * 100) + "%",
);
console.log(
  "  温柔/体贴: " + Math.round((gentleCount / total) * 100) + "%",
);

console.log("\n===== 总结 =====");
console.log(
  "基于 " +
    messages.length +
    " 条消息的分析，该人物的语言风格特征是：" +
    "消息简短(" +
    p50 +
    "字中位值)、" +
    "表情使用" +
    Math.round((emojiCount / messages.length) * 100) +
    "%、" +
    "句尾多以" +
    Object.entries(endings)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([c]) => c)
      .join("、") +
    "收束",
);
