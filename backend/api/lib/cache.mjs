import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

function hashKey(key) {
  return createHash('sha256').update(key).digest('hex')
}

/**
 * Two-level cache for isochrone responses: an in-memory Map (capped by entry count) backed by
 * files on disk (capped by total bytes, oldest-first eviction). Entries expire after ttlMs.
 * The weekly graph rebuild wipes the directory (deploy/update-graph.sh).
 */
export class DiskCache {
  constructor({ dir, ttlMs, maxBytes, maxEntries = 1000, now = () => Date.now() }) {
    this.dir = dir
    this.ttlMs = ttlMs
    this.maxBytes = maxBytes
    this.maxEntries = maxEntries
    this.now = now
    this.memory = new Map()
  }

  async get(key) {
    const id = hashKey(key)
    const hit = this.memory.get(id)
    if (hit && this.now() - hit.time < this.ttlMs) return hit.body
    if (hit) this.memory.delete(id)
    try {
      const file = join(this.dir, `${id}.json`)
      // The write time is stored in the file (first line), so the TTL works on this.now(),
      // not on filesystem mtimes.
      const raw = await readFile(file, 'utf8')
      const newline = raw.indexOf('\n')
      if (newline < 0 || this.now() - Number(raw.slice(0, newline)) >= this.ttlMs) {
        await rm(file, { force: true })
        return null
      }
      const body = raw.slice(newline + 1)
      this.#remember(id, body)
      return body
    } catch {
      return null
    }
  }

  async set(key, body) {
    const id = hashKey(key)
    this.#remember(id, body)
    try {
      await mkdir(this.dir, { recursive: true })
      const file = join(this.dir, `${id}.json`)
      await writeFile(`${file}.tmp`, `${this.now()}\n${body}`)
      await rename(`${file}.tmp`, file)
      await this.#evict()
    } catch {
      // A broken disk cache must not break answers; memory still works.
    }
  }

  /** Wipe both levels (after a graph rebuild). */
  async clear() {
    this.memory.clear()
    await rm(this.dir, { recursive: true, force: true })
  }

  #remember(id, body) {
    this.memory.delete(id)
    this.memory.set(id, { time: this.now(), body })
    while (this.memory.size > this.maxEntries) {
      this.memory.delete(this.memory.keys().next().value)
    }
  }

  async #evict() {
    const entries = await Promise.all(
      (await readdir(this.dir))
        .filter((name) => name.endsWith('.json'))
        .map(async (name) => {
          const info = await stat(join(this.dir, name))
          return { name, size: info.size, mtime: info.mtimeMs }
        }),
    )
    let total = entries.reduce((sum, e) => sum + e.size, 0)
    entries.sort((a, b) => a.mtime - b.mtime)
    for (const entry of entries) {
      if (total <= this.maxBytes) break
      await rm(join(this.dir, entry.name), { force: true })
      total -= entry.size
    }
  }
}
