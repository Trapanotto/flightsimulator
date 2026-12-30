import { startPrograms, finishPrograms, setAnisotropyCap } from './engine/gl.js'
import {
  Pacer,
  graphicsName,
  handheld,
  lowMemoryDevice,
  renderScale,
  weakGraphics,
} from './engine/pacing.js'
import { prepare, menuProgress, selectRegion, startupError } from './ui/startup.js'
import { clamp, sub, add, mul, basis, orient, localGrid, damp, RAD } from './engine/math.js'
import { apronStart, localPosition } from './world/apron-layout.js'
import { World } from './world/world.js'
import { places, fleet, launch } from './flight/data.js'
import { valleyFloor, valleyGradient } from './engine/valley-floor.js'
import { createSettings, saveSettings } from './ui/settings-store.js'
import { pilotInput } from './flight/flight-controls.js'
import { readGamepadInput } from './flight/gamepad.js'
import { interfaceUI, notify } from './ui/ui.js'
import { runway, landingReport } from './world/runway-data.js'
import { apronAircraft } from './flight/airport-spots.js'
import { incompleteApproach } from './flight/approach.js'
import { follow } from './flight/follow-camera.js'
import { keyCommands } from './aircraft/switch-defs.js'

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id)
const canvas = $('scene')
const mobile = handheld()
await prepare(0)
const gl = canvas.getContext('webgl2', {
  antialias: !mobile,
  alpha: false,
  powerPreference: mobile ? 'low-power' : 'high-performance',
  failIfMajorPerformanceCaveat: false,
})
function fault(text) {
  $('load').hidden = true
  $('error').hidden = false
  $('error').textContent = text
}
if (!gl) {
  startupError(
    'WebGL 2 ist nicht verfügbar. Aktiviere die Hardwarebeschleunigung im Browser und lade die Seite neu.',
  )
  throw Error('WebGL2')
}
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault()
  const message = 'Grafikverbindung verloren. Lade die Seite neu.'
  if (!$('hangar').hidden) startupError(message)
  else fault(message)
})
canvas.addEventListener('webglcontextrestored', () => {
  location.reload()
})

const pacer = new Pacer()
const weakDevice = mobile || weakGraphics(graphicsName(gl)) || lowMemoryDevice()
setAnisotropyCap(gl, weakDevice ? 4 : 16)
const settings = /** @type {any} */ (createSettings(() => app.spec.id, weakDevice))
const lowStartup = settings.quality === 0 || mobile
const world = new World(gl, lowStartup)
world.stream.mode = settings.economy ? 'eco' : 'auto'
function lazyGl(load) {
  let Cls = null,
    promise = null,
    instance = null
  const prefetch = () => (promise ??= load().then((c) => (Cls = c)))
  return {
    get value() {
      return instance
    },
    prefetch,
    ensure() {
      if (instance) return instance
      if (Cls) return (instance = new Cls(gl))
      void prefetch()
      return null
    },
  }
}
const airspaceMod = lazyGl(() => import('./world/airspace.js').then((m) => m.Airspace))
const streetMod = lazyGl(() => import('./world/vehicles.js').then((m) => m.SurfaceTraffic))
const groundEffectsMod = lazyGl(() => import('./engine/ground-effects.js').then((m) => m.GroundEffects))
const plumeMod = lazyGl(() => import('./engine/plume.js').then((m) => m.Plume))
const gatesMod = lazyGl(() => import('./engine/gate-renderer.js').then((m) => m.GateRenderer))
const taxiGuideMod = lazyGl(() => import('./flight/taxi-guide.js').then((m) => m.TaxiGuide))
let sky = null,
  SkyClass = null,
  skyLoading = null,
  weatherAtFn = null,
  weatherLoading = null,
  realInstruments = null,
  instrumentsLoading = null,
  hudFontLoading = null,
  aircraft = null,
  AircraftClass = null,
  aircraftLoading = null,
  lights = null,
  FieldLightsClass = null,
  lightsLoading = null,
  obstaclesMod = null,
  obstaclesLoading = null,
  flightObstacles = null,
  footObstacles = null,
  flightSceneLoading = null,
  flightSceneReady = false,
  cockpit = null,
  CockpitClass = null,
  cockpitLoading = null,
  buildings = null,
  BuildingsClass = null,
  buildingsLoading = null,
  buildingsDelayTimer = null,
  interior = null,
  InteriorClass = null,
  interiorLoading = null
const loadSky = () =>
  (skyLoading ??= import('./engine/sky-core.js').then((m) => (SkyClass = m.AtmosphereCore)))
const loadWeather = () =>
  (weatherLoading ??= import('./engine/weather.js').then((m) => (weatherAtFn = m.weatherAt)))
const loadInstruments = () =>
  (instrumentsLoading ??= import('./ui/hud.js').then(
    (m) => (realInstruments ??= new m.Instruments($('instruments'))),
  ))
const loadHudFont = () => (hudFontLoading ??= import('@fontsource/barlow-condensed/latin-600.css'))
const loadAircraft = () =>
  (aircraftLoading ??= import('./aircraft/aircraft.js').then((m) => (AircraftClass = m.Aircraft)))
const ensureAircraft = () => {
  if (aircraft) return aircraft
  if (AircraftClass) return (aircraft = new AircraftClass(gl, lowStartup))
  void loadAircraft()
  return null
}
const loadLights = () =>
  (lightsLoading ??= import('./world/airfield.js').then((m) => (FieldLightsClass = m.FieldLights)))
const ensureLights = () => {
  if (lights) return lights
  if (FieldLightsClass) return (lights = new FieldLightsClass(gl, lowStartup))
  void loadLights()
  return null
}
const loadObstacles = () =>
  (obstaclesLoading ??= import('./world/obstacles.js').then((m) => {
    obstaclesMod = m
    flightObstacles ??= new m.ObstacleScene()
    footObstacles ??= new m.ObstacleScene()
    return m
  }))
let storm = null,
  stormLoading = null,
  FlightClass = null,
  flightLoading = null,
  inspectionMod = null,
  inspectionLoading = null,
  realTraffic = null,
  trafficLoading = null,
  LandingRecorderClass = null,
  careerLoading = null,
  voyageMod = null,
  voyageLoading = null,
  CircuitClass = null,
  circuitLoading = null
const emptyTargets = []
const loadFlight = () =>
  (flightLoading ??= import('./flight/flight.js').then((m) => (FlightClass = m.Flight)))
const loadInspection = () =>
  (inspectionLoading ??= import('./flight/inspection.js').then((m) => (inspectionMod = m)))
const loadTraffic = () =>
  (trafficLoading ??= import('./world/traffic.js').then((m) => {
    if (!realTraffic) {
      realTraffic = new m.Traffic()
      if (app.flight) realTraffic.reset(app.flight, now)
    }
    return realTraffic
  }))
const traffic = {
  get targets() {
    return realTraffic ? realTraffic.targets : emptyTargets
  },
  get own() {
    return realTraffic ? realTraffic.own : null
  },
  reset(f, t) {
    realTraffic?.reset(f, t)
  },
  update(f, dir, t, s, h) {
    if (!realTraffic) return
    if (!realTraffic.lanes) realTraffic.reset(f, t)
    realTraffic.update(f, dir, t, s, h)
  },
}
function menuFlightStub(spec, spot, start = 0) {
  const onGround = start === 1 || start === 3
  return /** @type {any} */ ({
    spec,
    onGround,
    speed: 0,
    airspeed: 0,
    indicated: 0,
    gamma: start === 2 ? -0.058 : 0,
    throttle: 0,
    pos: [0, spot.alt + (onGround ? spec.clearance : 0), 0],
    heading: spot.heading * RAD,
    pitch: 0,
    roll: 0,
    pitchRate: 0,
    rollRate: 0,
    trim: 0,
    time: 0,
    distance: 0,
    touchdown: null,
    stall: false,
    crashed: false,
    wreck: null,
    gear: !!start || !spec.retract,
    gearPos: +(!!start || !spec.retract),
    flaps: 0,
    vs: 0,
    alpha: 0,
    beta: 0,
    yawRate: 0,
    dynamics: null,
    ground: spot.alt - (onGround ? 0 : start === 2 ? 225 : 1200),
    landed: false,
    load: 1,
    spin: 0,
    systems: null,
    failures: null,
    _stub: true,
  })
}
function applyApronStand(f) {
  if (app.start) f.heading = world.runway.heading
  const stand = app.apron && app.start === 3 && apronAircraft(app.spec) && apronStart(world.runway.code)
  if (stand) {
    const [x, z] = localPosition(world.runway, stand.along, stand.side)
    f.pos[0] = x
    f.pos[2] = z
    f.heading += stand.turn
  }
}
function hydrateFlight() {
  if (!FlightClass || !app.flight?._stub) return
  const prevGround = app.flight.ground
  const prevY = app.flight.pos[1]
  const f = new FlightClass(app.spec, app.spot, app.start)
  f.ground = prevGround
  if (f.onGround) f.pos[1] = prevGround + f.spec.clearance - (f.systems?.compression ?? 0)
  else if (app.place.custom && !app.start) f.pos[1] = prevY
  applyApronStand(f)
  app.flight = f
  traffic.reset(f, now)
  if (ShowcaseClass) app.showcase = new ShowcaseClass(f, app.start)
  ensureFlightModes()
}
const loadStorm = () =>
  (stormLoading ??= import('./engine/storm.js').then((m) => (storm ??= new m.Storm())))
