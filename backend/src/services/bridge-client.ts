export class BridgeClient {
  constructor(private readonly baseUrl: string) {}

  async getStatus() {
    return this.request("/api/status");
  }

  async getModels() {
    return this.request("/api/models");
  }

  async chat(payload: Record<string, unknown>) {
    return this.request("/api/chat", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  async rescan() {
    return this.request("/api/rescan", {
      method: "POST"
    });
  }

  async stream(
    payload: Record<string, unknown>,
    handlers: {
      onChunk: (event: Record<string, unknown>) => void;
      onError: (error: Error) => void;
      onDone: () => void;
    },
    signal?: AbortSignal
  ) {
    const response = await fetch(`${this.baseUrl}/api/stream`, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify(payload),
      signal
    });

    if (!response.ok || !response.body) {
      throw new Error(`Bridge stream failed with ${response.status}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        if (signal?.aborted) {
          reader.cancel();
          handlers.onError(new Error("Stream cancelled"));
          return;
        }

        const { done, value } = await reader.read();
        if (done) {
          handlers.onDone();
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() || "";

        for (const chunk of chunks) {
          const dataLine = chunk
            .split("\n")
            .find((line) => line.startsWith("data:"));

          if (!dataLine) continue;

          const payloadLine = dataLine.slice(5).trim();
          if (payloadLine === "[DONE]") {
            handlers.onDone();
            continue;
          }

          try {
            const event = JSON.parse(payloadLine) as Record<string, unknown>;
            if (event.type === "error") {
              handlers.onError(new Error(String(event.error || "Unknown bridge error")));
              continue;
            }
            handlers.onChunk(event);
          } catch {
            continue;
          }
        }
      }
    } catch (error) {
      if (signal?.aborted) {
        handlers.onError(new Error("Stream cancelled"));
      } else {
        handlers.onError(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  private async request(route: string, init?: RequestInit) {
    const response = await fetch(`${this.baseUrl}${route}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(init?.headers || {})
      }
    });

    const text = await response.text();
    const payload = text ? JSON.parse(text) : null;

    if (!response.ok) {
      throw new Error(payload?.error || `Bridge request failed: ${response.status}`);
    }

    return payload;
  }
}
