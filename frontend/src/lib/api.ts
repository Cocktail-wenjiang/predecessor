// REST API 辅助函数

const API_URL = process.env.NEXT_PUBLIC_API_URL?.trim() || "http://127.0.0.1:3001";

async function request<T>(route: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${route}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers || {})
    }
  });

  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;

  if (!response.ok) {
    throw new Error(payload?.error || `Request failed: ${response.status}`);
  }

  return payload as T;
}

export const api = {
  // Bridge
  getProvider: () => request("/api/provider"),
  getModels: () => request("/api/models"),
  rescan: () => request("/api/rescan", { method: "POST" }),

  // Persona
  getPersonas: () => request("/api/persona"),
  createPersona: (data: Record<string, unknown>) =>
    request("/api/persona", { method: "POST", body: JSON.stringify(data) }),

  // Memory
  getMemories: (limit = 200, offset = 0) =>
    request(`/api/memory?limit=${limit}&offset=${offset}`),
  getMemorySummary: () => request("/api/memory/summary"),
  createMemory: (data: Record<string, unknown>) =>
    request("/api/memory", { method: "POST", body: JSON.stringify(data) }),

  // Workspace
  getWorkspaces: () => request("/api/workspace"),
  getFileTree: (workspaceId: string, subPath = "") =>
    request(`/api/workspace/${workspaceId}/tree?path=${encodeURIComponent(subPath)}`),
  getFile: (workspaceId: string, filePath: string) =>
    request(`/api/workspace/${workspaceId}/file?path=${encodeURIComponent(filePath)}`),
  saveFile: (workspaceId: string, filePath: string, content: string) =>
    request(`/api/workspace/${workspaceId}/file`, {
      method: "POST",
      body: JSON.stringify({ path: filePath, content })
    }),
  executeShell: (workspaceId: string, command: string) =>
    request(`/api/workspace/${workspaceId}/shell`, {
      method: "POST",
      body: JSON.stringify({ command })
    }),

  // Tool executions
  getToolExecutions: () => request("/api/tools/executions"),

  // Import memory
  importMemory: (formData: FormData) =>
    fetch(`${API_URL}/api/import/memory`, { method: "POST", body: formData }).then(async (r) => {
      const text = await r.text();
      if (!r.ok) {
        let message = text;
        try { message = JSON.parse(text).error || text; } catch { /* keep raw text */ }
        throw new Error(message);
      }
      return JSON.parse(text);
    })
};
