import { Flight } from '../src/flight/flight.js'
import { fleet, places } from '../src/flight/data.js'
import { DEG } from '../src/engine/math.js'
import { pathToFileURL } from 'node:url'

const neutral = { pitch: 0, roll: 0, yaw: 0, brake: 0, power: 0, trim: 0 }
const settings = { weather: 0, wind: 0, assist: false }
// Independent tests always use the same initial weather, altitude and speed.
// Only the initial condition is seeded. All later changes use Flight.step.
const alt = 1200
const grid = { ...places[2], alt, heading: 0 }
const flat = 424
function aircraft(a, start = 0) {
  return new Flight(a, start === 1 ? { ...grid, alt: flat } : grid, start)
}
const step = (f, u, hz, ground = 0) => f.step(1 / hz, { ...neutral, ...u }, settings, ground)
const sat = (x) => Math.min(1, Math.max(-1, x))
function performanceTrial(a, hz, climb) {
  if (climb && !a.thrust) return null
  const f = aircraft(a)
  f.pos[0] = -1000
  f.throttle = climb ? 1 : 0
  const v = (f.speed = a.stall * (climb ? 1.58 : 1.47))
  let pitch = 0,
    delta = 0,
    startAlt = 0,
    startDistance = 0
  for (let i = 0; i < hz * 43; i++) {
    const speedError = (f.speed - v) / v
    delta = Math.max(-0.3, Math.min(0.8, delta + (speedError * 0.12) / hz))
    pitch = sat(2.4 * (delta + 1.27 * speedError - f.gamma) - f.pitchRate * 0.23)
    step(f, { pitch }, hz)
    if (i === hz * 30 - 1) {
      startAlt = f.pos[1]
      startDistance = f.distance
    }
  }
  return {
    gain: (f.pos[1] - startAlt) / 13,
    angle: Math.atan2(startAlt - f.pos[1], f.distance - startDistance) * DEG,
    v: f.speed,
    ratio: f.speed / v,
    pitch,
    crash: f.crashed,
    stall: f.stall,
  }
}
export function trial(a, hz) {
  let take = null
  if (a.thrust) {
    const f = aircraft(a, 1)
    for (let i = 0; i < 60 * hz && f.onGround; i++)
      step(f, { power: 1, pitch: f.speed > a.stall * 1.06 ? 1 : 0 }, hz, flat)
    if (!f.onGround) take = f.speed
  }
  const turn = aircraft(a)
  let rate = 0
  for (let i = 0; i < hz * 2; i++) {
    step(turn, { roll: 1 }, hz)
    rate = Math.max(rate, DEG * turn.rollRate)
  }
  const f = aircraft(a)
  f.throttle = 0
  f.pos[0] = -1000
  f.speed = a.stall * 1.4
  let speed = 0,
    aoa = 0,
    recovery = 0,
    st = 0
  for (let i = 0; i < 60 * hz; i++) {
    const pitch = st
      ? -0.11
      : Math.max(0.12, Math.min(1, 0.28 - 5.94 * f.gamma - 0.161 * f.pitchRate + 0.15 * f.time))
    step(f, { pitch }, hz)
    if (f.stall && !st) {
      st = f.time
      speed = f.speed
      aoa = f.alpha * DEG
    }
    if (st && !f.stall) {
      recovery = f.time - st
      break
    }
  }
  return {
    take,
    rate,
    speed,
    aoa,
    st,
    recovery,
    climb: performanceTrial(a, hz, true)?.gain ?? null,
    glide: performanceTrial(a, hz, false).angle,
  }
}

export function slipTrial(side, hz) {
  const f = aircraft(fleet.find((a) => a.id === 'extra'))
  f.speed = 34
  f.throttle = 0.38
  let separation = 0,
    entry = 0,
    rate = 0,
    recovered = 0,
    low = f.pos[1],
    level = 0
  for (let i = 0; i < 14 * hz; i++) {
    const input =
      i < (hz * 17) / 12
        ? { pitch: 0.89, yaw: 0.86 * side }
        : i < (hz * 7) / 3
          ? { pitch: -0.1, yaw: -0.27 * side }
          : {
              pitch: Math.min(0.34, Math.max(-0.27, -f.gamma * 0.83)),
              power: 1,
              roll: i < (hz * 8) / 3 ? 0.35 * side : sat(-f.roll * 0.82 - f.rollRate * 0.19),
            }
    step(f, input, hz)
    if (!f.dynamics || f.crashed) throw Error('Manöver fehlgeschlagen')
    const d = f.dynamics
    separation = Math.max(separation, (d.stallRight - d.stallLeft) * side)
    rate = Math.max(rate, f.rollRate * side * DEG)
    low = Math.min(low, f.pos[1])
    if (f.stall && !entry) entry = f.time
    if (entry && !f.stall && !recovered) recovered = f.time
    if (recovered && !level && f.vs >= 0) level = f.time
  }
  return { entry, separation, rate, recovered, level, loss: alt - low }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const val = (x) => (x == null ? '–' : x.toFixed(2).replace('.', ','))
  const row = (id, hz, values) => console.log('| ' + [id, hz, ...values.map(val)].join(' | ') + ' |')
  console.log(
    '| Muster | Hz | Abheben m/s | Steigen m/s | Gleitwinkel ° | Rollrate °/s | Abriss m/s | α ° | Freigabe s |',
  )
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const a of fleet)
    if (a.id !== 'heli')
      for (const hz of [60, 120, 240]) {
        const m = trial(a, hz)
        row(a.name, hz, [m.take, m.climb, m.glide, m.rate, m.speed, m.aoa, m.recovery])
      }
  console.log('\n## EXTRA 330LX mit seitlichem Abriss\n')
  console.log(
    '| Auslenkung | Hz | Abriss ab s | Differenz in Prozentpunkten | Rollrate °/s | Freigabe bei s | Steigen ab s | Höhenverlust m |',
  )
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const side of [-1, 1])
    for (const hz of [60, 120, 240]) {
      const m = slipTrial(side, hz)
      row(side < 0 ? 'Links' : 'Rechts', hz, [
        m.entry,
        m.separation * 100,
        m.rate,
        m.recovered,
        m.level,
        m.loss,
      ])
    }
}
