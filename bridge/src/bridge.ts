import { EventEmitter } from "events";
import { CCConnection, ChatPayload } from "./connection";
import { CCProviderConfig, CCSwitchScanner, ScanResult, redactKey } from "./scanner";

export interface BridgeState {
  connected: boolean;
  providerName: string;
  providerId?: string;
  endpoint?: string;
  proxyPort?: number;
  websocketPort?: number;
  mcpPort?: number;
  model?: string;
  redactedApiKey?: string;
  scannedPaths: string[];
  runtimePorts: number[];
  errors: string[];
  providers: Array<{
    providerName: string;
    providerId?: string;
    endpoint?: string;
    model?: string;
    proxyPort?: number;
    websocketPort?: number;
    mcpPort?: number;
    source: string;
    redactedApiKey?: string;
  }>;
}

export class PredecessorBridge extends EventEmitter {
  private readonly scanner = new CCSwitchScanner();
  private connection: CCConnection | null = null;
  private state: BridgeState = {
    connected: false,
    providerName: "Not Connected",
    scannedPaths: [],
    runtimePorts: [],
    errors: [],
    providers: []
  };

  async start(): Promise<void> {
    await this.refresh();
  }

  getState(): BridgeState {
    return this.state;
  }

  getConnection(): CCConnection {
    if (!this.connection) {
      throw new Error("CC Switch is not connected");
    }

    return this.connection;
  }

  async refresh(): Promise<BridgeState> {
    const result = await this.scanner.scan();
    await this.applyScan(result);
    return this.state;
  }

  async getModels(): Promise<unknown> {
    return this.getConnection().getModels();
  }

  async sendChat(payload: ChatPayload): Promise<unknown> {
    return this.getConnection().sendChat(payload);
  }

  async streamChat(
    payload: ChatPayload,
    handlers: {
      onEvent: (event: Record<string, unknown>) => void;
      onText: (text: string) => void;
      onDone: () => void;
      onError: (error: Error) => void;
    }
  ): Promise<void> {
    return this.getConnection().streamChat(payload, handlers);
  }

  private async applyScan(result: ScanResult): Promise<void> {
    const active = result.activeProvider;

    if (!active) {
      this.connection?.disconnect();
      this.connection = null;
      this.state = {
        connected: false,
        providerName: "CC Switch not found",
        scannedPaths: result.scannedPaths,
        runtimePorts: result.runtimePorts,
        errors: result.errors,
        providers: result.providers.map((provider) => this.toPublicProvider(provider))
      };
      this.emit("state:change", this.state);
      return;
    }

    this.connection = new CCConnection(active);
    await this.connection.connect();

    this.state = {
      connected: true,
      providerName: active.providerName,
      providerId: active.providerId,
      endpoint: active.endpoint,
      proxyPort: active.proxyPort,
      websocketPort: active.websocketPort,
      mcpPort: active.mcpPort,
      model: active.model,
      redactedApiKey: redactKey(active.apiKey),
      scannedPaths: result.scannedPaths,
      runtimePorts: result.runtimePorts,
      errors: result.errors,
      providers: result.providers.map((provider) => this.toPublicProvider(provider))
    };

    this.emit("state:change", this.state);
  }

  private toPublicProvider(provider: CCProviderConfig): BridgeState["providers"][number] {
    return {
      providerName: provider.providerName,
      providerId: provider.providerId,
      endpoint: provider.endpoint,
      model: provider.model,
      proxyPort: provider.proxyPort,
      websocketPort: provider.websocketPort,
      mcpPort: provider.mcpPort,
      source: provider.source,
      redactedApiKey: redactKey(provider.apiKey)
    };
  }
}
