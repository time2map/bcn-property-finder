/** Per-IP sliding-window rate limiter (TODO-059: 10 requests per minute). */
export class RateLimiter {
  constructor({ limit, windowMs = 60000, now = () => Date.now() }) {
    this.limit = limit
    this.windowMs = windowMs
    this.now = now
    this.hits = new Map()
  }

  allow(ip) {
    const cutoff = this.now() - this.windowMs
    const recent = (this.hits.get(ip) ?? []).filter((t) => t > cutoff)
    if (recent.length >= this.limit) {
      this.hits.set(ip, recent)
      return false
    }
    recent.push(this.now())
    this.hits.set(ip, recent)
    // Keep the map from growing without bound under many distinct IPs.
    if (this.hits.size > 10000) {
      for (const [key, times] of this.hits) {
        if (times.every((t) => t <= cutoff)) this.hits.delete(key)
      }
    }
    return true
  }
}
