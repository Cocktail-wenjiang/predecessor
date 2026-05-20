import { createClient } from "redis";

let _client: ReturnType<typeof createClient> | null = null;

export function createRedisClient(): ReturnType<typeof createClient> {
  if (_client) return _client;

  const client = createClient({
    url: process.env.REDIS_URL || "redis://127.0.0.1:6381",
    socket: {
      connectTimeout: 3000,
      keepAlive: 30000,
      noDelay: true,
    },
  });

  client.on("error", (err) => {
    console.warn("[redis] connection error:", err.message);
  });

  client.on("ready", () => {
    console.log("[redis] ready");
  });

  _client = client;
  return _client;
}

export const redis = createRedisClient();

/** Safe wrappers – never throw, return null/false on error. */
export async function redisGet(key: string): Promise<string | null> {
  try {
    return await redis.get(key);
  } catch {
    return null;
  }
}

export async function redisSetEx(key: string, ttl: number, value: string): Promise<boolean> {
  try {
    await redis.setEx(key, ttl, value);
    return true;
  } catch {
    return false;
  }
}
