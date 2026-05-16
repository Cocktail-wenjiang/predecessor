import { Router } from "express";
import { BridgeClient } from "../services/bridge-client";
import { readMcpConfig, writeMcpConfig, MCPServerConfig } from "../lib/mcp-config";

export function createBridgeRouter(bridgeClient: BridgeClient) {
  const router = Router();

  router.get("/provider", async (_req, res) => {
    res.json(await bridgeClient.getStatus());
  });

  router.get("/models", async (_req, res) => {
    res.json(await bridgeClient.getModels());
  });

  router.post("/rescan", async (_req, res) => {
    res.json(await bridgeClient.rescan());
  });

  router.get("/mcp", async (_req, res) => {
    const status = await bridgeClient.getStatus();
    res.json({
      connected: Boolean(status.connected),
      mcpPort: status.mcpPort || null,
      providerName: status.providerName || null,
      servers: readMcpConfig()
    });
  });

  router.post("/mcp", async (req, res) => {
    const servers = (req.body.servers || []) as MCPServerConfig[];
    res.json({
      servers: writeMcpConfig(servers)
    });
  });

  return router;
}
