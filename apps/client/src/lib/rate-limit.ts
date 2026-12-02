import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

/**
 * Resilient Rate Limiter para Gabinete Digital 360°
 * Utiliza Upstash Redis distribuído (@upstash/ratelimit) quando
 * UPSTASH_REDIS_REST_URL e UPSTASH_REDIS_REST_TOKEN estão configurados,
 * com fallback automático para janela deslizante em memória.
 */

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  provider?: "upstash" | "memory";
}

const memoryStore = new Map<string, number[]>();
const upstashLimiters = new Map<string, Ratelimit>();
let cachedRedis: Redis | null | undefined;

function getUpstashRedis(): Redis | null {
  if (cachedRedis !== undefined) return cachedRedis;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    cachedRedis = null;
    return null;
  }
  cachedRedis = new Redis({ url, token });
  return cachedRedis;
}

function getUpstashLimiter(config: RateLimitConfig): Ratelimit | null {
  const redis = getUpstashRedis();
  if (!redis) return null;

  const windowSec = Math.max(1, Math.ceil(config.windowMs / 1000));
  const key = `${config.maxRequests}:${windowSec}`;
  let limiter = upstashLimiters.get(key);
  if (!limiter) {
    limiter = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(config.maxRequests, `${windowSec} s`),
      prefix: "gabinete360:rl",
      analytics: false,
    });
    upstashLimiters.set(key, limiter);
  }
  return limiter;
}

export function checkRateLimit(
  identifier: string,
  config: RateLimitConfig = { windowMs: 10 * 60 * 1000, maxRequests: 20 }
): RateLimitResult {
  const now = Date.now();
  const windowStart = now - config.windowMs;

  const hits = (memoryStore.get(identifier) || []).filter((ts) => ts > windowStart);

  if (hits.length >= config.maxRequests) {
    memoryStore.set(identifier, hits);
    const oldestHit = hits[0] ?? now;
    return {
      allowed: false,
      remaining: 0,
      resetAt: oldestHit + config.windowMs,
      provider: "memory",
    };
  }

  hits.push(now);
  memoryStore.set(identifier, hits);

  return {
    allowed: true,
    remaining: config.maxRequests - hits.length,
    resetAt: now + config.windowMs,
    provider: "memory",
  };
}

export async function checkRateLimitAsync(
  identifier: string,
  config: RateLimitConfig = { windowMs: 10 * 60 * 1000, maxRequests: 20 }
): Promise<RateLimitResult> {
  const limiter = getUpstashLimiter(config);
  if (!limiter) {
    return checkRateLimit(identifier, config);
  }

  try {
    const res = await limiter.limit(identifier);
    return {
      allowed: res.success,
      remaining: res.remaining,
      resetAt: res.reset,
      provider: "upstash",
    };
  } catch (err) {
    console.warn("[RateLimit] Fallback para memória após falha no Redis:", err);
    return checkRateLimit(identifier, config);
  }
}

export function getClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  return headers.get("x-real-ip") || "unknown";
}
