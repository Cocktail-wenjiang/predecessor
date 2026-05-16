import { request as httpRequest } from "http";
import { request as httpsRequest } from "https";
import { EventEmitter } from "events";
import type { CCProviderConfig } from "./scanner";
import {
  downgradeToTextOnlyPayload,
  isInvalidInputError,
  isToolSchemaCompatibilityError,
  sanitizeChatPayload,
} from "./payload-guard";

export interface ChatPayload {
  model?: string;
  messages: Array<Record<string, unknown>>;
  system?: string | string[];
  max_tokens?: number;
  temperature?: number;
  tools?: Array<Record<string, unknown>>;
  tool_choice?: Record<string, unknown> | string;
  metadata?: Record<string, unknown>;
  stream?: boolean;
}

export class CCConnection extends EventEmitter {
  constructor(private readonly config: CCProviderConfig) {
    super();
  }

  async connect(): Promise<void> {
    this.emit("connected");
  }

  disconnect(): void {
    this.emit("disconnected");
  }

  async getModels(): Promise<unknown> {
    return this.requestJson("/v1/models", "GET");
  }

  async sendChat(payload: ChatPayload): Promise<unknown> {
    const basePayload = {
      ...payload,
      stream: false
    };

    try {
      return await this.requestJson("/v1/messages", "POST", sanitizeChatPayload(basePayload));
    } catch (error) {
      if (isToolSchemaCompatibilityError(error)) {
        console.warn("Bridge upstream does not support tool calling schema, retrying with text-only payload.");
        return this.requestJson("/v1/messages", "POST", downgradeToTextOnlyPayload(basePayload));
      }

      if (!isInvalidInputError(error)) {
        throw error;
      }

      const aggressivePayload = sanitizeChatPayload(basePayload, true);

      try {
        return await this.requestJson("/v1/messages", "POST", aggressivePayload);
      } catch (retryError) {
        if (isToolSchemaCompatibilityError(retryError)) {
          console.warn("Bridge upstream rejected tool schema after input cleanup, retrying with text-only payload.");
          return this.requestJson("/v1/messages", "POST", downgradeToTextOnlyPayload(basePayload, true));
        }

        throw retryError;
      }
    }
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
    const basePayload = {
      ...payload,
      stream: true
    };

    try {
      await this.streamChatOnce(sanitizeChatPayload(basePayload), handlers);
    } catch (error) {
      if (isToolSchemaCompatibilityError(error)) {
        console.warn("Bridge upstream does not support tool calling schema, retrying stream with text-only payload.");
        try {
          await this.streamChatOnce(downgradeToTextOnlyPayload(basePayload), handlers);
        } catch (retryError) {
          handlers.onError(retryError instanceof Error ? retryError : new Error(String(retryError)));
        }
        return;
      }

      if (!isInvalidInputError(error)) {
        handlers.onError(error instanceof Error ? error : new Error(String(error)));
        return;
      }

      try {
        await this.streamChatOnce(sanitizeChatPayload(basePayload, true), handlers);
      } catch (retryError) {
        if (isToolSchemaCompatibilityError(retryError)) {
          console.warn("Bridge upstream rejected tool schema after input cleanup, retrying stream with text-only payload.");
          try {
            await this.streamChatOnce(downgradeToTextOnlyPayload(basePayload, true), handlers);
          } catch (finalError) {
            handlers.onError(finalError instanceof Error ? finalError : new Error(String(finalError)));
          }
          return;
        }

        handlers.onError(retryError instanceof Error ? retryError : new Error(String(retryError)));
      }
    }
  }

