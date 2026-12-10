import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DiskCache } from '../lib/cache.mjs'

async function withCache(options, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'api-cache-'))
  let time = 1_000_000
  const cache = new DiskCache({ dir, ttlMs: 1000, maxBytes: 1000, now: () => time, ...options })
  try {
    await fn(cache, { advance: (ms) => (time += ms), now: () => time, dir })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('set/get roundtrip from memory and from disk', async () => {
  await withCache({}, async (cache, { now, dir }) => {
    await cache.set('key', '{"a":1}')
    assert.equal(await cache.get('key'), '{"a":1}')
    // A fresh instance sees only the disk level.
    const cold = new DiskCache({ dir, ttlMs: 1000, maxBytes: 1000, now })
    assert.equal(await cold.get('key'), '{"a":1}')
  })
})

test('entries expire after the TTL', async () => {
  await withCache({}, async (cache, { advance }) => {
    await cache.set('key', 'body')
    advance(999)
    assert.equal(await cache.get('key'), 'body')
    advance(2)
    assert.equal(await cache.get('key'), null)
  })
})

test('unknown keys return null', async () => {
  await withCache({}, async (cache) => {
    assert.equal(await cache.get('nope'), null)
  })
})

test('disk eviction removes the oldest entries over maxBytes', async () => {
  await withCache({ maxBytes: 250 }, async (cache, { advance, now }) => {
    for (let i = 0; i < 5; i++) {
      await cache.set(`key-${i}`, 'x'.repeat(100))
      advance(10)
    }
    const cold = new DiskCache({ dir: cache.dir, ttlMs: 100000, maxBytes: 1000, now })
    assert.equal(await cold.get('key-0'), null)
    assert.equal(await cold.get('key-1'), null)
    assert.equal(await cold.get('key-4'), 'x'.repeat(100))
  })
})

test('memory eviction caps the entry count', async () => {
  await withCache({ maxEntries: 2 }, async (cache) => {
    await cache.set('a', '1')
    await cache.set('b', '2')
    await cache.set('c', '3')
    assert.equal(cache.memory.size, 2)
  })
})

test('clear wipes memory and disk', async () => {
  await withCache({}, async (cache) => {
    await cache.set('key', 'body')
    await cache.clear()
    assert.equal(await cache.get('key'), null)
  })
})
