// Only reusable public tiles are eligible. Search terms, metadata and
// signed URLs never enter the database. A changed layer URL is a new key.
const day = 86400000
export function tileURL(url) {
  return /^https:\/\/(?:3d\.geo\.admin\.ch\/ch\.swisstopo\.(?:terrain|swissbuildings3d|vegetation)\.3d\/[\w./-]+\.(?:terrain|b3dm|i3dm)|wmts\.geo\.admin\.ch\/1\.0\.0\/ch\.swisstopo\.(?:swissimage|pixelkarte-farbe)\/[\w./-]+\.jpeg|vectortiles\d+\.geo\.admin\.ch\/tiles\/ch\.swisstopo\.base\.vt\/[\w./-]+\.pbf)(?:\?v=[\w.-]+)?$/.test(
    url,
  )
}

export function lifetime(headers, now = Date.now()) {
  const control = headers.get('Cache-Control') ?? ''
  if (/no-store|no-cache/i.test(control) || headers.get('Vary') === '*') return 0
  const date = Date.parse(headers.get('Date'))
  const age = Math.max(
    0,
    Number(headers.get('Age')) * 1000 || 0,
    Number.isFinite(date) ? now - date : 0,
  )
  const max = control.match(/(?:^|,)\s*max-age\s*=\s*"?(\d+)/i)
  const expires = headers.get('Expires')
  // Fall back to a single day for versioned tiles with no freshness hint.
  const ttl = max ? Number(max[1]) * 1000 - age : expires === null ? day : Infinity
  const remaining = expires === null ? Infinity : Date.parse(expires) - now
  return Math.max(0, Math.min(7 * day, ttl, remaining)) || 0
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function openTiles(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    const timer = setTimeout(unavailable, 1800)
    let failed = false
    function unavailable() {
      failed = true
      clearTimeout(timer)
      reject(new Error('Kachelspeicher nicht verfügbar'))
    }
    request.onblocked = request.onerror = unavailable
    request.onupgradeneeded = () => {
      const db = request.result
      db.createObjectStore('tiles')
      const entries = db.createObjectStore('entries', { keyPath: 'url' })
      entries.createIndex('saved', 'saved')
      entries.createIndex('expires', 'expires')
      db.createObjectStore('usage')
    }
    request.onsuccess = () => {
      clearTimeout(timer)
      const db = request.result
      if (failed) db.close()
      else resolve(db)
    }
  })
}

// Keep only raw responses on disk, never a GPU handle or decoded mesh.
// Index, bytes and usage change atomically even in two tabs. A separate
// index lets quota eviction scan metadata without loading the image blobs.
export class TileCache {
  constructor({
    name = 'trapanotto-flight-simulator-tiles',
    limit = 384 * 1024 * 1024,
    maxTiles = 8000,
  } = {}) {
    this.limit = limit
    this.maxTiles = maxTiles
    this.size = this.count = 0
    this.ready = openTiles(name)
      .then(async (db) => {
        db.onversionchange = () => {
          db.close()
          this.unavailable = true
        }
        await this.change(db)
        return db
      })
      .catch(() => {
        this.unavailable = true
        return null
      })
  }
  async read(url, { allowStale = false } = {}) {
    const db = await this.ready
    if (!db || this.unavailable) return
    const tx = db.transaction(['entries', 'tiles'])
    const row = await result(tx.objectStore('entries').get(url))
    if (!row) return
    const expired = row.expires <= Date.now()
    if (expired && !allowStale) return
    const data = await result(tx.objectStore('tiles').get(url))
    if (data?.size === row.size) {
      if (!expired) return { data, expires: row.expires }
      if (allowStale) return { data, expires: row.expires, stale: true }
    }
  }
  async write(url, data, expires) {
    if (
      this.unavailable ||
      !data.size ||
      data.size > Math.min(8 * 1024 * 1024, this.limit) ||
      !tileURL(url)
    )
      return
    const db = await this.ready
    if (db && expires > Date.now())
      await this.change(db, { url, size: data.size, expires, saved: Date.now() }, data)
  }
  async clear() {
    const db = await this.ready
    if (db) await this.change(db, null)
  }
  change(db, row, data = undefined) {
    return /** @type {Promise<void>} */ (
      new Promise((resolve, reject) => {
        const tx = db.transaction(['entries', 'tiles', 'usage'], 'readwrite')
        const entries = tx.objectStore('entries'),
          tiles = tx.objectStore('tiles'),
          usage = tx.objectStore('usage')
        let totals = { size: 0, count: 0 }
        tx.oncomplete = () => {
          Object.assign(this, totals)
          resolve()
        }
        tx.onabort = () => reject(tx.error)
        if (row === null) {
          entries.clear()
          tiles.clear()
          usage.clear()
          return
        }
        const current = usage.get('total')
        current.onsuccess = () => {
          totals = current.result ?? totals
          if (!row) {
            remove('expires', IDBKeyRange.upperBound(Date.now()), () => true, trim)
            return
          }
          const before = entries.get(row.url)
          before.onsuccess = () => {
            totals.size += row.size - (before.result?.size ?? 0)
            if (!before.result) totals.count++
            entries.put(row)
            tiles.put(data, row.url)
            trim()
          }
        }
        function remove(index, range, more, done) {
          const scan = entries.index(index).openCursor(range)
          scan.onsuccess = () => {
            const cursor = scan.result
            if (!cursor || !more()) return done()
            totals.size -= cursor.value.size
            totals.count--
            tiles.delete(cursor.primaryKey)
            cursor.delete()
            cursor.continue()
          }
        }
        const trim = () => {
          const full = () => totals.size > this.limit || totals.count > this.maxTiles
          const commit = () => usage.put(totals, 'total')
          if (full()) remove('saved', null, full, commit)
          else commit()
        }
      })
    )
  }
}
