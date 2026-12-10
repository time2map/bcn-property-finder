import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from '../lib/handler.mjs'
import { DiskCache } from '../lib/cache.mjs'
import { RateLimiter } from '../lib/rateLimit.mjs'

const CONFIG = {
  otpUrl: 'http://otp:8080',
  allowedOrigin: 'https://livability.time2map.com',
  cacheTtlMs: 60000,
  cacheMaxBytes: 1000000,
  maxConcurrentUpstream: 1,
  maxQueue: 4,
  queueTimeoutMs: 50,
  upstreamTimeoutMs: 1000,
  maxResponseBytes: 50000,
  gridDegrees: 0.0005,
  cutoffStepMinutes: 5,
  cutoffMinMinutes: 5,
  cutoffMaxMinutes: 120,
}

const ISOCHRONE = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    properties: {},
    geometry: { type: 'MultiPolygon', coordinates: [[[[2.17, 41.387], [2.18, 41.387], [2.18, 41.39], [2.17, 41.387]]]] },
  }],
}

function otpOk(body = ISOCHRONE) {
  return async () => ({ ok: true, json: async () => body })
}

async function makeHandler({ fetchImpl = otpOk(), rateLimit = 100, config = {} } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'api-handler-'))
  const cache = new DiskCache({ dir, ttlMs: 60000, maxBytes: 1000000 })
  const handler = createHandler({ ...CONFIG, ...config }, {
    cache,
    rateLimiter: new RateLimiter({ limit: rateLimit }),
    fetchImpl,
  })
  return { handler, dir }
}

function request(params, overrides = {}) {
  return {
    method: 'GET',
    path: '/otp/traveltime/isochrone',
    query: new URLSearchParams({ location: '41.3870011,2.1700501', cutoff: 'PT45M', modes: 'WALK,TRANSIT', ...params }),
    ip: '1.1.1.1',
    ...overrides,
  }
}

test('serves an isochrone in the OTP shape, with CORS', async (t) => {
  const { handler, dir } = await makeHandler()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const res = await handler(request())
  assert.equal(res.status, 200)
  assert.equal(res.headers['access-control-allow-origin'], 'https://livability.time2map.com')
  assert.equal(res.headers['x-cache'], 'miss')
  const body = JSON.parse(res.body)
  assert.equal(body.features[0].geometry.type, 'MultiPolygon')
})

test('second identical request is a cache hit and does not call OTP', async (t) => {
  let calls = 0
  const { handler, dir } = await makeHandler({
    fetchImpl: async () => {
      calls++
      return { ok: true, json: async () => ISOCHRONE }
    },
  })
  t.after(() => rm(dir, { recursive: true, force: true }))
  await handler(request())
  // A different raw point inside the same ~50 m grid cell and the same rounded cutoff hit the cache.
  const res = await handler(request({ location: '41.387002,2.170049', cutoff: 'PT44M' }))
  assert.equal(res.headers['x-cache'], 'hit')
  assert.equal(calls, 1)
})

test('rejects unknown paths and methods', async (t) => {
  const { handler, dir } = await makeHandler()
  t.after(() => rm(dir, { recursive: true, force: true }))
  assert.equal((await handler(request({}, { path: '/otp/routers/default/plan' }))).status, 404)
  assert.equal((await handler(request({}, { method: 'POST' }))).status, 404)
  assert.equal((await handler(request({}, { path: '/healthz' }))).status, 200)
})

test('OPTIONS preflight answers 204 with CORS', async (t) => {
  const { handler, dir } = await makeHandler()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const res = await handler(request({}, { method: 'OPTIONS' }))
  assert.equal(res.status, 204)
  assert.equal(res.headers['access-control-allow-origin'], 'https://livability.time2map.com')
})

test('validates location, cutoff and modes', async (t) => {
  const { handler, dir } = await makeHandler()
  t.after(() => rm(dir, { recursive: true, force: true }))
  assert.equal((await handler(request({ location: 'junk' }))).status, 400)
  assert.equal((await handler(request({ cutoff: 'PT1H' }))).status, 400)
  assert.equal((await handler(request({ modes: 'WALK;DROP' }))).status, 400)
})

test('rate limit: 429 over the limit, other IPs unaffected', async (t) => {
  const { handler, dir } = await makeHandler({ rateLimit: 2 })
  t.after(() => rm(dir, { recursive: true, force: true }))
  await handler(request())
  await handler(request())
  assert.equal((await handler(request())).status, 429)
  assert.equal((await handler(request({}, { ip: '2.2.2.2' }))).status, 200)
})

test('maps upstream errors: HTTP error → 502, no geometry → 502', async (t) => {
  const failing = await makeHandler({ fetchImpl: async () => ({ ok: false, status: 500 }) })
  t.after(() => rm(failing.dir, { recursive: true, force: true }))
  assert.equal((await failing.handler(request())).status, 502)

  const empty = await makeHandler({ fetchImpl: otpOk({ features: [] }) })
  t.after(() => rm(empty.dir, { recursive: true, force: true }))
  assert.equal((await empty.handler(request())).status, 502)
})

test('maps an upstream timeout to 504', async (t) => {
  const timeout = new Error('timed out')
  timeout.name = 'TimeoutError'
  const { handler, dir } = await makeHandler({ fetchImpl: async () => { throw timeout } })
  t.after(() => rm(dir, { recursive: true, force: true }))
  assert.equal((await handler(request())).status, 504)
})

test('a broken cache does not break answers', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'api-handler-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const cache = new DiskCache({ dir: join(dir, 'missing', 'deep'), ttlMs: 60000, maxBytes: 1000 })
  cache.get = async () => { throw new Error('disk on fire') }
  const handler = createHandler(CONFIG, { cache, rateLimiter: new RateLimiter({ limit: 10 }), fetchImpl: otpOk() })
  const res = await handler(request())
  assert.equal(res.status, 200)
})
