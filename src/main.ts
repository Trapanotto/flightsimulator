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
import { allLinked, rejected, setGlobalDefines } from './render/gl.ts'
import { FrameBlock } from './render/frame.ts'
import { Sky } from './render/sky.ts'
import { Pipeline, renderSize } from './render/pipeline.ts'
import { Pacing } from './render/pacing.ts'
import type { Clouds } from './render/clouds.ts'
import { Terrain } from './world/terrain.ts'
import type { RunwayRenderer } from './world/runway.ts'
import type { Scenery } from './world/scenery.ts'
import { aircraft } from './aircraft/specs.ts'
import type { AircraftModel } from './aircraft/model.ts'
import { Flight, turnBack } from './flight/flight.ts'
import { Input } from './flight/input.ts'
import { Cameras } from './flight/cameras.ts'
import type { Course } from './flight/course.ts'
import { UI, type Selection } from './ui/ui.ts'
import { read, write } from './ui/settings.ts'
import { timeText } from './ui/format.ts'
import type { Sound } from './audio/audio.ts'

const HOURS = { morning: 6.6, day: 13, evening: 20.5 } as const
const AUTO_KEY = 'auto-tier'

type Screen = 'menu' | 'starting' | 'flight' | 'pause' | 'result'

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!

function pickQuality(choice: 'auto' | Tier): Quality {
  if (choice !== 'auto') return QUALITY[choice]
  // A tier learned from measured frame times on this device beats the guess.
  const [learned, at] = [read(AUTO_KEY)].flat() as number[]
  // It expires, because the cause may have been a hot day or another program.
  if (QUALITY[learned] && Date.now() - at < 7 * 864e5) return QUALITY[learned]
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
  let runwayRenderer: RunwayRenderer | null = null
  let model: AircraftModel | null = null
  let input!: Input
  /** Hardest contact of the current landing. */
  let sink = 0
  let waited = 0
  /** Seconds since the aircraft stands at its start, -1 before. */
  let placed = -1
  let crashed = 0
  let turning = false
  let water = false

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
      connectInput()
      input.invert = s.invert
      if (s.tilt === tilt) return
      tilt = s.tilt
      if (tilt) enableTilt()
      else input.disableTilt()
    },
    stick: (x, y, active) => input.setTouchStick(x, y, active),
    throttle: (v) => input.setThrottle(v),
    brake: (b) => input.setBrake(b),
  })
  const { graphics } = ui.settings
  let { tilt } = ui.settings
  const quality = pickQuality(graphics)

  // The right size from the start saves a second set of buffers.
  const size = renderSize(quality, innerWidth, innerHeight, devicePixelRatio, 1)
  canvas.width = size.w
  canvas.height = size.h
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: !quality.hdr,
    depth: !quality.hdr,
    stencil: false,
    powerPreference: 'high-performance',
  })
  if (!gl) {
    ui.fatal('Dieser Browser unterstützt kein WebGL 2.')
    return
  }
  try {
    new DecompressionStream('deflate-raw')
  } catch {
    ui.fatal('Dieser Browser ist zu alt. Bitte aktualisieren.')
    return
  }
  const fail = (text: string) => {
    cancelAnimationFrame(raf)
    sound?.suspend()
    ui.fatal(text)
  }
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    fail('Die Grafik wurde vom System angehalten. Bitte neu laden.')
  })
  setGlobalDefines({ HDR: quality.hdr, TIER: quality.tier })

  // The terrain starts its worker and requests first; the sky then computes tables on this thread.
  const terrain = new Terrain(gl, quality, () => fail('Die Landschaft konnte nicht geladen werden.'))
  const block = new FrameBlock(gl)
  const sky = new Sky(gl, quality)
  const pipeline = new Pipeline(gl, canvas, quality)
  const pacing = new Pacing(quality)
  const cameras = new Cameras()

  let spec: AircraftSpec = aircraft[0]
  let flight = new Flight(spec, terrain)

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
    if (spec.id !== s.aircraft) {
      spec = aircraft.find((a) => a.id === s.aircraft)!
      model?.dispose()
      model = null
      if (extrasRequested) void loadModel()
    }
    // The choice changed while the start was still loading.
    if (screen === 'starting') {
      void loadModel()
      prepare()
    }
  }

  function begin() {
    void loadSound()
    connectInput()
    if (ui.settings.tilt) enableTilt()
    void loadModel()
    ui.wait()
    ui.cover(prepare)
  }
  function prepare() {
    const s = ui.selection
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
    waited = crashed = sink = 0
    placed = -1
    turning = false
    go('starting')
  }

  function go(next: Screen) {
    screen = next
    if (input) input.enabled = next === 'flight'
  }

  /** Puts the aircraft at its start once the ground there is detailed enough. */
  function place() {
    const s = ui.selection
    if (s.mode === 'runway') {
      flight.reset({ runway: runwayOf(s) })
      input.reset(0)
    } else {
      const { lon, lat, alt, heading } = placeOf(s)
      const [x, z] = lonLatToWorld(lon, lat)
      flight.reset({ x, z, alt, heading: heading * DEG, speed: spec.cruise })
      input.reset(flight.state.throttle)
    }
    placed = 0
    cameras.snap()
  }

  function launch() {
    const { mode } = ui.selection
    if (mode === 'rings') {
      const current = flight
      const at = placeOf(ui.selection)
      void import('./flight/course.ts').then(({ Course }) => {
        if (current === flight && screen !== 'menu') course = new Course(gl!, at, spec)
      })
    }
    go('flight')
    ui.show('flight')
    ui.reveal()
    if (mode === 'runway') ui.toast('Vollgas geben, das Flugzeug hebt von selbst ab')
  }

  function onFlightEvent(e: FlightEvent) {
    sound?.event(e)
    if (e.type === 'touchdown') sink = Math.max(sink, e.sink, 0.05)
    else if (e.type === 'crash') water = e.water
    else if (e.type === 'stopped' && sink > 0) {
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
    go('result')
    ui.result({ title, detail, primary })
  }

  function setPaused(paused: boolean) {
    if (paused && screen === 'flight') {
      go('pause')
      ui.show('pause')
      sound?.suspend()
    } else if (!paused && (screen === 'pause' || (screen === 'result' && !flight.state.crashed))) {
      go('flight')
      ui.show('flight')
      sound?.resume()
    }
  }

  function toMenu() {
    sound?.suspend()
    ui.show('menu')
    ui.cover(() => {
      go('menu')
      course?.dispose()
      course = null
      select(ui.selection)
    })
  }

  /** iOS starts audio only within the tap itself, so the module is loaded before it is needed. */
  let audio: typeof import('./audio/audio.ts') | null = null
  async function loadSound() {
    audio ??= await import('./audio/audio.ts')
    sound ??= new audio.Sound()
    sound.enabled = ui.settings.sound
    sound.unlock()
    sound.resume()
  }

  /** iOS asks once per visit and only within a tap. */
  function enableTilt() {
    void input.enableTilt().then((ok) => {
      if (ok) return
      tilt = false
      ui.tiltDenied()
    })
  }

  let modelFails = 0
  async function loadModel() {
    const retry = () => {
      model?.dispose()
      model = null
      setTimeout(loadModel, Math.min(15000, 1000 * 2 ** modelFails++))
    }
    try {
      const { AircraftModel } = await import('./aircraft/model.ts')
      model ??= new AircraftModel(gl!, quality, spec.id, retry)
    } catch {
      retry()
    }
  }

  /** After the first picture: listening for gamepads blocks while the browser starts its driver. */
  function connectInput() {
    if (input) return
    input = new Input(canvas)
    input.invert = ui.settings.invert
    input.enabled = screen === 'flight'
    input.onAction = (a) => {
      if (a === 'pause') setPaused(screen === 'flight')
      else if (a === 'reset' && (screen === 'flight' || screen === 'pause' || screen === 'result'))
        begin()
      else if (a === 'confirm') ui.confirm()
      else if (a === 'previous') ui.step(-1)
      else if (a === 'next') ui.step(1)
      if (screen !== 'flight') return
      if (a === 'camera') cameras.next()
      else if (a === 'gear' || a === 'flaps') sound?.event({ type: a })
      else if (a === 'hud') ui.toggleHud()
      else if (a === 'sound') ui.toggleSound()
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) setPaused(true)
  })

  // Optional modules follow once the first picture is on screen.
  let extrasRequested = false
  async function loadExtras() {
    extrasRequested = true
    connectInput()
    void loadModel()
    // One after the other: linking everything at once makes the first seconds stutter.
    const { RunwayRenderer } = await import('./world/runway.ts')
    runwayRenderer = new RunwayRenderer(gl!, quality, terrain)
    await whenLinked()
    const { Clouds } = await import('./render/clouds.ts')
    const layer = new Clouds(gl!, quality)
    if (quality.hdr) clouds = layer
    else sky.layer = layer
    await whenLinked()
    if (quality.treeRange || quality.buildingRange) {
      const { Scenery } = await import('./world/scenery.ts')
      scenery = new Scenery(gl!, quality, terrain)
    }
    // Last, because it downloads the whole program for offline use.
    if (import.meta.env.PROD && 'serviceWorker' in navigator)
      navigator.serviceWorker.register('./sw.js').catch(() => {})
  }
  async function whenLinked() {
    while (!allLinked()) await new Promise(requestAnimationFrame)
  }

  let raf = 0
  let last = performance.now()
  let propAngle = 0
  let menuTime = 0
  let shown = false
  let linked = false
  let demoted = false
  let fps = 0

  function tick(now: number) {
    raf = requestAnimationFrame(tick)
    try {
      step(now)
    } catch (e) {
      fail('Die Grafik ist ausgefallen. Bitte neu laden.')
      throw e
    }
  }
  function step(now: number) {
    const ms = now - last
    last = now
    const dt = clamp(ms / 1000, 0, 0.1)
    // Loading says nothing about the frame rate that follows.
    const busy = frame.time < 15 && (!allLinked() || !terrain.filled)
    pacing.frame(ms, !document.hidden && shown && !busy)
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
      // Better a flight without a visible aircraft than none; its model still follows.
      const equipped = model?.ready() || waited > 20
      if (placed < 0 && equipped && (level >= enough || (waited > 6 && level >= ROOT))) place()
      else if (placed >= 0) {
        placed += dt
        // The runway may be far from the menu view: give its pictures a moment.
        if (s.mode !== 'runway' || placed > 2.5 || (placed > 0.4 && terrain.stats.pendingImages < 4))
          launch()
      }
    }
    const simulated = screen === 'flight' || (screen === 'result' && !flight.state.crashed)
    if (!simulated)
      input?.poll() // A gamepad also works in menus.
    else {
      input.update(dt, flight.state)
      const turn = turnBack(flight.state, input.control, turning)
      if (turn && !turning) ui.toast('Ende der Karte, das Flugzeug dreht um')
      turning = turn
      flight.step(dt, input.control)
      if (flight.state.agl > 40) sink = 0
      if (course && screen === 'flight') {
        const e = course.update(dt, flight.state)
        if (e?.type === 'passed') sound?.event({ type: 'ring' })
        else if (e?.type === 'missed') ui.toast('Ring verpasst · +5 s')
        else if (e?.type === 'finished') {
          const missed = e.missed ? ` · ${e.missed} verpasst` : ''
          const best = e.best ? 'Bestzeit' : `Bestzeit ${timeText(e.bestTime)}`
          finish('Geschafft', `${timeText(e.time)}${missed} · ${best}`, 'Weiter')
          course.dispose()
          course = null
        }
      }
    }
    if (flight.state.crashed && (screen === 'flight' || screen === 'result') && crashed < 0.9) {
      crashed += dt
      if (crashed >= 0.9) finish(water ? 'Im Wasser gelandet' : 'Abgestürzt', '', 'Nochmal')
    }
    const flying = screen !== 'menu' && (screen !== 'starting' || placed >= 0)
    if (flying)
      cameras.update(screen === 'pause' ? 0 : dt, flight.state, spec, terrain, input.look, camera)
    else {
      const place = placeOf(ui.selection)
      const [x, z] = lonLatToWorld(place.lon, place.lat)
      menuTime += dt
      cameras.menu(dt, menuTime, x, z, place.alt, place.heading * DEG, terrain, camera)
    }

    pipeline.resize(innerWidth, innerHeight, devicePixelRatio, pacing.scale)
    frame.width = pipeline.sizeW
    frame.height = pipeline.sizeH
    const aspect = frame.width / frame.height
    perspective(proj, camera.fovY, aspect, camera.near, quality.viewDistance)
    viewFromQuat(view, camera.rot)
    mul4(frame.viewProj, proj, view)
    invert4(frame.invViewProj, frame.viewProj)

    if (!linked && allLinked()) {
      linked = true
      // Everything so far is essential; a later module just stays invisible.
      if (rejected) throw new Error('Rejected shaders: ' + rejected)
    }
    if (linked) sky.update(frame)
    terrain.updateRelief(sky.sunDir)
    terrain.update(frame, linked)
    if (!linked) return ui.loading(progress)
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
    pipeline.begin()
    if (sky.ready()) {
      visible?.draw(frame, flight.state, from, propAngle)
      terrain.draw()
      runwayRenderer?.draw(frame)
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
      // The marker of a repaired start would stop the next repair.
      if (/[?&]r=/.test(location.search)) history.replaceState(null, '', location.pathname)
    }
    if (shown && !extrasRequested) void loadExtras()
    if (screen === 'flight') {
      const st = flight.state
      ui.hud(st, { ring: course?.progress.count ? course.progress : undefined })
      sound?.update(dt, st, spec, cameras.mode)
    } else ui.loading(progress)
    if (screen === 'menu' && progress.ready) ui.reveal()
    if (graphics === 'auto' && !demoted && pacing.suggestLowerTier) {
      demoted = true
      write(AUTO_KEY, [quality.tier - 1, Date.now()])
    }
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
          race: course?.race,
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
