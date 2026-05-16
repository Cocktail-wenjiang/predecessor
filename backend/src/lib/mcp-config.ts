import fs from "fs";
import path from "path";

export interface MCPServerConfig {
  id: string;
  name: string;
  type: "stdio" | "sse" | "http";
  command?: string;
  args?: string[];
  url?: string;
  enabled: boolean;
  scope: "global" | "project";
}

interface MCPConfigFile {
  servers: MCPServerConfig[];
}

const configDir = path.resolve(process.cwd(), "..", "workspace-data", "config");
const configPath = path.join(configDir, "mcp-servers.json");

function ensureConfigFile() {
  fs.mkdirSync(configDir, { recursive: true });

  if (!fs.existsSync(configPath)) {
    const initial: MCPConfigFile = {
      servers: [
        {
          id: "local-filesystem",
          name: "Local Filesystem",
          type: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
          enabled: false,
          scope: "global"
        }
      ]
    };

    fs.writeFileSync(configPath, JSON.stringify(initial, null, 2), "utf8");
  }
}

export function readMcpConfig(): MCPServerConfig[] {
  ensureConfigFile();
  const raw = fs.readFileSync(configPath, "utf8");
  const parsed = JSON.parse(raw) as MCPConfigFile;
  return parsed.servers || [];
}

export function writeMcpConfig(servers: MCPServerConfig[]) {
  ensureConfigFile();
  const payload: MCPConfigFile = { servers };
  fs.writeFileSync(configPath, JSON.stringify(payload, null, 2), "utf8");
  return payload.servers;
}
