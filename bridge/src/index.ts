import "dotenv/config";
import express from "express";
import cors from "cors";
import { createServer } from "http";
import { Server as SocketIOServer } from "socket.io";
import { PredecessorBridge } from "./bridge";

const app = express();
const server = createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const bridge = new PredecessorBridge();

app.use(cors());
app.use(express.json({ limit: "10mb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/status", (_req, res) => {
  res.json(bridge.getState());
});

app.get("/api/provider", (_req, res) => {
  res.json(bridge.getState());
});

app.get("/api/models", async (_req, res) => {
  try {
    const data = await bridge.getModels();
    res.json(data);
  } catch (error) {
    res.status(502).json({ error: (error as Error).message });
  }
});

app.post("/api/rescan", async (_req, res) => {
  try {
    const state = await bridge.refresh();
    res.json(state);
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
});

app.post("/api/chat", async (req, res) => {
  try {
    const data = await bridge.sendChat(req.body);
    res.json(data);
  } catch (error) {
    res.status(502).json({ error: (error as Error).message });
  }
});

app.post("/api/stream", async (req, res) => {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive"
  });

  try {
    await bridge.streamChat(req.body, {
      onEvent: (event) => {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      },
      onText: () => {},
      onDone: () => {
        res.write("data: [DONE]\n\n");
        res.end();
      },
      onError: (error) => {
        res.write(`data: ${JSON.stringify({ type: "error", error: error.message })}\n\n`);
        res.end();
      }
    });
  } catch (error) {
    res.write(`data: ${JSON.stringify({ type: "error", error: (error as Error).message })}\n\n`);
    res.end();
  }
});

io.on("connection", (socket) => {
  socket.emit("bridge:state", bridge.getState());

  socket.on("bridge:refresh", async () => {
    const state = await bridge.refresh();
    socket.emit("bridge:state", state);
  });

  socket.on("chat:stream", async (payload) => {
    await bridge.streamChat(payload, {
      onEvent: (event) => socket.emit("chat:event", event),
      onText: (text) => socket.emit("chat:token", { text }),
      onDone: () => socket.emit("chat:done"),
      onError: (error) => socket.emit("chat:error", { error: error.message })
    });
  });
});

bridge.on("state:change", (state) => {
  io.emit("bridge:state", state);
});

async function main(): Promise<void> {
  await bridge.start();
  const port = Number(process.env.BRIDGE_PORT || 1314);

  server.listen(port, "0.0.0.0", () => {
    console.log(`Predecessor bridge listening on http://0.0.0.0:${port}`);
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
