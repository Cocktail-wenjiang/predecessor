---
name: project-state-2026-05-11
description: Predecessor项目截至2026-05-11的完成状态和待办事项
type: project
---

# Predecessor 项目状态 (截至 2026-05-11)

## 项目概述
全栈 AI 聊天系统 "Predecessor" — DeepSeek风格、粉色主题、CC Switch驱动的Claude Code Web UI。

## 已完成

### 基础设施
- Docker Compose: MySQL 8.0 + Redis 7 + bridge + backend + frontend
- Prisma 9模型 (User, UserPreference, Persona, WechatImport, Chat, Memory, ToolCall, Workspace, ProviderState)
- MySQL 数据库 predecessor 已创建并 seeded

### Bridge 服务 (localhost:1314)
- CC Switch 自动检测：读取 `C:\Users\Lenovo\.cc-switch\cc-switch.db` SQLite
- 手动配置回退：iamhc.cn API
- Express + Socket.IO, SSE 流式传输
- 处理 `thinking_delta` 事件（过滤不显示）

### Backend 服务 (localhost:3001)
- REST API 完整：chat CRUD, persona CRUD, WeChat导入+分析, workspace (文件/Shell/Git/Search), memory CRUD+搜索+摘要
- WebSocket: `chat:stream` 事件处理，桥接前端→bridge

### Frontend 深色星空主题（已完成）
- `globals.css`: 完整深色主题，毛玻璃效果，粉紫配色
- `layout.tsx`: dark class + #06061a 背景
- `StarfieldCanvas.tsx`: Three.js WebGL 星空（2000粒子、流星、星云环、鼠标视差）
- `ParticlesBg.tsx`: 动态导入包装器 (ssr:false)
- `LeftSidebar.tsx`: 深色主题全色重写完成

### 后端分析引擎
- 微信聊天记录解析 (txt/json/html)
- 性格分析: Big Five 特质、情绪基调、语言风格、高频词
- Prompt 模板: buildPersonaSystemPrompt 注入人格参数

## 待完成

### Frontend 深色主题（6个组件待更新）
1. **ChatInput.tsx** — 输入框仍使用 pink-200/white 旧配色
2. **ChatArea.tsx** — 顶部栏、欢迎页、提示按钮仍使用旧配色
3. **ChatMessage.tsx** — 气泡颜色需适配深色主题
4. **RightSidebar.tsx** — stat-card、文本颜色仍使用 gray/pink-50 旧色
5. **WorkspaceView.tsx** — 文件列表、Shell终端、按钮旧配色
6. **MemoryView.tsx** — 卡片、输入框、筛选器旧配色
7. **Toaster.tsx** — Toast 通知已使用 glass 类（基本 OK）

### 空目录待填充
- `lib/utils.ts`, `hooks/useSocket.ts`, `hooks/useChat.ts`

## 关键文件路径
- Bridge 扫描器: `bridge/src/scanner.ts` (含硬编码 API key)
- 前端 store: `frontend/src/store/index.ts` (Zustand + persist)
- WebSocket 服务: `backend/src/services/websocket.ts`
- 人格分析: `backend/src/routes/import.ts`