const loadCareerMod = () =>
  (careerLoading ??= import('./flight/career.js').then(
    (m) => (LandingRecorderClass = m.LandingRecorder),
  ))
const loadVoyageMod = () =>
  (voyageLoading ??= import('./flight/voyage.js').then((m) => (voyageMod = m)))
const loadCircuitMod = () =>
  (circuitLoading ??= import('./flight/circuit.js').then((m) => (CircuitClass = m.Circuit)))
function ensureFlightModes() {
  if (!storm) void loadStorm()
  if (!LandingRecorderClass) void loadCareerMod()
  if (app.plan && !app.circuit && !voyageMod) void loadVoyageMod()
  if (!app.plan && app.practice && !app.circuit && !CircuitClass) void loadCircuitMod()
  if (!app.flight || app.flight._stub) return
  if (app.plan && !app.circuit) {
    if (voyageMod) {
      app.circuit = new voyageMod.Voyage(app.plan, app.flight, world.grid)
      world.runway = app.circuit.strip
      if (app.flight.systems) app.flight.systems.mapZoom = 10
      app.landing = LandingRecorderClass ? new LandingRecorderClass(app.circuit.path.dest) : null
    }
  } else if (!app.plan && app.practice && !app.circuit) {
    if (CircuitClass) {
      app.circuit = new CircuitClass(world.runway, app.apron)
      if (app.flight.systems) app.flight.systems.mapZoom = 10
    }
  }
  if (!app.landing && LandingRecorderClass) {
    app.landing = new LandingRecorderClass(
      app.plan && app.circuit ? app.circuit.path.dest : world.runway,
    )
  }
}
function loadFlightScene() {
  return (flightSceneLoading ??= Promise.all([
    loadFlight(),
    loadSky(),
    loadWeather(),
    loadAircraft(),
    loadObstacles(),
    import('./ui/flight.css'),
    loadStorm(),
    !lowStartup || app.start !== 0 ? loadLights() : null,
    app.start === 3 || app.view === 1 ? loadCockpit() : null,
    app.plan ? loadVoyageMod() : null,
    !app.plan && app.practice ? loadCircuitMod() : null,
  ]).then(async () => {
    hydrateFlight()
    realTraffic?.reset(app.flight, now)
    const lateBatch = graphicsReady
    if (lateBatch) startPrograms(gl)
    if (!sky && SkyClass) sky = new SkyClass(gl, lowStartup)
    ensureAircraft()
    if (FieldLightsClass) ensureLights()
    if (CockpitClass && (app.start === 3 || app.view === 1)) ensureCockpit()
    if (lateBatch) {
      await finishPrograms(gl, () => new Promise((r) => requestAnimationFrame(r)))
    }
    flightSceneReady = true
  }))
}
const loadCockpit = () =>
  (cockpitLoading ??= import('./aircraft/cockpit.js').then((m) => (CockpitClass = m.Cockpit)))
const loadBuildings = () =>
  (buildingsLoading ??= import('./world/city.js').then((m) => (BuildingsClass = m.Buildings)))
const loadInterior = () =>
  (interiorLoading ??= import('./aircraft/interior.js').then((m) => (InteriorClass = m.Interior)))
const ensureCockpit = () => {
  if (cockpit) return cockpit
  if (CockpitClass) return (cockpit = new CockpitClass(gl))
  void loadCockpit()
  return null
}
const ensureBuildings = () => {
  if (buildings) return buildings
  if (BuildingsClass) return (buildings = new BuildingsClass(gl, weakDevice))
  void loadBuildings()
  return null
}
const ensureInterior = () => {
  if (interior) return interior
  if (InteriorClass) return (interior = new InteriorClass(gl))
  void loadInterior()
  return null
}
let graphicsReady = false
let startAreaReady = false
const heightAt = (p) => world.elevation(p)?.h
let realSound = null
let soundLoading = null
const loadSound = () =>
  (soundLoading ??= import('./audio/audio.js').then(
    ({ EngineAudio }) => (realSound = new EngineAudio()),
  ))
const sound = {
  start() {
    return loadSound().then((s) => s.start())
  },
  mute() {
    realSound?.mute()
  },
  suspend() {
    realSound?.suspend()
  },
  resume() {
    realSound?.resume()
  },
  click(id) {
    realSound?.click(id)
  },
  radio(msg, s) {
    realSound?.radio(msg, s)
  },
  chime(kind) {
    realSound?.chime(kind)
  },
  alert(sev, bird) {
    realSound?.alert(sev, bird)
  },
  impact(sev, s) {
    realSound?.impact(sev, s)
  },
  thunder(d, pan) {
    realSound?.thunder(d, pan)
  },
  update(...args) {
    realSound?.update(...args)
  },
}
let peopleMod = null
let peopleLoading = null
const loadPeople = () => (peopleLoading ??= import('./flight/people.js').then((m) => (peopleMod = m)))
let impactMod = null
let impactLoading = null
const loadImpact = () => (impactLoading ??= import('./flight/impact.js').then((m) => (impactMod = m)))
let ShowcaseClass = null
let showcaseLoading = null
const loadShowcase = () =>
  (showcaseLoading ??= import('./flight/showcase.js').then((m) => (ShowcaseClass = m.Showcase)))
let AtcClass = null
let atcPromise = null
function loadAtc() {
  return (atcPromise ??= import('./flight/atc.js').then((m) => {
    AtcClass = m.AtcController
    if (!app.atc) app.atc = new AtcClass()
    return app.atc
  }))
}
let boardingMod = null
let boardingPromise = null
function loadBoarding() {
  return (boardingPromise ??= Promise.all([
    import('./flight/boarding.js'),
    import('./flight/walk.js'),
  ]).then(([b, w]) => (boardingMod = { ...b, Walk: w.Walk })))
}
function createLiveWeatherProxy(settings, onChange) {
  /** @type {any} */
  let mod = null
  /** @type {any} */
  let instance = null
  /** @type {Promise<any> | null} */
  let loading = null
  let pendingActive = false
  const load = () =>
    (loading ??= import('./world/live-weather.js').then((m) => {
      mod = m
      instance = new m.LiveWeather(settings, onChange)
      if (pendingActive && !instance.active) instance.enable()
      onChange()
      return instance
    }))
  return {
    get active() {
      return instance ? instance.active : pendingActive
    },
    get failed() {
      return instance ? instance.failed : false
    },
    get status() {
      return instance ? instance.status : 'Livewetter wird geladen …'
    },
    enable() {
      pendingActive = true
      if (instance) instance.enable()
      else void load()
    },
    disable() {
      pendingActive = false
      instance?.disable()
    },
    applyObservation(item, lon, lat, ts) {
      if (instance) instance.applyObservation(item, lon, lat, ts)
      else void load().then((w) => w.applyObservation(item, lon, lat, ts))
    },
    update(lon, lat, ts) {
      if (instance) return instance.update(lon, lat, ts)
      if (pendingActive) return load().then((w) => w.update(lon, lat, ts))
    },
    refresh(lon, lat, ts) {
      if (instance) return instance.refresh(lon, lat, ts)
      return load().then((w) => w.refresh(lon, lat, ts))
    },
    tick(ts) {
      instance?.tick(ts)
    },
    syncClock() {
      return instance ? instance.syncClock() : false
    },
    async loadSwissAirports(airportsMap, ts) {
      const w = await load()
      return w.loadSwissAirports(airportsMap, ts)
    },
    formatMetar(code, live) {
      return mod ? mod.formatMetar(code, live) : ''
    },
  }
}
const instruments = {
  get minimap() {
    return realInstruments?.minimap
  },
  draw(state, cam) {
    realInstruments?.draw(state, cam)
  },
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sound.suspend()
  else if (settings.sound && app.state !== 'paused' && app.state !== 'ended') sound.resume()
})
const keys = new Map()
const app = {
  settings,
  get elapsed() {
    return now
  },
  liveWeather: createLiveWeatherProxy(settings, () => {
    storm?.reset()
    ui.refresh()
  }),
  setWeather(index) {
    app.liveWeather.disable()
    if (settings.weather === index) return
    settings.weather = index
    settings.frontEpoch = index === 6 ? now : 0
    storm?.reset()
  },
  traffic,
  get network() {
    return streetMod.value?.network ?? null
  },
  world,
  get buildings() {
    return buildings
  },
  place: /** @type {any} */ (places[0]),
  spec: fleet[0],
  start: 0,
  apron: false,
  state: 'home',
  flight: null,
  spot: null,
  view: 0,
  hud: true,
  get navVisible() {
    return this.view === 1 && !this.walk && !!this.flight?.systems?.fms?.open
  },
  showMap: false,
  checklist: false,
  practice: false,
  still: matchMedia('(prefers-reduced-motion: reduce)').matches,
  walk: null,
  circuit: null,
  plan: null,
  drag: null,
  lod: 0,
  fps: 0,
  reset,
  begin,
  pause,
  resume,
  home,
  camera,
  escort,
  cinematic,
  inspect,
  toggleCabin,
  operate,
  toggleWalk,
  jump,
  returnToSeat,
  save,
  audio,
  ensureAtc: loadAtc,
  atcAction(kind) {
    if (!app.atc) {
      void loadAtc()
      return null
    }
    const msg = app.atc.pilotAction(
      kind,
      app.flight,
      conditionsAt(app.flight.pos),
      world,
      app.flight.time,
      {
        fieldTraffic: app.circuit?.fieldTraffic,
        targets: traffic.targets,
      },
    )
    if (msg) sound.radio(msg, settings)
    return msg ?? null
  },
}
const ui = interfaceUI(app)
/** @type {any} */
let touchInstance = null
/** @type {Promise<any> | null} */
let touchLoading = null
const touch = {
  load() {
    return (touchLoading ??= Promise.all([import('./ui/touch.js'), import('./ui/touch.css')]).then(
      ([{ TouchControls }]) =>
        (touchInstance = new TouchControls(app, {
          keys,
          bindings: () => settings.keybinds,
          press(code) {
            if (code[0] === '#') return operate(code.slice(1))
            const held = keys.has(code)
            keyDown({ code, key: code.replace('Key', ''), preventDefault() {} })
            if (!held) keys.delete(code)
          },
        })),
    ))
  },
  get drag() {
    return touchInstance?.drag ?? null
  },
  release() {
    touchInstance?.release()
  },
  update(ts) {
    if (touchInstance) touchInstance.update(ts)
    else if (app.state === 'flight' || app.state === 'loading') void this.load()
  },
}
let now = 0,
  last = 0,
  accumulator = 0,
  zoom = 1,
  yaw = 0,
  tilt = 0,
  camPitch = 0,
  launchTime = 0,
  loadTime = 0
