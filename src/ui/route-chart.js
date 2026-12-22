import { clamp, step, localGrid } from '../engine/math.js'
import { request, photoURL } from '../world/world.js'

export function canvasFrame(canvas) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    dpr = Math.min(devicePixelRatio * 1.35, 2)
  const cx = Math.round(w * dpr),
    cy = Math.round(h * dpr)
  if (canvas.width !== cx || canvas.height !== cy) {
    canvas.width = cx
    canvas.height = cy
  }
  const c = canvas.getContext('2d')
  c.setTransform(dpr, 0, 0, dpr, 0, 0)
  c.clearRect(0, 0, w, h)
  return { c, w, h }
}
export function plot(c, points, color, width, fill = false) {
  if (!points.length) return
  c.beginPath()
  for (const [x, y] of points) c.lineTo(x, y)
  c.lineCap = c.lineJoin = 'round'
  if (fill) {
    c.fillStyle = color
    c.fill()
  } else {
    c.lineWidth = width
    c.strokeStyle = color
    c.stroke()
  }
}
function tag(c, s, x, y, bg, active = false) {
  c.font = 'bold 12px "Inter Variable", sans-serif'
  const w = c.measureText(s).width + 16
  c.beginPath()
  c.roundRect(x - w / 2, y - 11, w, 22, 5)
  c.fillStyle = bg
  c.fill()
  c.fillStyle = active ? '#102236' : 'white'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillText(s, x, y + 0.5)
}
export function nearestSegment(pts, x, y) {
  let at = 1,
    min = Infinity
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = pts[i - 1],
      [u, v] = pts[i]
    const dx = u - a,
      dy = v - b
    const t = clamp(((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy || 1))
    const d = Math.hypot(x - a - t * dx, y - b - t * dy)
    if (d < min) {
      min = d
      at = i
    }
  }
  return at
}
export class Chart {
  constructor(canvas, opt) {
    this.canvas = canvas
    this.opt = opt
    this.pin = null
    this.grid = localGrid(8.3, 46.8)
    this.tiles = new Map()
    this.controller = new AbortController()
    this.scale = 0
    this.layer = 'swissimage'
    const xy = (e) => {
      const r = canvas.getBoundingClientRect()
      return [e.clientX - r.left, e.clientY - r.top]
    }
    canvas.onwheel = (e) => {
      e.preventDefault()
      this.zoom(e.deltaY < 0 ? 1.25 : 0.8, ...xy(e))
    }
    canvas.onpointerdown = (e) => {
      if (e.button !== 0) return
      const [x, y] = xy(e)
      const i = this.anchors().findIndex(([u, v]) => Math.hypot(x - u, y - v) < 15)
      this.drag = { x, y, id: e.pointerId, a: this.x, b: this.z, i: opt.live ? -1 : i }
      canvas.setPointerCapture(e.pointerId)
    }
    canvas.onpointermove = (e) => {
      const [x, y] = xy(e),
        d = this.drag
      if (!d) {
        canvas.style.cursor =
          !opt.live && this.anchors().some(([u, v]) => Math.hypot(x - u, y - v) < 14)
            ? 'grab'
            : opt.live
              ? 'move'
              : 'crosshair'
        return
      }
      if (Math.hypot(x - d.x, y - d.y) > 4) d.moved = true
      if (!d.moved) return
      if (d.i >= 0) opt.change(d.i, this.unproject(x, y), false)
      else {
        this.x = clamp(d.a - (x - d.x) / this.scale, -240000, 225000)
        this.z = clamp(d.b - (y - d.y) / this.scale, -132000, 138000)
        this.draw()
      }
    }
    canvas.onpointerup = (e) => {
      const d = this.drag
      this.drag = null
      if (!d || opt.live) return
      const [x, y] = xy(e)
      if (d.i >= 0) opt.change(d.i, this.unproject(x, y), true, !d.moved)
      else if (!d.moved) {
        const pos = opt
          .path()
          .pts.slice(1, -1)
          .map((p) => this.project(p))
        opt.add(nearestSegment(pos, x, y) - 1, this.unproject(x, y))
      }
    }
    canvas.onpointercancel = () => {
      this.drag = null
    }
  }
  anchors() {
    return this.opt
      .path()
      .pts.slice(2, -2)
      .map((p) => this.project(p))
  }
  close() {
    this.controller.abort()
    cancelAnimationFrame(this.next)
    for (const t of this.tiles.values()) t?.close?.()
  }
  fit() {
    const coords = this.opt.path().pts.map((p) => this.grid.pos(p.lon, p.lat))
    const xs = coords.map((v) => v[0]),
      zs = coords.map((v) => v[2])
    const x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      z0 = Math.min(...zs),
      z1 = Math.max(...zs)
    this.x = (x1 + x0) * 0.5
    this.z = (z1 + z0) * 0.5
    this.scale = clamp(
      Math.min(
        (this.canvas.clientWidth - 144) / (x1 - x0 || 1),
        (this.canvas.clientHeight - 108) / (z1 - z0 || 1),
      ),
      0.00075,
      0.075,
    )
    this.draw()
  }
  zoom(f, x = this.canvas.clientWidth / 2, y = this.canvas.clientHeight / 2) {
    const s = clamp(this.scale * f, 0.00075, 0.12)
    this.x += (x - this.canvas.clientWidth / 2) * (1 / this.scale - 1 / s)
    this.z += (y - this.canvas.clientHeight / 2) * (1 / this.scale - 1 / s)
    this.scale = s
    this.draw()
  }
  project(p) {
    const [x, , z] = this.grid.pos(p.lon, p.lat)
    return [
      this.canvas.clientWidth / 2 + (x - this.x) * this.scale,
      this.canvas.clientHeight / 2 + (z - this.z) * this.scale,
    ]
  }
  unproject(x, y) {
    const [lon, lat] = this.grid.geo([
      this.x + (x - this.canvas.clientWidth / 2) / this.scale,
      0,
      this.z + (y - this.canvas.clientHeight / 2) / this.scale,
    ])
    return { lon: clamp(lon, 5.2, 11.35), lat: clamp(lat, 45.45, 48.1) }
  }
  draw() {
    cancelAnimationFrame(this.next)
    this.next = requestAnimationFrame(() => this.paint())
  }
  paint() {
    if (!this.canvas.isConnected || this.controller.signal.aborted) return
    const { c, w, h } = canvasFrame(this.canvas)
    if (!w || !h || !this.scale) return
    const path = this.opt.path(),
      level = clamp(Math.round(Math.log2((this.scale * 111150 * 180) / 205)), 6, 14)
    const d = step(level),
      tileX = d * this.grid.east * this.scale,
      tileY = d * this.grid.north * this.scale
    const top = this.unproject(0, 0)
    c.fillStyle = '#1a3441'
    c.fillRect(0, 0, w, h)
    const pending = []
    for (let i = Math.floor((top.lon + 180) / d); i * d < 191.35; i++) {
      const x = this.project({ lon: i * d - 180, lat: 47 })[0]
      if (x > w) break
      for (let j = Math.floor((90 - top.lat) / d); 90 - j * d > 45.45; j++) {
        const y = this.project({ lon: 8, lat: 90 - j * d })[1]
        if (y > h) break
        const key = photoURL(level, i, j, this.layer)
        if (!this.tiles.has(key)) pending.push(key)
        const img = this.tiles.get(key)
        if (img) c.drawImage(img, x, y, tileX + 0.55, tileY + 0.55)
      }
    }
    for (const key of pending) {
      if ((this.loading || 0) >= 5) break
      this.tiles.set(key, null)
      this.loading = (this.loading || 0) + 1
      request(key, this.controller.signal, 'auto')
        .then((r) => r.blob())
        .then((b) => createImageBitmap(b))
        .then((img) => {
          if (!this.tiles.has(key) || this.controller.signal.aborted) img.close()
          else this.tiles.set(key, img)
        })
        .catch(() => {})
        .finally(() => {
          this.loading--
          if (!this.controller.signal.aborted) this.draw()
        })
    }
    while (this.tiles.size > 110) {
      const key = this.tiles.keys().next().value
      this.tiles.get(key)?.close?.()
      this.tiles.delete(key)
    }
    c.fillStyle = this.layer === 'swissimage' ? '#03182f31' : '#18243d3b'
    c.fillRect(0, 0, w, h)
    const coords = path.pts.map((p) => this.project(p))
    const live = this.opt.live
    plot(c, coords, '#091f34cc', 6)
    plot(c, coords, '#6ee8ff', 3)
    if (live) {
      plot(
        c,
        live.line.map(([lon, lat]) => this.project({ lon, lat })),
        '#f4b34e',
        2,
      )
      const [lon, lat] = path.grid.geo(this.opt.flight.pos)
      const [x, y] = this.project({ lon, lat })
      c.setLineDash([5, 5])
      plot(c, [[x, y], coords[live.index + 1]], 'white', 2)
      c.setLineDash([])
      c.save()
      c.translate(x, y)
      c.rotate(this.opt.flight.heading)
      const needle = [
        [0, -17],
        [11, 12],
        [0, 7],
        [-11, 12],
        [0, -17],
      ]
      plot(c, needle, '#ffffff', 4)
      plot(c, needle, '#ed2941', 0, true)
      c.restore()
    }
    const occupied = []
    const marker = (i, label, bg) => {
      const [x, y] = coords[i]
      const width = c.measureText(label).width + 8
      for (const y1 of [y - 28, y + 28]) {
        if (
          (y1 < 63 && x - width / 2 < 236) ||
          (y1 < 113 && x + width / 2 > w - 64) ||
          x - width / 2 < 2 ||
          x + width / 2 > w - 2 ||
          y1 < 11 ||
          y1 > h - 22 ||
          occupied.some(([a, b, g]) => Math.abs(x - a) < (width + g) / 2 + 14 && Math.abs(y1 - b) < 28)
        )
          continue
        tag(c, label, x, y1, bg)
        occupied.push([x, y1, width])
        break
      }
    }
    c.font = 'bold 12px "Inter Variable",sans-serif'
    const last = coords.length - 1
    for (const i of [0, last]) {
      const [x, y] = coords[i]
      c.beginPath()
      c.arc(x, y, 7, 0, Math.PI * 2)
      c.fillStyle = '#ec2139'
      c.fill()
      c.lineWidth = 2
      c.strokeStyle = 'white'
      c.stroke()
      marker(i, path.pts[i].airport + '  ' + path.pts[i].name, '#a91f36')
    }
    for (let i = 2; i < last - 1; i++) {
      const [x, y] = coords[i],
        hot = this.opt.active === i - 2
      c.beginPath()
      c.arc(x, y, hot ? 12 : 10, 0, Math.PI * 2)
      c.fillStyle = hot ? '#f59b33' : '#0b2740'
      c.fill()
      c.strokeStyle = hot ? '#fff' : '#9fefff'
      c.lineWidth = 2
      c.stroke()
      c.fillStyle = 'white'
      c.font = 'bold 11px "Inter Variable", sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText(i - 1, x, y + 0.5)
      if (hot || this.layer === 'swissimage') marker(i, path.pts[i].label, '#081829dd')
    }
    if (this.pin) {
      const [x, y] = this.project(this.pin)
      c.beginPath()
      c.arc(x, y, 5, 0, Math.PI * 2)
      c.fillStyle = '#ffcc6a'
      c.fill()
      c.lineWidth = 2
      c.strokeStyle = '#191e2f'
      c.stroke()
    }
    const unit = [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200].find(
      (n) => n * this.scale < 117,
    )
    const len = unit * this.scale
    c.fillStyle = '#071929be'
    c.fillRect(10, h - 38, len + 20, 30)
    plot(
      c,
      [
        [20, h - 18],
        [20, h - 14],
        [20 + len, h - 14],
        [20 + len, h - 18],
      ],
      'white',
      1.4,
    )
    c.fillStyle = 'white'
    c.font = '600 10px "Inter Variable",sans-serif'
    c.textAlign = 'center'
    c.fillText(unit >= 1000 ? unit / 1000 + ' km' : unit + ' m', 20 + len / 2, h - 26)
  }
}
