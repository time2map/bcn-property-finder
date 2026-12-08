import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCutoff, parseLocation, roundToGrid, simplifyLine, simplifyRing, simplifyToSize } from '../lib/geo.mjs'

const CUTOFF = { step: 5, min: 5, max: 120 }

test('roundToGrid snaps to the ~50 m grid', () => {
  assert.equal(roundToGrid(41.3870011, 0.0005), 41.387)
  assert.equal(roundToGrid(2.1700501, 0.0005), 2.17)
})

test('parseLocation accepts "lat,lng" and rounds both', () => {
  assert.deepEqual(parseLocation('41.3870011,2.1700501', 0.0005), [41.387, 2.17])
})

test('parseLocation rejects garbage and out-of-range values', () => {
  assert.equal(parseLocation('abc', 0.0005), null)
  assert.equal(parseLocation('41.38', 0.0005), null)
  assert.equal(parseLocation('91,2.17', 0.0005), null)
  assert.equal(parseLocation('41.38,181', 0.0005), null)
  assert.equal(parseLocation(null, 0.0005), null)
})

test('parseCutoff rounds up to the step and clamps to the range', () => {
  assert.equal(parseCutoff('PT45M', CUTOFF), 45)
  assert.equal(parseCutoff('PT46M', CUTOFF), 50)
  assert.equal(parseCutoff('PT1M', CUTOFF), 5)
  assert.equal(parseCutoff('PT600M', CUTOFF), 120)
  assert.equal(parseCutoff('PT1H', CUTOFF), null)
  assert.equal(parseCutoff('45', CUTOFF), null)
  assert.equal(parseCutoff(null, CUTOFF), null)
})

test('simplifyLine drops collinear points and keeps the shape', () => {
  const line = [[0, 0], [1, 0.000001], [2, 0], [2, 1], [0, 1]]
  assert.deepEqual(simplifyLine(line, 0.001), [[0, 0], [2, 0], [2, 1], [0, 1]])
})

test('simplifyLine keeps a corner that exceeds epsilon', () => {
  const line = [[0, 0], [1, 1], [2, 0]]
  assert.equal(simplifyLine(line, 0.5).length, 3)
  assert.equal(simplifyLine(line, 2).length, 2)
})

test('simplifyRing keeps rings closed and valid', () => {
  const ring = [[0, 0], [1, 0.000001], [2, 0], [2, 2], [0, 2], [0, 0]]
  const out = simplifyRing(ring, 0.001)
  assert.deepEqual(out[0], out[out.length - 1])
  assert.ok(out.length >= 4)
})

test('simplifyRing never returns a degenerate ring', () => {
  const ring = [[0, 0], [1, 0], [2, 0], [3, 0], [0, 0]]
  const out = simplifyRing(ring, 10)
  assert.ok(out.length >= 4)
  assert.deepEqual(out[0], out[out.length - 1])
})

function square(size, steps) {
  const ring = []
  for (let i = 0; i <= steps; i++) ring.push([(i / steps) * size, 0])
  for (let i = 1; i <= steps; i++) ring.push([size, (i / steps) * size])
  for (let i = 1; i <= steps; i++) ring.push([size - (i / steps) * size, size])
  for (let i = 1; i < steps; i++) ring.push([0, size - (i / steps) * size])
  ring.push([0, 0])
  return { type: 'MultiPolygon', coordinates: [[ring]] }
}

test('simplifyToSize returns the input when it already fits', () => {
  const geometry = square(1, 4)
  assert.equal(simplifyToSize(geometry, 100000), geometry)
})

test('simplifyToSize shrinks an oversized polygon under the limit', () => {
  const geometry = square(1, 200)
  const maxBytes = 2000
  assert.ok(JSON.stringify(geometry).length > maxBytes)
  const out = simplifyToSize(geometry, maxBytes)
  assert.ok(JSON.stringify(out).length <= maxBytes)
  assert.equal(out.type, 'MultiPolygon')
})
