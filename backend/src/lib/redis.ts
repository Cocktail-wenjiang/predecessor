import { createClient, type RedisClientType } from "redis";

let _client: RedisClientType | null = null;

export function createRedisClient(): RedisClientType {
  if (_client) return _client;

  const client = createClient({
    url: process.env.REDIS_URL || "redis://127.0.0.1:6381",
    socket: {
      connectTimeout: 3000,
      lazyConnect: true,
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
