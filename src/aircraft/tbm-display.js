import { tbmModes, tbmKeys, tbmScreens } from './tbm.js'
import { taxiMap } from '../flight/taxi-map.js'
import { clamp } from '../engine/math.js'
const white = '#e6f3fa',
  gray = '#a0adbd',
  cyan = '#75d8ff',
  green = '#5bf59d',
  gold = '#ffbf4e',
  graphite = '#040910'
export function tbmPlate(c, { rect, text, line, disk }) {
  for (let i = 0; i < 3; i++) {
    const x = tbmScreens[i]
    rect(x - 227, 23, 454, 337, 15, '#12171b', '#5c636b')
    rect(x - 222, 27, 444, 327, 14, '#0c1014', '#050608')
    rect(x - 208, 57, 416, 247, 6, graphite, '#38434e')
    text(['P F D    1', 'T B M     9 6 0', 'P F D    2'][i], x, 42, 14, '#b6bfc6')
    for (const sign of [-1, 1]) {
      disk(x + sign * 211, 41, 4, '#343a41')
      line(x + sign * 211 - 2, 39, x + sign * 211 + 2, 43, '#080c10', 1.4)
      if (i !== 1 && sign === 1) {
        rect(x - 203, 310, 406, 32, 4, '#171c21')
        text('IAS', x - 172, 327, 13, gray)
        text(i === 0 ? 'PILOT' : 'COPILOT', x, 327, 13, gray)
        text('ALT', x + 172, 327, 13, gray)
      }
    }
  }
}
function systemsPage(c, app, hover, { rect, text, line, arc, disk }) {
  const f = app.flight,
    s = f.systems,
    t = s.tbm
  const head = (name, status, color = cyan) => {
    rect(0, 0, 410, 242, 3, '#08141d')
    rect(0, 0, 410, 31, 0, '#132333')
    text(name, 12, 16, 15, white, 'left')
    text(status, 396, 16, 15, color, 'right')
  }
  const read = (x, y, label, value, tint = white) => {
    text(label, x, y, 14, gray, 'left')
    text(value, x + 171, y, 16, tint, 'right', 710)
  }
  if (t.page === 'engine') {
    head(
      'PT6E    /    ENGINE',
      s.running ? 'RUN' : s.engine === 'starting' ? 'START' : 'OFF',
      s.running ? green : gold,
    )
    const items = [
      ['PWR', s.power * 100, 100, '%'],
      ['PROP', t.rpm, 1925, 'RPM'],
      ['ITT', s.temperature, 850, '°C'],
    ]
    items.forEach(([name, value, limit, unit], i) => {
      const x = 70 + 135 * i,
        y = 108
      const a = Math.PI * 0.78,
        b = Math.PI * 2.22
      arc(x, y, 51, a, b, '#324557', 7)
      arc(x, y, 51, a, a + (b - a) * clamp(value / limit), green, 6)
      for (let j = 0; j < 11; j++) {
        const k = a + ((b - a) * j) / 10
        line(
          x + Math.cos(k) * 44,
          y + Math.sin(k) * 44,
          x + Math.cos(k) * 49,
          y + Math.sin(k) * 49,
          white,
          1,
        )
      }
      const p = a + (b - a) * clamp(value / limit)
      line(
        x + Math.cos(p) * 40,
        y + Math.sin(p) * 40,
        x + Math.cos(p) * 58,
        y + Math.sin(p) * 58,
        white,
        3,
      )
      text(name, x, y - 19, 14, gray)
      text(Math.round(value), x, y + 3, 23, white, 'center', 730)
      text(unit, x, y + 25, 13, cyan)
    })
    line(13, 162, 397, 162, '#536674')
    read(15, 186, 'FUEL', Math.round(s.tank) + ' L')
    read(218, 186, 'FLOW', Math.round(t.rate) + ' L/H')
    read(15, 219, 'LEVER', Math.round(f.throttle * 100) + ' %', cyan)
    read(218, 219, 'ENDUR', t.rate > 1 ? (s.tank / t.rate).toFixed(1) + ' H' : '––', green)
  } else if (t.page === 'air') {
    const warning = t.cabin > 10000
    const status = warning ? 'CABIN HIGH' : !t.supply ? 'NO AIR' : t.ground ? 'GROUND' : 'AUTO'
    head('CABIN   /   PRESSURE', status, warning ? '#ff5c51' : t.supply ? green : gold)
    const vs = Math.round(t.cabinVS / 10) * 10
    const gauge = (x, name, value, limit, label, hue) => {
      const y = 97,
        start = Math.PI * 0.8,
        span = Math.PI * 1.4
      const end = start + span * clamp(value / limit)
      arc(x, y, 49, start, start + span, '#284051', 6)
      arc(x, y, 49, start, end, hue, 6)
      for (let tick = 0; tick <= 10; tick++) {
        const a = start + (span * tick) / 10
        const dx = Math.cos(a),
          dy = Math.sin(a)
        line(x + dx * 44, y + dy * 44, x + dx * 50, y + dy * 50, white, tick % 5 ? 1 : 2)
      }
      disk(x + Math.cos(end) * 49, y + Math.sin(end) * 49, 4, white)
      text(name, x, 79, 13, gray)
      text(label, x, 103, 21, hue, 'center', 720)
    }
    gauge(70, 'CAB  FT', t.cabin, 12000, Math.round(t.cabin), warning ? '#ff5c51' : green)
    gauge(205, 'ΔP  PSI', t.delta, 6.2, t.delta.toFixed(2), t.delta > 6.15 ? gold : green)
    gauge(
      340,
      'TEMP  °C',
      t.temp,
      32,
      t.temp.toFixed(1),
      Math.abs(t.temp - t.setTemp) > 5 ? gold : green,
    )
    text((vs > 0 ? '+' : '') + vs + ' FPM', 70, 151, 14, white)
    text(t.supply ? 'BLEED ON' : 'BLEED OFF', 205, 151, 14, t.supply ? green : gold)
    text('OAT ' + Math.round(t.oat) + ' °C', 340, 151, 14, white)
    line(12, 168, 398, 168, '#415260')
    for (const [x, y, w, h, id] of tbmKeys) {
      rect(x, y, w, h, 4, hover === id ? '#245470' : '#122b3b', hover === id ? white : '#447088')
      if (id === 'tbm-bleed') {
        text('BLEED', x + w * 0.5, y + 14, 13, gray)
        text(t.bleed ? 'AUTO' : 'OFF', x + w * 0.5, y + 35, 17, t.bleed ? cyan : gold)
      } else text(id.endsWith('plus') ? '+' : '−', x + w / 2, y + h / 2, 26, cyan)
    }
    text('LDG FT', 178, 192, 12, gray)
    text(t.field, 178, 214, 16, cyan)
    text('SET °C', 330, 192, 12, gray)
    text(t.setTemp, 330, 214, 17, cyan)
  } else if (t.page === 'electric') {
    const live = t.generation
    head('ELECTRICAL', live ? 'GEN ONLINE' : 'ON BATTERY', live ? green : gold)
    const bus = live ? green : gold
    const box = (x, y, label, status, color, hovering = false) => {
      rect(x, y, 148, 58, 5, hovering ? '#244763' : '#102535', hovering ? white : color)
      text(label, x + 74, y + 15, 13, gray)
      text(status, x + 74, y + 38, 19, color)
    }
    line(100, 98, 100, 138, live ? green : gray, 3)
    line(310, 98, 310, 138, bus, 3)
    line(53, 138, 357, 138, bus, 4)
    line(100, 138, 100, 166, bus, 3)
    line(310, 138, 310, 166, bus, 3)
    box(
      26,
      43,
      'GEN    •    SELECT',
      t.generator ? 'AUTO' : 'OFF',
      live ? green : gold,
      hover === 'tbm-gen',
    )
    box(
      236,
      43,
      'BAT    ' + Math.round(t.charge * 100) + ' %',
      (t.amps > 0 ? '+' : '') + t.amps.toFixed(1) + ' A',
      bus,
    )
    rect(153, 119, 104, 37, 4, '#0b1b28', bus)
    text(t.volts.toFixed(1) + ' V', 205, 138, 18, bus)
    box(26, 166, 'ESS BUS', t.essential ? 'ON' : 'OFF', t.essential ? green : gray)
    box(236, 166, 'AVIONICS', s.screens ? 'ON' : 'OFF', s.screens ? green : gray)
  } else {
    const { title, items } = app.circuit?.checklist(f) ?? s.checklist(f, app.start === 2 && !f.onGround)
    const done = items.filter((item) => item[2]).length
    head(title.toUpperCase(), done + ' / ' + items.length, done === items.length ? green : cyan)
    const pending = items.findIndex((item) => !item[2])
    const first = Math.max(0, Math.min(items.length - 7, pending < 0 ? items.length : pending - 1))
    items.slice(first, first + 7).forEach(([label, _id, ok], i) => {
      const y = 49 + i * 29
      disk(19, y, 5, ok ? green : gold)
      text(label, 33, y, 15, ok ? gray : white, 'left')
      text(ok ? 'OK' : '–', 392, y, 15, ok ? green : gold, 'right')
    })
  }
}
export function tbmDisplay(c, app, hover, tools, flightDisplay, engine, map) {
  const { rect, text, line } = tools
  const f = app.flight,
    s = f.systems,
    t = s.tbm
  // Both primary screens use the same orientation and flight state.
  if (s.screens) {
    for (const x of [48, 982]) {
      c.save()
      c.translate(x, 60)
      c.scale(410 / 439, 242 / 262)
      flightDisplay(c, f, app.settings, app.circuit)
      c.restore()
    }
    c.save()
    c.translate(515, 60)
    if (t.page === 'map' && app.circuit?.taxi && app.circuit.visible) taxiMap(c, f, app.circuit.taxi)
    else if (t.page === 'map') {
      c.scale(410 / 439, 242 / 262)
      engine(c, app)
      c.translate(126, 0)
      map()
    } else systemsPage(c, app, hover, tools)
    c.restore()
  } else if (t.essential && s.master) {
    rect(515, 60, 410, 242, 5, '#09111b')
    text('TBM   960', 720, 113, 24, white)
    text(
      s.engine === 'starting'
        ? 'START  ' + Math.round(100 * s.spool) + ' %'
        : s.avionics
          ? 'BUS LOW'
          : 'AVIONICS OFF',
      720,
      154,
      16,
      gold,
    )
    line(596, 180, 844, 180, '#394d59', 6)
    line(596, 180, 596 + 248 * s.spool, 180, cyan, 6)
    text(t.volts.toFixed(1) + ' V     /     ' + Math.round(t.rpm) + ' RPM', 720, 224, 16, cyan)
  }
  if (s.screens && t.cabin > 10000) {
    for (const x of [253, 1187]) {
      rect(x - 98, 312, 196, 30, 3, '#982b29')
      text('CABIN ALTITUDE', x, 327, 15, white)
    }
  }
  const width = 410 / tbmModes.length
  tbmModes.forEach((page, i) => {
    const x = 515 + i * width,
      on = s.screens && page === t.page
    const over = hover === 'tbm-' + page
    rect(x + 1, 309, width - 2, 36, 4, on ? '#17394d' : '#191f24', over ? cyan : '#454c53')
    if (on) line(x + 6, 343, x + width - 6, 343, cyan, 2)
    text(['MAP', 'ENGINE', 'AIR', 'ELEC', 'CHECK'][i], x + width / 2, 327, 14, on ? cyan : white)
  })
}
