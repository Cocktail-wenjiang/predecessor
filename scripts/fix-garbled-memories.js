// 修复记忆区中的中文乱码 —— 将 Latin-1 误读的 UTF-8 字节还原为正确中文
// 运行: node scripts/fix-garbled-memories.js

const fs = require("fs");
const path = require("path");

function recoverGarbledName(name) {
  if (/[一-鿿]/.test(name)) return name;

  // 逐段修复，保留已正确的部分
  const GARBLED_RE = /[\x80-\xFF]{2,}/g;
  const segments = name.match(GARBLED_RE);
  if (!segments) return name;

  const uniqueSegments = [...new Set(segments)];
  let result = name;

  for (const segment of uniqueSegments) {
    try {
      const buffer = Buffer.from(segment, "latin1");
      const recovered = buffer.toString("utf8");
      if (/[一-鿿]/.test(recovered)) {
        result = result.split(segment).join(recovered);
      }
    } catch {}
  }

  return result;
}

function recoverText(text) {
  if (!text) return text;

  // 逐段修复: 找到所有Latin-1高字节连续片段，逐一转换，保留已正确的UTF-8部分
  // 匹配 2+ 个连续高字节字符 (U+0080-U+00FF)，这些是 Latin-1 误读的 UTF-8 字节
  const GARBLED_RE = /[\x80-\xFF]{2,}/g;
  const segments = text.match(GARBLED_RE);
  if (!segments) return text;

  // 去重后逐个尝试修复
  const uniqueSegments = [...new Set(segments)];
  let result = text;

  for (const segment of uniqueSegments) {
    try {
      const buffer = Buffer.from(segment, "latin1");
      const recovered = buffer.toString("utf8");
      // 只要恢复后包含中文字符，就认为是有效修复
      if (/[一-鿿]/.test(recovered)) {
        // 用全局替换把这个片段全部替换掉
        result = result.split(segment).join(recovered);
      }
    } catch {}
  }

  return result;
}

// ====== 主修复流程 ======
const memoriesDir = path.resolve(__dirname, "..", "workspace-data", "memories");
const files = fs.readdirSync(memoriesDir).filter((f) => f.endsWith(".json") && !f.endsWith(".tmp"));

let totalFixed = 0;
let totalMemories = 0;

for (const file of files) {
  const filePath = path.join(memoriesDir, file);
  console.log(`\n处理: ${file}`);

  const store = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const memories = store.memories || [];
  totalMemories += memories.length;

  let fileFixed = 0;

  for (const mem of memories) {
    let changed = false;

    // 修复 summary
    if (mem.summary) {
      const recovered = recoverText(mem.summary);
      if (recovered !== mem.summary) {
        console.log(`  summary: "${mem.summary.slice(0, 80)}" → "${recovered.slice(0, 80)}"`);
        mem.summary = recovered;
        changed = true;
      }
    }

    // 修复 content（逐段修复乱码，保留已正确的UTF-8部分）
    if (mem.content) {
      const recovered = recoverText(mem.content);
      if (recovered !== mem.content) {
        const oldPreview = mem.content.slice(0, 80).replace(/\n/g, '\\n');
        const newPreview = recovered.slice(0, 80).replace(/\n/g, '\\n');
        console.log(`  content: "${oldPreview}..." → "${newPreview}..."`);
        mem.content = recovered;
        changed = true;
      }
    }

    // 修复 metadata 中所有字符串字段
    if (mem.metadata) {
      for (const [key, value] of Object.entries(mem.metadata)) {
        if (typeof value === "string") {
          const recovered = recoverText(value);
          if (recovered !== value) {
            console.log(`  metadata.${key}: "${value.slice(0, 60)}" → "${recovered.slice(0, 60)}"`);
            mem.metadata[key] = recovered;
            changed = true;
          }
        }
      }
    }

    if (changed) fileFixed++;
  }

  if (fileFixed > 0) {
    const tempPath = filePath + ".tmp";
    fs.writeFileSync(tempPath, JSON.stringify(store, null, 2), "utf8");
    fs.renameSync(tempPath, filePath);
    console.log(`  ✓ 修复了 ${fileFixed} 条记忆，已保存`);
  } else {
    console.log(`  无需修复`);
  }
  totalFixed += fileFixed;
}

console.log(`\n===== 完成 =====`);
console.log(`总记忆数: ${totalMemories}`);
console.log(`修复条目: ${totalFixed}`);
