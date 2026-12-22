import './stream-panel.css'
import { step, clamp } from '../engine/math.js'
import { apronFor, localPosition } from '../world/apron.js'
import { approachLOD, airportTiles } from '../flight/approach.js'

const size = (n) =>
  n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KiB' : (n / 1048576).toFixed(1) + ' MiB'
const atlas = [
  ['terrain', 'Höhenmodell', '#68ddc6'],
  ['images', 'Luftbilder', '#6ec0ff'],
  ['city', 'Orte & Bäume', '#c1a7f9'],
  ['maps', 'Karten & Suche', '#f7c66c'],
]
function chart(canvas, world, strip, flight, field) {
  const ctx = canvas.getContext('2d'),
    W = canvas.width,
    H = canvas.height
  const keys = airportTiles(strip, world.grid)
  const { grid } = world
  const mid = localPosition(strip, (strip.length - 1800) * 0.5, 0)
  const scale = Math.min(
    (W - 150) / (Math.abs(strip.dx) * (strip.length + 2000) + 1800),
    (H - 130) / (Math.abs(strip.dz) * (strip.length + 2000) + 1300),
  )
  const screen = (x, z) => [W * 0.5 + (x - mid[0]) * scale, H * 0.5 + (z - mid[1]) * scale]
  const local = (a, b) => screen(...localPosition(strip, a, b))
  const d = step(approachLOD),
    [lon, lat] = grid.geo([mid[0], 0, mid[1]])
  const centerX = Math.floor((lon + 180) / d),
    centerY = Math.floor((90 - lat) / d)
  const outline = []
  ctx.fillStyle = '#101e30'
  ctx.fillRect(0, 0, W, H)
  // Draw only actual local tiles at the required detail. The chart is
  // read-only and opening it must not initiate any new data requests.
  const base = world.elevation([strip.x, 0, strip.z])?.h ?? 0
  for (let x = centerX - 5; x <= centerX + 5; x++)
    for (let y = centerY - 4; y <= centerY + 4; y++) {
      const key = approachLOD + '/' + x + '/' + y
      const t = world.nodes.get(key)
      const { x0, z0, w, h } = grid.tile(approachLOD, x, y)
      const [a, b] = screen(x0, z0)
      const width = w * scale,
        height = h * scale
      if (a > W || b > H || a + width < 0 || b + height < 0) continue
      const required = keys.includes(key)
      if (t?.terrain) {
        const { indices, v, count } = t.terrain
        // Hillshade uses the stored normals. No airport heights are invented.
        for (let k = 0; k < count; k += 3) {
          const j = indices[k] * 6
          const l = clamp(0.36 - (v[j + 3] + v[j + 5]) * 0.21 + (v[j + 1] - base) * 0.00022, 0.22, 0.7)
          ctx.fillStyle = required ? 'hsl(170 44% ' + l * 74 + '%)' : 'hsl(207 33% ' + l * 53 + '%)'
          ctx.strokeStyle = ctx.fillStyle
          ctx.lineWidth = 1.3
          ctx.beginPath()
          for (let i = 0; i < 3; i++) {
            const q = indices[k + i] * 6
            ctx.lineTo(a + v[q] * scale, b + v[q + 2] * scale)
          }
          ctx.closePath()
          ctx.fill()
          ctx.stroke()
        }
      }
      if (required && !t?.terrain) {
        ctx.fillStyle = '#623f30'
        ctx.fillRect(a, b, width, height)
      }
      outline.push([a, b, width, height, required, t?.terrain])
    }
  for (const [x, y, w, h, required, done] of outline) {
    ctx.strokeStyle = required ? (done ? '#6adeca88' : '#ffbb6c') : '#cadaeb29'
    ctx.lineWidth = required ? 2.5 : 1
    ctx.strokeRect(x, y, w, h)
  }
  function line(u, v, color, width, dash = []) {
    ctx.lineWidth = width
    ctx.strokeStyle = color
    ctx.setLineDash(dash)
    ctx.beginPath()
    ctx.moveTo(...u)
    ctx.lineTo(...v)
    ctx.stroke()
    ctx.setLineDash([])
  }
  function label(text, u, v, color) {
    ctx.font = '600 22px "Inter Variable", sans-serif'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    ctx.strokeStyle = '#0a1828'
    ctx.lineWidth = 6
    ctx.strokeText(text, u, v)
    ctx.fillStyle = color
    ctx.fillText(text, u, v)
  }
  const layout = apronFor(strip.code)
  if (layout) {
    const { lane, dock, exits, width, spacing } = layout
    for (const a of exits) line(local(a, 0), local(a, lane), '#ffc658', 3)
    line(local(exits[0], lane), local(exits.at(-1), lane), '#ffc658', 3)
    line(local(dock, lane), local(dock, -width), '#ffc658', 3)
    line(local(dock, -width), local(dock + spacing * 4, -width), '#ffc658', 7)
  }
  line(local(-1880, 0), local(0, 0), '#dffaffb8', 3, [9, 9])
  line(local(0, 0), local(strip.length, 0), '#081a2a', 15)
  line(local(0, 0), local(strip.length, 0), 'white', 9)
  const [a, b] = local(0, -500)
  label('RWY ' + strip.number, a, b, '#f0ffff')
  for (const ai of field?.flights ?? []) {
    if (!ai.visible || field.strip?.code !== strip.code) continue
    const [u, v] = local(ai.a, ai.b)
    ctx.fillStyle = '#ff896e'
    ctx.beginPath()
    ctx.arc(u, v, 7, 0, Math.PI * 2)
    ctx.fill()
  }
  const [x, y] = screen(flight.pos[0], flight.pos[2])
  if (x > 0 && y > 0 && x < W && y < H) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(flight.heading)
    ctx.beginPath()
    for (const p of [
      [0, -23],
      [5, -8],
      [23, 1],
      [23, 6],
      [4, 3],
      [3, 12],
      [8, 17],
      [8, 21],
      [0, 18],
      [-8, 21],
      [-8, 17],
      [-3, 12],
      [-4, 3],
      [-23, 6],
      [-23, 1],
      [-5, -8],
    ])
      ctx.lineTo(...p)
    ctx.closePath()
    ctx.lineWidth = 4
    ctx.strokeStyle = '#0e1822'
    ctx.stroke()
    ctx.fillStyle = '#74eaff'
    ctx.fill()
    ctx.restore()
  }
  label('N', W - 35, 35, '#cfdeec')
  line([28, H - 29], [28 + scale * 1000, H - 29], 'white', 4)
  label('1 km', 28 + scale * 500, H - 52, 'white')
}

