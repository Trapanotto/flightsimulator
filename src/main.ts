import type {
  AircraftSpec,
  CameraState,
  FlightEvent,
  FrameState,
  Quality,
  Tier,
} from './core/contracts.ts'
import { invert4, mul4, perspective, viewFromQuat, DEG, clamp } from './core/math.ts'
import { lonLatToWorld } from './core/geo.ts'
import { places, runways } from './core/places.ts'
import { guessTier, QUALITY } from './core/quality.ts'
import { setGlobalDefines } from './render/gl.ts'
import { FrameBlock } from './render/frame.ts'
import { Sky } from './render/sky.ts'
import { Pipeline } from './render/pipeline.ts'
import { Pacing } from './render/pacing.ts'
import type { Clouds } from './render/clouds.ts'
import { Terrain } from './world/terrain.ts'
import { RunwayRenderer } from './world/runway.ts'
import type { Scenery } from './world/scenery.ts'
import { aircraft } from './aircraft/specs.ts'
import { AircraftModel } from './aircraft/model.ts'
import { Flight } from './flight/flight.ts'
import { Input } from './flight/input.ts'
import { Cameras } from './flight/cameras.ts'
import type { Course } from './flight/course.ts'
import { UI, type Selection } from './ui/ui.ts'
import { read, write } from './ui/settings.ts'
import type { Sound } from './audio/audio.ts'

const HOURS = { morning: 7.2, day: 13, evening: 20.1 } as const
const AUTO_KEY = 'auto-tier'

type Screen = 'menu' | 'starting' | 'flight' | 'pause' | 'result'

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!

function pickQuality(choice: 'auto' | Tier): Quality {
  if (choice !== 'auto') return QUALITY[choice]
  // A tier learned from measured frame times on this device beats the guess.
  const learned = read(AUTO_KEY)
  if (typeof learned === 'number' && QUALITY[learned]) return QUALITY[learned]
  const probe = document.createElement('canvas').getContext('webgl2')
  if (!probe) return QUALITY[0]
  const tier = guessTier(probe)
  probe.getExtension('WEBGL_lose_context')?.loseContext()
  return QUALITY[tier]
}

