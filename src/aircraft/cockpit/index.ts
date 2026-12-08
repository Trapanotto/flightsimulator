// Cockpit interiors: rendering + working instruments for the player's aircraft.
// Wiring (src/main.ts, after the AircraftVisualSystem): engine.add(new CockpitSystem());
export { CockpitSystem, registerCockpit, hasCockpit, buildCockpit } from './system';
export type { CockpitDef, CockpitBone, CockpitAnimCtx, DisplayDef, HudDef } from './model';
export { MODE } from './model';
export { CockpitBuilder, Panel, frame, panelFrame, displayUnit, roundGauge, mat } from './geom';
export { InstrumentModel } from './instruments';
