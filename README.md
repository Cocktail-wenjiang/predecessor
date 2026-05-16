# Predecessor

基于 `CC Switch` 的 Claude Code Web UI 聊天网站。

它不是直连 Anthropic 官方 API，也不会要求用户手动输入 API Key。`bridge` 会自动读取本机 `CC Switch` 当前激活配置，检测可用端口，把前端和后端请求统一转发到 CC Switch 当前 provider。

## 目录树

```text
predecessor/
├─ backend/
│  ├─ package.json
│  ├─ tsconfig.json
│  └─ src/
│     ├─ index.ts
│     ├─ seed.ts
│     ├─ lib/
│     │  ├─ defaults.ts
│     │  ├─ github-skill.ts
│     │  ├─ prisma.ts
│     │  ├─ redis.ts
│     │  ├─ wechat.ts
│     │  └─ workspace.ts
│     ├─ routes/
│     │  ├─ bridge.ts
│     │  ├─ chat.ts
│     │  ├─ import.ts
│     │  ├─ memory.ts
│     │  ├─ persona.ts
│     │  ├─ tools.ts
│     │  └─ workspace.ts
│     └─ services/
│        ├─ bridge-client.ts
│        └─ websocket.ts
├─ bridge/
│  ├─ package.json
│  ├─ tsconfig.json
│  └─ src/
│     ├─ bridge.ts
│     ├─ connection.ts
│     ├─ index.ts
│     └─ scanner.ts
├─ docker/
│  ├─ backend.Dockerfile
│  ├─ bridge.Dockerfile
│  ├─ frontend.Dockerfile
│  └─ init.sql
├─ docs/
│  └─ architecture.md
├─ frontend/
│  ├─ package.json
│  ├─ next.config.js
│  ├─ postcss.config.js
│  ├─ tailwind.config.ts
│  ├─ tsconfig.json
│  └─ src/
│     ├─ app/
│     │  ├─ globals.css
│     │  ├─ layout.tsx
│     │  └─ page.tsx
│     └─ store/
│        └─ index.ts
├─ prisma/
│  └─ schema.prisma
├─ .env
├─ .env.example
├─ docker-compose.yml
├─ package.json
└─ README.md
```

## 技术栈

- 前端: Next.js 15, React 19, TypeScript, TailwindCSS, Framer Motion, Zustand, Socket.IO, React Markdown
- 后端: Express, Socket.IO, Prisma, MySQL, Redis
- 桥接: 本地 CC Switch 自动发现 + Claude Compatible API 转发
- 运行时: SSE Streaming, WebSocket Streaming, Workspace Agent, Tool Calling

## CC Switch 集成

Bridge 启动时会自动检测这些目录：

- Windows: `%APPDATA%/cc-switch`, `%USERPROFILE%/.cc-switch`
- macOS / Linux: `~/.config/cc-switch`, `~/.cc-switch`

自动读取：

- active provider
- provider id
- endpoint
- model
- api key
- proxy / websocket / mcp port

前端只会收到脱敏后的 key，真实 key 只保留在本地 bridge 内存中。

## 本地启动

```bash
npm install
npm run docker:up
npm run db:generate
npm run db:push
npm run db:seed
npm run dev
```

启动后默认地址：

- Frontend: `http://127.0.0.1:1314`
- Backend: `http://127.0.0.1:3001`
- Bridge: `http://127.0.0.1:1315`
- MySQL: `127.0.0.1:3307`
- Redis: `127.0.0.1:6381`

## IDEA 直接运行

项目已自带 JetBrains 运行配置，打开项目后可直接在 IDEA / WebStorm / IntelliJ IDEA 的运行菜单中看到：

- `Predecessor Dev`
- `Predecessor Quick`
- `Predecessor Check`
- `Frontend Only`
- `Backend Only`
- `Bridge Only`
- `Docker Infra`
- `DB Init`
- `DB Update`

区别：

- `Predecessor Dev`
  - 会执行完整启动流程
  - 包含依赖检查、Docker MySQL/Redis、Prisma generate、db push、seed、dev
- `Predecessor Quick`
  - 适合你已经完成初始化后的快速重启
  - 会跳过 install / docker / db / seed，直接进入开发服务
- `Predecessor Check`
  - 只检查 Node / npm / 项目脚本是否可用
- `Frontend Only`
  - 只启动 Next.js 前端
- `Backend Only`
  - 只启动 Express 后端
- `Bridge Only`
  - 只启动 CC Switch Bridge
- `Docker Infra`
  - 只启动 MySQL 和 Redis
- `DB Init`
  - 执行 Prisma generate + db push + seed
- `DB Update`
  - 执行 Prisma generate + db push

也可以在 IDEA Terminal 或 Windows 资源管理器中直接运行：

```powershell
.\start-predecessor.ps1
```

或：

```cmd
start-predecessor.cmd
```

## 主要接口

- `GET /api/provider`
- `GET /api/models`
- `POST /api/chat/:id/complete`
- `POST /api/stream`
- `POST /api/import/wechat`
- `GET /api/tools`
- `POST /api/tools/skills/perkfly/install`
- `GET /api/workspace/:id/tree`
- `POST /api/workspace/:id/shell`
- `POST /api/workspace/:id/git`

## 当前说明

- 数据库按你的要求使用 `MySQL`
- `perkfly` skill 安装采用真实 GitHub 仓库搜索策略，不会伪造一个不存在的仓库名
- 如果本机没有正在运行的 CC Switch 端口，Bridge 会保留已解析配置并提示未连接