let frames = 0,
  frameStart = 0,
  audioTick = 0,
  missingSince = 0
function save() {
  saveSettings(settings)
}
let audioUnlockArmed = false
function audio() {
  if (!settings.sound) return sound.mute()
  if (settings.sound)
    sound.start().catch((err) => {
      if (err?.name === 'NotAllowedError') {
        if (!audioUnlockArmed) {
          audioUnlockArmed = true
          const unlock = () => {
            audioUnlockArmed = false
            window.removeEventListener('pointerdown', unlock, true)
            window.removeEventListener('keydown', unlock, true)
            if (settings.sound) sound.resume()
          }
          window.addEventListener('pointerdown', unlock, true)
          window.addEventListener('keydown', unlock, true)
        }
        return
      }
      settings.sound = false
      ui.refresh()
      notify('Audio ist nicht verfügbar.')
    })
}
function reset() {
  settings.frontEpoch = settings.weather === 6 ? now : 0
  const spot = (app.spot = launch(app.place, app.start))
  if (spot.lat !== world.grid?.lat || spot.lon !== world.grid?.lon) {
    buildings?.clear()
    world.reset(localGrid(spot.lon, spot.lat))
    loadTime = performance.now()
    $('error').hidden = true
  }
  storm?.reset()
  if (app.atc) app.atc.reset()
  else if (AtcClass) app.atc = new AtcClass()
  aircraft?.resetDamage()
  app.flight = FlightClass
    ? new FlightClass(app.spec, spot, app.start)
    : menuFlightStub(app.spec, spot, app.start)
  world.runway = runway(world.grid, app.place.airport)
  app.circuit = app.plan
    ? voyageMod && !app.flight._stub
      ? new voyageMod.Voyage(app.plan, app.flight, world.grid)
      : (void loadVoyageMod(), null)
    : app.practice
      ? CircuitClass
        ? new CircuitClass(world.runway, app.apron)
        : (void loadCircuitMod(), null)
      : null
  if (app.plan && app.circuit) world.runway = app.circuit.strip
  app.landing = LandingRecorderClass
    ? new LandingRecorderClass(app.plan && app.circuit ? app.circuit.path.dest : world.runway)
    : null
  app.challenge =
    app.challengeCourse && typeof ui !== 'undefined'
      ? ui.challenges.createSession(
          app.challengeCourse,
          world.grid,
          ui.challenges.splitsFor(app.challengeCourse.id, app.spec.id),
        )
      : null
  if (app.circuit && app.flight.systems) app.flight.systems.mapZoom = 10
  applyApronStand(app.flight)
  traffic.reset(app.flight, now)
  app.showcase = ShowcaseClass ? new ShowcaseClass(app.flight, app.start) : null
  startAreaReady = false
  nextMenuUpdate = 0
  selectRegion()
  world.time = 0

  app.lod = 0
  cockpit?.reset()
  app.walk = null
  app.follow = null
  app.view = app.start === 3 ? 1 : spot.scene ? 2 : 0
  app.checklist = app.start === 3
  app.hud = true
  app.showMap = false
  accumulator = camPitch = tilt = yaw = missingSince = 0
  zoom = 1
  release()
  ui.refresh()
}
function release() {
  keys.clear()
  touch.release()
  app.drag = null
  setHover(null)
}
function begin() {
  const fromMenu = app.state === 'home'
  app.state = 'loading'
  nextMenuUpdate = 0
  if (!fromMenu) reset()
  $('error').hidden = true
  void loadFlightScene()
  void loadInstruments()
  void loadHudFont()
  void loadTraffic()
  void loadCareerMod()
  if (app.start !== 0) void loadLights()
  if (app.start === 3 || app.view === 1) void loadCockpit()
  ensureFlightModes()
  void loadAtc()
  void touch.load()
  audio()
  notify('')
  launchTime = performance.now()
}
function pause() {
  release()
  sound.suspend()
  app.state = 'paused'
  notify('')
}
function resume() {
  release()
  app.state = 'flight'
  audio()
  sound.resume()
}
function home() {
  if (buildingsDelayTimer) {
    clearTimeout(buildingsDelayTimer)
    buildingsDelayTimer = null
  }
  ui.career.leave()
  ui.challenges.leave()
  sound.suspend()
  app.state = 'home'
  reset()
  notify('')
}
function inspect() {
  if (app.walk || app.flight.wreck) return
  if (!inspectionMod) {
    void loadInspection().then(() => {
      if (app.state === 'flight' && !app.walk && !app.flight.wreck) inspect()
    })
    return
  }
  const views = inspectionMod.detailViews(app.flight)
  app.detail = app.view === 5 ? (app.detail + 1) % views.length : 0
  app.view = 5
  zoom = 1
  tilt = yaw = 0
  setHover(null)
  notify(views[app.detail][0] + '  ·  N  Nächste Perspektive   ·   C  Zurück', 1620)
}
function cinematic() {
  if (app.walk || app.flight.wreck) return
  app.view = app.view === 6 ? 0 : 6
  app.shotStart = now
  yaw = tilt = 0
  zoom = 1
  setHover(null)
  notify(app.view === 6 ? 'Filmkamera   ·   H  Anzeigen   ·   F7  Zurück' : 'Verfolgerkamera', 1500)
}
function escort() {
  if (app.walk || app.flight.wreck) return
  app.view = app.view === 4 ? 0 : 4
  yaw = tilt = 0
  zoom = 1
  setHover(null)
  notify(app.view === 4 ? 'Begleitkamera   ·   T  Zurück' : 'Verfolgerkamera', 1450)
}
function camera() {
  if (app.walk?.kind === 'jump') {
    app.walk.external = !app.walk.external
    yaw = tilt = 0
    zoom = 1
    return
  }
  if (app.walk) return returnToSeat()
  setHover(null)
  app.view = app.view >= 4 ? 0 : (app.view + 1) % 3
  zoom = 1
  tilt = yaw = 0
  notify(
    [
      'Aussenansicht',
      app.flight.systems ? 'Cockpit   ·   V  Instrumente   ·   K  Checkliste' : 'Cockpit',
      'Freie Sicht',
    ][app.view],
    1650,
  )
}
function moveTo(person, title) {
  release()
  app.walk = person
  app.view = person ? 3 : 1
  app.follow = null
  app.hud = true
  app.showMap = false
  cockpit?.reset()
  yaw = person?.startYaw || 0
  tilt = person?.startTilt ?? (person?.kind === 'cabin' ? -0.078 : 0)
  zoom = 1
  ui.refresh()
  notify(title, 2700)
}
function returnToSeat() {
  if (app.walk && hasBoarding(app.flight) && app.walk.kind !== 'jump') return transfer('seat')
  moveTo(null, 'Zurück im Cockpit')
}
function hasBoarding(f) {
  return f.spec.id === 'falcon' || f.spec.id === 'sport'
}
function transfer(to) {
  if (app.walk?.transfer) return
  if (!boardingMod || (!app.walk && to !== 'walk' && !peopleMod)) {
    void Promise.all([loadBoarding(), !app.walk && to !== 'walk' ? loadPeople() : null]).then(() =>
      transfer(to),
    )
    return
  }
  const f = app.flight
  const frame = app.view === 1 && cockpit ? cockpit.seatedFrame(f) : null
  const route = new boardingMod.Boarding(f, app.walk, to, yaw, tilt, zoom, frame)
  const walker = app.walk || (to === 'walk' ? new boardingMod.Walk(f.spec) : new peopleMod.Cabin(f))
  walker.transfer = route
  const exit =
    f.spec.id === 'sport' ? 'Ausstieg über die Pilotentür' : 'Ausstieg über die Kabinentreppe'
  moveTo(walker, to === 'walk' ? exit : to === 'cabin' ? 'Zur Kabine' : 'Zum Pilotensitz')
}
function toggleWalk(quick) {
  const f = app.flight,
    s = f.systems
  if (app.walk?.kind === 'walk') return returnToSeat()
  if (!f.onGround) return notify('In der Luft mit X abspringen')
  if (f.speed > 1) return notify('Zum Aussteigen anhalten · S und B')
  if (quick) {
    f.throttle = 0
    if (!s.parking) s.operate('parking', f)
    if (s.engine !== 'off') s.operate('engine', f)
    if (s.fleet?.apu) s.fleet.apu = false
    if (s.fuel) s.operate('fuel', f)
    if (s.master) s.operate('master', f)
  }
  if (!s.parking || s.engine !== 'off' || (!quick && s.spool > 0.01))
    return notify(
      'Rundgang nur mit Parkbremse und stehendem Propeller · Umschalt + U zum Abstellen und Aussteigen',
    )
  if (!boardingMod) {
    void loadBoarding().then(() => toggleWalk(quick))
    return
  }
  if (hasBoarding(f)) return transfer('walk')
  moveTo(new boardingMod.Walk(f.spec), 'Rundgang · WASD gehen · Maus ziehen zum Umsehen')
}
function toggleCabin() {
  if (app.walk?.kind === 'cabin') return returnToSeat()
  if (app.flight.onGround && app.flight.speed > 1) return notify('Vor dem Aufstehen anhalten')
  if (hasBoarding(app.flight)) return transfer('cabin')
  if (!peopleMod) {
    void loadPeople().then(() => toggleCabin())
    return
  }
  moveTo(new peopleMod.Cabin(app.flight), 'Kabine · Maus ziehen zum Umsehen · I zum Sitz')
}
function jump() {
  if (app.flight.onGround) return notify('Am Boden mit U aussteigen')
  if (!peopleMod) {
    void loadPeople().then(() => jump())
    return
  }
  moveTo(new peopleMod.Jumper(app.flight), 'Freier Fall · Leertaste öffnet den Schirm')
}
function operate(id) {
  const f = app.flight
  if (!f?.systems) return
  if (settings.sound) sound.click(id)
  const message = f.systems.operate(id, f)
  if (cockpit) cockpit.next = 0
  if (id === 'parking' && !f.systems.parking && f.systems.running && app.circuit?.taxi)
    return notify('Parkbremse aus   ·   M  Rollkarte   ·   Z  Rollhilfe', 5200)
  notify(message, 1450)
}
function setHover(id, x, y) {
  if (!cockpit) return
  const hint = $('controlHint')
  if (cockpit.hover !== id) cockpit.next = 0
  cockpit.hover = id
  canvas.style.cursor = id ? 'pointer' : ''
  hint.hidden = !id
  if (id) {
    hint.textContent = app.flight?.systems?.controlHint(id, app.flight) ?? 'Kartenmassstab ändern'
    const half = Math.min(206, innerWidth / 2 - 8)
    hint.style.left = clamp(x, half, innerWidth - half) + 'px'
    hint.style.top = (y < 92 ? y + 18 : y - 65) + 'px'
  }
}
function pick(e) {
  return app.state === 'flight' && app.view === 1 && app.flight.systems && !e.shiftKey
    ? cockpit?.pick((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2)
    : null
}
function keyDown(e) {
  if (app.state === 'loading' && e.code === 'Escape') return home()
  if (app.state === 'impact' && e.code === 'Escape') {
    finishImpact()
    return
  }
  if ($('panel').open || app.state !== 'flight' || e.ctrlKey || e.metaKey || e.altKey) return
  const code = e.code
  if (code === 'F6' && !app.walk) {
    e.preventDefault()
    if (!e.repeat) {
      const msg = app.atcAction('atis')
      if (msg) notify(`${msg.freq} ${msg.station} · ${msg.text}`, 6500)
    }
    return
  }
  if (code === 'F7' && !app.walk) {
    e.preventDefault()
    if (!e.repeat) cinematic()
    return
  }
  if (code === 'F8') {
    e.preventDefault()
    if (!e.repeat) ui.network()
    return
  }
  if (code === 'F9' && !app.walk) {
    e.preventDefault()
    if (!e.repeat && sky) notify(sky.cycleWiper(app.flight))
    return
  }
  if (e.key.toLowerCase() === 'y' && app.plan && !app.walk) {
    e.preventDefault()
    if (!e.repeat) ui.chart()
    return
  }
  if (
    [
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Space',
      'KeyF',
      'KeyG',
      'KeyH',
      'KeyM',
      'KeyP',
      'KeyC',
      'KeyT',
      'KeyN',
      'KeyO',
      'KeyL',
      'Escape',
    ].includes(code)
  )
    e.preventDefault()
  if (e.repeat) return
  keys.set(code, app.flight.time)
  const f = app.flight
  if (f.systems) {
    if (app.walk?.kind === 'jump') {
      if (code === 'Space' && !app.walk.landed) {
        app.walk.open()
        if (app.hud) notify('Fallschirm öffnet sich', 1000)
        return
      }
    } else {
      if (code === 'KeyE' && hasBoarding(f) && app.walk?.kind === 'walk' && !app.walk.transfer) {
        if (!boardingMod) {
          void loadBoarding().then(() => notify(boardingMod.toggleHatch(f), 1500))
          return
        }
        return notify(boardingMod.toggleHatch(f), 1500)
      }
      if (code === 'KeyI') return toggleCabin()
      if (code === 'KeyU') return toggleWalk(e.shiftKey)
      if (code === 'KeyX') return jump()
    }
    if (app.walk && !['KeyC', 'KeyH', 'KeyP', 'KeyO', 'Escape'].includes(code)) return
    if (keyCommands[code]) return operate(keyCommands[code])
    if (e.key.toLowerCase() === 'z' && app.circuit?.taxi) {
      app.hud = app.circuit.visible = true
      ui.refresh()
      return notify(app.circuit.taxi.toggle(f), 2000)
    }
    if (code === 'KeyJ' && app.circuit) {
      app.circuit.visible = !app.circuit.visible
      app.hud = true
      ui.refresh()
      return
    }
    if (code === 'KeyK') {
      app.checklist = app.navVisible || !app.checklist
      if (app.navVisible) operate('fms-close')
      app.hud = true
      ui.refresh()
      return
    }
    if (code === 'Digit0' && !app.walk) {
      const returning = app.view !== 1 && f.systems.fms?.open
      app.view = 1
      setHover(null)
      if (returning) return
      return operate('fms-open')
    }
    if (code === 'KeyV') {
      const entering = app.view !== 1
      app.view = 1
      const c = ensureCockpit()
      if (!c) return
      const pedestal = e.shiftKey && !!(app.flight.systems.tbm || app.flight.systems.cj4)
      c.zoomView = pedestal || c.pedestal || entering || !c.zoomView
      c.pedestal = pedestal
      zoom = pedestal ? 1.15 : 1
      tilt = yaw = 0
      c.head = [0, 0, 0]
      notify('')
      setHover(null)
      return
    }
    if (code === 'KeyR') {
      cockpit?.reset()
      setHover(null)
      tilt = yaw = 0
      zoom = 1
      return
    }
  }
  switch (code) {
    case 'Escape':
    case 'KeyP':
      ui.pause()
      break
    case 'KeyO':
      $('sound').click()
      notify(settings.sound ? 'Ton ein' : 'Ton aus', 1050)
      break
    case 'KeyN':
      inspect()
      break
    case 'KeyT':
      escort()
      break
    case 'KeyC':
      camera()
      break
    case 'KeyL':
      settings.assist = !settings.assist
      save()
      notify(
        f.spec.id === 'heli'
          ? 'Flughelfer H125 ' + (settings.assist ? 'ein' : 'aus')
          : settings.assist
            ? 'STAB · Automatisch aufrichten und trimmen'
            : 'MAN · Schräglage selbst ausgleichen',
      )
      break
    case 'KeyM':
      if (e.shiftKey) {
        settings.minimap = !settings.minimap
        app.showMap = false
        save()
        notify('Minimap ' + (settings.minimap ? 'ein' : 'aus'), 1150)
      } else {
        app.showMap = app.navVisible || !app.showMap
        if (app.navVisible) operate('fms-close')
      }
      app.hud = true
      ui.refresh()
      break
    case 'KeyH':
      app.hud = !app.hud
      if (!app.hud) notify('')
      ui.refresh()
      break
  }
}
window.addEventListener('keydown', keyDown)
window.addEventListener('keyup', (e) => keys.delete(e.code))
window.addEventListener('blur', () => {
  release()
  if (app.state === 'flight') ui.pause()
})
canvas.addEventListener('contextmenu', (e) => e.preventDefault())
// Two fingers on the scenery zoom like the mouse wheel.
const fingers = new Map()
let pinch = null
function spread() {
  const [a, b] = [...fingers.values()]
  return Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1]))
}
for (const type of ['pointerup', 'pointercancel'])
  canvas.addEventListener(type, (/** @type {PointerEvent} */ e) => {
    fingers.delete(e.pointerId)
    if (!fingers.size) pinch = null
  })
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') {
    fingers.set(e.pointerId, [e.clientX, e.clientY])
    if (fingers.size === 2) {
      app.drag = null
      setHover(null)
      pinch = { zoom, reach: spread() }
    }
    if (fingers.size > 1) return
  }
  if ((e.button !== 0 && e.button !== 2) || app.drag) return
  if (app.state !== 'flight') return
  const id = pick(e)
  if (id === 'powerLever' && e.button === 0) {
    app.circuit?.taxi?.disengage(true)
    canvas.setPointerCapture(e.pointerId)
    app.drag = { lever: app.flight.throttle, x: e.clientX, y: e.clientY, steer: false }
    return
  }
  if (id && e.button === 0) {
    operate(id)
    return
  }
  const seat = app.view === 1 && app.flight.systems && e.shiftKey
  setHover(null)
  canvas.setPointerCapture(e.pointerId)
  app.drag = {
    seat: seat ? (ensureCockpit()?.head ?? null) : null,
    x: e.clientX,
    y: e.clientY,
    dx: 0,
    dy: 0,
    steer:
      e.button === 0 &&
      app.state === 'flight' &&
      !seat &&
      !app.walk &&
      !(settings.touch && e.pointerType === 'touch'),
    yaw,
    tilt,
  }
})
canvas.addEventListener('pointermove', (e) => {
  if (fingers.has(e.pointerId)) {
    fingers.set(e.pointerId, [e.clientX, e.clientY])
    if (pinch) {
      if (fingers.size > 1)
        zoom = clamp((pinch.zoom * pinch.reach) / Math.max(20, spread()), 0.61, 1.77)
      return
    }
  }
  const d = app.drag
  if (!d) return setHover(pick(e), e.clientX, e.clientY)
  if (d.lever !== undefined) {
    app.flight.throttle = clamp(d.lever + (d.y - e.clientY) / (innerHeight * 0.26))
    setHover('powerLever', e.clientX, e.clientY)
    $('controlHint').textContent = 'Leistung · ' + Math.round(app.flight.throttle * 100) + ' %'
    return
  }
  if (d.seat) {
    const c = ensureCockpit()
    if (c)
      c.head = [
        clamp(d.seat[0] + (e.clientX - d.x) * 0.0007, -0.22, 0.22),
        clamp(d.seat[1] - (e.clientY - d.y) * 0.00055, -0.115, 0.14),
        d.seat[2],
      ]
    return
  }
  d.dx = clamp(e.clientX - d.x, -70, 70)
  d.dy = clamp(e.clientY - d.y, -70, 70)
  if (!d.steer) {
    const sign = app.walk ? -1 : 1
    yaw = d.yaw - sign * (e.clientX - d.x) * 0.005
    tilt = clamp(d.tilt + sign * (e.clientY - d.y) * 0.004, -1.18, 0.92)
  }
})
canvas.addEventListener('pointerleave', () => setHover(null))
canvas.addEventListener('lostpointercapture', () => {
  app.drag = null
})
canvas.addEventListener(
  'wheel',
  (e) => {
    if (e.shiftKey && app.view === 1 && app.flight.systems) {
      const c = ensureCockpit()
      if (c) c.head[2] = clamp(c.head[2] + e.deltaY * 0.00032, -0.17, 0.18)
      return
    }
    if (app.state === 'flight' && !app.drag && !e.ctrlKey && !e.metaKey) {
      const action = app.flight.systems?.wheelAction?.(pick(e), e.deltaY)
      if (action) return operate(action)
    }
    if (app.state === 'flight') zoom = clamp(zoom * Math.exp(e.deltaY * 0.00063), 0.61, 1.77)
  },
  { passive: true },
)
const lastPad = { gear: false, flaps: false, camera: false, pause: false }
function pollGamepad() {
  const gp = readGamepadInput(navigator.getGamepads?.(), {
    deadzone: settings.gamepadDeadzone,
    sensitivity: settings.gamepadSensitivity,
    invertPitch: settings.invertPitch,
    invertYaw: settings.invertYaw,
    invertThrottle: settings.invertThrottle,
  })
  if (!gp) {
    lastPad.gear = lastPad.flaps = lastPad.camera = lastPad.pause = false
    return null
  }
  if (app.state === 'flight' && !$('panel').open) {
    if (gp.gear && !lastPad.gear && !app.walk && keyCommands.KeyG) operate(keyCommands.KeyG)
    if (gp.flaps && !lastPad.flaps && !app.walk && keyCommands.KeyF) operate(keyCommands.KeyF)
    if (gp.camera && !lastPad.camera) camera()
    if (gp.pause && !lastPad.pause) ui.pause()
  }
  lastPad.gear = gp.gear
  lastPad.flaps = gp.flaps
  lastPad.camera = gp.camera
  lastPad.pause = gp.pause
  return gp
}
function input() {
  const drag = app.drag?.steer ? app.drag : (touch.drag ?? app.drag)
  return pilotInput(app.flight, keys, drag, settings.assist, settings.keybinds, pollGamepad())
}
function finishImpact() {
  app.state = 'ended'
  const { contact, level } = app.flight.wreck.hit
  ui.end(
    level === 0 && contact.obstacle
      ? 'Bodenkollision'
      : ['Notlandung', 'Strukturschaden', 'Flugzeug zerbrochen'][level],
  )
}
function conditionsAt(pos) {
  if (settings.weather === 0 && !settings.live) return settings
  if (!weatherAtFn) return { ...settings, airMass: null }
  const airMass = weatherAtFn(settings, pos, now, world.grid)
  return { ...settings, wind: airMass.wind, airMass }
}
function startImpact(f, unattended) {
  if (!impactMod) {
    void loadImpact()
    return
  }
  f.crashed = true
  f.wreck = new impactMod.Impact(f, aircraft.model, heightAt, conditionsAt(f.pos))
  f.systems.landing = false
  f.systems.nav = false
  if (unattended) return
  app.state = 'impact'
  app.walk = null
  app.view = 0
  app.hud = false
  release()
  notify('')
  ui.refresh()
  sound.impact(f.wreck.hit.severity, settings)
}
function simulate(dt, ts) {
  const f = app.flight,
    jumper = app.walk?.kind === 'jump' ? app.walk : null,
    ground = world.elevation(jumper?.pos ?? f.pos)
  if (app.state === 'impact') {
    accumulator += dt * (f.wreck.age < 0.6 ? 0.56 : 1)
    while (accumulator >= 1 / 120) {
      f.wreck.step(1 / 120)
      accumulator -= 1 / 120
    }
    f.pos = f.wreck.core.pos.slice()
    f.ground = heightAt(f.pos) ?? f.ground
    if (f.wreck.age > 5.25) finishImpact()
    return
  }
  app.lod = ground?.z || 0
  if (ground) missingSince = 0
  else if (!missingSince) missingSince = ts
  if (app.state === 'home' || app.state === 'loading') {
    if (ground) {
      const surface = f.onGround ? (world.visibleSurface(f.pos) ?? ground) : ground
      f.ground = surface.h
      if (f.onGround) f.pos[1] = surface.h + f.spec.clearance - (f.systems?.compression ?? 0)
      if (app.place.custom && !app.start) f.pos[1] = Math.max(2100, ground.h + 1420)
    }
    const fastLaunch = settings.quality === 0 || mobile
    const areaWait = fastLaunch ? 400 : 2500
    const lodWait = fastLaunch ? 800 : 4000
    const minLod = app.start ? (fastLaunch ? 10 : 12) : fastLaunch ? 9 : 10
    if (app.state === 'loading') {
      if (!flightSceneLoading) void loadFlightScene()
      if (app.start !== 0 && !lightsLoading) void loadLights()
      if ((app.start === 3 || app.view === 1) && !cockpitLoading) void loadCockpit()
      ensureFlightModes()
    }
    if (
      app.state === 'loading' &&
      graphicsReady &&
      flightSceneReady &&
      app.flight &&
      !app.flight._stub &&
      world.ready &&
      ground &&
      sky &&
      aircraft &&
      (!app.start || lights) &&
      flightObstacles &&
      footObstacles &&
      storm &&
      (!app.plan || app.circuit) &&
      (!app.practice || app.circuit) &&
      (startAreaReady || ts - launchTime > areaWait) &&
      ((f.onGround ? (world.visibleSurface(f.pos)?.z ?? 0) : ground.z) >= minLod ||
        ts - launchTime > lodWait)
    ) {
      app.state = 'flight'
      void loadLights()
      void loadImpact()
      if (lowStartup) {
        if (app.view === 1 || app.start === 3) void loadCockpit()
        if (settings.buildings && !buildings && !buildingsDelayTimer) {
          buildingsDelayTimer = setTimeout(() => {
            buildingsDelayTimer = null
            if (app.state === 'flight' && settings.buildings) void loadBuildings()
          }, 2200)
        }
      } else {
        void loadCockpit()
        if (settings.buildings) void loadBuildings()
      }
      ui.refresh()
      const hint =
        f.pos[1] > 8200
          ? 'T  Begleitkamera und Kondensstreifen   ·   M  Verkehrskarte   ·   C  Kamera   ·   Esc  Menü'
          : app.start === 3
            ? '1–8  Schalter   ·   V  Instrumente' + '   ·   U  Rundgang'
            : f.spec.id === 'heli'
              ? 'W / S  Kollektiv    ·    ↑  Vorwärts    ·    A / D  Drehen    ·    Esc  Menü'
              : f.spec.id === 'sail'
                ? 'Pfeiltasten  Steuern    ·    B  Bremsen    ·    C  Kamera    ·    Esc  Menü'
                : app.start === 1
                  ? 'W  Schub erhöhen     ·     ↓  Abheben     ·     Esc  Menü'
                  : settings.assist
                    ? 'STAB  Flughelfer ein   ·   L  Manuell   ·   C  Kamera   ·   Esc  Menü'
                    : 'MAN  Mit ← / → gegensteuern   ·   L  Flughelfer   ·   C  Kamera   ·   F1  Steuerung'
      notify(app.assignment ? app.assignment.title + '  ·  ' + app.assignment.task : hint, 5200)
    }
    return
  }
  if (app.state !== 'flight') return
  if (app.plan && !jumper && incompleteApproach(app.circuit, f, ground, world)) {
    ui.pause(
      world.blocked
        ? 'Zielpiste unvollständig. Der Geodienst hat weitere Anfragen gesperrt.'
        : 'Gelände im Anflug noch zu grob. Mit Weiterfliegen erneut prüfen oder auf der Streckenkarte umleiten.',
    )
    return
  }
  if (!ground) {
    if (ts - missingSince > 5500) {
      ui.pause()
      missingSince = 0
    }
    return
  }
  const idle = app.walk ? { roll: 0, pitch: 0, power: 0, yaw: 0, trim: 0, brake: +f.onGround } : null
  const planeGround = jumper ? world.elevation(f.pos) : ground
  flightObstacles.prepare(world, buildings, lights, f.pos, f.spec, settings.buildings)
  if (jumper) footObstacles.prepare(world, buildings, lights, jumper.pos, null, settings.buildings)
  const push = !app.walk && keys.has('KeyB') && (keys.has('ShiftLeft') || keys.has('ShiftRight'))
  const local = conditionsAt(f.pos)
  const unattended = app.walk?.kind === 'cabin' ? { ...local, assist: true } : local
  const canopy = jumper ? conditionsAt(jumper.pos) : local
  accumulator += dt
  const h = 1 / 120
  while (accumulator >= h) {
    const wasAirborne = !f.onGround
    const manual = idle ?? input()
    const control = app.circuit?.taxi?.control(f, manual) ?? manual
    const previous = flightObstacles.faces.length ? f.pos.slice() : null
    if (jumper) {
      accumulator -= h
      if (planeGround && !f.crashed) {
        f.step(h, control, local, planeGround.h)
        if (previous) flightObstacles.resolve(f, previous, !wasAirborne)
        if (f.crashed && Math.hypot(...sub(jumper.pos, f.pos)) < 390) startImpact(f, true)
      } else if (f.wreck && f.wreck.age < 7) {
        f.wreck.step(h)
        f.pos = f.wreck.core.pos.slice()
      }
      if (jumper.landed) continue
      const before = jumper.pos
      jumper.step(h, keys, canopy, ground.h)
      if (!footObstacles.walking(before, jumper.pos)) {
        jumper.pos = before
        jumper.failed = true
        jumper.landed = false
        jumper.obstacle = true
      }
      if (jumper.failed) {
        app.state = 'ended'
        release()
        notify('')
        ui.end(jumper.obstacle ? 'Hindernis beim Absprung' : 'Landung zu hart')
        break
      }
      if (jumper.landed) {
        tilt = yaw = 0
        zoom = 1
        release()
        notify('Gelandet · ' + jumper.impact.toFixed(1) + ' m/s · WASD zum Gehen', 4200)
      }
      continue
    }
    if (wasAirborne && f.pos[1] - ground.h < Math.max(f.spec.length, f.spec.span)) {
      f.contact = impactMod ? impactMod.strike(f, heightAt) : null
      if (f.contact) f.crashed = true
    }
    f.step(h, control, unattended, ground.h)
    const pushing = obstaclesMod.pushback(f, h, control, push)
    const stop = previous && flightObstacles.resolve(f, previous, !wasAirborne, pushing)
    if (stop?.halt) {
      app.circuit?.taxi?.disengage()
      if (f.time > (f.holdHint ?? 0)) {
        notify(
          'Halt · ' +
            stop.hit.obstacle +
            (pushing ? ' · Vorwärts rollen' : ' · ⇧ B zum Zurückschieben'),
          3200,
        )
        f.holdHint = f.time + 2.8
      }
    }
    app.circuit?.update(f, settings.traffic)
    if (app.plan && world.runway !== app.circuit.strip) world.runway = app.circuit.strip
    const gateEv = app.challenge?.update(h, f, f.time)
    if (gateEv) {
      if (settings.sound) sound.chime(gateEv.kind)
      if (gateEv.kind === 'finish') {
        accumulator = 0
        ui.challenges.finish()
        break
      }
    }

    accumulator -= h
    if (f.crashed) {
      startImpact(f, false)
      break
    }
    if (app.plan && app.landing?.rwy !== app.circuit.path.dest && LandingRecorderClass)
      app.landing = new LandingRecorderClass(app.circuit.path.dest)
    app.landing?.update(f, wasAirborne)
    if (wasAirborne && f.onGround) notify(landingReport(f, world.runway), 5500)
  }
  const disconnect = f.systems?.c172?.pilot?.takeAlert?.() || f.systems?.cj4?.pilot?.takeAlert?.()
  if (disconnect) notify(disconnect, 3200)
  const [lng, lat] = world.grid.geo(jumper?.pos ?? f.pos)
  if (lng < 5.42 || lng > 11.11 || lat < 45.64 || lat > 47.98) {
    release()
    app.state = 'ended'
    ui.end('Fluggebiet verlassen')
  }
}
function cameras(aspect, dt) {
  const f = app.flight,
    a = f.spec
  const size = Math.max(a.length, a.span * 0.82)
  const dir = f.attitude ?? basis(f.heading, f.pitch, f.roll)
  if (f.wreck && !app.walk) return { dir, cam: f.wreck.camera(aspect) }
  if (app.walk) {
    const person = app.walk
    const seconds = app.state === 'flight' ? dt : 0
    if (person.transfer) {
      const transit = person.transfer
      const frame = transit.step(f, seconds)
      const cam = boardingMod.boardingCamera(f, dir, frame, aspect)
      person.inside = frame[0] > (a.id === 'sport' ? -0.624 : -0.535)
      if (transit.done) {
        moveTo(
          transit.target,
          transit.to === 'walk'
            ? a.id === 'sport'
              ? 'E  Pilotentür   ·   I  Kabine   ·   U  Pilotensitz'
              : 'E  Tür und Treppe   ·   I  Kabine   ·   U  Pilotensitz'
            : transit.to === 'cabin'
              ? 'WASD  Kabine   ·   I  Zum Sitz'
              : 'Zurück im Cockpit',
        )
        if (!transit.target) {
          const c = ensureCockpit()
          if (c) return { cam: c.camera(f, dir, aspect, zoom, yaw, tilt, dt, settings), dir }
        }
      }
      return { cam, dir }
    }
    if (boardingMod && hasBoarding(f)) boardingMod.moveHatch(f, seconds)
    if (person.kind !== 'jump' || person.landed)
      yaw += (Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft'))) * seconds * 1.79
    tilt = clamp(
      tilt + (Number(keys.has('ArrowUp')) - Number(keys.has('ArrowDown'))) * seconds * 1.3,
      -1.48,
      1.37,
    )
    if (person.kind === 'jump')
      return { dir, cam: person.camera(world, keys, yaw, tilt, zoom, aspect, seconds, footObstacles) }
    if (person.kind === 'walk') {
      const from = person.camera(f, world, yaw, tilt, zoom, aspect).pos
      from[1] -= 0.78
      footObstacles.prepare(world, buildings, lights, from, null, settings.buildings)
      person.move(keys, yaw, seconds, (dx, dz) =>
        footObstacles.walking(from, add(from, orient(basis(f.heading), [dx, 0, dz]))),
      )
    } else person.move(keys, yaw, seconds)
    return {
      dir,
      cam: person.camera(f, person.kind === 'cabin' ? dir : world, yaw, tilt, zoom, aspect),
    }
  }
  if (!app.drag || app.drag.steer) {
    yaw = damp(yaw, 0, 4, dt)
    tilt = damp(tilt, 0, 4, dt)
  }
  camPitch = damp(camPitch, f.pitch, 5, dt)
  // Keep the same chase frame through the first steep turn, touchdown and
  // other views. Mouse look is relative to that frame and never feeds back.
  app.follow = follow(app.follow, dir, dt)
  if (app.view === 1) {
    const c = ensureCockpit()
    if (c) return { cam: c.camera(f, dir, aspect, zoom, yaw, tilt, dt, settings), dir }
  }
  if (app.view === 6) {
    // The film camera follows the aircraft's real pose.
    if (!app.showcase) {
      if (ShowcaseClass) app.showcase = new ShowcaseClass(app.flight, app.start)
      else void loadShowcase()
    }
    if (app.showcase) {
      const elapsed = app.still ? 0 : (now - app.shotStart) * 0.57
      const { cam } = app.showcase.camera(f, aspect, zoom, yaw, tilt, elapsed)
      cam.pos[1] = Math.max(cam.pos[1], (world.elevation(cam.pos)?.h ?? f.ground) + 0.68)
      return { cam, dir }
    }
  }
  if (app.view === 5) {
    if (inspectionMod)
      return {
        cam: inspectionMod.inspectCamera(f, dir, app.detail, aspect, zoom, yaw, tilt, world),
        dir,
      }
    void loadInspection()
  }
  if (app.view === 4) {
    const tan = 0.302,
      distance = (Math.max(53, size * 3.2) * zoom) / Math.min(1, aspect / 1.37)
    const angle = Math.min(0.362, aspect * 0.207)
    const cam = /** @type {any} */ ({
      ...basis(f.heading + Math.PI + angle + yaw, clamp(-0.137 - 0.51 * camPitch + tilt, -1.45, 1.4)),
      tan,
      aspect,
    })
    const focus = add(mul(cam.r, 0.305 * aspect * tan * distance), mul(cam.u, -0.026 * distance))
    cam.pos = sub(sub(f.pos, mul(cam.f, distance)), focus)
    cam.pos[1] = Math.max(cam.pos[1], (world.elevation(cam.pos)?.h ?? f.ground) + 1.6)
    return { cam, dir }
  }
  if (app.view !== 0) {
    const local = basis(yaw, tilt + (app.spot.look ?? -0.045))
    const cam = {
      r: orient(dir, local.r),
      u: orient(dir, local.u),
      f: orient(dir, local.f),
      aspect,
      tan: 0.518 * zoom,
    }
    cam.pos = add(f.pos, add(mul(dir.u, a.length * 0.083), mul(dir.f, a.length * 0.149)))
    return { cam, dir }
  }
  const look = basis(yaw, tilt - 0.17)
  const cam = {
    r: orient(app.follow, look.r),
    u: orient(app.follow, look.u),
    f: orient(app.follow, look.f),
    aspect,
    tan: 0.483,
  }
  const distance = (Math.max(a.span * 0.93, size * 0.87) * zoom * 1.73) / Math.min(1, aspect / 1.36)
  cam.pos = sub(f.pos, add(mul(cam.f, distance), mul(cam.u, -0.079 * distance)))
  cam.pos[1] = Math.max(f.ground + 1, cam.pos[1])
  return { cam, dir }
}
let nextMenuUpdate = 0
let pausedDrawn = 0
let pausedKey = ''
let pacedQuality = -1
const lowered = new Set()
const lightUniforms = {}
const gateUniforms = {}
const scaleArgs = { width: 0, height: 0, density: 1, quality: 0, mobile, pace: 1 }
const headingVec = new Float32Array(3)
const ownPose = new Float32Array(9)
const ownPos = new Float32Array(3)
const ownState = { pose: ownPose, pos: ownPos }
function render(ts) {
  if (document.hidden) {
    last = ts
    requestAnimationFrame(render)
    return
  }
  const dt = clamp((ts - last) * 0.001, 0.001, 0.1)
  if (pacedQuality !== settings.quality || !settings.adaptive) pacer.reset()
  else if (app.state === 'flight') pacer.frame(ts - last)
  else pacer.restart()
  if (pacer.exhausted && settings.adaptive && settings.quality && !lowered.has(settings.quality)) {
    // Once per level and session. Whoever raises it again keeps it.
    lowered.add(settings.quality)
    settings.quality--
    notify(
      'Grafik auf «' +
        ['Leistung', 'Hoch'][settings.quality] +
        '» gesenkt, damit das Bild flüssig läuft',
      4200,
    )
  }
  pacedQuality = settings.quality
  touch.update(ts)
  last = ts
  const menu = app.state === 'home' || app.state === 'loading'
  if (!menu && app.state !== 'paused' && app.state !== 'ended') {
    now += dt
    if (settings.timeCycle && !app.replay) {
      settings.hour = (settings.hour + (dt * 20) / 3600) % 24
    }
  }
  if (menu && (ts < nextMenuUpdate || (!graphicsReady && app.view === 1 && !cockpit))) {
    requestAnimationFrame(render)
    return
  }
  nextMenuUpdate =
    ts + (app.state === 'home' && startAreaReady && (lowStartup || world.surroundingsReady) ? 450 : 65)
  frames++
  if (ts - frameStart > 660) {
    app.fps = Math.round((frames * 1000) / (ts - frameStart))
    frameStart = ts
    frames = 0
  }
  scaleArgs.width = innerWidth
  scaleArgs.height = innerHeight
  scaleArgs.density = devicePixelRatio
  scaleArgs.quality = settings.quality
  scaleArgs.pace = pacer.scale
  const scale = renderScale(scaleArgs)
  const w = Math.max(1, Math.round(innerWidth * scale)),
    h = Math.max(1, Math.round(innerHeight * scale))
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
    gl.viewport(0, 0, w, h)
  }
  if ((app.state === 'paused' || app.state === 'ended') && !app.replay) {
    const key =
      w +
      ':' +
      h +
      ':' +
      settings.quality +
      ':' +
      settings.weather +
      ':' +
      settings.hour +
      ':' +
      settings.buildings +
      ':' +
      app.view +
      ':' +
      (settings.liveries?.[app.spec.id] ?? 0)
    if (key === pausedKey && ts - pausedDrawn < 140) {
      requestAnimationFrame(render)
      return
    }
    pausedKey = key
    pausedDrawn = ts
  } else {
    pausedKey = ''
  }
  if (app.liveWeather.active && !document.hidden) {
    app.liveWeather.tick()
    const [lon, lat] = world.grid.geo(app.walk?.kind === 'jump' ? app.walk.pos : app.flight.pos)
    app.liveWeather.update(lon, lat)
  }
  simulate(dt, ts)
  const replay = app.replay?.frame(dt, w / h)
  const { cam, dir } =
    replay ?? cameras(w / h, app.state === 'paused' || app.state === 'ended' ? 0 : dt)
  const f = replay?.flight ?? app.flight
  const jumped = !replay && app.walk?.kind === 'jump'
  const ground = jumped ? app.walk.ground : f.ground
  const inMenu = app.state === 'home' || app.state === 'loading'
  world.flush(
    inMenu || !world.ready,
    settings.quality === 0 ? 1.2 : 2.2,
    settings.quality === 0 ? 2 : settings.quality === 1 ? 3 : 4,
  )
  world.select(
    cam,
    settings.quality,
    ground,
    app.plan && app.circuit ? app.circuit.path.dest : null,
    inMenu && !startAreaReady,
    inMenu && startAreaReady && !lowStartup,
  )
  if (inMenu) {
    // No scene draw, scripted aircraft motion or engine sound behind the static menu.
    // Keep the flight's tile tree and GPU resources for the first visible frame.
    if (!startAreaReady) startAreaReady = menuProgress(world, app.lod, ts)
    if (graphicsReady && startAreaReady && settings.buildings && !lowStartup) {
      const b = ensureBuildings()
      headingVec[0] = dir.f[0]
      headingVec[1] = dir.f[2]
      headingVec[2] = f.speed
      b?.prepare(world, cam, settings, cam.pos[1] - ground, headingVec)
    }
    if (app.state === 'loading' && graphicsReady && ts - launchTime > 14000) {
      home()
      fault(
        world.blocked
          ? 'Geodienst hat den Zugriff verweigert. Für dieses Gebiet fehlen Höhendaten.'
          : 'Gelände nicht erreichbar. Prüfe die Verbindung oder wähle ein anderes Fluggebiet.',
      )
    } else if (world.ready && app.lod) $('error').hidden = true
    requestAnimationFrame(render)
    return
  }
  if (cam.pos[1] - ground < 65) {
    const surface = world.visibleSurface(cam.pos)
    if (surface && surface.h + 0.14 > cam.pos[1]) {
      // The camera never writes a temporary render height back to the aircraft.
      cam.pos = [cam.pos[0], surface.h + 0.14, cam.pos[2]]
    }
  }
  const strike = storm.step(
    now,
    settings,
    cam,
    settings.live?.base ?? 1940 + settings.baseShift,
    heightAt,
    (d, pan) => sound.thunder(d, pan),
  )
  if (buildings || (settings.buildings && (BuildingsClass || !lowStartup))) {
    const b = ensureBuildings()
    headingVec[0] = dir.f[0]
    headingVec[1] = dir.f[2]
    headingVec[2] = f.speed
    b?.prepare(
      world,
      cam,
      settings,
      app.lod ? cam.pos[1] - ground : cam.pos[1] - app.spot.alt,
      headingVec,
    )
  }
  const uniforms = sky.render(cam, world, settings, f, dir, aircraft, now, strike, buildings)
  buildings?.draw(cam, uniforms, settings.quality, false, sky.optics)
  const fl = lights || ensureLights()
  if (fl) {
    Object.assign(lightUniforms, uniforms)
    if (buildings?.photos.uniforms) Object.assign(lightUniforms, buildings.photos.uniforms)
    lightUniforms.grassRows = [0, 4, 8][settings.quality]
    fl.draw(world, cam, lightUniforms, app.circuit?.fieldTraffic)
  }
  if (!replay && (settings.traffic || settings.trails)) {
    traffic.update(f, dir, now, settings, heightAt)
    if (realTraffic) airspaceMod.ensure()?.draw(realTraffic, cam, uniforms)
  }
  if (settings.roadTraffic || settings.ships) {
    streetMod.ensure()?.draw(world, cam, settings, uniforms)
  }
  if (!replay) {
    groundEffectsMod.ensure()?.surface(f, world, cam, uniforms, conditionsAt(f.pos), app.state)
    if (app.circuit?.taxi) taxiGuideMod.ensure()?.draw(app, uniforms)
  }
  // Whoever is falling carries the camera, otherwise the aircraft does.
  const ownDir = jumped ? basis(app.walk.heading, 0, app.walk.bank) : dir
  const ownSrc = jumped ? app.walk.pos : f.pos
  ownPose[0] = ownDir.r[0]
  ownPose[1] = ownDir.r[1]
  ownPose[2] = ownDir.r[2]
  ownPose[3] = ownDir.u[0]
  ownPose[4] = ownDir.u[1]
  ownPose[5] = ownDir.u[2]
  ownPose[6] = -ownDir.f[0]
  ownPose[7] = -ownDir.f[1]
  ownPose[8] = -ownDir.f[2]
  ownPos[0] = ownSrc[0]
  ownPos[1] = ownSrc[1]
  ownPos[2] = ownSrc[2]
  uniforms.own = ownState
  sky.optics.resolve(uniforms, settings.quality)
  const inside = !replay && app.view === 1 && !!cockpit
  const cabinVisit = !replay && hasBoarding(f) && app.walk && !jumped
  f.visit172 = f.spec.id === 'sport' && !!cabinVisit
  f.cabinView = cabinVisit && (app.walk.transfer ? app.walk.inside : app.walk.kind === 'cabin')
  if (
    replay ||
    app.view === 0 ||
    app.view === 4 ||
    app.view === 5 ||
    app.view === 6 ||
    (inside && ['falcon', 'bi', 'sail', 'sport', 'extra'].includes(f.spec.id)) ||
    app.walk?.kind === 'walk' ||
    cabinVisit ||
    (jumped && (!f.crashed || f.wreck) && Math.hypot(...sub(f.pos, cam.pos)) < 390)
  ) {
    if (settings.quality && !inside) aircraft.mirrorOnRunway(f, dir, cam, uniforms)
    aircraft.draw(f, dir, cam, uniforms, inside)
  }
  if (!replay && groundEffectsMod.value)
    groundEffectsMod.value.draw(
      cam,
      uniforms,
      sky.optics.enabled,
      app.view === 0 || app.view >= 4 || !!app.walk,
    )
  if (!replay && app.challenge) {
    const gu = Object.assign(gateUniforms, uniforms)
    gu.time = f.time
    gatesMod.ensure()?.draw(app.challenge, gu, now)
  }
  if (f.wreck && !replay) {
    plumeMod.ensure()?.draw(f.wreck, cam, uniforms, settings.quality)
  }
  sky.overlay(uniforms, inside, f.speed, cockpit)
  if (app.walk && !replay) {
    const c = ensureCockpit()
    const cabin = ensureInterior()
    if (c && cabin) cabin.draw(app, cam, uniforms, dir, c, ts)
  }
  if (inside) ensureCockpit()?.draw(app, uniforms, dir, ts)
  sky.optics.finish(uniforms, settings.quality)
  if (replay) {
    requestAnimationFrame(render)
    return
  }
  instruments.draw(app, cam)
  ui.checklist()
  ui.career.update(ts)
  if (
    app.state === 'flight' &&
    app.circuit?.full &&
    app.circuit.finished &&
    !app.circuit.reported &&
    !app.walk
  ) {
    app.circuit.reported = true
    if (app.plan && voyageMod) app.circuit.saved = voyageMod.saveFlight(app.circuit.record)
    ui.logbook()
  }
  if (ts > audioTick) {
    if (app.state === 'flight' && f.failures) {
      for (const ev of f.failures.consumeEvents()) {
        if (settings.sound) sound.alert(ev.severity, ev.id === 'birdstrike')
        if (app.atc && settings.atc !== false) {
          const em = app.atc.emergency(f, world, ev, f.time)
          if (em) sound.radio(em, settings)
        }
        notify(`${ev.title} · ${ev.advice}`, 6500)
      }
    }
    if (app.state === 'flight' && app.atc) {
      const msg = app.atc.update(f, conditionsAt(f.pos), world, f.time, {
        fieldTraffic: app.circuit?.fieldTraffic,
        targets: traffic.targets,
      })
      if (msg) sound.radio(msg, settings)
    }
    const vf = valleyFloor(world.grid, cam.pos)
    const vg = valleyGradient(world.grid, cam.pos, vf)
    sound.update(
      f,
      conditionsAt(cam.pos),
      app.state,
      app.view,
      app.walk,
      cam,
      app.circuit?.fieldTraffic?.audioTargets(traffic.targets, heightAt) ?? traffic.targets,
      world.runway,
      app.circuit?.taxi?.brake || +(!app.walk && (keys.has('KeyB') || keys.has('Space'))),
      { floor: vf, gradient: Math.hypot(vg[1], vg[2]) },
    )
    const mode =
      app.state === 'impact'
        ? 'Aufprall'
        : app.state === 'ended'
          ? 'Flug beendet'
          : app.state === 'flight'
            ? app.walk
              ? app.walk.kind === 'jump'
                ? app.walk.landed
                  ? 'Zu Fuss'
                  : app.walk.deployed
                    ? 'Fallschirm'
                    : 'Freier Fall'
                : app.walk.kind === 'cabin'
                  ? 'Kabine'
                  : 'Rundgang'
              : f.onGround
                ? 'Am Boden'
                : 'In der Luft'
            : app.state === 'paused'
              ? 'Pausiert'
              : 'Flugauswahl'
    canvas.setAttribute(
      'aria-label',
      mode + ' · ' + app.spec.name + ' · ' + Math.round(jumped ? app.walk.pos[1] : f.pos[1]) + ' m',
    )
    audioTick = ts + 58
  }
  $('load').hidden = world.ready && app.lod > 0
  if ((!world.ready && ts - loadTime > 9500 && ts - missingSince > 9500) || world.blocked) {
    fault(
      world.blocked
        ? 'Der Geodienst hat den Zugriff verweigert. Weitere Anfragen sind gestoppt.'
        : 'Gelände nicht erreichbar. Prüfe die Internetverbindung oder wähle ein anderes Fluggebiet.',
    )
  } else if (world.ready) $('error').hidden = true
  requestAnimationFrame(render)
}
reset()
requestAnimationFrame(render)
$('hangar').inert = false

