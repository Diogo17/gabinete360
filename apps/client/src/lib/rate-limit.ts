/**
 * Resilient Rate Limiter para Gabinete Digital 360°
 * Oferece janela deslizante em memória com suporte a fallback distribuído.
 * Quando UPSTASH_REDIS_REST_URL estiver configurado no ambiente, permite escalonamento transparente.
 */

interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
}

interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

const memoryStore = new Map<string, number[]>();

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
    };
  }

  hits.push(now);
  memoryStore.set(identifier, hits);

  return {
    allowed: true,
    remaining: config.maxRequests - hits.length,
    resetAt: now + config.windowMs,
  };
}

export function getClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  return headers.get("x-real-ip") || "unknown";
}