export function streamPanel(app, panel, done) {
  const world = app.world,
    stream = world.stream
  const content = document.createElement('section')
  content.className = 'link-view'
  panel.append(content)
  content.innerHTML = `
  <div class="link-chart"><div class="link-line"><strong></strong><span></span></div>
    <canvas width="850" height="560" aria-label="Karte des geladenen Geländes an der Piste"></canvas>
    <div class="link-key"><span>Geladen</span><span>Fehlt</span><span>Weitere Umgebung</span></div>
    <div class="link-message" role="status"></div><small class="link-atc"></small><small class="link-data"></small>
  </div>
  <div class="link-values"><strong></strong><div class="link-split"></div>
  <div class="link-groups"></div><div class="link-activity"></div>
  <label><input type="checkbox" class="switch"/>Daten sparen</label>
  <small>Begrenzt parallele Abrufe und reduziert entfernte Details. Die Auflösung am Flugplatz bleibt erhalten.</small><button class="clear-tiles">Lokalen Kachelspeicher leeren</button></div>
  <small class="link-foot">Daten seit dem Öffnen der Seite, nach dem Entpacken. Der Browser kann Inhalte aus seinem Cache liefern. Gültige Kacheln bleiben für weitere Starts im Browser. Die Karte zeigt die Höhenkacheln der Stufe 13.</small>
  <button class="primary">Zurück</button>`
  const get = (q) => content.querySelector(q)
  get('button.primary').onclick = done
  const clear = get('.clear-tiles')
  clear.onclick = async () => {
    clear.disabled = true
    try {
      await stream.disk.clear()
      clear.textContent = 'Lokale Kacheln gelöscht'
    } catch {
      clear.textContent = 'Löschen nicht möglich'
    }
    setTimeout(() => {
      clear.disabled = false
      clear.textContent = 'Lokalen Kachelspeicher leeren'
    }, 2200)
  }
  const control = get('input')
  control.checked = app.settings.economy
  control.onchange = () => {
    app.settings.economy = control.checked
    stream.mode = control.checked ? 'eco' : 'auto'
    app.save()
  }
  const strip = world.arrival ?? world.runway
  const rows = atlas.map(([key, label, col]) => {
    const row = document.createElement('div'),
      bar = document.createElement('div')
    bar.style.background = col
    row.innerHTML = '<span></span><strong></strong>'
    row.firstChild.textContent = label
    const first = /** @type {HTMLElement} */ (row.firstChild)
    first.style.setProperty('--marker', col)
    get('.link-split').append(bar)
    get('.link-groups').append(row)
    return { key, row, bar }
  })
  const stats = [
    'Verbindung',
    'Arbeitsspeicher',
    'Aus dem RAM',
    'Kacheln im Browser',
    'Lokal geladen',
    'Aktive Abrufe',
    'Antwortzeit',
  ].map((name) => {
    const row = document.createElement('div')
    row.innerHTML = '<span></span><strong></strong>'
    row.firstChild.textContent = name
    get('.link-activity').append(row)
    return row.lastChild
  })
  const canvas = get('canvas')
  let prev = ''
  function update() {
    if (!panel.open || !content.isConnected) return
    const s = stream.stats(),
      c = world.coverage(strip)
    clear.hidden = s.diskUnavailable
    const view = [world.loaded, world.nodes.size, c.loaded].join(',')
    if (view !== prev) {
      chart(canvas, world, strip, app.flight, app.circuit?.fieldTraffic)
      prev = view
    }
    get('.link-line strong').textContent = strip.name + ' · ' + strip.code
    get('.link-line span').textContent = c.loaded + ' / ' + c.total + ' Kacheln'
    get('.link-values > strong').textContent = size(s.bytes) + ' abgerufen'
    const active = world.arrival === strip
    const t = app.circuit?.trafficStatus
    get('.link-message').textContent =
      (c.ready
        ? 'Piste und Anflug vollständig'
        : active
          ? 'Gelände im Anflug unvollständig'
          : 'Platz teilweise ausserhalb des Ladebereichs') +
      (t?.code === strip.code ? ' · ' + (t.occupied ? 'Piste belegt' : 'Piste frei') : '')
    for (const { key, row, bar } of rows) {
      row.lastChild.textContent = size(s.groups[key])
      bar.style.width = (100 * s.groups[key]) / Math.max(1, s.bytes) + '%'
    }
    get('.link-atc').textContent =
      t?.code === strip.code && t.status
        ? t.status + (t.seconds > 0 ? ' · ' + Math.ceil(t.seconds) + ' s' : '')
        : ''
    get('.link-data').textContent =
      world.photoErrors && world.missingImages
        ? 'Luftbilder teilweise ausstehend · ' + world.missingImages + ' Kacheln mit Ersatzdarstellung'
        : ''
    const values = [
      s.blocked
        ? 'Zugriff verweigert'
        : s.cooldown
          ? 'Pause · ' + s.cooldown + ' s'
          : s.paced
            ? 'Gedrosselt'
            : 'Automatisch',
      size(s.size) + ' / ' + size(s.capacity),
      size(s.saved) + ' · ' + s.hits + ' Treffer',
      s.diskUnavailable ? 'Nicht verfügbar' : size(s.diskSize) + ' / ' + size(s.diskLimit),
      size(s.diskSaved) + ' · ' + s.diskHits + ' Treffer',
      s.active + ' · ' + s.waiting + ' wartend',
      s.latency + ' ms',
    ]
    values.forEach((v, i) => (stats[i].textContent = v))
    setTimeout(update, 500)
  }
  update()
}
