import { photoURL } from './photo-url.js'
import { anisotropyInfo } from '../engine/gl.js'
import { getQualityTier } from '../core/quality.js'

// The finest terrain tile carries roughly 0.6 m per pixel. Close to the
// ground, assemble the next one or two photo levels (down to 0.15 m) into
// one texture. Geometry, water masks and the original photo stay untouched.
export function fineLevel(tile, distance, speed, quality) {
  if (!quality || !tile.tex) return 0
  if (distance < 1.7 * tile.h && speed < 90) return quality >= 2 ? 2 : 1
  if (distance < (speed > 120 ? 2.6 : 4.6) * tile.h) return 1
  return 0
}

export class FinePhotos {
  constructor(gl, request) {
    this.gl = gl
    this.request = request
    this.active = 0
    this.tiles = new Set()
    this.speed = 0
    this.last = null
    this._wanted = []
  }
  update(world, cam, quality, now) {
    const [x, y, z] = cam.pos
    if (this.last) {
      const dt = (now - this.last.now) / 1000
      if (dt > 0.05) {
        const v = Math.hypot(x - this.last.x, z - this.last.z) / dt
        this.speed = v > 600 ? 0 : this.speed * 0.6 + v * 0.4
        this.last.x = x
        this.last.z = z
        this.last.now = now
      }
    } else this.last = { x, z, now }
    const wanted = this._wanted
    wanted.length = 0
    const tier = getQualityTier(quality)
    const finest = tier.maxTerrainZ
    const calm = !world.stream.paced && !world.stream.blocked && !world.stream.cooldown
    const maxActive = world.lowPower ? 1 : tier.finePhotoConcurrency
    const canFetch = calm && world.active === 0 && this.active < maxActive
    const levelCap = world.lowPower ? 1 : 2
    for (const t of world.drawList) {
      if (t.z !== finest || !t.terrain) continue
      t.fineSeen = now
      if (!canFetch || t.refining || t.fineRetry > now) continue
      const dx = Math.max(t.x0 - x, 0, x - t.x0 - t.w),
        dz = Math.max(t.z0 - z, 0, z - t.z0 - t.h),
        dy = Math.max(0, y - t.terrain.high)
      const distance = Math.hypot(dx, dz, dy)
      const level = Math.min(levelCap, fineLevel(t, distance, this.speed, quality))
      if (level > (t.fine?.level ?? 0)) wanted.push([distance, t, level])
    }
    if (canFetch && wanted.length) {
      wanted.sort((a, b) => a[0] - b[0])
      // Elevation and base imagery always go first.
      for (const [, t, level] of wanted) {
        if (this.active >= maxActive) break
        this.load(world, t, level)
      }
    }
    for (const t of this.tiles) if (now - (t.fineSeen ?? 0) > 9000) this.release(t)
  }
  async load(world, t, level) {
    this.active++
    const controller = (t.refining = new AbortController())
    const { signal } = controller
    const n = 1 << level
    let images = []
    try {
      const jobs = []
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++)
          jobs.push(
            this.request(photoURL(t.z + level, t.x * n + i, t.y * n + j), signal, 'low')
              .then((r) => r.blob())
              .then((b) => createImageBitmap(b)),
          )
      const results = await Promise.allSettled(jobs)
      for (const r of results) if (r.status === 'fulfilled') images.push(r.value)
      if (signal.aborted) return
      if (images.length < jobs.length) {
        t.fineRetry = performance.now() + 60000
        return
      }
      const list = images
      images = []
      world.uploads.push(
        30,
        () => {
          if (!signal.aborted && world.nodes.has(t.key)) this.assemble(t, level, n, list)
          for (const image of list) image.close()
        },
        () => {
          for (const image of list) image.close()
        },
        'fine:' + t.key,
        level === 2 ? 4 : 2,
      )
    } finally {
      for (const image of images) image.close()
      this.active--
      t.refining = null
    }
  }
  assemble(t, level, n, images) {
    const gl = this.gl
    const size = images[0].width
    const tex = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texStorage2D(gl.TEXTURE_2D, Math.log2(size * n) + 1, gl.RGBA8, size * n, size * n)
    images.forEach((image, i) =>
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        (i % n) * size,
        Math.floor(i / n) * size,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        image,
      ),
    )
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
    const aniso = anisotropyInfo(gl)
    if (aniso)
      gl.texParameterf(gl.TEXTURE_2D, aniso.ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, aniso.level))
    if (t.fine?.under) gl.deleteTexture(t.fine.under)
    t.fine = { tex, level, time: performance.now(), under: t.fine?.tex ?? null }
    this.tiles.add(t)
  }
  release(t) {
    t.refining?.abort()
    if (t.fine) {
      this.gl.deleteTexture(t.fine.tex)
      if (t.fine.under) this.gl.deleteTexture(t.fine.under)
      t.fine = null
    }
    this.tiles.delete(t)
  }
}
