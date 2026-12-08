import type { AircraftId, AircraftInfo } from '../types';
import type { AircraftDef } from '../defs';
import { buildC172 } from './c172';
import { buildPC21 } from './pc21';
import { buildFA18 } from './fa18';
import { buildA320 } from './a320';

/** Fresh aircraft definition (each FlightModel gets its own copy so data can be tweaked per instance). */
export function buildAircraft(id: AircraftId): AircraftDef {
  switch (id) {
    case 'pc21': return buildPC21();
    case 'fa18': return buildFA18();
    case 'c172': return buildC172(false);
    case 'c172f': return buildC172(true);
    case 'a320': return buildA320();
  }
}

const cache = new Map<AircraftId, AircraftDef>();
export function getAircraftDef(id: AircraftId): AircraftDef {
  let d = cache.get(id);
  if (!d) { d = buildAircraft(id); cache.set(id, d); }
  return d;
}

export const AIRCRAFT_IDS: AircraftId[] = ['pc21', 'fa18', 'c172', 'c172f', 'a320'];

export const AIRCRAFT_INFO: Record<AircraftId, AircraftInfo> = {
  pc21: getAircraftDef('pc21').info,
  fa18: getAircraftDef('fa18').info,
  c172: getAircraftDef('c172').info,
  c172f: getAircraftDef('c172f').info,
  a320: getAircraftDef('a320').info,
};
