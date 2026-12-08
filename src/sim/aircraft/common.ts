import type { AircraftDef } from '../defs';

export const DEG = Math.PI / 180;
export const KT = 0.514444;
export const FT = 0.3048;
export const LB = 0.45359237;

/**
 * Fill derived data: the fuselage/misc axial drag area is the residual between the published
 * total CD0 (clean, gear up for retractables, gear included for fixed gear) and the summed
 * profile drag of all lifting strips at zero lift.
 */
export function finalize(def: AircraftDef): AircraftDef {
  let strips = 0;
  for (const s of def.surfaces) strips += s.area * (s.airfoil.cd0 + s.airfoil.kcd * s.airfoil.clDmin * s.airfoil.clDmin);
  const fixed = def.gearTime === 0 ? def.gearCdA : 0;
  const target = def.cd0Target * def.sRef;
  def.bodyCdA = Math.max(0.15 * target, target - strips - fixed);
  return def;
}
