import { parseCutoff, parseLocation, simplifyToSize } from './geo.mjs'

function json(status, body, headers) {
  return { status, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }
}

/**
 * Request handler of the edge API (TODO-059). Transport-agnostic: takes
 * { method, path, query: URLSearchParams, ip } and returns { status, headers, body },
 * so the tests drive it without sockets. server.mjs adapts node:http to this shape.
 *
 * Only the OTP isochrone endpoint is exposed; VITE_OTP_URL points here, so the response
 * keeps the OTP shape the frontend already reads (features[0].geometry).
 */
export function createHandler(config, deps) {
  const { cache, rateLimiter, fetchImpl = fetch } = deps
  const cors = { 'access-control-allow-origin': config.allowedOrigin, vary: 'Origin' }

  let inFlight = 0
  const waiters = []

  // A broken cache (disk full, permissions) must never break answers — fall through to OTP.
  async function cacheGet(key) {
    try {
      return await cache.get(key)
    } catch {
      return null
    }
  }

  function acquireSlot() {
    if (inFlight < config.maxConcurrentUpstream) {
      inFlight++
      return Promise.resolve(true)
    }
    if (waiters.length >= config.maxQueue) return Promise.resolve(false)
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        waiters.splice(waiters.indexOf(grant), 1)
        resolve(false)
      }, config.queueTimeoutMs)
      const grant = () => {
        clearTimeout(timer)
        resolve(true)
      }
      waiters.push(grant)
    })
  }

  function releaseSlot() {
    const next = waiters.shift()
    if (next) next()
    else inFlight--
  }

  async function fetchUpstream(query) {
    const params = new URLSearchParams({
      location: query.location,
      time: query.time,
      cutoff: query.cutoff,
      modes: query.modes,
    })
    const res = await fetchImpl(`${config.otpUrl}/otp/traveltime/isochrone?${params}`, {
      signal: AbortSignal.timeout(config.upstreamTimeoutMs),
    })
    if (!res.ok) throw Object.assign(new Error(`OTP ${res.status}`), { upstreamStatus: res.status })
    const data = await res.json()
    const geometry = data?.features?.[0]?.geometry
    if (geometry?.type !== 'MultiPolygon') throw new Error('OTP: no isochrone in the response')
    return geometry
  }

  return async function handle(request) {
    if (request.method === 'OPTIONS') return { status: 204, headers: cors, body: '' }
    if (request.path === '/healthz') return { status: 200, headers: cors, body: 'ok' }
    if (request.method !== 'GET' || request.path !== '/otp/traveltime/isochrone') {
      return json(404, { error: 'not found' }, cors)
    }
    if (!rateLimiter.allow(request.ip)) return json(429, { error: 'rate limit exceeded' }, cors)

    const location = parseLocation(request.query.get('location'), config.gridDegrees)
    if (!location) return json(400, { error: 'bad location: expected "lat,lng"' }, cors)
    const minutes = parseCutoff(request.query.get('cutoff'), {
      step: config.cutoffStepMinutes,
      min: config.cutoffMinMinutes,
      max: config.cutoffMaxMinutes,
    })
    if (minutes === null) return json(400, { error: 'bad cutoff: expected "PT<minutes>M"' }, cors)
    const modes = request.query.get('modes') ?? 'WALK,TRANSIT'
    if (!/^[A-Z_]+(,[A-Z_]+)*$/.test(modes)) return json(400, { error: 'bad modes' }, cors)
    const time = request.query.get('time') ?? ''
    if (time && !/^[\d-T:.+]+$/.test(time)) return json(400, { error: 'bad time' }, cors)

    // The cache key ignores the departure time on purpose: the frontend always asks for the next
    // Monday at VITE_OTP_DEPARTURE_TIME, and the weekly graph rebuild wipes the cache anyway.
    const cacheKey = `${location[0]},${location[1]}|${minutes}|${modes}`
    const cached = await cacheGet(cacheKey)
    if (cached) {
      return { status: 200, headers: { ...cors, 'content-type': 'application/geo+json', 'x-cache': 'hit' }, body: cached }
    }

    if (!(await acquireSlot())) return json(503, { error: 'server busy, try again' }, cors)
    try {
      // Another request for the same key may have filled the cache while we queued.
      const refetched = await cacheGet(cacheKey)
      if (refetched) {
        return { status: 200, headers: { ...cors, 'content-type': 'application/geo+json', 'x-cache': 'hit' }, body: refetched }
      }
      const geometry = await fetchUpstream({
        location: `${location[0]},${location[1]}`,
        time,
        cutoff: `PT${minutes}M`,
        modes,
      })
      const body = JSON.stringify({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', properties: {}, geometry: simplifyToSize(geometry, config.maxResponseBytes) }],
      })
      await cache.set(cacheKey, body)
      return { status: 200, headers: { ...cors, 'content-type': 'application/geo+json', 'x-cache': 'miss' }, body }
    } catch (err) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        return json(504, { error: 'OTP timed out' }, cors)
      }
      return json(502, { error: String(err?.message ?? err) }, cors)
    } finally {
      releaseSlot()
    }
  }
}
