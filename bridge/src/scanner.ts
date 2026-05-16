import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import Database from "better-sqlite3";

export interface ProviderRuntime {
  env?: Record<string, string>;
  proxy?: Record<string, unknown>;
  mcp?: Record<string, unknown>;
  raw?: Record<string, unknown>;
}

export interface CCProviderConfig {
  providerName: string;
  providerId?: string;
  endpoint?: string;
  apiKey?: string;
  model?: string;
  proxyPort?: number;
  websocketPort?: number;
  mcpPort?: number;
  runtime?: ProviderRuntime;
  source: "database" | "json" | "scan" | "fallback";
  configPath?: string;
}

export interface ScanResult {
  activeProvider: CCProviderConfig | null;
  providers: CCProviderConfig[];
  scannedPaths: string[];
  runtimePorts: number[];
  errors: string[];
}

type JsonRecord = Record<string, unknown>;

function expandHome(input: string): string {
  if (input.startsWith("~/")) {
    return path.join(os.homedir(), input.slice(2));
  }

  return input
    .replace(/%APPDATA%/gi, process.env.APPDATA || "")
    .replace(/%USERPROFILE%/gi, process.env.USERPROFILE || os.homedir());
}

function safeReadJson(filePath: string): JsonRecord | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as JsonRecord;
  } catch {
    return null;
  }
}

function normalizeEndpoint(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) {
    return undefined;
  }

  return value.replace(/\/$/, "");
}

function normalizePort(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return undefined;
}

function redactKey(apiKey?: string): string | undefined {
  if (!apiKey) return undefined;
  if (apiKey.length <= 10) return "********";
  return `${apiKey.slice(0, 4)}...${apiKey.slice(-4)}`;
}

function uniqNumbers(values: Array<number | undefined>): number[] {
  return Array.from(new Set(values.filter((value): value is number => typeof value === "number")));
}

function uniqStrings(values: string[]): string[] {
  return Array.from(new Set(values));
}

function appReservedPorts(): number[] {
  return uniqNumbers([
    normalizePort(process.env.FRONTEND_PORT || "1314"),
    normalizePort(process.env.BACKEND_PORT || "3001"),
    normalizePort(process.env.BRIDGE_PORT || "1315")
  ]);
}

export class CCSwitchScanner {
  private readonly candidateRoots: string[];
  private readonly scanPorts: number[];
  private readonly scanHosts: string[];

  constructor() {
    const envPaths = process.env.CC_SWITCH_PATHS
      ?.split(",")
      .map((item) => item.trim())
      .filter(Boolean) || [
      "%APPDATA%/cc-switch",
      "%USERPROFILE%/.cc-switch",
      "~/.config/cc-switch",
      "~/.cc-switch"
    ];

    this.candidateRoots = uniqStrings(envPaths.map(expandHome));
    this.scanPorts = uniqNumbers(
      (process.env.CC_SWITCH_SCAN_PORTS || "1314,3000,4000,8787,9000")
        .split(",")
        .map((item) => normalizePort(item.trim()))
    );
    this.scanHosts = uniqStrings(
      (process.env.CC_SWITCH_SCAN_HOSTS || "127.0.0.1,localhost")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
    );
  }

  async scan(): Promise<ScanResult> {
    const scannedPaths: string[] = [];
    const errors: string[] = [];
    const providers: CCProviderConfig[] = [];

    for (const root of this.candidateRoots) {
      scannedPaths.push(root);

      if (!fs.existsSync(root)) {
        continue;
      }

      const dbProviders = this.readProvidersFromDatabase(root, errors);
      providers.push(...dbProviders);

      const jsonProviders = this.readProvidersFromJson(root, errors);
      providers.push(...jsonProviders);
    }

    const runtimePorts = await this.detectCompatiblePorts();
    const mergedProviders = this.mergeProviders(providers, runtimePorts);
    const activeProvider = mergedProviders[0] || this.fallbackProvider(runtimePorts);

    return {
      activeProvider,
      providers: activeProvider ? this.ensureActiveFirst(activeProvider, mergedProviders) : mergedProviders,
      scannedPaths,
      runtimePorts,
      errors
    };
  }

