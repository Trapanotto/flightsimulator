// Data handed to every display/HUD painter.
import type { AircraftInfo, AircraftState } from '../../sim/types';
import type { InstrumentModel } from './instruments';
import type { MapSource } from './map';

export interface CockpitData {
  s: AircraftState;
  info: AircraftInfo;
  inst: InstrumentModel;
  /** Sim time (s) – blinking, animations. */
  time: number;
  /** Moving-map data (airports, optional vector background); null = no map data. */
  map: MapSource | null;
  /** 0 = day … 1 = night (display palettes may darken backgrounds/limit glare). */
  night: number;
}

/** A display painter draws one full frame of a display into a w×h canvas. */
export type DisplayPainter = (ctx: import('./ctx').Ctx2D, w: number, h: number, d: CockpitData) => void;
