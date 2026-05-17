# CLAUDE.md

## Project Overview

Predecessor is a full-stack application that creates AI personas from imported chat histories (WeChat/iMessage/SMS). It uses a Claude-compatible upstream API (via CC Switch bridge) to power character-consistent conversations. The UI follows a DeepSeek-inspired pink glassmorphism style.

## Architecture

Four services running locally (dev mode) or via Docker Compose:

```
Frontend (:1314) → Backend (:3001) → Bridge (:1315) → Claude-compatible upstream
                               ↕ MySQL (:3307), Redis (:6381)
```

**Important — port conventions:**
- In `docker-compose.yml`, the bridge listens on 1315 internally but is published as 1314, and the frontend is published as 3000. When running locally with `npm run dev`, use the port each service's own `package.json` specifies (frontend 1314, bridge 1315, backend 3001).
- Code references `BRIDGE_URL` (default `http://127.0.0.1:1315`). The frontend does **not** connect to the bridge directly — it goes through the backend.

- **Bridge** (`bridge/`): Scans CC Switch config directories (sqlite/JSON files at paths in `CC_SWITCH_PATHS`), detects locally running Claude-compatible ports (`CC_SWITCH_SCAN_PORTS`), and proxies `/api/models`, `/api/chat`, `/api/stream` to the upstream. Emits bridge state changes via Socket.IO. API keys are redacted before leaving the bridge.
- **Backend** (`backend/`): Express + Socket.IO REST API. Manages personas, chat sessions, memories, workspaces, WeChat import/analysis, ex-skill generation, WeFlow integration, and emotion/relationship detection. Uses Prisma ORM with MySQL and Redis for caching.
- **Frontend** (`frontend/`): Next.js 15 App Router, React 19, Tailwind CSS, Zustand store, Radix UI components. Three-panel layout: left sidebar (memories), center (chat), right panel (emotion status / workspace files / editor / terminal / tool history). Connects to backend via Socket.IO for streaming chat, emotion detection, and bridge state.

## Development Commands

### Infrastructure (required before running services)
```bash
docker compose up -d mysql redis    # Start MySQL (:3307) and Redis (:6381)
```

### Backend
```bash
cd backend
npm run dev                          # tsx watch src/index.ts (:3001)
npm run build                        # tsc -p tsconfig.json
npm start                            # node dist/index.js
npm run db:generate                  # prisma generate --schema ../prisma/schema.prisma
npm run db:push                      # Push Prisma schema to MySQL
npm run db:migrate                   # Run a Prisma migration
npm run db:seed                      # Seed default user/workspace
npm run lint                         # ESLint (via next lint config)
```

### Bridge
```bash
cd bridge
npm run dev                          # tsx watch src/index.ts (:1315)
npm run build                        # tsc -p tsconfig.json
npm start                            # node dist/index.js
```

### Frontend
```bash
cd frontend
npm run dev                          # next dev -p 1314
npm run build                        # next build
npm start                            # next start -p 1314
npm run lint                         # ESLint
```

### Docker (full stack)
```bash
docker compose up -d                 # Start all services
```
Note: Docker publishes bridge on 1314 and frontend on 3000. In local dev mode, bridge is 1315 and frontend is 1314.

### One-shot commands
```bash
# TypeScript type-check (no emit)
cd backend && npx tsc --noEmit -p tsconfig.json
cd bridge && npx tsc --noEmit -p tsconfig.json
cd frontend && npx tsc --noEmit

# MySQL shell (direct access)
docker exec -it predecessor-mysql mysql -uroot -p123456 predecessor
```

## Key Architecture Patterns

### Streaming flow
Frontend sends `chat:stream` via Socket.IO → backend builds system prompt (from persona + memories + emotion + relationship state) → forwards to bridge's `/api/stream` (SSE) → bridge proxies to upstream → tokens flow back through the chain as `chat:token` events.

