import { clamp, DEG, RAD, PI, step } from '../engine/math.js'
import { pad, airports, clock } from '../flight/data.js'
import { photoURL, request } from '../world/world.js'
import { taxiMap } from '../flight/taxi-map.js'
import { MiniMap } from './minimap.js'
import { RainMap } from '../engine/rain-map.js'

const white = '#f5fbff',
  dim = '#afbfce',
  cyan = '#69e5ff',
  gold = '#ffc96e',
  dark = '#0a1421bd',
  teal = '#5ee1bb'
const chNumber = new Intl.NumberFormat('de-CH')
const dialBase = 0.77 * PI
const dialRange = 1.46 * PI
/** @type {number[]} */
const dialShortTicks = []
/** @type {number[]} */
const dialLongTicks = []
for (let i = 0; i <= 40; i++) {
  const b = dialBase + (dialRange * i) / 40
  const cos = Math.cos(b),
    sin = Math.sin(b)
  if (i % 5 === 0) dialLongTicks.push(60 * cos, 60 * sin, 70 * cos, 70 * sin)
  else dialShortTicks.push(65 * cos, 65 * sin, 70 * cos, 70 * sin)
}
// Top edge for the warning stack, in HUD units. The approach bar and the
// short messages are page elements that cover this canvas.
export function warningTop(covers, ratio, height) {
  let top = 90
  for (const r of covers)
    if (r.height && r.top < height * 0.3) top = Math.max(top, r.bottom / ratio + 8)
  return top
}
/**
 * Compute signed shortest angular delta from headingDeg to targetDeg in (-180, 180].
 * @param {number} targetDeg
 * @param {number} headingDeg
 */
export function bearingDeltaDeg(targetDeg, headingDeg) {
  let d = (((targetDeg - headingDeg) % 360) + 360) % 360
  if (d > 180) d -= 360
  return d
}

/**
 * Select high-contrast colors for the HUD radio/ATC banner based on message urgency.
 * @param {string} [kind]
 */
export function radioBannerStyle(kind) {
  if (kind === 'goaround' || kind === 'emergency') {
    return { bg: '#7a1220e8', border: '#ff8a95cc', fg: '#ffe2e5' }
  }
  if (kind === 'hold' || kind === 'traffic') {
    return { bg: '#422808e6', border: '#ffc96ecc', fg: '#ffd98e' }
  }
  return { bg: '#081523e0', border: '#5ee1bb88', fg: teal }
}

const cardinals = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }
const rainLegend = ['#1cb4e4', '#2fc68d', '#f4c42f', '#f44f25', '#bb194a']

function drawTxt(
  c,
  str,
  x,
  y,
  size = 14,
  color = white,
  align = 'center',
  weight = 580,
  face = 'Inter Variable',
) {
  c.font = weight + ' ' + size + 'px "' + face + '",Arial,sans-serif'
  c.fillStyle = color
  c.textAlign = align
  c.textBaseline = 'middle'
  c.fillText(str, x, y)
}
function drawValue(c, str, x, y, size = 31, color = white) {
  drawTxt(c, str, x, y, size, color, 'center', 600, 'Barlow Condensed')
}
function drawLine(c, x, y, a, b, color = white, width = 1) {
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(a, b)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}
function drawCircle(c, x, y, r, fill, stroke, width = 1) {
  c.beginPath()
  c.arc(x, y, r, 0, PI * 2)
  if (fill) {
    c.fillStyle = fill
    c.fill()
  }
  if (stroke) {
    c.lineWidth = width
    c.strokeStyle = stroke
    c.stroke()
  }
}
function drawBox(c, x, y, w, h, r, fill, stroke) {
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  if (fill) {
    c.fillStyle = fill
    c.fill()
  }
  if (stroke) {
    c.strokeStyle = stroke
    c.lineWidth = 1
    c.stroke()
  }
}
function drawArc(c, x, y, r, a, b, stroke, width) {
  c.beginPath()
  c.arc(x, y, r, a, b)
  c.lineWidth = width
  c.strokeStyle = stroke
  c.stroke()
}