  private async streamChatOnce(
    payload: ChatPayload,
    handlers: {
      onEvent: (event: Record<string, unknown>) => void;
      onText: (text: string) => void;
      onDone: () => void;
      onError: (error: Error) => void;
    }
  ): Promise<void> {
    const endpoint = this.resolveEndpoint();
    const url = new URL("/v1/messages", endpoint);
    const body = JSON.stringify(payload);
    const bodyBytes = Buffer.byteLength(body, "utf8");
    const headers = this.buildHeaders(bodyBytes);
    const client = url.protocol === "https:" ? httpsRequest : httpRequest;

    return new Promise<void>((resolve, reject) => {
      const req = client(
        url,
        {
          method: "POST",
          headers,
          timeout: Number(process.env.CC_SWITCH_PROXY_TIMEOUT_MS || 120000)
        },
        (res) => {
          if ((res.statusCode || 500) >= 400) {
            let errorBody = "";
            res.on("data", (chunk) => {
              errorBody += chunk.toString();
            });
            res.on("end", () => {
              reject(new Error(`Bridge upstream error ${res.statusCode}: ${errorBody.slice(0, 500)}`));
            });
            return;
          }

          let buffer = "";
          res.on("data", (chunk) => {
            buffer += chunk.toString();
            const parts = buffer.split("\n\n");
            buffer = parts.pop() || "";

            for (const part of parts) {
              const dataLine = part.split("\n").find((line) => line.startsWith("data:"));
              if (!dataLine) continue;

              const raw = dataLine.slice(5).trim();
              if (!raw || raw === "[DONE]") continue;

              try {
                const event = JSON.parse(raw) as Record<string, unknown>;
                handlers.onEvent(event);
                const delta = event.delta as Record<string, unknown> | undefined;
                if (typeof delta?.text === "string") {
                  handlers.onText(delta.text);
                }
              } catch {
                continue;
              }
            }
          });

          res.on("end", () => {
            handlers.onDone();
            resolve();
          });

          res.on("error", reject);
        }
      );

      req.on("timeout", () => {
        req.destroy(new Error("CC Switch upstream timeout"));
      });
      req.on("error", reject);

      req.write(body);
      req.end();
    });
  }

  private async requestJson(route: string, method: string, payload?: unknown): Promise<unknown> {
    const endpoint = this.resolveEndpoint();
    const url = new URL(route, endpoint);
    const body = payload ? JSON.stringify(payload) : undefined;
    const bodyBytes = body ? Buffer.byteLength(body, "utf8") : undefined;
    const headers = this.buildHeaders(bodyBytes);
    const client = url.protocol === "https:" ? httpsRequest : httpRequest;

    return new Promise((resolve, reject) => {
      const req = client(
        url,
        {
          method,
          headers,
          timeout: Number(process.env.CC_SWITCH_PROXY_TIMEOUT_MS || 120000)
        },
        (res) => {
          let responseBody = "";
          res.on("data", (chunk) => {
            responseBody += chunk.toString();
          });
          res.on("end", () => {
            if ((res.statusCode || 500) >= 400) {
              reject(new Error(`Upstream error ${res.statusCode}: ${responseBody.slice(0, 500)}`));
              return;
            }

            try {
              resolve(JSON.parse(responseBody));
            } catch {
              resolve({ raw: responseBody });
            }
          });
        }
      );

      req.on("timeout", () => {
        req.destroy(new Error("CC Switch upstream timeout"));
      });
      req.on("error", reject);

      if (body) {
        req.write(body);
      }
      req.end();
    });
  }

  private buildHeaders(contentLength?: number): Record<string, string | number> {
    const headers: Record<string, string | number> = {
      "content-type": "application/json",
      "anthropic-version": "2023-06-01"
    };

    if (this.config.apiKey) {
      headers["x-api-key"] = this.config.apiKey;
    }

    if (contentLength) {
      headers["content-length"] = contentLength;
    }

    return headers;
  }

  private resolveEndpoint(): string {
    if (this.config.endpoint) {
      return this.config.endpoint.endsWith("/") ? this.config.endpoint : `${this.config.endpoint}/`;
    }

    if (this.config.proxyPort) {
      return `http://127.0.0.1:${this.config.proxyPort}/`;
    }

    throw new Error("No CC Switch endpoint detected");
  }
}