  private readProvidersFromDatabase(root: string, errors: string[]): CCProviderConfig[] {
    const dbCandidates = [
      path.join(root, "cc-switch.db"),
      path.join(root, "data", "cc-switch.db"),
      path.join(root, "db", "cc-switch.db")
    ];

    const providers: CCProviderConfig[] = [];

    for (const dbPath of dbCandidates) {
      if (!fs.existsSync(dbPath)) {
        continue;
      }

      try {
        const db = new Database(dbPath, { readonly: true });

        const rows = db
          .prepare(
            `
            SELECT id, name, app_type, is_current, settings_config, meta
            FROM providers
            ORDER BY is_current DESC, created_at DESC
            `
          )
          .all() as Array<{
            id?: string;
            name?: string;
            app_type?: string;
            is_current?: number;
            settings_config?: string | null;
            meta?: string | null;
          }>;

        db.close();

        for (const row of rows) {
          const settings = row.settings_config ? safeReadJsonString(row.settings_config) : {};
          const meta = row.meta ? safeReadJsonString(row.meta) : {};
          const env = ((settings.env as JsonRecord | undefined) || {}) as Record<string, string>;
          const runtime = settings.runtime as JsonRecord | undefined;
          const proxy = settings.proxy as JsonRecord | undefined;
          const mcp = settings.mcp as JsonRecord | undefined;

          if ((row.app_type || "").toLowerCase() !== "claude") {
            continue;
          }

          providers.push({
            providerName: row.name || "CC Switch Provider",
            providerId: row.id,
            endpoint: normalizeEndpoint(
              env.ANTHROPIC_BASE_URL ||
                env.ANTHROPIC_API_BASE ||
                settings.endpoint ||
                settings.baseUrl ||
                meta.endpoint
            ),
            apiKey: env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY || env.API_KEY,
            model: env.ANTHROPIC_MODEL || env.ANTHROPIC_DEFAULT_SONNET_MODEL || stringValue(settings.model) || stringValue(meta.model),
            proxyPort: normalizePort(proxy?.port || runtime?.proxyPort || settings.proxyPort || meta.proxyPort),
            websocketPort: normalizePort(runtime?.websocketPort || settings.websocketPort || meta.websocketPort),
            mcpPort: normalizePort(mcp?.port || runtime?.mcpPort || settings.mcpPort || meta.mcpPort),
            runtime: {
              env,
              proxy,
              mcp,
              raw: {
                settings,
                meta
              }
            },
            source: "database",
            configPath: dbPath
          });
        }
      } catch (error) {
        errors.push(`Failed to read ${dbPath}: ${(error as Error).message}`);
      }
    }

    return providers;
  }

  private readProvidersFromJson(root: string, errors: string[]): CCProviderConfig[] {
    const candidates = [
      path.join(root, "config.json"),
      path.join(root, "settings.json"),
      path.join(root, "runtime.json"),
      path.join(root, "providers.json")
    ];

    const providers: CCProviderConfig[] = [];

    for (const candidate of candidates) {
      if (!fs.existsSync(candidate)) {
        continue;
      }

      const json = safeReadJson(candidate);
      if (!json) {
        errors.push(`Failed to parse ${candidate}`);
        continue;
      }

      const items = this.extractProvidersFromJson(json);
      for (const item of items) {
        providers.push({
          ...item,
          source: "json",
          configPath: candidate
        });
      }
    }

    return providers;
  }

  private extractProvidersFromJson(json: JsonRecord): CCProviderConfig[] {
    const providers: CCProviderConfig[] = [];
    const rawProviders = Array.isArray(json.providers)
      ? (json.providers as JsonRecord[])
      : Array.isArray(json.items)
        ? (json.items as JsonRecord[])
        : [];

    const activeName = stringValue(json.activeProvider || json.active_provider || json.currentProvider);
    const topLevelEndpoint = normalizeEndpoint(json.endpoint || json.baseUrl);
    const topLevelModel = stringValue(json.model);
    const topLevelKey = stringValue(json.apiKey || json.authToken);

    for (const item of rawProviders) {
      const env = ((item.env as JsonRecord | undefined) || {}) as Record<string, string>;
      providers.push({
        providerName: stringValue(item.name) || stringValue(item.provider) || "CC Switch Provider",
        providerId: stringValue(item.id),
        endpoint: normalizeEndpoint(item.endpoint || item.baseUrl || env.ANTHROPIC_BASE_URL || topLevelEndpoint),
        apiKey: stringValue(item.apiKey || item.authToken || env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY || topLevelKey),
        model: stringValue(item.model || env.ANTHROPIC_MODEL || topLevelModel),
        proxyPort: normalizePort(item.proxyPort || item.port || objectValue(item.proxy)?.port),
        websocketPort: normalizePort(item.websocketPort),
        mcpPort: normalizePort(item.mcpPort || objectValue(item.mcp)?.port),
        runtime: {
          env,
          proxy: objectValue(item.proxy),
          mcp: objectValue(item.mcp),
          raw: item
        },
        source: "json"
      });
    }

    if (providers.length === 0 && (topLevelEndpoint || topLevelKey || topLevelModel)) {
      providers.push({
        providerName: activeName || "CC Switch",
        endpoint: topLevelEndpoint,
        apiKey: topLevelKey,
        model: topLevelModel,
        proxyPort: normalizePort(json.proxyPort),
        websocketPort: normalizePort(json.websocketPort),
        mcpPort: normalizePort(json.mcpPort),
        runtime: {
          raw: json
        },
        source: "json"
      });
    }

    if (activeName) {
      providers.sort((left, right) => {
        if (left.providerName === activeName) return -1;
        if (right.providerName === activeName) return 1;
        return 0;
      });
    }

    return providers;
  }