// The interactive menu and the terrain workers are running before the first
// batch of scene shaders. All batches yield to input and to the tile queue.
if (!lowStartup) await prepare(0.05)
startPrograms(gl)
// The largest programs go first: the driver compiles them in parallel while
// the models are being built here.
if (!lowStartup) {
  await prepare(0.08)
  await loadBuildings()
  buildings = ensureBuildings()
  await prepare(0.12)
  await loadFlightScene()
  await loadInstruments()
  await loadHudFont()
  await loadTraffic()
  await loadCareerMod()
  await sky.loadHighQuality()
  sky.ensureHighQuality()
  await prepare(0.18)
  await loadCockpit()
  cockpit = ensureCockpit()
}
await finishPrograms(gl, (ready, total) => prepare(0.28 + (0.71 * ready) / total))
await prepare(1, 'Startgebiet wird geladen')
if (app.state === 'loading') launchTime = performance.now()
graphicsReady = true
if (lowStartup) {
  const scheduleCorePrefetch = () => {
    const run = () => {
      if (app.state === 'home' && !flightSceneLoading && !document.hidden) void loadFlightScene()
    }
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 2000 })
    else run()
  }
  setTimeout(scheduleCorePrefetch, 1600)
}
if (location.protocol === 'https:' && 'serviceWorker' in navigator) {
  setTimeout(() => {
    navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js').catch(() => {})
  }, 2000)
}
