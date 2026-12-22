import { fleetPanel, fleetControls } from './fleet-panel.js'
import { instruments } from './fleet-systems.js'
import { dialFace } from './fleet-dials.js'
import { screen } from './fleet-screens.js'
import { clock } from '../flight/data.js'
const paper = '#edf1ef',
  sky = '#7ae9ff',
  amber = '#ffb84f',
  green = '#76ffc1',
  gray = '#abb5be'
function gradient(c, y, h, ...colors) {
  const g = c.createLinearGradient(0, y, 0, y + h)
  colors.forEach((col, i) => g.addColorStop(i / (colors.length - 1), col))
  return g
}
// Static paint, legends and machined recesses are rasterised just once per type.
function fascia(c, t, p, f, buttons) {
  const { rect, line, text, disk } = t
  const { width: w, height: h } = p
  rect(0, 0, w, h, 0, gradient(c, 0, h, ...p.paint))
  const id = f.spec.id
  if (id === 'extra') {
    const tile = new OffscreenCanvas(12, 12),
      g = tile.getContext('2d')
    for (let i = 0; i < 12; i += 3)
      for (let j = 0; j < 12; j += 3) {
        g.fillStyle = (i + j) % 12 < 6 ? '#01010b40' : '#9197aa14'
        g.fillRect(i, j, 2.6, 3)
      }
    rect(0, 0, w, h, 0, c.createPattern(tile, 'repeat'))
  }
  if (p.stripe) {
    const y = p.stripe,
      accent = id === 'extra' ? '#b03053' : id === 'twin' ? '#965938' : '#223144'
    rect(0, y - 6, w, 11, 0, gradient(c, y - 6, 11, '#090c10', accent, '#111418'))
    line(0, y + 6, w, y + 6, '#ffffff50', 1.6)
  }
  const [x, y, pw, ph] = p.plaque
  rect(x, y, pw, ph, 5, '#131a22', '#c8c4b3')
  text(f.spec.reg, x + pw / 2, y + ph * 0.34, ph * 0.45, paper, 'center', 760)
  text(p.title, x + pw / 2, y + ph * 0.76, Math.min(ph * 0.29, 18), '#d2c7ae')
  for (const k of [x + 9, x + pw - 9]) disk(k, y + ph / 2, 2.8, gray)
  for (const [x, y, w, h] of p.windows.map((win) => win.slice(1))) {
    rect(x - 19, y - 16, w + 38, h + 37, 10, '#0007')
    rect(x - 16, y - 16, w + 32, h + 32, 9, '#0e1013', '#969897')
    rect(x - 11, y - 11, w + 22, h + 22, 6, '#273138', '#010305')
  }
  for (const [, x, y, r] of p.dials) {
    rect(x - r - 9, y - r - 5, 2 * r + 18, 2 * r + 18, 29, '#0006')
    rect(
      x - r - 8,
      y - r - 8,
      2 * r + 16,
      2 * r + 16,
      24,
      gradient(c, y - r, 2 * r, '#303639', '#12171c'),
      '#67696a',
    )
    disk(x, y, r + 4, '#05070a')
  }
  for (const b of buttons) {
    const { x, y, w, h } = b
    rect(x - w / 2 - 2, y - h / 2 - 2, w + 4, h + 5, 6, '#111519', '#808689')
    rect(
      x - w / 2,
      y - h / 2,
      w,
      h,
      5,
      gradient(c, y - h / 2, h, b.rail ? '#3c4446' : '#485461', '#1c2227', '#161b21'),
    )
    line(x - w / 2 + 4, y - h / 2 + 2, x + w / 2 - 4, y - h / 2 + 2, '#9ca4ab7a', 1.5)
    text(
      b.label,
      x,
      y - h * 0.243,
      Math.min(20, h * 0.303, (w - 7) / (b.label.length * 0.69)),
      paper,
      'center',
      690,
    )
    if (!b.rail) rect(x - w * 0.444, y - h * 0.024, w * 0.888, h * 0.42, 3, '#070d13', '#12161b')
    if (b.rail && b.key) text(b.key, x - w * 0.373, y - h * 0.245, Math.min(15, h * 0.24), '#d3c8b6')
    if (b.rail || b.rotary) {
      const X = x - w * 0.315,
        Y = y + h * 0.145,
        r = Math.min(w * 0.13, h * (b.rotary ? 0.208 : 0.19))
      disk(X + 2, Y + 3, r + 2, '#04060aaa')
      disk(X, Y, r + 1, '#838381')
      disk(X, Y, r, '#080c11')
    }
  }
}
function strip(t, box, items, enabled) {
  const { rect, text, line } = t
  const [x, y, w, h] = box
  rect(x, y, w, h, 5, '#070d12', '#717479')
  if (!enabled) return
  const dx = w / items.length
  items.forEach(([label, color], i) => {
    if (i) line(x + dx * i, y + 5, x + dx * i, y + h - 5, '#414951')
    text(
      label,
      x + dx * (i + 0.5),
      y + h * 0.5,
      Math.min(20, h * 0.49, (dx - 8) / (Math.max(1, label.length) * 0.66)),
      color,
    )
  })
}
function controlFace(t, b, hover, next, powered) {
  const { x, y, w, h, id } = b,
    { rect, text } = t
  const col = !powered ? gray : b.warn ? amber : b.active ? green : b.rotary ? sky : paper
  const left = b.rail || b.rotary ? x + w * 0.14 : x
  const width = (b.rail || b.rotary ? 0.61 : 0.85) * w
  const size = Math.min(23, h * 0.335, width / (Math.max(1, b.value.length) * 0.68))
  const led = powered && (b.warn || b.active)
  if (led) rect(left - w * 0.216, y + h * 0.4, w * 0.432, 2.8, 1, col)
  text(b.value, left, y + h * 0.2, size, col, 'center', 710)
  if (next === id || hover === id) {
    rect(x - w / 2, y - h / 2, w, h, 5, hover === id ? '#5dd0ff29' : '#30ddea14', sky)
    if (next === id) {
      for (const side of [-1, 1]) rect(x + side * w * 0.48 - 2, y - h * 0.37, 4, h * 0.74, 2, sky)
    }
  }
}
export class FleetDisplay {
  constructor(tools, pfd, map) {
    this.tools = tools
    this.pfd = pfd
    this.map = map
    this.canvas = document.createElement('canvas')
    this.plate = document.createElement('canvas')
    document.fonts.ready.then(() => {
      this.panel = null
    })
  }
  update(app, hover) {
    const f = app.flight,
      s = f.systems,
      p = fleetPanel(f.spec.id)
    const info = instruments(f),
      buttons = fleetControls(f, info.controls)
    this.buttons = buttons
    if (p !== this.panel || this.count !== buttons.length) {
      this.panel = p
      this.count = buttons.length
      const res = 1.5
      for (const node of [this.canvas, this.plate]) {
        node.width = Math.ceil(p.width * res)
        node.height = Math.ceil(p.height * res)
        node
          .getContext('2d', { alpha: false })
          .setTransform(node.width / p.width, 0, 0, node.height / p.height, 0, 0)
      }
      this.c = this.canvas.getContext('2d')
      this.t = this.tools(this.c)
      const plate = this.plate.getContext('2d')
      fascia(plate, this.tools(plate), p, f, buttons)
    }
    const { c, t } = this
    c.drawImage(this.plate, 0, 0, p.width, p.height)
    for (const win of p.windows) screen(c, t, app, info, win, this.pfd, this.map)
    this.drives = []
    for (const dial of p.dials) dialFace(c, t, f, dial, info.gauges, this.drives)
    const next =
      app.checklist && app.hud && !app.walk && app.state === 'flight'
        ? (app.circuit?.checklist(f) ?? s.checklist(f, app.start === 2)).items.find(
            (row) => !row[2],
          )?.[1]
        : null
    const powered = !!s.fleet?.powered
    for (const b of buttons) controlFace(t, b, hover, next, powered)
    const status = [
      info.alerts[0] || (s.parking ? 'PARK BRK' : 'NORMAL'),
      info.alerts.length || s.parking ? amber : green,
    ]
    if (p.annunciator) {
      const items =
        f.spec.id === 'heli'
          ? [status]
          : [
              status,
              [clock(app.settings.hour) + '  LT', paper],
              [s.fleet?.volts.toFixed(1) + ' V', sky],
            ]
      if (f.spec.id === 'twin') {
        items.push(
          ['FF  ' + Math.round(s.fleet.flow) + ' L/H', green],
          ['FUEL   ' + Math.round(s.tank) + ' L', sky],
        )
      }
      strip(t, p.annunciator, items, powered)
    }
    if (p.readout)
      strip(
        t,
        p.readout,
        [
          ['FUEL   ' + s.tank.toFixed(1) + ' L', sky],
          ['ROLL   ' + Math.round((f.rollRate * 180) / Math.PI) + '°/s', green],
          ['LOAD   ' + f.load.toFixed(2) + ' G', paper],
        ],
        s.screens,
      )
    if (f.spec.id === 'sail' && powered && info.alerts.length)
      strip(t, p.plaque, [[info.alerts[0], amber]], true)
    return this.canvas
  }
}
