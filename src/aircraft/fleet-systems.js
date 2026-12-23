import { AerobaticSystem } from './fleet-aerobatic.js'
import { RotorSystem } from './fleet-rotor.js'
import { TwinTurbines } from './fleet-turbines.js'
import { GliderComputer } from './fleet-glider.js'

const models = {
  bi: AerobaticSystem,
  extra: AerobaticSystem,
  sail: GliderComputer,
  heli: RotorSystem,
  twin: TwinTurbines,
  liner: TwinTurbines,
}
export function createSystems(s, start, lever) {
  const Model = models[s.spec.id]
  return Model ? new Model(s, start, lever) : null
}

/** Instrument contract for the six fleet panels. Values stay numeric until
 * drawing, and the id of each control can be passed to AircraftSystems.operate. */
export function instruments(f) {
  const s = f?.systems
  return s?.fleet?.panel(s, f) ?? { gauges: [], controls: [], alerts: [] }
}
