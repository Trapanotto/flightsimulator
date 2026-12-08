import { Engine } from './engine/engine';
import { BasicLighting, BasicPost } from './engine/defaultStages';
import { FreeCamera } from './dev/freecam';
import { wgs84ToWorld } from './core/geo';
import { AtmosphericLighting } from './render/lighting';
import { TerrainSystem } from './world/terrain';
import { VolumetricClouds } from './render/clouds';
import { PostProcessing } from './render/post';
import { InputSystem } from './input';
import { FlightSimSystem } from './sim';
import { VectorSystem } from './world/vector';
import { CameraSystem } from './camera/cameraSystem';
import { AircraftVisualSystem, registerAircraftModel } from './aircraft';
import { registerC172Models } from './aircraft/models/c172';
import { registerFA18 } from './aircraft/models/fa18';
import { registerA320 } from './aircraft/models/a320';
import { CockpitSystem } from './aircraft/cockpit';
import { HotspotSystem } from './world/hotspots';
import { AirportsSystem } from './world/airports';
import { AudioSystem } from './audio';
import { BuildingsSystem } from './world/buildings';
import { VegetationSystem } from './world/vegetation';
import { UiSystem } from './ui';
import { DestructionSystem } from './destruction';
import { CharacterSystem } from './character';
import { LifeSystem } from './world/life';

registerC172Models(registerAircraftModel);
registerFA18();
registerA320();

async function boot() {
  const canvas = document.getElementById('gl') as HTMLCanvasElement;
  const ui = document.getElementById('ui') as HTMLElement;
  const engine = new Engine(canvas, ui);
  (window as unknown as { engine: Engine }).engine = engine;

  engine.renderer.lighting = new URLSearchParams(location.search).has('basic') ? new BasicLighting() : new AtmosphericLighting();
  const q = new URLSearchParams(location.search);
  if (!q.has('noclouds')) engine.renderer.clouds = new VolumetricClouds();
  engine.renderer.post = q.has('basicpost') ? new BasicPost() : new PostProcessing();

  // Start above Interlaken looking towards Eiger/Mönch/Jungfrau.
  const start = wgs84ToWorld(7.86, 46.70, 3200);
  engine.camera.position.set(start);
  engine.add(new TerrainSystem());
  engine.add(new VectorSystem());
  engine.add(new AirportsSystem());
  engine.add(new BuildingsSystem());
  engine.add(new VegetationSystem());
  engine.add(new InputSystem());
  engine.add(new FlightSimSystem());
  engine.add(new HotspotSystem());
  engine.add(new CharacterSystem());
  const freecam = engine.add(new FreeCamera());
  engine.add(new CameraSystem(freecam));
  engine.add(new AircraftVisualSystem());
  engine.add(new CockpitSystem());
  engine.add(new LifeSystem());
  engine.add(new DestructionSystem());
  engine.add(new AudioSystem());
  engine.add(new UiSystem());

  await engine.init();
  engine.start();
}

boot().catch((e) => {
  console.error(e);
  const d = document.createElement('pre');
  d.style.cssText = 'position:fixed;inset:0;margin:0;padding:24px;color:#f88;background:#000c;white-space:pre-wrap;font:13px monospace;z-index:99';
  d.textContent = String(e?.stack ?? e);
  document.body.appendChild(d);
});
