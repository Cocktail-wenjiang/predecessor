# Predecessor — 你记忆深处的 ta

一个基于 AI 的对话式记忆伴侣，能够从微信/iMessage/短信聊天记录中蒸馏出专属人格，陪你重温过去的对话与回忆。

## ✨ 核心特性

- **聊天记录导入** — 支持 WeChat、iMessage、SMS 的 .txt/.json/.html 格式，自动解析对话、情感、习惯
- **人格蒸馏** — 从聊天记录中自动提取人格画像、共同记忆、情感模式，生成专属 AI 角色
- **情感联动** — 实时检测对话情感状态，AI 会根据你们的关系阶段和情绪氛围调整回应方式
- **记忆管理** — 分类浏览、搜索、删除记忆条目，支持批量导入文件夹
- **工作区工具** — 内置文件浏览器、代码编辑器、终端，支持 Claude 工具调用
- **亮暗色主题** — 支持亮色/暗色主题切换，自动持久化偏好

## 🏗️ 技术架构

```
Frontend (:1314) → Backend (:3001) → Bridge (:1315) → Claude-compatible upstream
                               ↕ MySQL (:3307), Redis (:6381)
```

| 服务 | 技术栈 | 说明 |
|------|--------|------|
| **Frontend** | Next.js 15, React 19, TailwindCSS, Zustand, Socket.IO | 三栏布局：左侧记忆面板、中间聊天、右侧情感/工作区 |
| **Backend** | Express, Socket.IO, Prisma, MySQL, Redis | 聊天、记忆、人格、工作区 API，情感检测与关系状态推导 |
| **Bridge** | Node.js, CC Switch 自动发现 | 读取本地 CC Switch 配置，转发请求到 Claude 兼容接口 |

## 🚀 快速启动

### 前置要求

- Node.js 20+
- Docker & Docker Compose
- CC Switch 正在运行（提供 Claude API 访问）

### 一键启动

```bash
git clone https://github.com/你的用户名/predecessor.git
cd predecessor
npm install
npm run docker:up      # 启动 MySQL + Redis
npm run db:generate    # Prisma 生成
npm run db:push        # 推送 schema
npm run db:seed        # 初始化默认用户
npm run dev            # 启动所有开发服务
```

启动后访问：
- **前端**: http://127.0.0.1:1314
- **后端**: http://127.0.0.1:3001
- **Bridge**: http://127.0.0.1:1315

### 使用 JetBrains IDE

项目自带运行配置，打开项目后可在 Run 菜单中看到：
- `Predecessor Dev` — 完整启动流程
- `Predecessor Quick` — 快速重启（跳过初始化）
- `Frontend Only` / `Backend Only` / `Bridge Only`

## 📁 项目结构

```
predecessor/
├─ backend/           # Express 后端 + Prisma
├─ bridge/            # CC Switch 桥接服务
├─ frontend/          # Next.js 前端
├─ prisma/            # 数据库 schema
├─ docker/            # Docker 配置
├─ docs/              # 架构文档
├─ .claude/           # Claude Code 配置
└─ CLAUDE.md          # 项目详细开发文档
```

## 🔧 主要 API

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/provider` | 获取当前 bridge 连接状态 |
| GET | `/api/models` | 获取可用模型列表 |
| POST | `/api/chat/:id/complete` | 完整回复 |
| POST | `/api/stream` | SSE 流式回复 |
| POST | `/api/import/wechat` | 导入微信聊天记录 |
| GET | `/api/tools` | 获取可用工具列表 |
| GET | `/api/workspace/:id/tree` | 文件树浏览 |
| POST | `/api/workspace/:id/shell` | 执行 shell 命令 |

## 🌙 亮暗色主题

项目使用 CSS 变量驱动主题系统，所有颜色通过 `var(--xxx)` 引用。切换主题时只需在 `<html>` 上添加/移除 `dark` class。

主题偏好存储在 `localStorage` 中，页面刷新后自动恢复。

## 📄 许可证

MIT

---

> "你记忆深处的 ta，从未离开。"