export class Instruments {
  constructor(canvas) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.maps = new Map()
    this.cells = null
    this.minimap = null
    this.coverNodes = null
    this.coverTop = 90
    this.coverStamp = -Infinity
    this.coverSize = ''
    this.liveNode = null
    this.lastLiveText = ''
    this.drawn = 0
    this._w = 0
    this._h = 0
    this._state = ''
    this._hud = false
    this._view = -1
    this._showMap = false
    this._walk = false
    this._hudMode = ''
    this._compassGrad = null
    this._compassGradWidth = -1
    this._minimapPrimitives = {
      box: (...args) => drawBox(this.ctx, ...args),
      line: (...args) => drawLine(this.ctx, ...args),
      txt: (...args) => drawTxt(this.ctx, ...args),
      circle: (...args) => drawCircle(this.ctx, ...args),
    }
  }
  // Numbers and needles stay readable at half the picture rate. The canvas
  // covers the whole screen, so every repaint is expensive on a slow device.
  due(app, now) {
    const { settings: s } = app
    const w = innerWidth,
      h = innerHeight,
      state = app.state,
      hud = app.hud,
      view = app.view,
      showMap = app.showMap,
      walk = !!app.walk,
      hudMode = s.hudMode ?? 'full'
    const same =
      w === this._w &&
      h === this._h &&
      state === this._state &&
      hud === this._hud &&
      view === this._view &&
      showMap === this._showMap &&
      walk === this._walk &&
      hudMode === this._hudMode
    // On a slow device the interval has to exceed one frame to save anything.
    const frame = Math.min(46, 1000 / Math.max(1, app.fps || 60))
    const wait = !s.quality
      ? Math.max(48, 2 * frame)
      : s.quality >= 3
        ? Math.max(16, frame)
        : Math.max(33, 1.5 * frame)
    if (same && !app.drag && now - this.drawn < wait) return false
    this._w = w
    this._h = h
    this._state = state
    this._hud = hud
    this._view = view
    this._showMap = showMap
    this._walk = walk
    this._hudMode = hudMode
    this.drawn = now
    return true
  }
  draw(app, _cam) {
    if (!this.due(app, performance.now())) return
    const { canvas, ctx: c } = this
    const { flight: f, spec: a, settings: s, world } = app
    const w = innerWidth,
      h = innerHeight,
      scale =
        !s.quality || s.touch
          ? Math.min(1.25, devicePixelRatio)
          : s.quality >= 3
            ? Math.min(2.5, devicePixelRatio)
            : Math.min(2, devicePixelRatio)
    const ratio = clamp(Math.min(w / 1330, h / 790), 0.64, 1.65)
    // Assign the same integers we compare. The canvas setters truncate
    // fractional sizes, resetting the drawing buffer on every frame at 125%.
    const pixelsWide = Math.round(w * scale)
    const pixelsHigh = Math.round(h * scale)
    if (canvas.width !== pixelsWide) canvas.width = pixelsWide
    if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh
    c.setTransform(scale, 0, 0, scale, 0, 0)
    c.clearRect(0, 0, w, h)
    if (!app.hud) return
    c.scale(ratio, ratio)
    const W = w / ratio,
      H = h / ratio
    const hudMode = s.hudMode ?? 'full'
    const hudMinimal = hudMode === 'off'
    const hudCompact = hudMode === 'compact'
    const knots = f.indicated * 1.94384,
      ft = f.pos[1] * 3.28084,
      vs = f.vs * 196.85
    const hdg = f.heading * DEG,
      agl = (f.pos[1] - f.ground) * 3.28084
    const shadow = (t) => {
      if (!s.quality || s.touch) {
        c.shadowBlur = 0
        c.shadowOffsetY = 0
        return
      }
      c.shadowColor = '#021224bd'
      c.shadowBlur = t * scale
      c.shadowOffsetY = t ? 1 : 0
    }
    const compass = (x, y, width) => {
      c.save()
      c.translate(x, y)
      if (this._compassGradWidth !== width || !this._compassGrad) {
        const g = c.createLinearGradient(-width / 2, 0, width / 2, 0)
        g.addColorStop(0, '#0e1d2d00')
        g.addColorStop(0.32, dark)
        g.addColorStop(0.68, dark)
        g.addColorStop(1, '#0e1d2d00')
        this._compassGrad = g
        this._compassGradWidth = width
      }
      drawBox(c, -width / 2, -16, width, 47, 0, this._compassGrad)
      for (let i = Math.floor(hdg / 5) * 5 - 45; i <= hdg + 45; i += 5) {
        const left = ((i - hdg) * width) / 90
        if (Math.abs(left) > width * 0.48 || Math.abs(left) < 30) continue
        c.globalAlpha = clamp((0.53 - Math.abs(left) / width) * 6)
        drawLine(c, left, 29, left, i % 10 === 0 ? 18 : 23, white, 1.45)
        if (i % 10 === 0) drawTxt(c, cardinals[(i + 360) % 360] || pad(i), left, 4, 12)
      }
      c.globalAlpha = 1
      drawBox(c, -31, -14, 62, 40, 6, '#0a1525ef', '#d1e8ffa8')
      drawValue(c, pad(hdg) + '°', 0, 5, 25)
      drawLine(c, 0, 28, 0, 36, cyan, 3)
      // Magenta target bearing bug clamped to compass ribbon edges.
      let targetBrg =
        app.challenge && !app.challenge.finished
          ? app.challenge.guidance(f).bearingDeg
          : f.systems?.fms?.brg
      if (!Number.isFinite(targetBrg) && world.runway) {
        targetBrg =
          (Math.atan2(world.runway.x - f.pos[0], -(world.runway.z - f.pos[2])) * DEG + 360) % 360
      }
      if (Number.isFinite(targetBrg)) {
        const bx = clamp((bearingDeltaDeg(targetBrg, hdg) * width) / 90, -width * 0.46, width * 0.46)
        c.beginPath()
        c.moveTo(bx, 24)
        c.lineTo(bx + 5, 30)
        c.lineTo(bx, 36)
        c.lineTo(bx - 5, 30)
        c.closePath()
        c.fillStyle = '#ff75da'
        c.fill()
      }
      c.restore()
    }
    const dial = (x, y, n, max, label, unit, sub, accent) => {
      c.save()
      c.translate(x, y)
      drawCircle(c, 0, 0, 87, dark, '#ffffff61', 1.2)
      drawArc(c, 0, 0, 76, dialBase, dialBase + dialRange, '#ffffff38', 4)
      drawArc(c, 0, 0, 76, dialBase, dialBase + dialRange * clamp(n / max), accent, 4)
      for (let long = 0; long < 2; long++) {
        const ticks = long ? dialLongTicks : dialShortTicks
        c.beginPath()
        for (let i = 0; i < ticks.length; i += 4) {
          c.moveTo(ticks[i], ticks[i + 1])
          c.lineTo(ticks[i + 2], ticks[i + 3])
        }
        c.strokeStyle = long ? white : '#ffffff98'
        c.lineWidth = long ? 1.9 : 1
        c.stroke()
      }
      drawTxt(c, label, 0, -33, 11, dim)
      drawValue(c, chNumber.format(Math.round(n)), 0, -3, 42)
      drawTxt(c, unit, 0, 24, 11, accent)
      drawTxt(c, sub, 0, 54, 12, white)
      c.restore()
    }
    const map = (x, y, width, height, z = 10) => {
      c.save()
      drawBox(c, x, y, width, height, 7, '#172941')
      c.clip()
      const [lon, lat] = world.grid.geo(f.pos),
        d = step(z)
      const u = (lon + 180) / d,
        v = (90 - lat) / d
      const sx = 256 * Math.cos(lat * RAD),
        sy = 256
      const cx = x + width / 2,
        cy = y + height / 2
      c.globalAlpha = 0.84
      for (let i = Math.floor(u - width / 2 / sx); i <= Math.floor(u + width / 2 / sx); i++) {
        for (let j = Math.floor(v - height / 2 / sy); j <= Math.floor(v + height / 2 / sy); j++) {
          const key = z + '/' + i + '/' + j
          if (!this.maps.has(key) && !world.blocked) {
            this.maps.set(key, null)
            request(photoURL(z, i, j, 'pixelkarte-farbe'))
              .then((r) => r.blob())
              .then((blob) => createImageBitmap(blob))
              .then((img) => {
                if (this.maps.has(key)) this.maps.set(key, img)
                else img.close()
              })
              .catch(() => setTimeout(() => this.maps.delete(key), 45000))
            if (this.maps.size > 48) {
              const oldest = this.maps.keys().next().value
              this.maps.get(oldest)?.close()
              this.maps.delete(oldest)
            }
          }
          const tile = this.maps.get(key)
          if (tile?.width) c.drawImage(tile, cx + (i - u) * sx, cy + (j - v) * sy, sx + 0.35, sy + 0.35)
        }
      }
      c.globalAlpha = 1
      let local
      if (s.weather === 6) {
        this.cells ??= new RainMap()
        local = this.cells.draw(
          c,
          app,
          cx,
          cy,
          width,
          height,
          (d * world.grid.east) / sx,
          (d * world.grid.north) / sy,
        )
      }
      const code = app.circuit?.plan?.to ?? app.place.airport
      const [, rwy, lng, lt] = airports[code],
        tx = cx + ((lng - lon) / d) * sx,
        ty = cy + ((lat - lt) / d) * sy
      const trip = app.plan && app.circuit.visible && !app.circuit.result ? app.circuit : null
      c.setLineDash([6, 5])
      if (trip) {
        const points = trip.path.pts.map(
          (p) =>
            /** @type {[number, number]} */ ([
              cx + ((p.lon - lon) / d) * sx,
              cy + ((lat - p.lat) / d) * sy,
            ]),
        )
        for (let i = 1; i < points.length; i++)
          drawLine(c, ...points[i - 1], ...points[i], '#16254a', 2)
        c.setLineDash([])
        drawLine(c, cx, cy, points[trip.index + 1][0], points[trip.index + 1][1], '#ad036f', 3)
        for (let i = 1; i < points.length - 1; i++) {
          drawCircle(
            c,
            points[i][0],
            points[i][1],
            9,
            i === trip.index + 1 ? '#ad036f' : '#101d34',
            white,
            1,
          )
          drawTxt(c, i, points[i][0], points[i][1], 10)
        }
      } else drawLine(c, cx, cy, tx, ty, '#9c136b', 2.2)
      c.setLineDash([])
      drawCircle(c, tx, ty, 7, '#941259', white, 2)
      drawBox(c, tx - 27, ty - 27, 54, 17, 3, '#50144d')
      drawTxt(c, code, tx, ty - 18, 11)
      c.save()
      for (const target of app.traffic.targets.concat(app.circuit?.fieldTraffic?.mapTargets ?? [])) {
        const [east, north] = world.grid.geo(target.pos)
        const mx = cx + ((east - lon) / d) * sx,
          my = cy + ((lat - north) / d) * sy
        if (
          mx < x + 7 ||
          my < y + 9 ||
          mx > x + width - 7 ||
          my > y + height - 31 ||
          Math.hypot(mx - cx, my - cy) < 19
        )
          continue
        c.save()
        c.translate(mx, my)
        c.rotate(target.heading)
        c.beginPath()
        c.moveTo(0, -8)
        c.lineTo(5, 6)
        c.lineTo(0, 3)
        c.lineTo(-5, 6)
        c.closePath()
        c.fillStyle = cyan
        c.fill()
        c.lineWidth = 1.6
        c.strokeStyle = '#012636'
        c.stroke()
        c.restore()
        if (mx + 61 < x + width && Math.hypot(mx - cx, my - cy) > 55) {
          drawBox(c, mx + 7, my - 8, 48, 16, 3, '#041827e8')
          drawTxt(c, target.id, mx + 31, my, 10, cyan)
        }
      }
      c.translate(cx, cy)
      c.rotate(f.heading)
      c.beginPath()
      c.moveTo(0, -18)
      c.lineTo(12, 13)
      c.lineTo(0, 7)
      c.lineTo(-12, 13)
      c.closePath()
      c.fillStyle = '#ef1633'
      c.fill()
      c.lineWidth = 2
      c.strokeStyle = white
      c.stroke()
      c.restore()
      const km = (Math.hypot(tx - cx, ty - cy) / sy) * d * 111.15
      drawBox(c, x, y + height - 27, width, 27, 0, '#081624ec')
      drawTxt(
        c,
        trip ? code + ' · Strecke  Y' : code + '  ·  RWY ' + rwy,
        x + 10,
        y + height - 13,
        12,
        white,
        'left',
      )
      drawTxt(
        c,
        (trip ? trip.guidance(f).remaining / 1000 : km).toFixed(1) + ' km',
        x + width - 10,
        y + height - 13,
        12,
        cyan,
        'right',
      )
      drawBox(c, x + 6, y + 6, 24, 24, 4, dark)
      drawTxt(c, 'N', x + 18, y + 18, 12)
      if (local) {
        drawBox(c, x + 35, y + 6, width - 41, 24, 5, '#061321ed')
        drawTxt(c, 'REGEN', x + 45, y + 18, 10, white, 'left')
        for (let i = 0; i < rainLegend.length; i++)
          drawBox(c, x + 91 + i * 8, y + 14, 8, 8, 0, rainLegend[i])
        drawTxt(c, 'W ' + Math.round(local.wind * 1.94384) + ' kt', x + width - 106, y + 18, 11, cyan)
        drawTxt(
          c,
          (local.visibility / 1000).toFixed(1) + ' km Sicht',
          x + width - 15,
          y + 18,
          11,
          white,
          'right',
        )
      }
      c.restore()
    }
    if (app.walk) {
      const a = app.walk
      let hint = 'WASD  Gehen    ·    I  Kabine    ·    U  Einsteigen'
      if (['sport', 'falcon'].includes(f.spec.id))
        hint = 'WASD  Gehen   ·   E  Tür   ·   I  Kabine   ·   U  Sitz'
      let label = 'Rundgang'
      if (a.kind === 'cabin') {
        label = app.spec.name + '   /   Kabine'
        hint =
          'WASD  Gehen    ·    I  Pilotensitz    ·    ' +
          (f.onGround ? 'U  Aussteigen' : 'X  Abspringen')
      }
      if (a.kind === 'jump') {
        label = a.landed ? 'Zu Fuss' : a.deployed ? 'Fallschirm' : 'Freier Fall'
        hint = a.landed
          ? 'WASD  Gehen    ·    Esc  Flugmenü'
          : a.deployed
            ? 'A / D  Lenken    ·    W / S  Fahrt    ·    C  Kamera'
            : 'Leertaste  Fallschirm öffnen    ·    A / D  Drehen'
        if (!a.landed) {
          drawBox(c, W / 2 - 153, 24, 306, 52, 14, dark, '#ffffff40')
          drawTxt(
            c,
            Math.round(a.agl) + ' m AGL     ·     ' + (-a.velocity[1]).toFixed(1) + ' m/s',
            W / 2,
            50,
            18,
            white,
          )
        }
      }
      if (!s.touch && !hudCompact) {
        drawBox(c, W / 2 - 234, H - 77, 468, 41, 12, dark, '#ffffff40')
        drawTxt(c, hint, W / 2, H - 56, 14, white)
      } else if (!s.touch && hudCompact) {
        drawBox(c, W / 2 - 208, H - 50, 416, 32, 16, '#07111ca8', '#ffffff24')
        drawTxt(c, hint, W / 2, H - 34, 12.5, white)
      }
      if (!hudCompact) {
        shadow(6)
        drawTxt(c, label, 34, 37, 17, white, 'left', 700)
        shadow(0)
      }
      return
    } else if (app.view !== 1 && !hudMinimal) {
      if (hudCompact) {
        if (!s.touch) {
          const parts = [
            Math.round(knots) + ' KT',
            pad(hdg) + '°',
            chNumber.format(Math.round(ft)) + ' FT',
          ]
          if (f.gear && a.retract) parts.push('GEAR')
          if (f.flaps > 0) parts.push('FLP ' + f.flaps)
          if (!s.assist && a.id !== 'sail') parts.push('MAN')
          const pillTxt = parts.join('   ·   ')
          const pillW = Math.max(216, pillTxt.length * 7.6 + 34)
          const px = (W - pillW) * 0.5
          const py = H - 46
          drawBox(c, px, py, pillW, 32, 16, '#07111ca8', '#ffffff24')
          drawTxt(c, pillTxt, W * 0.5, py + 15.5, 13.5, white, 'center', 600, 'Barlow Condensed')
          if (a.thrust > 0) {
            const barW = pillW - 36
            const bx = px + 18
            drawBox(c, bx, py + 28, barW, 2, 1, '#ffffff22')
            if (f.throttle > 0.01)
              drawBox(c, bx, py + 28, Math.max(2, barW * clamp(f.throttle)), 2, 1, cyan)
          }
        }
      } else {
        const narrow = s.touch && W < 840
        compass(
          narrow ? W * 0.29 : W / 2,
          narrow ? 112 : 38,
          Math.min(520, W * (narrow ? 0.46 : s.touch ? 0.3 : 0.52)),
        )
        const small = W < 840
        const base = H - 122
        if (!s.touch)
          dial(
            120,
            base,
            knots,
            a.limit * 2.25,
            'SPEED',
            'KT',
            Math.round(f.throttle * 100) + ' %  PWR',
            cyan,
          )
        if (!s.touch) dial(W - 120, base, ft, 20000, 'ALT', 'FT', Math.round(agl) + ' AGL', teal)
        if (!small && !s.touch) {
          const display = [
            [a.id === 'heli' ? 'KOLL' : 'PWR', Math.round(100 * f.throttle) + '%'],
            ['V/S', Math.round(vs) + ' ft/m'],
            ['GEAR', f.gear ? 'DOWN' : 'UP'],
            ['FLAPS', String(f.flaps)],
            [
              'BANK',
              Math.round(Math.abs(f.roll) * DEG) +
                '°' +
                (Math.abs(f.roll) * DEG < 0.5 ? '' : f.roll < 0 ? ' L' : ' R'),
            ],
            ['MODUS', s.assist ? 'STAB' : 'MAN'],
          ]
          const dx = Math.min(99, (W - 448) / display.length)
          const size = dx * display.length
          drawBox(c, (W - size) * 0.5, H - 95, size, 61, 13, dark, '#ffffff40')
          display.forEach(([k, v], i) => {
            const x = (W - size) * 0.5 + (i + 0.5) * dx
            if (i) drawLine(c, x - dx / 2, H - 80, x - dx / 2, H - 47, '#ffffff36')
            drawTxt(c, k, x, H - 76, 10, dim)
            drawTxt(c, v, x, H - 55, 14, k === 'MODUS' ? cyan : white)
          })
        }
      }
      if (app.view === 2) {
        drawLine(c, W / 2 - 23, H / 2, W / 2 - 6, H / 2)
        drawLine(c, W / 2 + 6, H / 2, W / 2 + 23, H / 2)
        drawCircle(c, W / 2, H / 2, 3, null, white)
      }
    }
    if (!hudMinimal) {
      if (!hudCompact) {
        shadow(6)
        drawTxt(c, a.name, 34, 36, 17, white, 'left', 700)
        drawTxt(c, a.reg + '    /    ' + clock(s.hour) + ' LT', 34, 58, 11, white, 'left')
        if (app.liveWeather?.active)
          drawTxt(
            c,
            (app.liveWeather.failed ? '' : 'LIVE  ') + app.liveWeather.status,
            34,
            s.debug ? 103 : 81,
            11,
            app.liveWeather.failed ? gold : teal,
            'left',
          )
      }
      if (s.debug) {
        shadow(6)
        drawTxt(
          c,
          app.fps +
            ' FPS   ·   LOD ' +
            app.lod +
            '   ·   ' +
            world.drawList.length +
            ' TILES   ·   ' +
            (app.buildings?.tiles.size ?? 0) +
            ' 3D',
          34,
          hudCompact ? (s.touch ? 62 : 34) : 81,
          11,
          cyan,
          'left',
        )
      }
      shadow(0)
      if (
        !app.walk &&
        !f.onGround &&
        (hudCompact
          ? Math.abs((f.load ?? 1) - 1) > 0.85
          : f.spec.id === 'extra' || f.spec.id === 'bi' || Math.abs((f.load ?? 1) - 1) > 0.45)
      ) {
        const gLoad = Number.isFinite(f.load) ? f.load : 1
        const gColor =
          Math.abs(gLoad) >= 6 || gLoad < -2.5
            ? '#ff6b7a'
            : Math.abs(gLoad) >= 4 || gLoad < -1
              ? gold
              : white
        const gy = hudCompact
          ? s.touch
            ? Math.round((s.debug ? 76 : 52) / ratio)
            : s.debug
              ? 54
              : 24
          : s.debug
            ? 116
            : app.liveWeather?.active
              ? 98
              : 76
        drawBox(c, 34, gy, 72, 22, 5, dark, '#ffffff38')
        drawTxt(c, gLoad.toFixed(1) + ' G', 70, gy + 11, 11, gColor, 'center', 700)
      }
      if (!app.navVisible && app.showMap && app.circuit?.taxi && app.circuit.visible) {
        c.save()
        const factor = Math.min(1.14, (W * 0.38) / 410, (H * 0.39) / 242)
        c.translate(W - 410 * factor - 32, 92)
        c.scale(factor, factor)
        drawBox(c, -6, -6, 422, 254, 11, '#07121de3', '#ffffff48')
        taxiMap(c, f, app.circuit.taxi)
        c.restore()
      } else if (!app.navVisible && app.showMap && !app.walk)
        map(30, 104, Math.min(362, W * 0.45), Math.min(300, H * 0.38), 10)
      else if (!app.navVisible && s.minimap) {
        this.minimap ??= new MiniMap()
        this.minimap.draw(c, app, W, H, this._minimapPrimitives)
      }
    }
    const danger = f.stall
      ? 'STRÖMUNGSABRISS'
      : agl < 350 && !f.onGround && f.vs < -5
        ? 'BODENNÄHE'
        : f.indicated > a.limit
          ? 'GESCHWINDIGKEIT'
          : ''
    const failures = f.failures?.activeList() ?? []
    const ch = app.challenge && !app.challenge.finished && !app.walk ? app.challenge : null
    const callout = f.callout && f.time < f.callout.until
    const radio = app.atc?.active && f.time < app.atc.active.until && s.atc !== false
    const needsCover = danger || callout || failures.length > 0 || ch || (radio && app.view === 1)
    const sizeKey = `${Math.round(W)}x${Math.round(H)}`
    const stampNow = performance.now()
    if (needsCover) {
      this.coverNodes ??= ['approach-aid', 'toast', 'course']
        .map((id) => document.getElementById(id))
        .filter(Boolean)
      if (this.coverSize !== sizeKey || stampNow - this.coverStamp > 250) {
        this.coverSize = sizeKey
        this.coverStamp = stampNow
        this.coverTop = warningTop(
          this.coverNodes.map((n) => n.getBoundingClientRect()),
          ratio,
          h,
        )
      }
    }
    let cy = needsCover ? this.coverTop : 90
    if (ch) {
      const g = ch.guidance(f)
      const mm = Math.floor(g.netTime / 60)
      const ss = (g.netTime - mm * 60).toFixed(1).padStart(4, '0')
      const altTxt =
        Math.abs(g.altDeltaM) < 12
          ? 'Höhe OK'
          : (g.altDeltaM > 0 ? '▲ ' : '▼ ') + Math.abs(g.altDeltaM) + ' m'
      const deltaTxt =
        ch.lastDelta != null
          ? `   ·   Δ ${ch.lastDelta <= 0 ? '−' : '+'}${Math.abs(ch.lastDelta).toFixed(1)} s`
          : ''
      const lineTxt = `TOR ${Math.min(g.index + 1, g.total)} / ${g.total}   ·   ${String(mm).padStart(2, '0')}:${ss}${deltaTxt}   ·   ${(g.distance / 1000).toFixed(2)} km   ·   ${altTxt}`
      const cw = Math.max(330, lineTxt.length * 6.9 + 34)
      drawBox(c, W / 2 - cw / 2, cy, cw, 30, 6, '#091826e8', '#ffc96eaa')
      drawTxt(c, lineTxt, W / 2, cy + 15, 11.5, gold, 'center', 700)
      cy += 38
      if (ch.banner && f.time < ch.banner.until) {
        const b = ch.banner
        const bw = Math.max(180, b.text.length * 8.4 + 34)
        const bCol = b.kind === 'bullseye' ? '#0f4a32eb' : b.kind === 'miss' ? '#7a1220eb' : '#0f3049eb'
        const bBorder =
          b.kind === 'bullseye' ? '#68efb0cc' : b.kind === 'miss' ? '#ff8a95cc' : '#69e5ffaa'
        drawBox(c, W / 2 - bw / 2, cy, bw, 28, 6, bCol, bBorder)
        drawTxt(c, b.text, W / 2, cy + 14, 12, white, 'center', 700)
        cy += 36
      }
    }
    if (danger) {
      drawBox(c, W / 2 - 120, cy, 240, 34, 6, '#ae1528eb')
      drawTxt(c, danger, W / 2, cy + 17, 14)
      cy += 42
    }
    if (failures.length > 0) {
      const top = failures[0]
      const warn = top.severity === 'warning'
      const label =
        (warn ? 'WARNUNG' : 'STÖRUNG') +
        ' · ' +
        top.title +
        (failures.length > 1 ? ' (+' + (failures.length - 1) + ')' : '')
      const fw = Math.min(W - 60, Math.max(320, top.advice.length * 6.4 + 40, label.length * 8.2 + 40))
      drawBox(
        c,
        W / 2 - fw / 2,
        cy,
        fw,
        42,
        6,
        warn ? '#8e1120eb' : '#593608eb',
        warn ? '#ff8a95cc' : '#ffc96ecc',
      )
      drawTxt(c, label, W / 2, cy + 13, 12, warn ? '#ffe8ea' : '#ffe4aa', 'center', 700)
      drawTxt(c, top.advice, W / 2, cy + 30, 10.5, white, 'center', 500)
      cy += 48
    }
    if (callout) {
      const p = f.callout.priority ?? 1
      const bg = p >= 3 ? '#ae1528eb' : p === 2 ? '#a8610eeb' : '#0a1525eb'
      const border = p >= 3 ? '#ff9fa7c0' : p === 2 ? '#ffd27dc0' : '#69e5ffaa'
      const bw = Math.max(132, f.callout.text.length * 13 + 38)
      drawBox(c, W / 2 - bw / 2, cy, bw, 32, 6, bg, border)
      drawTxt(c, f.callout.text, W / 2, cy + 16, 13, white, 'center', 700)
      cy += 40
    }
    if (radio) {
      const m = app.atc.active
      const style = radioBannerStyle(m.kind)
      const lineText = `${m.freq} ${m.station} · ${m.text}`
      const maxW = Math.min(W - 68, Math.max(300, lineText.length * 6.5 + 32))
      // In the cockpit or touch mode the lower position would cover controls.
      const y = app.view === 1 || s.touch ? cy : hudCompact ? H - 84 : H - 142
      drawBox(c, W / 2 - maxW / 2, y, maxW, 28, 6, style.bg, style.border)
      drawTxt(c, lineText.slice(0, 110), W / 2, y + 14, 11, style.fg, 'center', 600)
    }
    const liveMsg =
      danger ||
      (failures.length > 0 ? failures[0].title : '') ||
      (callout ? f.callout.text : '') ||
      (radio ? `${app.atc.active.station}: ${app.atc.active.text}` : '')
    if (liveMsg !== this.lastLiveText) {
      this.lastLiveText = liveMsg
      this.liveNode ??= document.getElementById('hud-live')
      if (this.liveNode) this.liveNode.textContent = liveMsg
    }
    if (app.drag?.steer) {
      const { x, y, dx, dy } = app.drag
      c.setTransform(scale, 0, 0, scale, 0, 0)
      drawCircle(c, x, y, 69, '#00102029', '#fff8')
      drawLine(c, x, y, x + dx, y + dy, white, 1.6)
      drawCircle(c, x + dx, y + dy, 7, white, dark)
    }
  }
}
