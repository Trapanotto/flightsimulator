import { lifetime, tileURL } from './tile-cache.js'
// One queue for the 3D view, moving map and route planner. Keep the byte
// counter at the Fetch boundary: browsers can satisfy it from their HTTP
// cache and decompress the body. It is not a measure of billable traffic.
const priorityOrder = ['runway', 'high', 'auto', 'low']
function family(url) {
  if (url.includes('terrain.3d')) return 'terrain'
  if (url.includes('swissimage')) return 'images'
  if (url.includes('swissbuildings') || url.includes('vegetation') || url.endsWith('.pbf'))
    return 'city'
  return 'maps'
}

export class GeoStream {
  /**
   * @param {(url: string, options?: any) => Promise<Response>} send
   * @param {{ disk?: any, limit?: number, rate?: number, clock?: () => number }} [opts]
   */
  constructor(
    send,
    { disk, limit = 64 * 1024 * 1024, rate = 48, clock = () => performance.now() } = {},
  ) {
    this.send = send
    this.disk = disk
    this.diskHits = this.diskSaved = this.diskErrors = 0
    this.limit = limit
    this.maxEntries = 2400
    this.rate = rate
    this.clock = clock
    this.mode = 'auto'
    this.cache = new Map()
    this.size = 0
    this.active = new Set()
    this.pending = new Map()
    this.queues = priorityOrder.map(() => [])
    this.failures = {}
    this.totals = { terrain: 0, images: 0, city: 0, maps: 0 }
    this.bytes = this.hits = this.saved = this.errorCount = this.requests = this.joined = 0
    this.blockedUntil = 0
    this.delayUntil = 0
    this.backoff = 4000
    this.last = this.clock()
    this.tokens = 12
    this.latency = 0
  }
  get blocked() {
    return this.clock() < this.blockedUntil
  }
  resetBlocked() {
    this.blockedUntil = 0
  }
  get paced() {
    return this.mode === 'eco' || this.latency > 820
  }
  get cooldown() {
    return Math.max(0, Math.ceil((this.delayUntil - this.clock()) / 1000))
  }
  get waiting() {
    return this.queues.reduce((n, q) => n + q.length, 0)
  }
  stats() {
    return {
      bytes: this.bytes,
      groups: { ...this.totals },
      saved: this.saved,
      hits: this.hits,
      shared: this.joined,
      diskHits: this.diskHits,
      diskSaved: this.diskSaved,
      diskErrors: this.diskErrors,
      diskSize: this.disk?.size ?? 0,
      diskCount: this.disk?.count ?? 0,
      diskLimit: this.disk?.limit ?? 0,
      diskUnavailable: !this.disk || this.disk.unavailable,
      requests: this.requests,
      errors: this.errorCount,
      failures: { ...this.failures },
      cached: this.cache.size,
      capacity: this.limit,
      size: this.size,
      waiting: this.waiting,
      active: this.active.size,
      latency: Math.round(this.latency),
      paced: this.paced,
      cooldown: this.cooldown,
      blocked: this.blocked,
    }
  }
  read(url) {
    const item = this.cache.get(url)
    if (!item) return
    this.cache.delete(url)
    if (item.until <= this.clock()) {
      this.size -= item.data.size
      return
    }
    this.cache.set(url, item)
    this.hits++
    this.saved += item.data.size
    return item.data
  }
  setMemoryLimit(limit, maxEntries = 2400) {
    this.limit = limit
    this.maxEntries = maxEntries
    while (this.size > this.limit || this.cache.size > this.maxEntries) {
      const key = this.cache.keys().next().value
      this.size -= this.cache.get(key).data.size
      this.cache.delete(key)
    }
  }
  keep(url, data, ttl) {
    if (
      !data.size ||
      data.size > Math.min(this.limit, 3 * 1024 * 1024) ||
      url.includes('SearchServer') ||
      url.endsWith('.json') ||
      ttl <= 0
    )
      return
    const remaining = Math.min(600000, ttl)
    while (this.size + data.size > this.limit || this.cache.size >= this.maxEntries) {
      const key = this.cache.keys().next().value
      this.size -= this.cache.get(key).data.size
      this.cache.delete(key)
    }
    this.size += data.size
    this.cache.set(url, { data, until: this.clock() + remaining })
  }
  cancel(job, reason) {
    for (const c of job.users) c.finish(null, reason)
    if (this.active.has(job)) job.ctrl.abort()
    else this.drop(job)
  }
  drop(job) {
    if (this.pending.get(job.url) === job) this.pending.delete(job.url)
    const list = this.queues[job.rank]
    const i = list.indexOf(job)
    if (i >= 0) list.splice(i, 1)
  }
  async request(url, signal, priority = 'auto') {
    signal?.throwIfAborted()
    const cached = this.read(url)
    if (cached) return new Response(cached)
    const lookup = this.disk && !this.disk.unavailable && tileURL(url)
    if (!lookup && (this.blocked || this.cooldown)) throw Error('Anfragen pausiert')
    const rank = priorityOrder.indexOf(priority)
    if (rank < 0) throw Error('Unbekannte Priorität')
    let job = this.pending.get(url)
    const first = !job
    if (first) {
      job = { url, rank, ctrl: new AbortController(), users: new Set(), reading: !!lookup }
      this.pending.set(url, job)
    } else {
      this.joined++
      if (rank < job.rank && !this.active.has(job)) {
        if (!job.reading) {
          const q = this.queues[job.rank]
          q.splice(q.indexOf(job), 1)
          this.queues[rank].push(job)
        }
        job.rank = rank
      }
    }
    return new Promise((resolve, reject) => {
      const user = {
        finish: (blob, error) => {
          signal?.removeEventListener('abort', abort)
          job.users.delete(user)
          if (error) reject(error)
          else resolve(new Response(blob))
        },
      }
      const abort = () => {
        user.finish(null, signal.reason)
        if (!job.users.size) {
          this.drop(job)
          job.ctrl.abort()
        }
      }
      job.users.add(user)
      signal?.addEventListener('abort', abort, { once: true })
      if (first) this.route(job)
    })
  }
  async route(job) {
    // Local reads have their own path. They neither spend a network token
    // nor block the connection slots needed by a missing tile.
    if (job.reading) {
      let hit
      try {
        hit = await this.disk.read(job.url, { allowStale: true })
      } catch {
        this.diskErrors++
      }
      job.reading = false
      if (this.pending.get(job.url) !== job) return
      if (hit && hit.expires > Date.now()) {
        this.diskHits++
        this.diskSaved += hit.data.size
        this.keep(job.url, hit.data, hit.expires - Date.now())
        this.drop(job)
        for (const u of job.users) u.finish(hit.data)
        return
      }
      if (hit?.data) job.stale = hit.data
    }
    if (this.blocked || this.cooldown) {
      if (job.stale) {
        this.diskHits++
        this.diskSaved += job.stale.size
        this.drop(job)
        for (const u of job.users) u.finish(job.stale)
        return
      }
      return this.cancel(job, Error('Anfragen pausiert'))
    }
    this.queues[job.rank].push(job)
    this.pump()
  }
  pump() {
    if (this.blocked || this.cooldown) return
    const max = this.paced ? 5 : 12
    const rate = this.paced ? this.rate * 0.42 : this.rate
    const time = this.clock()
    this.tokens = Math.min(max, this.tokens + ((time - this.last) * rate) / 1000)
    this.last = time
    while (this.active.size < max && this.waiting) {
      const list = this.queues.find((q) => q.length)
      // Leave capacity for altitude and surface data ahead of imagery.
      if (list === this.queues[3] && this.active.size >= max - 2) return
      if (this.tokens < 1) {
        this.timer ??= setTimeout(
          () => {
            this.timer = null
            this.pump()
          },
          Math.max(1, Math.ceil(((1 - this.tokens) * 1000) / rate)),
        )
        return
      }
      this.tokens--
      this.start(list.shift())
    }
  }
  async start(job) {
    this.active.add(job)
    this.requests++
    const start = this.clock()
    try {
      const res = await this.send(job.url, {
        signal: AbortSignal.any([job.ctrl.signal, AbortSignal.timeout(18000)]),
        priority: priorityOrder[Math.max(1, job.rank)],
      })
      if (res.status === 403 || res.status === 429) {
        if (res.status === 403) this.blockedUntil = this.clock() + 180000
        else if (!this.cooldown) {
          this.backoff = Math.min(this.backoff * 2, 120000)
          const h = res.headers.get('Retry-After')
          const wait = Number(h) * 1000 || Date.parse(h) - Date.now() || 0
          this.delayUntil = this.clock() + Math.max(this.backoff, wait)
        }
        const reason = Error('Geodaten HTTP ' + res.status)
        for (const other of this.pending.values())
          if (other !== job && !other.reading) this.cancel(other, reason)
      }
      if (!res.ok) throw Error('Geodaten HTTP ' + res.status)
      const data = await res.blob()
      job.ctrl.signal.throwIfAborted()
      const elapsed = this.clock() - start
      this.latency = this.latency ? this.latency * 0.9 + elapsed * 0.1 : elapsed
      if (this.clock() > this.delayUntil + 60000) this.backoff = 4000
      this.bytes += data.size
      this.totals[family(job.url)] += data.size
      const ttl = lifetime(res.headers)
      this.keep(job.url, data, ttl)
      if (
        this.disk &&
        ttl > 0 &&
        res.status === 200 &&
        (res.url === job.url || res.headers.has('Cache-Control')) &&
        tileURL(job.url)
      ) {
        this.disk.write(job.url, data, Date.now() + ttl).catch(() => {
          this.diskErrors++
        })
      }
      for (const u of job.users) u.finish(data)
    } catch (err) {
      if (!job.ctrl.signal.aborted) {
        if (job.stale) {
          this.diskHits++
          this.diskSaved += job.stale.size
          for (const u of job.users) u.finish(job.stale)
          return
        }
        this.errorCount++
        const key = family(job.url) + ' ' + (err.message?.match(/HTTP (\d+)/)?.[1] ?? err.name)
        this.failures[key] = (this.failures[key] ?? 0) + 1
      }
      for (const u of job.users) u.finish(null, err)
    } finally {
      this.drop(job)
      this.active.delete(job)
      this.pump()
    }
  }
}