  private mergeProviders(providers: CCProviderConfig[], runtimePorts: number[]): CCProviderConfig[] {
    const byKey = new Map<string, CCProviderConfig>();

    for (const provider of providers) {
      const key = `${provider.providerId || ""}:${provider.providerName}:${provider.endpoint || ""}`;
      const previous = byKey.get(key);
      const merged = previous
        ? {
            ...previous,
            ...provider,
            runtime: {
              ...previous.runtime,
              ...provider.runtime
            },
            proxyPort: provider.proxyPort || previous.proxyPort,
            websocketPort: provider.websocketPort || previous.websocketPort,
            mcpPort: provider.mcpPort || previous.mcpPort
          }
        : provider;

      byKey.set(key, merged);
    }

    const result = Array.from(byKey.values());
    const preferredProxy = runtimePorts.find((port) => result.some((provider) => provider.proxyPort === port)) || runtimePorts[0];

    for (const provider of result) {
      provider.proxyPort = provider.proxyPort || preferredProxy;
      provider.websocketPort = provider.websocketPort || provider.proxyPort;
      provider.mcpPort = provider.mcpPort || preferredProxy;
    }

    result.sort((left, right) => {
      if (left.source === "database" && right.source !== "database") return -1;
      if (right.source === "database" && left.source !== "database") return 1;
      return 0;
    });

    return result;
  }

  private ensureActiveFirst(activeProvider: CCProviderConfig, providers: CCProviderConfig[]): CCProviderConfig[] {
    const otherProviders = providers.filter((item) => item !== activeProvider);
    return [activeProvider, ...otherProviders];
  }

  private fallbackProvider(runtimePorts: number[]): CCProviderConfig | null {
    const proxyPort = runtimePorts[0];
    if (!proxyPort) {
      return null;
    }

    return {
      providerName: "CC Switch Runtime",
      endpoint: `http://127.0.0.1:${proxyPort}`,
      model: "auto",
      proxyPort,
      websocketPort: proxyPort,
      mcpPort: proxyPort,
      source: "scan"
    };
  }

  private async detectOpenPorts(): Promise<number[]> {
    const checks = this.scanHosts.flatMap((host) =>
      this.scanPorts.map(async (port) => ((await this.probePort(host, port)) ? port : undefined))
    );

    return uniqNumbers(await Promise.all(checks));
  }

  private async detectCompatiblePorts(): Promise<number[]> {
    const openPorts = await this.detectOpenPorts();
    const reserved = appReservedPorts();
    const compatible = await Promise.all(openPorts.map(async (port) => ((await this.probeClaudeCompatible(port)) ? port : undefined)));
    return uniqNumbers(compatible).filter((port) => !reserved.includes(port));
  }

  private async probeClaudeCompatible(port: number): Promise<boolean> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1200);

    try {
      const response = await fetch(`http://127.0.0.1:${port}/v1/models`, {
        method: "GET",
        headers: {
          Accept: "application/json"
        },
        signal: controller.signal
      });

      const contentType = response.headers.get("content-type") || "";
      if (!contentType.toLowerCase().includes("application/json")) {
        return false;
      }

      if (response.status >= 300) {
        return false;
      }

      const text = await response.text();
      const data = JSON.parse(text) as Record<string, unknown>;
      return data != null && (Array.isArray(data) || "data" in data || "models" in data || "object" in data);
    } catch {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  private probePort(host: string, port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      let settled = false;

      const finish = (value: boolean) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(value);
      };

      socket.setTimeout(600);
      socket.once("connect", () => finish(true));
      socket.once("timeout", () => finish(false));
      socket.once("error", () => finish(false));
      socket.connect(port, host);
    });
  }
}

function safeReadJsonString(value: string): JsonRecord {
  try {
    return JSON.parse(value) as JsonRecord;
  } catch {
    return {};
  }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  return undefined;
}

export { redactKey };
