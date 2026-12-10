import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RateLimiter } from '../lib/rateLimit.mjs'

test('allows up to the limit, then blocks', () => {
  let time = 0
  const limiter = new RateLimiter({ limit: 3, now: () => time })
  assert.ok(limiter.allow('1.1.1.1'))
  assert.ok(limiter.allow('1.1.1.1'))
  assert.ok(limiter.allow('1.1.1.1'))
  assert.equal(limiter.allow('1.1.1.1'), false)
})

test('limits are per IP', () => {
  const limiter = new RateLimiter({ limit: 1, now: () => 0 })
  assert.ok(limiter.allow('1.1.1.1'))
  assert.ok(limiter.allow('2.2.2.2'))
  assert.equal(limiter.allow('1.1.1.1'), false)
})

test('the window slides: old hits stop counting', () => {
  let time = 0
  const limiter = new RateLimiter({ limit: 2, windowMs: 60000, now: () => time })
  assert.ok(limiter.allow('ip'))
  time += 30000
  assert.ok(limiter.allow('ip'))
  assert.equal(limiter.allow('ip'), false)
  time += 31000 // the first hit is now 61 s old
  assert.ok(limiter.allow('ip'))
})
