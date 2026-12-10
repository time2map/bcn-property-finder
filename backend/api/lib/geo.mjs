/** Geometry helpers: cache-key rounding and polygon simplification (Ramer–Douglas–Peucker, no deps). */

/** Round a coordinate to the cache grid (0.0005° ≈ 50 m). */
export function roundToGrid(value, grid) {
  return Number((Math.round(value / grid) * grid).toFixed(7))
}

/** Parse "lat,lng" (the OTP `location` format) and snap it to the grid. Returns null when invalid. */
export function parseLocation(raw, grid) {
  const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(raw ?? '')
  if (!m) return null
  const lat = Number(m[1])
  const lng = Number(m[2])
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null
  return [roundToGrid(lat, grid), roundToGrid(lng, grid)]
}

/** Parse an OTP cutoff like "PT45M"; round up to the step and clamp. Returns null when invalid. */
export function parseCutoff(raw, { step, min, max }) {
  const m = /^PT(\d+)M$/.exec(raw ?? '')
  if (!m) return null
  const minutes = Math.ceil(Number(m[1]) / step) * step
  return Math.min(max, Math.max(min, minutes))
}

function perpendicularDistance(p, a, b) {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1])
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq
  const cx = a[0] + t * dx
  const cy = a[1] + t * dy
  return Math.hypot(p[0] - cx, p[1] - cy)
}

/** Ramer–Douglas–Peucker on an open point list. */
export function simplifyLine(points, epsilon) {
  if (points.length < 3) return points
  const keep = new Uint8Array(points.length)
  keep[0] = keep[points.length - 1] = 1
  const stack = [[0, points.length - 1]]
  while (stack.length) {
    const [first, last] = stack.pop()
    let maxDistance = 0
    let index = -1
    for (let i = first + 1; i < last; i++) {
      const d = perpendicularDistance(points[i], points[first], points[last])
      if (d > maxDistance) {
        maxDistance = d
        index = i
      }
    }
    if (index > 0 && maxDistance > epsilon) {
      keep[index] = 1
      stack.push([first, index], [index, last])
    }
  }
  return points.filter((_, i) => keep[i])
}

/** Simplify a closed ring, keeping it closed and valid (≥ 3 distinct points). */
export function simplifyRing(ring, epsilon) {
  if (ring.length <= 4) return ring
  const open = ring.slice(0, -1)
  const simplified = simplifyLine(open, epsilon)
  if (simplified.length < 3) {
    return [open[0], open[Math.floor(open.length / 2)], open[open.length - 1], open[0]]
  }
  return [...simplified, simplified[0]]
}

export function simplifyMultiPolygon(multiPolygon, epsilon) {
  return {
    type: 'MultiPolygon',
    coordinates: multiPolygon.coordinates.map((polygon) =>
      polygon.map((ring) => simplifyRing(ring, epsilon)),
    ),
  }
}

/** Simplify a MultiPolygon until its JSON fits maxBytes; returns the geometry to send. */
export function simplifyToSize(multiPolygon, maxBytes) {
  const fits = (geometry) => JSON.stringify(geometry).length <= maxBytes
  if (fits(multiPolygon)) return multiPolygon
  let simplified = multiPolygon
  for (let epsilon = 0.00005; epsilon <= 0.005; epsilon *= 2) {
    simplified = simplifyMultiPolygon(multiPolygon, epsilon)
    if (fits(simplified)) return simplified
  }
  return simplified
}
