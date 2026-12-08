# fsim – architecture & contracts

Browser flight simulator over Switzerland. Own WebGL2 engine (no render libraries),
TypeScript + Vite. Geodata streamed from swisstopo (see `docs/swisstopo-api.md`,
airports in `docs/airports.json`).

## Coordinates (src/core/geo.ts)
- World = flat Swiss LV95 map, metres, double precision on the CPU.
  `x = E - 2 600 000` (east), `y = height AMSL` (up), `z = -(N - 1 200 000)` (south; north = -Z).
- `wgs84ToWorld(lonDeg, latDeg, h)`, `ecefToWorld(X,Y,Z)`, `worldToWgs84`, mercator tile helpers.
  swisstopo heights are already orthometric → passed through as `y`.
- Aircraft/body + model space: `+X` right wing, `+Y` up, `-Z` nose. `qfromHPR(heading, pitch, roll)` in `core/math.ts`.
- Rendering is **camera-relative** ("rel" space = world − camera position). Never put world
  coordinates into float32 attributes/uniforms; subtract in doubles on the CPU
  (`camera.toRel`, `camera.modelMatrix`) or store tile-local vertices + a per-tile origin.
- Earth curvature is visual only: every vertex shader calls `applyCurvature(rel)` (chunk `<frame>`) before
  `u_viewProj`. Physics/queries are flat.

## Frame pipeline (src/engine/renderer.ts)
1. `system.update(frame)` for all systems (in registration order), then camera matrices.
2. `lighting.prepare()` → Frame UBO upload → shadow cascades: `system.renderShadow(frame, cascade)`.
3. G-buffer pass: `system.renderGBuffer(frame)` – 3 MRT + log depth, **deferred shading**.
4. `lighting.render()` – sun/moon, ambient, shadows, water, emissive, sky, aerial perspective → HDR (RGBA16F).
5. `clouds.render()` – volumetric clouds composited on HDR.
6. `system.renderTransparent(frame)` – premultiplied-alpha forward pass on HDR, depth-tested, no depth write.
7. `post.render()` – exposure, bloom, tonemap, AA → canvas.

Interfaces: `src/engine/types.ts` (`System`, `FrameState`, `Environment`, `LightingStage`, `CloudStage`,
`PostStage`, `TerrainQuery`, `GBuffer`, `HdrTarget`, `ShadowCascade`). Read that file – it is the contract.

## Shaders (src/core/gl.ts, src/engine/shaderlib.ts)
- GLSL ES 3.00. `Program` prepends `#version 300 es` + precision; do NOT write them yourself.
- `#include <frame>`: Frame UBO (`u_viewProj`, `u_sunDir`, `u_time`, … see shaderlib.ts), `applyCurvature`,
  log-depth helpers, `relPosFromDepth`, `viewRay`. `#include <gbuffer>`: `writeGBuffer(albedo, normal, roughness, metallic, ao, emissive, matId)`
  and `MAT_*` ids. `#include <noise>`: hashes, value noise, fbm.
- **Logarithmic depth is mandatory** for everything drawn in the G-buffer/transparent pass:
  ```glsl
  // VS
  #include <frame>
  out float v_logz;
  ... vec3 rel = applyCurvature((u_model * vec4(a_pos,1.)).xyz);
      gl_Position = u_viewProj * vec4(rel, 1.0);
      v_logz = logDepthVarying(gl_Position);
  // FS
  in float v_logz;
  ... gl_FragDepth = logDepth(v_logz);
  ```
  near = 0.1 m, far = 1200 km in one depth range; cockpit and mountains share the buffer.
- Shadow pass: caster VS uses `cascade.viewProj * vec4(rel,1)` (NO curvature, NO log depth), FS empty.
- Albedo is linear RGB (writeGBuffer encodes). Emissive radiance = albedo · emissive · 64.
- Radiometric scale: noon sun `u_sunColor ≈ 10`, a white diffuse surface in full sun ≈ 3.2 radiance.
  Guideline for the transparent pass: city lights at night 5–50, strobes/landing lights 200–2000, night ambient ~0.01.
  Transparent shaders light themselves with `u_sunColor`, `u_ambientSky` and should fade with distance fog
  `exp(-dist * 3.0 / u_weather.y)` towards `u_ambientSky.rgb/PI`.
- Attribute locations: 0 position, 1 normal, 2 uv, 3 colour, 4+ custom.
- GLSL pitfalls to avoid: no implicit int→float conversions, `texture()` not `texture2D`, every `out` written,
  no `gl_FragColor`, sampler uniforms need distinct texture units, loops need constant bounds, MRT shaders must write all 3 outputs.

## Directory ownership
```
src/core/        math, gl, geo                         (shared, owner: lead – do not edit)
src/engine/      engine, renderer, camera, types       (shared, owner: lead – do not edit)
src/sim/types.ts aircraft state/control contracts      (shared, owner: lead – do not edit)
src/world/terrain/      terrain streaming + imagery
src/world/vector/       vector-tile (MVT) service
src/world/buildings/    3D Tiles buildings
src/world/vegetation/   forests / trees
src/world/airports/     runway lights, spawn points
src/world/life/         traffic, cars, trains, boats, birds
src/render/lighting/    deferred lighting, shadows, atmosphere, sky, water
src/render/clouds/      volumetric clouds
src/render/post/        bloom, tonemap, AA
src/sim/                flight dynamics, aircraft definitions
src/input/              keyboard / mouse / gamepad
src/aircraft/           procedural aircraft models, cockpits, effects
src/ui/                 HUD, menus, map
src/audio/              WebAudio
src/main.ts             wiring (owner: lead)
```
If you need a change in a shared file, do not edit it: describe the needed change in your final report.

## Rules for subsystem authors
- No runtime dependencies beyond what is in package.json unless your brief allows one.
- Verify with `npx tsc --noEmit -p .` (ignore errors in files you do not own; others work in parallel) and
  `npx vitest run <your test files>` for pure logic. Do NOT start dev servers or drive a browser –
  the lead does integration testing. Be meticulous with GLSL since you cannot compile it.
- Export a class/factory from `src/<area>/index.ts`; the lead wires it in `main.ts`.
- Performance budget: 60 fps at 1440p on a mid-range desktop GPU. No per-frame allocations in hot paths.
- Network: only swisstopo endpoints from `docs/swisstopo-api.md`; treat HTTP 403/404 as "no tile" and cache that;
  back off on 429; cap concurrent requests; cancel requests for tiles no longer needed.
