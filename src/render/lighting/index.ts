// Deferred lighting / atmosphere / shadows / water stage.
//
//   import { AtmosphericLighting } from './render/lighting';
//   engine.renderer.lighting = new AtmosphericLighting({ /* options */ });
//
// Exported GLSL chunks (registered on import of this module):
//   <atmosphere>  atmoTransmittance, atmoTransmittanceToLight, atmoSunIrradiance, atmoMoonIrradiance,
//                 atmoSkyRadiance(Lod), atmoAerialPerspective, atmoApplyAerial
//   <shadows>     sampleShadow(relCurved, n, noise), sampleShadowFast(relCurved, n), shadowUncurve
//   <cloudshadow> cloudCoverageAt(xz), cloudShadowDir(worldPos, L), cloudShadow(worldPos) – cheap,
//                 same weather field / wind drift as the volumetric clouds (<cloudcoverage>), Frame UBO only.
//                 (The deferred pass itself uses the exact volumetric <cloudshadow_vol>, internal.)
// Forward shaders using <atmosphere>/<shadows> call bindLightingUniforms(program, firstUnit)
// after program.use(); it returns the next free texture unit.
//
// Local lights (aircraft landing / taxi / nav / strobe / beacon), shaded in the deferred pass:
//   const land = createLocalLight('spot', { color: [1, 0.95, 0.85], intensity: 100_000, innerAngle: 0.1, outerAngle: 0.2, range: 500 });
//   const off = registerLocalLight(land);   // once; call off() on dispose
//   every frame: land.position = <world m>; land.direction = <unit world>; land.enabled = switchOn;
// Night skyglow of towns: getActiveLighting()?.skyglow / .cloudBaseGlow (for the cloud stage).
import './chunks';
export { AtmosphericLighting, bindLightingUniforms, getActiveLighting, type AtmosphericLightingOptions } from './lighting';
export { ATMOSPHERE_CHUNK, SHADOWS_CHUNK, CLOUDSHADOW_CHUNK } from './chunks';
export { computeSunColor, mediumFromVisibility, skyIrradianceUnit, SUN_E0, MOON_E0 } from './atmosphereModel';
export {
  CANDELA_TO_INTENSITY, createLocalLight, MAX_LOCAL_LIGHTS, registerLocalLight, type LocalLight,
} from './localLights';
export { computeSkyglow, skyglowRadiance, type SkyglowResult } from './skyglow';
