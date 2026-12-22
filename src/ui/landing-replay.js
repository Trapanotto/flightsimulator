import { add, sub, mul, basis, angle, clamp, mix } from '../engine/math.js'
import './landing-replay.css'

// Read-only samples. The current aircraft remains parked and its engine,
// flight time and selected view stay untouched while the player scrubs.
function interpolate(frames, t, spec) {
  let i = 1
  while (i < frames.length - 1 && frames[i].time < t) i++
  const a = frames[i - 1],
    b = frames[i]
  const k = clamp((t - a.time) / Math.max(0.00001, b.time - a.time))
  const f = { spec, pos: a.pos.map((v, j) => mix(v, b.pos[j], k)), systems: {} }
  for (const key of ['speed', 'pitch', 'vs', 'spin', 'wheelAngle', 'gearPos', 'ground'])
    f[key] = mix(a[key], b[key], k)
  for (const key of ['roll', 'heading']) f[key] = a[key] + angle(b[key] - a[key]) * k
  for (const [key, value] of Object.entries(a.systems))
    f.systems[key] = typeof value === 'number' ? mix(value, b.systems[key], k) : value
  return f
}
export function replay(app, panel, result, open, back) {
  const close = () => {
    app.replay = null
    back()
  }
  open('3D-Wiederholung', 'flight-replay', close)
  const controls = document.createElement('div')
  controls.className = 'replay-controls'
  controls.innerHTML =
    '<button class="play"></button><input type="range" aria-label="Flugposition" step="0.01"><output></output><select aria-label="Kameraposition"><option>Seitenansicht</option><option>Am Pistenrand</option><option>Verfolger</option><option>Von oben</option></select><select aria-label="Abspieltempo"><option value=".25">0,25×</option><option value=".5" selected>0,5×</option><option value="1">1×</option><option value="2">2×</option></select><button class="action">Auswertung</button>'
  panel.append(controls)
  const [play, seek, value, view, rate, exit] = /** @type {any[]} */ ([...controls.children])
  const contact = result.trace.at(-1),
    strip = app.landing.rwy
  const frames = [...result.trace, ...result.roll]
  const first = frames[0].time - contact.time,
    last = frames.at(-1).time - contact.time
  seek.min = first
  seek.max = last
  let time = Math.max(first, -5),
    paused = app.still
  function status() {
    play.textContent = paused ? 'Abspielen' : 'Pause'
    seek.value = time
  }
  status()
  exit.onclick = close
  play.onclick = () => {
    if (time >= last) time = Math.max(-5, first)
    paused = !paused
    status()
  }
  seek.oninput = () => {
    paused = true
    time = +seek.value
    status()
  }
  app.replay = {
    frame(dt, aspect) {
      if (!paused) {
        time = Math.min(time + dt * Number(rate.value), last)
        if (time >= last) paused = true
        status()
      }
      const f = interpolate(frames, time + contact.time, app.spec)
      const dir = basis(f.heading, f.pitch, f.roll)
      const scale = Math.max(f.spec.span, f.spec.length * 1.18) / Math.min(1, aspect / 1.5)
      const field = basis(strip.heading)
      const mode = view.selectedIndex
      let pos,
        tan = 0.32
      if (mode === 1) {
        pos = add(contact.pos, add(mul(field.r, strip.width * 0.5 + 15), mul(field.f, 14)))
        pos[1] = contact.ground + 2.2
        tan = clamp((0.92 * scale) / Math.hypot(...sub(f.pos, pos)), 0.05, 0.55)
      } else if (mode === 2) {
        pos = add(f.pos, add(mul(field.f, -1.86 * scale), mul(field.u, 0.47 * scale)))
      } else if (mode === 3) {
        pos = add(f.pos, add(mul(field.u, 2.75 * scale), mul(field.f, -0.01)))
      } else {
        pos = add(f.pos, add(mul(field.r, -2.06 * scale), mul(field.f, 0.83 * scale)))
        pos[1] += scale * 0.11
      }
      pos[1] = Math.max(pos[1], (app.world.elevation(pos)?.h ?? f.ground) + 0.92)
      const d = sub(f.pos, pos)
      const pitch = Math.atan2(d[1], Math.hypot(d[0], d[2])) - 0.045
      const cam = { ...basis(Math.atan2(d[0], -d[2]), pitch), pos, tan, aspect }
      value.textContent =
        (time > 0 ? '+' : '') + time.toFixed(1) + ' s  ·  ' + Math.round(f.speed * 1.944) + ' kt'
      return { flight: f, dir, cam }
    },
  }
  document.getElementById('instruments').hidden = true
}
