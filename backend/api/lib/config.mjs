/** Config of the edge API (TODO-059), all from env with defaults matching the Barcelona deployment. */
export function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT ?? 8787),
    otpUrl: (env.OTP_URL ?? 'http://localhost:8080').replace(/\/+$/, ''),
    allowedOrigin: env.ALLOWED_ORIGIN ?? 'https://livability.time2map.com',
    cacheDir: env.CACHE_DIR ?? new URL('./cache', import.meta.url).pathname,
    /** Isochrone answers stay valid until the weekly graph rebuild clears the cache; TTL is a backstop. */
    cacheTtlMs: Number(env.CACHE_TTL_MS ?? 7 * 24 * 60 * 60 * 1000),
    cacheMaxBytes: Number(env.CACHE_MAX_BYTES ?? 200 * 1024 * 1024),
    /** Per-IP sliding window (TODO-059: 10/min). */
    rateLimitPerMinute: Number(env.RATE_LIMIT_PER_MINUTE ?? 10),
    /** Isochrone requests cost ~0.5–2 s of CPU each in OTP; queue the rest. */
    maxConcurrentUpstream: Number(env.MAX_CONCURRENT_UPSTREAM ?? 2),
    maxQueue: Number(env.MAX_QUEUE ?? 16),
    queueTimeoutMs: Number(env.QUEUE_TIMEOUT_MS ?? 30000),
    upstreamTimeoutMs: Number(env.UPSTREAM_TIMEOUT_MS ?? 60000),
    /** Simplify the polygon until the response fits (TODO-059: ≤ 50 KB). */
    maxResponseBytes: Number(env.MAX_RESPONSE_BYTES ?? 50 * 1024),
    /** Cache-key grid for the origin point: 0.0005° ≈ 50 m (TODO-059). */
    gridDegrees: Number(env.ROUND_GRID_DEG ?? 0.0005),
    cutoffStepMinutes: 5,
    cutoffMinMinutes: 5,
    cutoffMaxMinutes: 120,
  }
}
