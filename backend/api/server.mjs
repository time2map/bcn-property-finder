import http from 'node:http'
import { loadConfig } from './lib/config.mjs'
import { DiskCache } from './lib/cache.mjs'
import { RateLimiter } from './lib/rateLimit.mjs'
import { createHandler } from './lib/handler.mjs'

const config = loadConfig()
const cache = new DiskCache({
  dir: config.cacheDir,
  ttlMs: config.cacheTtlMs,
  maxBytes: config.cacheMaxBytes,
})
const rateLimiter = new RateLimiter({ limit: config.rateLimitPerMinute })
const handle = createHandler(config, { cache, rateLimiter })

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://internal')
    const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() ?? req.socket.remoteAddress ?? 'unknown'
    const out = await handle({ method: req.method, path: url.pathname, query: url.searchParams, ip })
    res.writeHead(out.status, out.headers)
    res.end(out.body)
  } catch (err) {
    res.writeHead(500, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: String(err?.message ?? err) }))
  }
})

server.listen(config.port, () => {
  console.log(`edge API on :${config.port}, OTP at ${config.otpUrl}, cache in ${config.cacheDir}`)
})
