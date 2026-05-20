import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { createServer } from "http";
import { Server as SocketIOServer } from "socket.io";
import { prisma } from "./lib/prisma";
import { redis } from "./lib/redis";
import { ensureDefaultUser, ensureDefaultWorkspace } from "./lib/defaults";
import { reconcileUserMemories } from "./lib/memory-store";
import { BridgeClient } from "./services/bridge-client";
import { setupWebSocket } from "./services/websocket";
import { createChatRouter } from "./routes/chat";
import { personaRouter } from "./routes/persona";
import { importRouter } from "./routes/import";
import { memoryRouter } from "./routes/memory";
import { workspaceRouter } from "./routes/workspace";
import { createBridgeRouter } from "./routes/bridge";
import { toolsRouter } from "./routes/tools";
import { exSkillRouter } from "./routes/ex-skill";
import { weflowRouter } from "./routes/weflow";
import { memoryRecallRouter } from "./routes/memory-recall";
import { presenceRouter } from "./routes/presence";
import { personaFileRouter } from "./routes/persona-file";

const app = express();
const server = createServer(app);
server.timeout = 600_000; // 10 分钟，适配大文件上传
server.keepAliveTimeout = 120_000;
server.headersTimeout = 125_000;
const io = new SocketIOServer(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const bridgeClient = new BridgeClient(process.env.BRIDGE_URL || "http://127.0.0.1:1315");

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false
  })
);
app.use(cors({
  origin: true,
  credentials: true
}));
app.use(express.json({ limit: "2gb" }));
app.use(express.urlencoded({ extended: true, limit: "2gb" }));
app.use(
  "/api",
  rateLimit({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
    max: Number(process.env.RATE_LIMIT_MAX_REQUESTS || 120)
  })
);

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.use("/api/chat", createChatRouter(bridgeClient));
app.use("/api/persona", personaRouter);
app.use("/api/import", importRouter);
app.use("/api/memory", memoryRouter);
app.use("/api/memory/recall", memoryRecallRouter);
app.use("/api/presence", presenceRouter);
app.use("/api/workspace", workspaceRouter);
app.use("/api/tools", toolsRouter);
app.use("/api/ex-skill", exSkillRouter);
app.use("/api/weflow", weflowRouter);
app.use("/api/persona-file", personaFileRouter);
app.use("/api", createBridgeRouter(bridgeClient));

// 全局错误处理 —— 所有错误统一返回 JSON，避免 HTML 错误页
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("Unhandled error:", err.message);
  const status = (err as any).status || (err as any).statusCode || 500;
  res.status(status >= 100 && status < 600 ? status : 500).json({
    error: err.message || "Internal server error",
    code: (err as any).code || undefined
  });
});

app.post("/api/stream", async (req, res) => {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive"
  });

  await bridgeClient.stream(req.body as Record<string, unknown>, {
    onChunk: (event) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    },
    onError: (error) => {
      res.write(`data: ${JSON.stringify({ type: "error", error: error.message })}\n\n`);
      res.end();
    },
    onDone: () => {
      res.write("data: [DONE]\n\n");
      res.end();
    }
  });
});

setupWebSocket(io, bridgeClient);

async function start() {
  await prisma.$connect();
  try {
    await redis.connect();
  } catch (error) {
    console.warn("Redis connection failed, continuing without Redis.", error);
  }
  const user = await ensureDefaultUser();
  await ensureDefaultWorkspace(user.id);

  const reconcilation = await reconcileUserMemories(user.id);
  if (reconcilation.dbDeleted > 0) {
    console.log(`Memory DB reconciled: ${reconcilation.fileCount} file entries, ${reconcilation.dbDeleted} stale DB records removed`);
  }

  const port = Number(process.env.BACKEND_PORT || 3001);
  server.listen(port, "0.0.0.0", () => {
    console.log(`Predecessor backend listening on http://0.0.0.0:${port}`);
  });
}

start().catch((error) => {
  console.error(error);
  process.exit(1);
});