### Ex-skill pipeline (WeChat import → persona)
1. User uploads WeChat .txt/.json/.html files via `POST /api/ex-skill/analyze`
2. Backend parses messages (`backend/src/lib/wechat.ts`), groups by contact, detects emotions/rhythms/habits
3. Produces a "draft" with structured analysis: memories (important moments, rituals, conflict patterns) + persona (layer-0 rules, expression style, emotional logic, boundaries)
4. User reviews and "applies" the draft → snapshots saved to `workspace-data/ex-skills/<personaId>/` and persisted to MySQL
5. The snapshot's `skillMarkdown` becomes the persona's `corePrompt`, injected into the system prompt for all chats with that persona

### System prompt construction (`backend/src/lib/system-prompt.ts`)
Built from identity rules, persona data (traits, common words, speech habits, love style), current emotion detection, relationship state, relevant memory recall, and workspace context.

### Emotion & relationship detection
`backend/src/services/websocket.ts` → `detectEmotion()` scans the last 12 messages for sentiment patterns (happy/sad/angry/fear/disgust/surprise/loving) using lexicon-based matching. `deriveRelationshipState()` in `backend/src/lib/relationship-state.ts` computes stage/closeness/tension from message history.

### Auto-memory (`backend/src/lib/auto-memory.ts`)
After each assistant response, captures memories automatically using `captureAutoMemories()` — detects emotionally significant moments, preferences, and shared context from the latest conversation turn.

### Memory types
- `long_term`: Explicitly saved important memories
- `ex_skill_memories` / `ex_skill_persona`: Generated from WeChat import analysis
- `chat_conversation`: Conversation turn snapshots
- `imported_document` / `imported_spreadsheet` / `imported_image`: File-based imports

### WeFlow integration (`backend/src/lib/weflow.ts`)
Reads local WeChat session/message caches from disk (`%APPDATA%/weflow/cache/` or configurable path). Falls back to HTTP API if a WeFlow server is running. Provides session listing, message retrieval, and ChatLab-format export with local-cache fallback.

### Workspace (`backend/src/routes/workspace.ts`)
File tree browsing, file read/write, and shell execution scoped to `workspace-data/` root. Shell commands are validated against destructive patterns.

### Frontend state management (`frontend/src/store/index.ts`)
Single Zustand store (`useAppStore`) covering: bridge connection state, chat messages + streaming blocks, emotion/relationship signals, personas, memories, workspace file tree, and UI panel toggles.

## Database (Prisma + MySQL)

Schema at `prisma/schema.prisma`. Key models:
- `User` / `UserPreference`: Single-user desktop app (auto-created on startup)
- `Persona`: Named character profile with traits, emotion model, speech habits, core prompt
- `Chat` / `ChatMessage`: Conversation sessions with messages
- `Memory`: Typed memory entries (long_term, ex_skill_persona, chat_conversation, etc.)
- `WechatImport` / `WechatConnection`: Imported chat records and OAuth connections
- `ToolExecution`: Recorded tool calls from Claude
- `Workspace`: File system workspace with root path
- `ProviderSnapshot` / `SkillInstall`: Detected upstream providers and installed GitHub skills

## Environment Variables

See `.env.example` for all options. Critical ones:
- `DATABASE_URL`: MySQL connection string (default `mysql://root:123456@127.0.0.1:3306/predecessor`)
- `REDIS_URL`: Redis connection (default `redis://127.0.0.1:6381`)
- `BRIDGE_URL`: Backend's upstream bridge URL (default `http://127.0.0.1:1315`)
- `CC_SWITCH_PATHS`: Comma-separated CC Switch config scan paths
- `CC_SWITCH_SCAN_PORTS`: Ports to probe for Claude-compatible endpoints
- `WEFLOW_BASE_URL` / `WEFLOW_ACCESS_TOKEN`: WeFlow integration
- `DEFAULT_WORKSPACE_ROOT`: Workspace file root (default `./workspace-data`)

## Security Constraints

- API keys never reach the browser; the bridge only exposes `redactedApiKey`
- Workspace file operations are confined to `DEFAULT_WORKSPACE_ROOT`
- Shell commands are validated against known destructive patterns
- Express rate limiting and helmet enabled on the backend
- `BRIDGE_URL` is backend-internal; the frontend connects to backend, not bridge directly
