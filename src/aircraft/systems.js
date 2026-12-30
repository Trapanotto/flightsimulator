import { seaLevelPressure } from '../flight/pressure.js'
import { Turboprop, tbmAction, tbmHints } from './tbm.js'
import { SkyhawkSystems, c172Hints } from './c172-systems.js'
import { CitationSystems, cj4Hints } from './cj4-systems.js'
import { createSystems, instruments as fleetInstruments } from './fleet-systems.js'
import { fleetChecklist } from './fleet-checklist.js'
import { Navigator, fmsHints } from '../flight/fms.js'
import { clamp, damp } from '../engine/math.js'
import { switches, keyCommands } from './switch-defs.js'
export { switches, keyCommands }

// Shared game systems with per-aircraft equipment and engine profiles. Switches and keyboard actions pass
// through the same interlocks. Flight state is independent of the active view.
// Simulated capacity, maximum hourly consumption, start time and speed indication.
export const profiles = {
  falcon: [1106, 264, 3.2, 360, 'PROP'],
  extra: [187, 75, 1.7, 240, 'PROP'],
  sport: [156, 38, 1.55, 180, 'PROP'],
  jet: [2500, 880, 4.3, 450, 'N1'],
  heli: [440, 181, 4.4, 140, 'ROTOR'],
  sail: [0, 0, 0, 140, 'VARIO'],
  liner: [21600, 4100, 8, 520, 'N1'],
  twin: [1420, 440, 4.5, 250, 'PROP'],
  bi: [99, 45, 1.83, 160, 'PROP'],
}
export class AircraftSystems {
  constructor(start, spec, lever = start === 0 ? 0.61 : start === 2 ? 0.27 : 0) {
    this.spec = spec
    this.fms = new Navigator()
    const [capacity, flow, startTime, scale, gauge] = profiles[spec.id]
    this.capacity = capacity
    this.flow = flow
    this.startTime = startTime
    this.scale = scale
    this.gauge = gauge
    const cold = start === 3
    this.master = this.fuel = this.avionics = this.nav = !cold
    this.landing = !cold && start !== 0
    this.parking = cold
    this.panel = false
    this.engine = cold || !capacity ? 'off' : 'running'
    this.spool = this.running ? 1 : 0
    if (spec.id === 'falcon') this.tbm = new Turboprop(cold, lever)
    if (spec.id === 'sport') this.c172 = new SkyhawkSystems(start, lever)
    this.tank = capacity
    if (!capacity) this.fuel = false
    this.mapZoom = spec.id === 'jet' && this.parking ? 13 : 11
    this.cold = cold
    this.sensed = false
    this.wentFlying = start === 0 || start === 2
    this.compression = start === 1 || cold ? 0.078 : 0
    this.springRate = 0
    this.roll = this.pitch = this.yaw = 0
    this.flapPosition = start === 2 ? 2 : start === 1 ? 1 : 0
    this.power = 0
    this.temperature = this.running ? 558 : 22
    if (spec.id === 'jet') {
      this.cj4 = new CitationSystems(start, lever)
      this.cj4.sync(this)
    }
    if (!this.has('flaps')) this.flapPosition = 0
    this.fleet = createSystems(this, start, lever)
  }
  panelControls(f) {
    return fleetInstruments(f).controls
  }
  controlHint(id, f) {
    const entry = switches.find((s) => s[0] === id)
    const fleetHint = id.startsWith('fleet-')
      ? fleetInstruments(f).controls.find((b) => b.id === id)?.hint
      : null
    return entry
      ? entry[2] + '   ·   ' + entry[3]
      : (fleetHint ??
          fmsHints[id] ??
          tbmHints[id] ??
          c172Hints[id] ??
          cj4Hints[id] ??
          'Kartenmassstab ändern')
  }
  has(id) {
    if (id === 'gear') return this.spec.retract
    if (id === 'flaps') return !['sail', 'heli', 'extra', 'bi'].includes(this.spec.id)
    if (id === 'fuel' || id === 'engine' || id === 'S') return !!this.capacity
    return true
  }
  get screens() {
    return (
      this.master &&
      this.avionics &&
      (!this.fleet || this.fleet.powered) &&
      (!this.tbm || this.tbm.instruments) &&
      (!this.cj4 || this.cj4.instruments) &&
      (!this.c172 || (this.c172.volts > 21 && this.engine !== 'starting'))
    )
  }
  get running() {
    return this.engine === 'running'
  }
  active(id, f) {
    if (id === 'engine') return this.engine !== 'off'
    if (id === 'gear') return f.gear
    if (id === 'flaps') return f.flaps > 0
    return this[id] === true
  }
  wheelAction(id, delta) {
    if (delta && id?.startsWith('fms-')) {
      if (id === 'fms-next' || id === 'fms-prev' || id.startsWith('fms-row'))
        return delta < 0 ? 'fms-prev' : 'fms-next'
      if (id === 'fms-plus' || id === 'fms-minus' || id === 'fms-north' || id === 'fms-map')
        return delta < 0 ? 'fms-plus' : 'fms-minus'
    }
    if (this.fleet && id === 'range' && delta) return delta < 0 ? 'range-plus' : 'range-minus'
    if (delta && this.fleet && id?.startsWith('fleet-')) return this.fleet.wheelAction(id, delta)
    if (!id || !delta || !/-(plus|minus)$/.test(id)) return null
    if (!(
      (this.c172 && id.startsWith('c172-')) ||
      (this.cj4 && id.startsWith('cj4-')) ||
      (this.tbm && id.startsWith('tbm-'))
    ))
      return null
    return id.slice(0, id.lastIndexOf('-') + 1) + (delta < 0 ? 'plus' : 'minus')
  }
  operate(id, f) {
    if (id.startsWith('fms-')) return this.fms.operate(id, this, f)
    if (id.startsWith('fleet-')) return this.fleet?.command(id, this, f) ?? ''
    if (this.cj4 && (id.startsWith('cj4-') || id === 'engine' || id === 'fuel'))
      return this.cj4.operate(id, this, f)
    if (id.startsWith('tbm-')) return tbmAction(id, this)
    if (id.startsWith('c172-')) return this.c172?.operate(id, this, f) ?? ''
    if (!this.has(id))
      return id === 'gear'
        ? 'Festes Fahrwerk'
        : id === 'flaps'
          ? 'Keine Landeklappen'
          : 'Segelflugzeug ohne Motor'
    const override = this.fleet?.interlock(id, this, f)
    if (override != null) return override
    const label = switches.find(([name]) => name === id)?.[2]
    if (id === 'master') {
      if (this.master && this.engine !== 'off') return 'Zuerst das Triebwerk abstellen'
      this.master = !this.master
      if (this.fleet) this.fleet.updateBus(0, this, false)
      if (this.c172) {
        this.c172.alt = this.master
        if (!this.master) this.c172.pitot = false
      }
      if (!this.master) this.avionics = this.nav = this.landing = this.panel = false
    } else if (id === 'parking') {
      if (!f.onGround || f.speed > 1) return 'Parkbremse nur im Stand'
      if (this.cj4?.starting && this.parking) return 'Hochlauf abwarten'
      this.parking = !this.parking
      if (this.parking) f.speed = 0
    } else if (id === 'fuel') {
      if (this.engine !== 'off') return 'Zuerst das Triebwerk abstellen'
      this.fuel = !this.fuel
    } else if (!this.master) return 'Zuerst Batterie einschalten'
    else if (id === 'engine') {
      if (this.engine !== 'off') {
        if (!f.onGround || f.speed > 1 || !this.parking)
          return 'Zum Abstellen anhalten und Parkbremse setzen'
        if (f.throttle > 0.05) return 'Schub mit S auf Leerlauf stellen'
        this.engine = 'off'
        this.power = 0
        return 'Triebwerk aus'
      }
      if (((this.tbm || this.c172)?.charge ?? 1) < 0.012) return 'Batteriespannung zu niedrig'
      if (!this.fuel || !this.tank) return 'Kraftstoffversorgung prüfen'
      if (f.onGround && !this.parking) return 'Zuerst Parkbremse setzen'
      if (f.throttle > 0.05) return 'Schub mit S auf Leerlauf stellen'
      this.engine = 'starting'
      return 'Triebwerk läuft an'
    } else if (id === 'gear') {
      if (f.onGround) return 'Fahrwerk am Boden gesperrt'
      if (f.gearJammed) return 'Fahrwerk klemmt — Störung aktiv'
      f.gear = !f.gear
      return f.gear ? 'Fahrwerk fährt aus' : 'Fahrwerk fährt ein'
    } else if (id === 'flaps') {
      if (f.flapsJammed) return 'Klappen blockiert — Hydraulikdruckverlust'
      f.flaps = (f.flaps + 1) % 4
      return 'Landeklappen · ' + f.flaps
    } else if (id === 'range' || (this.fleet && (id === 'range-plus' || id === 'range-minus'))) {
      this.mapZoom =
        id === 'range'
          ? this.mapZoom === 13
            ? 9
            : this.mapZoom + 1
          : clamp(this.mapZoom + (id === 'range-plus' ? 1 : -1), 9, 13)
      return 'Kartenmassstab · ' + this.mapZoom
    } else if (['panel', 'avionics', 'landing', 'nav'].includes(id)) this[id] = !this[id]
    else return ''
    return label + (this[id] ? ' ein' : ' aus')
  }
  // Outside pressure for the adjustable altimeters. A crew that starts with
  // running engines has already set it. After a cold start it is up to the
  // pilot. A change of weather reaches the instruments over about a minute.
  sensePressure(dt, weather, live = null) {
    const gauge = this.c172 ?? this.cj4
    if (!gauge) return
    const qnh = seaLevelPressure(weather, live)
    if (this.sensed) gauge.qnh = damp(gauge.qnh, qnh, 0.05, dt)
    else {
      gauge.qnh = qnh
      if (!this.cold) gauge.baro = qnh
      this.sensed = true
    }
  }
  step(dt, f, input, settings) {
    this.sensePressure(dt, settings?.weather, settings?.live)
    this.fms.sample(dt, f)
    if (this.cj4) this.cj4.step(dt, this, f)
    else if (this.fleet) this.fleet.step(dt, this, f, input, settings)
    else this.stepEngine(dt, f)
    if (this.c172) input = this.c172.pilot.step(dt, f, input, settings)
    if (this.cj4) input = this.cj4.pilot.step(dt, f, input, settings)
    const hyd = Boolean(f.failures?.active?.has('hydraulic'))
    this.roll = damp(this.roll, input.roll * (hyd ? 0.62 : 1), 14, dt)
    this.pitch = damp(this.pitch, input.pitch * (hyd ? 0.65 : 1), 13, dt)
    this.yaw = damp(this.yaw, input.yaw, 12, dt)
    this.flapPosition += clamp(f.flaps - this.flapPosition, -dt * 1.35, dt * 1.35)
    if (!f.onGround) this.wentFlying = true
    const target = f.onGround && this.spec.id !== 'heli' ? 0.078 * (1 - clamp(f.load, 0, 1) * 0.77) : 0
    this.springRate += ((target - this.compression) * 249 - this.springRate * 19) * dt
    this.compression = clamp(this.compression + this.springRate * dt, 0, 0.195)
  }
  stepEngine(dt, f) {
    if (this.engine === 'starting') {
      this.spool = Math.min(1, this.spool + dt / this.startTime)
      if (this.spool >= 1) this.engine = 'running'
    } else if (!this.running) this.spool = Math.max(0, this.spool - dt * 0.48)
    if (this.running) {
      this.tank = Math.max(0, this.tank - (dt * (this.flow * (0.132 + 0.868 * f.throttle))) / 3600)
      if (!this.tank) this.engine = 'off'
    }
    this.temperature = damp(this.temperature, 22 + this.spool * (389 + 240 * f.throttle), 0.45, dt)
    this.power = this.running ? f.throttle : 0
    this.tbm?.step(dt, this, f)
    this.c172?.step(dt, this, f)
  }
  checklist(f, approach = false) {
    const { title, items } = this.procedure(f, approach)
    const checks = items.filter(([, id]) => this.has(id))
    if (this.fleet) return fleetChecklist(this, f, approach, title, checks)
    return { title, items: checks }
  }
  procedure(f, approach) {
    if (this.cj4 && f.onGround && !this.wentFlying) return this.cj4.departure(this, f)
    if (!f.onGround && approach)
      return {
        title: 'Landeanflug',
        items: [
          ['Fahrwerk ausfahren', 'gear', f.gear && f.gearPos > 0.96],
          ['Klappen auf Stufe 2', 'flaps', f.flaps === 2 && Math.abs(this.flapPosition - 2) < 0.01],
          ['Landescheinwerfer ein', 'landing', this.landing],
        ],
      }
    if (!f.onGround)
      return {
        title: 'Im Flug',
        items: [
          ['Fahrwerk einfahren', 'gear', !f.gear && f.gearPos < 0.04],
          ['Klappen einfahren', 'flaps', this.flapPosition < 0.01],
          ['Landescheinwerfer aus', 'landing', !this.landing],
        ],
      }
    if (this.wentFlying)
      return {
        title: 'Nach der Landung',
        items: [
          ['Schub auf Leerlauf', 'S', f.throttle < 0.05],
          ['Zum Stillstand bremsen', 'B', f.speed <= 1],
          ['Parkbremse setzen', 'parking', this.parking],
          ['Klappen einfahren', 'flaps', !f.flaps],
          ['Avionik aus', 'avionics', !this.avionics],
          ['Triebwerk abstellen', 'engine', this.engine === 'off'],
          [this.c172 ? 'Gemisch ziehen · CUT OFF' : 'Kraftstoff schliessen', 'fuel', !this.fuel],
          ['Batterie aus', 'master', !this.master],
        ],
      }
    return {
      title: 'Vor dem Start',
      items: [
        [this.c172 ? 'Batterie · BAT' : 'Batterie einschalten', 'master', this.master],
        [this.c172 ? 'Gemisch drücken · RICH' : 'Kraftstoff öffnen', 'fuel', this.fuel],
        [
          this.engine === 'starting'
            ? 'Hochlauf abwarten'
            : this.c172
              ? 'Zündschloss · START'
              : 'Triebwerk starten',
          'engine',
          this.running,
        ],
        ['Avionik einschalten', 'avionics', this.screens],
        ...(this.tbm
          ? [
              ['Generator ein', 'tbm-gen', this.tbm.generator],
              ['Zapfluft & Klima', 'tbm-bleed', this.tbm.bleed],
            ]
          : []),
        ['Positionslichter ein', 'nav', this.nav],
        ['Landescheinwerfer ein', 'landing', this.landing],
        ['Klappen auf Stufe 1', 'flaps', f.flaps === 1],
        ['Parkbremse lösen', 'parking', !this.parking],
      ],
    }
  }
}
