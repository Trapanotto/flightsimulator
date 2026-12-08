// Aircraft visuals: modelling library, models, renderer and the 'aircraft-visual' system.
export * from './lib';
export { PC21_GEOMETRY, buildPC21, pc21RestState } from './models/pc21';
export { AircraftVisualSystem, AIRCRAFT_VISUAL_SERVICE, registerAircraftModel, getAircraftModel, hasAircraftModel } from './render/system';
export { AircraftInstance, AircraftRenderer, GpuModel, poseMatrix, type PartInfo, type StateProvider } from './render/aircraftRenderer';
export { ParticleSystem, Emitter, RibbonTrail, PARTICLE_STYLES, RIBBON_STYLES, type ParticleStyle, type EmitterSpec, type EmitOptions, type RibbonStyle } from './render/particles';
export { renderDecalAtlas } from './render/decalAtlas';