function boot() {
  let screen: Screen = 'menu'
  let sound: Sound | null = null
  let clouds: Clouds | null = null
  let scenery: Scenery | null = null
  let course: Course | null = null
  let sink = 0
  let waited = 0

  const ui = new UI({
    start: () => begin(),
    select: (s) => select(s),
    pause: () => setPaused(true),
    resume: () => setPaused(false),
    restart: () => begin(),
    menu: () => toMenu(),
    camera: () => cameras.next(),
    settings: (s) => {
      if (s.graphics !== graphics) {
        if (s.graphics === 'auto') write(AUTO_KEY, null)
        location.reload()
        return
      }
      if (sound) sound.enabled = s.sound
      input.invert = s.invert
      if (s.tilt) void input.enableTilt()
      else input.disableTilt()
    },
    stick: (x, y, active) => input.setTouchStick(x, y, active),
    throttle: (v) => input.setThrottle(v),
    brake: (b) => input.setBrake(b),
  })
  const graphics = ui.settings.graphics
  const quality = pickQuality(graphics)

  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: !quality.hdr,
    depth: true,
    stencil: false,
    powerPreference: 'high-performance',
  })
  if (!gl) {
    ui.fatal('Dieser Browser unterstützt kein WebGL 2.')
    return
  }
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    cancelAnimationFrame(raf)
    ui.fatal('Die Grafik wurde vom System angehalten. Bitte neu laden.')
  })
  setGlobalDefines({ HDR: quality.hdr, TIER: quality.tier })

  const block = new FrameBlock(gl)
  const sky = new Sky(gl, quality)
  const terrain = new Terrain(gl, quality)
  const pipeline = new Pipeline(gl, canvas, quality)
  const pacing = new Pacing(quality)
  const runwayRenderer = new RunwayRenderer(gl, quality, terrain)
  const input = new Input(canvas)
  const cameras = new Cameras()
  input.invert = ui.settings.invert

  let spec: AircraftSpec = aircraft[0]
  let flight = new Flight(spec, terrain)
  let model: AircraftModel | null = null

  const camera: CameraState = { pos: [0, 3000, 0], rot: [0, 0, 0, 1], fovY: 50 * DEG, near: 2 }
  const proj = new Float32Array(16)
  const view = new Float32Array(16)
  const frame: FrameState = {
    camera,
    width: 1,
    height: 1,
    time: 0,
    dt: 0,
    viewProj: new Float32Array(16),
    invViewProj: new Float32Array(16),
    sunDir: sky.sunDir,
  }

  const placeOf = (s: Selection) => places.find((p) => p.id === s.place) ?? places[0]
  const runwayOf = (s: Selection) => runways.find((r) => r.code === placeOf(s).runway)!

  function select(s: Selection) {
    const place = placeOf(s)
    sky.setTime(HOURS[s.time])
    const [x, z] = lonLatToWorld(place.lon, place.lat)
    terrain.setFocus(x, z)
    if (spec.id !== s.aircraft || !model) {
      spec = aircraft.find((a) => a.id === s.aircraft)!
      model?.dispose()
      model = null
    }
  }

  function begin() {
    const s = ui.selection
    void loadSound()
    model ??= new AircraftModel(gl!, quality, spec.id)
    flight = new Flight(spec, terrain)
    flight.onEvent = onFlightEvent
    course?.dispose()
    course = null
    if (s.mode === 'runway') {
      const [x, z] = runwayOf(s).start
      terrain.setFocus(x, z)
    } else {
      const [x, z] = lonLatToWorld(placeOf(s).lon, placeOf(s).lat)
      terrain.setFocus(x, z)
    }
    waited = 0
    screen = 'starting'
  }

  /** Places the aircraft once the ground below the start is detailed enough. */
  function launch() {
    const s = ui.selection
    const place = placeOf(s)
    if (s.mode === 'runway') {
      flight.reset({ runway: runwayOf(s) })
      input.reset(0)
    } else {
      const [x, z] = lonLatToWorld(place.lon, place.lat)
      const alt = Math.max(place.alt, terrain.heightAt(x, z) + 350)
      flight.reset({ x, z, alt, heading: place.heading * DEG, speed: spec.cruise })
      input.reset(flight.state.throttle)
      if (s.mode === 'rings') {
        void import('./flight/course.ts').then(({ Course }) => {
          if (screen === 'flight' && ui.selection.mode === 'rings' && !course)
            course = new Course(gl!, place, spec, terrain, flight.state)
        })
      }
    }
    sink = 0
    cameras.snap()
    screen = 'flight'
    ui.show('flight')
  }

  function onFlightEvent(e: FlightEvent) {
    sound?.event(e)
    if (e.type === 'touchdown') sink = Math.max(sink, e.sink)
    else if (e.type === 'crash') {
      const title = e.water ? 'Im Wasser gelandet' : 'Abgestürzt'
      setTimeout(() => finish(title, '', 'Nochmal'), 900)
    } else if (sink > 0) {
      const grade = sink < 1 ? 'Butterweich' : sink < 2 ? 'Sauber' : sink < 3.2 ? 'Fest' : 'Hart'
      const [side, runway] = centreLine()
      const where = runway ? `${runway} · ${side.toFixed(1)} m neben der Mittellinie` : 'Aussenlandung'
      finish(`${grade} gelandet`, `${sink.toFixed(1)} m/s · ${where}`, 'Weiter')
      sink = 0
    }
  }

  function centreLine(): [number, string | null] {
    const [x, , z] = flight.state.pos
    for (const r of runways) {
      const dx = (r.end[0] - r.start[0]) / r.length
      const dz = (r.end[1] - r.start[1]) / r.length
      const along = (x - r.start[0]) * dx + (z - r.start[1]) * dz
      const side = Math.abs(-(x - r.start[0]) * dz + (z - r.start[1]) * dx)
      if (along > -50 && along < r.length + 50 && side < r.width) return [side, r.name]
    }
    return [0, null]
  }

  function finish(title: string, detail: string, primary: string) {
    if (screen !== 'flight') return
    screen = 'result'
    ui.result({ title, detail, primary })
  }

  function setPaused(paused: boolean) {
    if (paused && screen === 'flight') {
      screen = 'pause'
      ui.show('pause')
      sound?.suspend()
    } else if (!paused && (screen === 'pause' || (screen === 'result' && !flight.state.crashed))) {
      screen = 'flight'
      ui.show('flight')
      sound?.resume()
    }
  }

  function toMenu() {
    screen = 'menu'
    course?.dispose()
    course = null
    sound?.suspend()
    ui.show('menu')
    select(ui.selection)
  }

  async function loadSound() {
    if (sound) {
      sound.unlock()
      sound.resume()
      return
    }
    const { Sound } = await import('./audio/audio.ts')
    sound ??= new Sound()
    sound.enabled = ui.settings.sound
    sound.unlock()
  }

  input.onAction = (a) => {
    if (a === 'pause') setPaused(screen === 'flight')
    if (screen !== 'flight') return
    if (a === 'camera') cameras.next()
    else if (a === 'reset') begin()
    else if (a === 'gear' || a === 'flaps') sound?.event({ type: a })
    else if (a === 'hud') ui.toggleHud()
    else if (a === 'sound') ui.toggleSound()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) setPaused(true)
  })

  // Optional modules follow once the first picture is on screen.
  let extrasRequested = false
  function loadExtras() {
    extrasRequested = true
    if (quality.cloudSteps > 0)
      void import('./render/clouds.ts').then((m) => (clouds = new m.Clouds(gl!, quality)))
    if (quality.treeRange || quality.buildingRange)
      void import('./world/scenery.ts').then((m) => (scenery = new m.Scenery(gl!, quality, terrain)))
    model ??= new AircraftModel(gl!, quality, spec.id)
  }

  let raf = 0
  let last = performance.now()
  let propAngle = 0
  let menuTime = 0
  let shown = false
  let fps = 0

  function tick(now: number) {
    raf = requestAnimationFrame(tick)
    const ms = now - last
    last = now
    const dt = clamp(ms / 1000, 0, 0.1)
    pacing.frame(ms, !document.hidden && shown)
    fps += (1000 / Math.max(ms, 1) - fps) * 0.05
    frame.dt = dt
    frame.time += dt

    const progress = terrain.progress()
    if (screen === 'starting') {
      waited += dt
      const s = ui.selection
      const [x, z] =
        s.mode === 'runway' ? runwayOf(s).start : lonLatToWorld(placeOf(s).lon, placeOf(s).lat)
      const level = terrain.levelAt(x, z)
      const enough = s.mode === 'runway' ? 12 : 11
      if (model?.ready() && (level >= enough || (waited > 6 && level >= ROOT))) launch()
    }
    if (screen === 'flight' || (screen === 'result' && !flight.state.crashed)) {
      input.update(dt, flight.state)
      flight.step(dt, input.control)
      if (course && screen === 'flight') {
        const e = course.update(dt, flight.state)
        if (e?.type === 'passed') sound?.event({ type: 'ring' })
        else if (e?.type === 'missed') ui.toast('Ring verpasst · +5 s')
        else if (e?.type === 'finished') {
          const missed = e.missed ? ` · ${e.missed} verpasst` : ''
          const best = e.best ? 'Bestzeit' : `Bestzeit ${e.bestTime.toFixed(1)} s`
          finish('Geschafft', `${e.time.toFixed(1)} s${missed} · ${best}`, 'Weiter')
          course.dispose()
          course = null
        }
      }
    }
    const flying = screen !== 'menu' && screen !== 'starting'
    if (flying)
      cameras.update(screen === 'pause' ? 0 : dt, flight.state, spec, terrain, input.look, camera)
    else {
      const place = placeOf(ui.selection)
      const [x, z] = lonLatToWorld(place.lon, place.lat)
      menuTime += dt
      cameras.menu(dt, menuTime, x, z, place.alt, place.heading * DEG, terrain, camera)
    }

    pipeline.resize(innerWidth, innerHeight, devicePixelRatio, pacing.scale)
    frame.width = canvas.width
    frame.height = canvas.height
    const aspect = canvas.width / canvas.height
    perspective(proj, camera.fovY, aspect, camera.near, quality.viewDistance)
    viewFromQuat(view, camera.rot)
    mul4(frame.viewProj, proj, view)
    invert4(frame.invViewProj, frame.viewProj)

    sky.update(frame)
    terrain.updateRelief(sky.sunDir)
    terrain.update(frame)
    Object.assign(block.relief, terrain.relief)
    scenery?.setPressure(pacing.level as 0 | 1 | 2)
    scenery?.update(frame)
    block.upload(frame, sky.lighting)
    sky.bind()
    terrain.bindRelief()

    // The aircraft poses itself once per frame; opaque parts go first, glass last.
    const visible = flying && !flight.state.crashed && model?.ready() ? model : null
    const from = cameras.mode === 'cockpit' ? 'cockpit' : 'outside'
    if (visible) {
      if (screen !== 'pause')
        propAngle = (propAngle + dt * (20 + flight.state.throttle * 230)) % (Math.PI * 2)
      visible.prepare(frame, flight.state, from, propAngle)
    }
    pipeline.begin(frame)
    if (sky.ready()) {
      visible?.draw(frame, flight.state, from, propAngle)
      terrain.draw(frame)
      runwayRenderer.draw(frame)
      visible?.drawShadow(frame, flight.state, terrain)
      scenery?.draw(frame)
      sky.draw(frame)
      if (flying) course?.draw(frame)
      visible?.drawGlass(frame)
    }
    pipeline.end(frame, clouds?.ready() ? clouds : null)

    if (!shown && progress.ready && sky.ready()) {
      shown = true
      document.documentElement.classList.add('ready')
      performance.mark('scene-ready')
    }
    if (shown && !extrasRequested) loadExtras()
    if (screen === 'flight') {
      const st = flight.state
      ui.hud(st, { ring: course?.progress.count ? course.progress : undefined })
      sound?.update(dt, st, spec, cameras.mode)
    } else ui.loading(progress)
    if (graphics === 'auto' && pacing.suggestLowerTier && quality.tier > 0)
      write(AUTO_KEY, quality.tier - 1)
  }

  select(ui.selection)
  raf = requestAnimationFrame(tick)

  // Read-only view for the smoke test and for diagnosis in the console.
  Object.assign(window, {
    tfs: {
      get info() {
        const st = flight.state
        return {
          screen,
          shown,
          tier: quality.tier,
          scale: pacing.scale,
          fps,
          camera,
          state: st,
          terrain: terrain.stats,
          scenery: scenery?.stats,
        }
      },
    },
  })
}

const ROOT = 8

try {
  boot()
} catch (e) {
  document.documentElement.classList.add('failed')
  throw e
}

if (import.meta.env.PROD && 'serviceWorker' in navigator)
  addEventListener('load', () => void navigator.serviceWorker.register('./sw.js').catch(() => {}))
