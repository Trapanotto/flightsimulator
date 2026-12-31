# Trapanotto Flight Simulator · Entwicklungsplan

Trapanotto Flight Simulator **1.0.0** (Dezember 2026) baut die Laufzeit-Architektur um einen strikt typgeprüften **`src/core/`-Kernel** (`hardware.js`, `quality.js`, `module-loader.js`, `camera-rig.js`, `input-router.js` → **94 strikte TS-Module**) neu auf — bei **100 % Erhalt** aller bewährten Domänenmodule (120-Hz-POH-Flugphysik, 9 Flugzeuge & 3 Detail-Cockpits, swisstopo-Worker-Streaming, AudioWorklet, ATC, Karriere, Parcours, Flugplanung) und **454/454** Unit-Tests (`449` PASS, `5` LIVE-skip).

Schwerpunkte des Neuaufbaus: **extrem kurze Erstaufruf-Ladezeit** (`boot-core`-Chunking: **`11` initiale mobile Requests statt `28`**, **`147.9 KB gz` statt `174.6 KB gz`**, `TTI 597 ms`), **maximale Leistung auf schwachen Geräten & Mobilgeräten** (`#define TIER_LOW`, Half-Rate-Wolken-Reuse, 0 Schatten-Sampler, non-mipmapped `shoreTexture`, 112-Node-VRAM-Cap) sowie **maximale Grafikpracht auf hochperformanten Geräten** (neue 4. Qualitätsstufe **`Referenz` / Tier 3 / `#define TIER_MAX`** mit 5120px/8.3MP, 82-Schritt-Multi-Scattering-Wolken, `768²`-`CloudShadow`, 12-Tap-Vogel-Spiral-PCF-`3072²`-Schatten, `68 %`-HDR-`LakeMirror`, `256²`-IBL-Cubemap, 32-Schritt-God-Rays, 96-km-Horizont, CAS + anamorphem Sonnenbloom).

[Bedienung](README.md) · [Standanalyse](docs/Standanalyse.md) · [Flugzeugdaten](docs/Flotte.md) · [Vergleich mit Microsoft Flight Simulator 2024](docs/Vergleich.md)

## Stand der Version 1.0.0 (Dezember 2026)

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Neuer `src/core/`-Kernel (`94` strikte TS-Module) | `hardware.js` (GPU-/RAM-/Netzwerk-Erkennung inkl. `highEndGraphics` & `saveData`/`2g`-Guard), `quality.js` (zentrale 4-Stufen-Matrix `Leistung` / `Hoch` / `Ultra` / `Referenz`), `module-loader.js` (`lazyImport`, `lazyGlInstance`, `scheduleIdleTask`), `camera-rig.js` (Zero-GC-Kameras & Boden-Clamp), `input-router.js` (Pinch-Zoom & edge-triggered Gamepad). `src/main.js` orchestriert schlank über diese Module unter Erhalt aller 42 Playwright-`transform()`-Anker. |
| Erstaufruf & Cold-Boot (`vite.config.js`, `startup.css`, `materials.js`, `world.js`) | Rolldown `codeSplitting` bündelt den Hangar-Startpfad in **ein `boot-core`-Chunk** (**`MOBILE_V1`: `11` Reqs, `248.9 KB raw / 147.9 KB gz`, `TTI 597 ms`, JS `51.0 KB gz` / `3` Dateien, CSS `7.4 KB gz`, `9/9` Flottenkarten lazy beim Scrollen** — vs. v0.63: `28` Reqs / `174.6 KB gz` → **−60.7 % Requests / −15.3 % gz**). Render-blockierendes `Barlow Condensed`-`@import` aus `startup.css` entfernt (Desktop lädt Zierschrift parallel bei `!saveData`). `surfaceMaps()` vereint 8 Material-Programme in **1 parametrisiertes `layer`-Programm** (−7 WebGL2-Programmlinks beim Start). Lazy Terrain-Worker (`_ensureWorkers()`), `prepare()`-Yield-Throttling und paralleler Desktop-Preload (`Promise.all` inkl. `sky-hq.js`). |
| Schwache Geräte & Mobilgeräte (`Leistung` / `TIER_LOW`) | Compile-time `#define TIER_LOW` in `landlight.js`, `weather.js` und `sky-core.js` entfernt 3 `sampler2DShadow`-Uniforms, `dFdx/dFdy`-Felsrelief, `standNear`-Mip-Lookups, Multi-Oktaven-Schneeverwehung (ersetzt durch schnellen 1-Tap-Schnee), `cirrus`-4-Tap-Noise und Blitz-Ray-Noise. **Half-Rate-Wolken-Reuse** bei ruhigem Flug (`lowPower && quality === 0`, `0.28`-Skala, `14` Steps). `shoreTexture` ohne `generateMipmap` auf `lowPower`, `maxNodes = 112` (`idleFrames = 90`), 32-Frame-Mobil-`Pacer`, `dt`-Cap `1/24 s`, `saveData`-Prefetch-Sperre. Planarer **Runway-Bounding-Box-Early-Exit** (`runway.js`) und **Tag-`cityLights`-Guard** (`sky-core.js`) beschleunigen alle Stufen. |
| Maximale Grafikpracht (`Referenz` / Tier 3 / `TIER_MAX`) | Neue 4. Stufe **`Referenz`** (`quality: 3`, persistiert in `settings-store.js`, wählbar in `flight-dialogs.js`): **`5120 px / 8.3 MP`**, **`0.72`-Wolken** (`82` Steps, `detail2`-Curl-Rim, 4. Sonnen-Extinktionsprobe, verstärkter Schneebounce & Mie-Silver-Lining), **`768²`-6-Step-`CloudShadow`**, **`2048²`/`3072²`-Schatten** (`92/1240/17600 m`) mit **12-Tap-Vogel-Spiral-PCF**, **`68 %`-HDR-`LakeMirror`** (`50` Steps, `9`-Tap-Mikrofacetten, `2400 m` gespiegelte 3D-Gebäude), **`256²`-HDR-IBL-Cubemap** (`16`-Frame-Refresh), **Half-Res-32-Step-God-Rays**, **`96 km`-Horizont**, **`4.95 km`-3D-Städte/Wälder** (`[480, 145]`), **`11.2 km`-MVT-Silhouetten** (`4096²` auf `MAX_TEXTURE_SIZE` begrenzt), **`148 m`-`GroundCover`**, **60-Hz-HUD** & **36–50-Hz-Cockpit**, **Contrast-Adaptive Sharpening (CAS)** und dezenter **anamorpher Sonnenbloom** in `CameraResponse`. |
| Verifikation & Benchmarks (Apple M4, `v1.0.0`) | `format:check` / `lint` / `typecheck` (**`94` strikte TS-Module**): PASS. `npm test`: **`449/449` PASS** (`5` LIVE-skip, inkl. neuem `tests/core-architecture.test.js`). Base-Path-Build `--base=/flightsimulator/` + `CI=1 ci-smoke`: **PASS** (`glError: 0`). Standard-Build `ci-smoke`: **PASS** (`bytes: 88580, glError: 0`). `camera-render.js` **HDR & LDR** (11 Szenen inkl. `referenz` quality=3): **alle `err: 0`**, `mirror: 2200`, `keep: 0.9`. `startup-test`: **PASS** (Menü `934–2660 ms`, erste Linkskurve `rotation: 0.35°`). `touch-test`: **PASS** (Quer- & Hochformat). `menu-performance --profile`: *CJ4 exterior Hoch* `58 FPS` (`P95 21.5 ms, P99 26.0 ms, over33: 2`), *Leistung* `57 FPS` (`1280×720, P95 20.6 ms`), *Jungfrau clear Ultra* **`60 FPS`** (`P95 18.0 ms, P99 18.7 ms, over33: 0`), `hudResizes: 0`, `error: 0`. `streaming-bench`: `glError: 0`, *Hoch* `48 FPS` (`median 18.9 ms, P95 30.5 ms, P99 46.9 ms, over33: 9`), *Ultra* `46 FPS` (`median 18.0 ms, P95 38.7 ms, P99 52.7 ms`). Service Worker auf `trapanotto-v1.0.0`. |

## Rückblick auf Version 0.65 (Dezember 2026)

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Mini-Core-Preview & non-blocking `seen.bin` (`src/world/world.js`, `decode.worker.js`) | Im `preview`-Modus kleinerer Start-Horizont (`14 km` lowPower, `15/22/26 km` Desktop), `maxZ 10/11`, `5×5`-Wurzeln (`cx ± 2`, `cy ± 2`). `decode.worker.js` überspringt `seen.bin`/Ufermasken für grobe Erst-Kacheln (`preview && z <= 10`), alle Flug-/Detailkacheln (`z >= 11`) behalten vollständige Seen-Ufer. |
| Minimal-Core-Start & Idle-Prefetch (`src/main.js`) | `loadFlightScene()` lädt nur noch den Kern (`flight`, `sky-core`, `weather`, `aircraft`, `obstacles`, `storm`, `flight.css`; `lights` nur bei Bodenstart, `cockpit` nur bei Cockpit-/Kaltstart). `fastLaunch`-Warteschranken auf `400 ms` (`areaWait`) / `800 ms` (`lodWait`) verkürzt. Im Sparmodus stiller Kern-Prefetch nach `1.6 s` Idle im Menü (`requestIdleCallback`). |
| Entlasteter Desktop-Boot & gestaffelte Nachlade-Module (`src/main.js`) | 8 nicht-kritische Module (`airspace`, `interior`, `impact`, `taxiGuide`, `vehicles`, `plume`, `groundEffects`, `gates`) aus dem blockierenden Start vor `graphicsReady` entfernt (alle laden bei Bedarf). Nach Flugstart im Sparmodus: `lights` sofort asynchron, `cockpit` on-demand (`C`), `city.js`/Draco um `2.2 s` verzögert (Timer wird bei `home()` sauber abgebrochen). Service Worker auf `trapanotto-v0.65.0`. |

## Rückblick auf Version 0.64 (Dezember 2026)

Trapanotto Flight Simulator **0.64** (Dezember 2026) macht **`LakeMirror`** (`mirrorView()`/`render()`), **`Flight.step()`** und die Canvas-2D-Primitive in **`Instruments.draw()`** (`hud.js`) **Zero-GC** und erweitert **`tsconfig.strict.json`** von **85 auf 89 strikte Module** (+4).

### Übersicht Version 0.64

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Zero-GC `LakeMirror` (`src/engine/mirror.js`) | Optionales `out`-Ziel in `mirrorView()` (Standalone-Aufrufer/Tests behalten Plain-Arrays); vorallozierte `_mirrorView`, `_prev` und `_mirrorCam` (`Float32Array`s), skalare Distanz-/Dot-Prüfungen statt `sub`/`dot`-Allokationen. |
| Zero-GC `Flight.step()` (`src/flight/flight.js`) | Modulkonstante `weatherGust`, wiederverwendete `_sysInput` und `_carry` (In-Place-Dämpfung statt `.map()`), direkter Wetter-Check ohne `[3, 5].includes(...)`. |
| Zero-Alloc HUD-Helfer (`src/ui/hud.js`) | Ausgelagerte Canvas-2D-Primitive (`drawTxt`, `drawValue`, `drawLine`, `drawCircle`, `drawBox`, `drawArc`), `cardinals`/`rainLegend`-Konstanten und einmalig gebundenes `_minimapPrimitives` (null pro-Frame-Closure-Allokationen). |
| **89 strikte TS-Module** (`tsconfig.strict.json`) | +4 Module (`cloud-history`, `flight`, `rigid-flight`, `ground-cover` → **`85 → 89` Module**). Service Worker auf `trapanotto-v0.64.0`. |

## Rückblick auf Version 0.63 (Dezember 2026)

Trapanotto Flight Simulator **0.63** (Dezember 2026) liefert responsive mobile Fleet-Thumbnails (**`240×114` `-m.webp`**, mobiler Initial-Transfer **`274.3 KB raw / 174.6 KB gz`**, **−17.3 KB gz** gegenüber v0.62), macht die gesamte Pro-Frame-Atmosphäre/Wetter-Pipeline (**`weather.js`**, **`valley-floor.js`**, **`snow-cover.js`**, **`weather-front.js`**, **`sky-core.js`**) **Zero-GC** und eliminiert per-Tick-Allokationen in **`World.select()`** & **`World.elevation()`**.

### Übersicht Version 0.63

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Mobile Fleet-Thumbnails (`public/fleet/*-m.webp`, `src/ui/flight-menu.js`) | 9 responsive `240×114`-WebP-Thumbnails (`5.8–8.1 KB` statt `11–19 KB`, ~−50–58 %) exklusiv für `max-width: 760px` (Desktop bleibt auf `480×227`). **`MOBILE_DIST_V63`**: **`28` initiale Menü-Requests, `274.3 KB raw / 174.6 KB gz`** (−17.3 KB gz vs v0.62; `/seen.bin` `338.8 KB` wird erst verzögert im Terrain-Worker geladen; alle 9 Karten laden beim Scrollen mit `240 px`). |
| Zero-GC Atmosphere/Weather (`weather.js`, `valley-floor.js`, `snow-cover.js`, `weather-front.js`, `sky-core.js`) | Optionale `out`-Ziele in `valleyWeather()`, `lighting()`, `valleyGradient()`, `snowClimate()`, `frontMotion()`; vorallozierte `Float32Array`s (`_lightOut`, `_basin`, `_viewMat`, `_zeroFront`, `_motion`, `_sunP`) und skalare Normalisierungen/Koordinaten ohne Array-Spreads. `SnowCover` nutzt wiederverwendbare 4-Element-Arrays (kompatibel mit Float64-Tests). |
| Zero-Alloc `World.select()` & `elevation()` (`src/world/world.js`) | Schweizer Bounds-Prüfung vor `nodes.get()`/`grid.tile()`, direkte `lon/lat`-Rechnung ohne `grid.geo()`, wiederverwendetes `_rect` & `t.children` (`length = 0`), indizierte `for`-Schleifen statt `.some`/`.every`/`.forEach`. Service Worker auf `trapanotto-v0.63.0`. |

## Rückblick auf Version 0.62 (Dezember 2026)

Trapanotto Flight Simulator **0.62** (Dezember 2026) macht **`Aircraft`** (`projectShadow()`, `mirrorOnRunway()`, `draw()` inkl. Propeller-/Rotorblatt-Matrizen), **`contactLight()`**, **`renderScale()`** und den **`main.js`-`render()`-Loop** **Zero-GC** (inkl. `_prevPose`/`_prevPos`-Kopie in `CameraResponse` gegen TAA/Motion-Aliasing) und erweitert **`tsconfig.strict.json`** von **74 auf 85 strikte Module** (+11).

### Übersicht Version 0.62

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Zero-GC `Aircraft` (`src/aircraft/aircraft.js`) | `fillModelMatrix()`, `heliDiscMat`, skalare Licht-Basis in `projectShadow()`, wiederverwendete `_lightX/Y/Z`, `_shadowResult`, `_zero3`, `_ref3`, `_rotMat`, `_localMat` (null Matrix-Allokationen pro Propeller-/Rotorblatt). |
| Zero-GC `contactLight`, `pacing`, `main.js` & `CameraResponse`-Fix | `ground-light.js`: `_contactFrame`/`_axles`/`_contactResult`. `pacing.js`: skalares `renderScale()`. `main.js`: `scaleArgs`, `headingVec`, `ownState` (`ownPose`/`ownPos`). `camera-response.js`: kopiert `own.pose`/`own.pos` in `_prevPose`/`_prevPos`. |
| **85 strikte TS-Module** (`tsconfig.strict.json`) | +11 Module (`c172-layout`, `cj4-layout`, `fleet-aerobatic`, `fleet-glider`, `fleet-panel`, `fleet-rotor`, `fleet-turbines`, `apron`, `bridges`, `limmat`, `promenade` → **`74 → 85` Module**). Service Worker auf `trapanotto-v0.62.0`. |

## Rückblick auf Version 0.61 (Dezember 2026)

Trapanotto Flight Simulator **0.61** (Dezember 2026) skaliert das **`CitationDisplay`** adaptiv auf *Leistung*/Touch (`1480×446`, **−75 % RAM & Textur-Upload**, Desktop bleibt `2960×892`), cached Horizont-Gradienten in **`cj4-display.js`** & **`display.js`**, verzichtet in **`Cockpit.refresh()`** auf *Leistung* auf `generateMipmap`, baut **`SunMaps.update()`** in `landlight.js` **Zero-GC** um (inkl. **`microSun`-VRAM-Release** `4–9 MB` im Reiseflug) und strafft die innere **`groundSeeds()`**-Schleife.

### Übersicht Version 0.61

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Adaptives CJ4-Display & Gradient-Cache (`src/aircraft/cj4-display.js`, `display.js`) | `CitationDisplay.resize(scale)`: `1×` (`1480×446`, **−75 % RAM/Upload/Draw**) auf *Leistung*/Touch, `2×` (`2960×892`) auf Desktop (*Hoch*/*Ultra*, kompatibel mit `cj4-cockpit.js`). Statische Horizont-Gradienten (`sky`/`earth`, `air`/`earth`) pro Context gecacht. |
| Cockpit Zero-Mipmap auf *Leistung* (`src/aircraft/cockpit.js`) | `texMipmapped`-Toggle schaltet auf `q === 0` auf `gl.LINEAR` um und überspringt `generateMipmap` (`10–12×/s` gespart). |
| Zero-GC `SunMaps` & `microSun`-VRAM-Release (`src/engine/landlight.js`) | Skalare `sunBasis`/`focus`/`snap`-Mathematik (ohne `add`/`mul`/`cross`/`norm`/`dot`/`sub`-Allokationen), wiederverwendete `_result`/`_args`/`center`-`Float32Array`s. Hysterese (`agl > 260 m`) schrumpft `microSun` auf `1×1` (**4–9 MB VRAM** im Reiseflug). `ground-cover.js`: straffere `groundSeeds()`-Schleife. Service Worker auf `trapanotto-v0.61.0`. |

## Rückblick auf Version 0.60 (Dezember 2026)

Trapanotto Flight Simulator **0.60** (Dezember 2026) ersetzt das synchrone Vollbild-Rendern in **`CloudShadow`** (`src/engine/cloud-shadow.js`) durch ein **4-Strip-Ping-Pong-Time-Slicing** (mit atomarem Textur-Swap & sofortigem Vollbild auf Kaltstart/Wetterwechsel/Teleport), senkt die *Hoch*-Wolken-Raymarch-Skala (`0.50 → 0.44`) und halbiert bis eliminiert damit Ruckler in bewölkten Szenen (**`CJ4 Jungfrau clouds 1`: `45 → 60 FPS`, `P99 47.8 → 22.9 ms`, `over33: 36 → 1`**, **`streaming-bench Hoch`: `P99 58.6 → 37.8 ms`, `over33_4: 38 → 8`**).

### Übersicht Version 0.60

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| 4-Strip Ping-Pong `CloudShadow` (`src/engine/cloud-shadow.js`, `tests/cloud-shadow.test.js`) | Doppelgepufferte Schatten-Textur (`maps[0..1]`), *Hoch*: `256×256` / `3` Steps (statt `320×320` / `4`), *Ultra*: `5` Steps (statt `6`). Kaltstart/Wetterwechsel/Teleport rendert sofort vollständig; laufende Updates laufen über 4 Scissor-Streifen mit atomarem `front`-Swap. |
| *Hoch*-Wolken-Skala (`src/engine/sky-core.js`) | `[0.36, 0.44, 0.56][settings.quality]` (**−22.6 %** Wolken-Raymarch-Pixel auf *Hoch*; *Leistung* & *Ultra* unverändert). |
| Gemessene GPU-Benchmarks (M4 Metal, vor → nach v0.60) | **`CJ4 Jungfrau clouds 1` (*Hoch*)**: `45 → 60 FPS`, P99 `47.8 → 22.9 ms`, `longest 158.3 → 36.4 ms`, `over33: 36 → 1`. **`CJ4 exterior 1` (*Hoch*)**: P99 `48.2 → 30.3 ms`, `over33: 42 → 2` (bei `1708×960`). **`CJ4 Jungfrau clouds 2` (*Ultra*)**: `40 → 43 FPS`, P95 `52.7 → 37.9 ms`, P99 `67.5 → 53.9 ms`, `over33: 57 → 34`. **`CJ4 exterior 0` (*Leistung*)**: `60 FPS`, P99 `20.1 → 18.6 ms`, `over33: 0`. **`streaming-bench Hoch`**: P99 `58.6 → 37.8 ms`, `over33_4: 38 → 8`. **`streaming-bench Ultra`**: `44 → 50 FPS`, P99 `81.0 → 61.3 ms`, `over33_4: 40 → 22`. Service Worker auf `trapanotto-v0.60.0`. |

## Rückblick auf Version 0.59 (Dezember 2026)

Trapanotto Flight Simulator **0.59** (Dezember 2026) senkt die Runway-3D-Textur-Fetches auf *Leistung*/Smartphones um **−78 %** (`9 → 2` in **`src/world/runway.js`**, inkl. Subpixel-Guards für alle Stufen), versieht **`src/world/forest.js`** mit **`lowPower`-Gates** und verlagert **`slider()`, `weather()`, `weatherDetails()`, `swissWeather()` und `weatherOptions()`** (~240 Zeilen) aus `src/ui/ui.js` in das lazy geladene **`src/ui/flight-dialogs.js`**.

### Übersicht Version 0.59

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Runway-Shader `lowPower` & Subpixel-Guards (`src/world/runway.js`) | `grain`, `fines` und `mottling` werden nur noch unter `lowPower < .5` und sichtbarem Footprint (`span`) gesampelt; Bitumen-Risse/Flicken (`medium`) ebenfalls unter `lowPower < .5`. **−78 %** Runway-3D-Fetches auf Mobilgeräten bei unverändert scharfen Markierungen, Pfützen & Lichtern. |
| Forest-Shader `lowPower`-Gates (`src/world/forest.js`) | `uniform float lowPower` überspringt feine Rindenrillen (`dist < 86`), sekundäres Ast-/Laub-3D-Noise (`bough`, `limb`, `clump`) und halbiert Closed-Shell-Blatt-Samples auf *Leistung*/Smartphones (*Hoch*/*Ultra* unverändert). |
| Wetter-Dialoge lazy (`src/ui/ui.js`, `src/ui/flight-dialogs.js`) | ~240 Zeilen (`slider`, `weather`, `weatherDetails`, `swissWeather`, `weatherOptions`) in lazy `flight-dialogs.js` verschoben; `loadFlightCss` entfernt (bereits statisch in `flight-dialogs.js`). `MOBILE_DIST_V59`: **`28` Reqs, `290.3 KB raw`, `191.9 KB gz`** (`main-*.js`: `59.98 KB raw / 22.93 KB gz`). Service Worker auf `trapanotto-v0.59.0`. |

## Rückblick auf Version 0.58 (Dezember 2026)

Trapanotto Flight Simulator **0.58** (Dezember 2026) lagert **503 Zeilen** reine Flug- und Dialog-CSS in **`src/ui/flight.css`** aus (lazy geladen mit `flight-dialogs.js`, `loadFlightScene()` und `weather()`/`swissWeather()`), versieht den Stadt-Fragment-Shader (**`src/world/facades.js`**) mit **`lowPower`-Gates** (Dächer, Parallax-Innenräume, Putz-/Normal-Relief) und macht **`src/world/footprints.js`** im District-Worker deutlich allokationsärmer.

### Übersicht Version 0.58

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Render-blocking CSS-Split (`src/ui/flight.css`, `style.css`) | `503` Zeilen (`#flightbar`, `.weather-list`, `.switch`, `.range`, `.stats`, `#course`, `.logbook`, `#checklist`, `#controlHint`, `.times`, `.live-*`, `.swiss-weather-*`, `.settings-group`, `.radio-*`) in lazy `flight.css` ausgelagert. Hangar & Basis-Dialoge bleiben FOUC-frei in `style.css`. |
| Mobile City-Shader `lowPower`-Gates (`src/world/facades.js`) | `uniform float lowPower` gattert teures 3D-Noise auf Dächern, Fenster-Parallax-Raycasting (`d < 265`) sowie feines Putz- und Normal-Relief unter `lowPower < .5` (*Hoch*/*Ultra* unverändert). |
| Zero-Alloc District-Worker (`src/world/footprints.js`) | `shells()`: skalare Dachfirst-Indizes & Schleife statt `[0,1,2,3].map()` und `[...holes]`. `treePoints()`: `rows` (91 Scanline-Arrays) einmalig pro Kachel angelegt & per `.length = 0` zurückgesetzt; skalarer `tmp`-Swap statt Destructuring. Service Worker auf `trapanotto-v0.58.0`. |

## Rückblick auf Version 0.57 (Dezember 2026)

Trapanotto Flight Simulator **0.57** (Dezember 2026) gattert im Terrain-Fragment-Shader (**`sky-core.js`**) sowohl `pasture()` als auch die volumetrischen Abendnebel-Bänder unter `lowPower < .5` (spart bis zu `10+` 3D-Textur-Fetches pro Pixel auf Smartphones/*Leistung*), senkt den **`MiniMap`**-Offscreen-Canvas-RAM auf *Leistung*/Touch um **−75 %** (samt Zero-GC pro HUD-Frame), entfernt in **`architecture.js`** sämtliche `...b.info`-Vertex-Spreads sowie Dreiecks-Allokationen und erweitert **`tsconfig.strict.json`** auf **74 strikte Module**.

### Übersicht Version 0.57

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Mobile Terrain `lowPower`-Gates (`src/engine/sky-core.js`) | `pasture()` und das 5-Schritt-Abendnebel-Raymarching (`alpenglow`-Bänder) laufen nur noch bei `lowPower < .5` (*Hoch*/*Ultra* pixelidentisch). |
| `MiniMap` −75 % RAM & Zero-GC (`src/ui/minimap.js`) | `OffscreenCanvas` mit `res = 1` (`344×344`) auf *Leistung*/Touch statt `res = 2` (`688×688`, **−75 % RAM & Vektor-Rasterisierung**). Modulweite Konstanten (`airportEntries`, `topPlaces`, `rangeRings`, `dash54`, `dashNone`, `defaultAxis`) und direkte `drawTargets`-Aufrufe ohne Array-Allokationen pro Frame. |
| Zero-Spread `architecture.js` (`src/world/architecture.js`) | `lastId`/`lastB`-Cache in Bounds- und Vertex-Schleifen, explizite skalare `info[0..5]`-Pushes statt `...b.info` (`50k+` Spreads/Kachel eliminiert), skalare Dach-/Wand-Dreiecksprüfung mit Lazy-Allokation erst für den Sieger-Facet. |
| **74 strikte TS-Module** (`tsconfig.strict.json`) | +6 Module (`fleet-checklist.js`, `fleet-common.js`, `fleet-systems.js`, `landlight.js`, `chalet.js`, `street-windows.js` → **`68 → 74` Module**). Service Worker auf `trapanotto-v0.57.0`. |

## Rückblick auf Version 0.56 (Dezember 2026)

Trapanotto Flight Simulator **0.56** (Dezember 2026) deaktiviert teures CPU-Canvas-2D-`shadowBlur` auf *Leistung*/Touch in den Cockpit-Displays (**`display.js`**, **`c172-display.js`**), macht **`city.worker.js`** (Zero-GC Geodätik in `trees()`, gehoistete Draco-WASM-Calls & entrollte Matrix-Multiplikation) und **`solid.js`** (skalare Bounding-Boxes ohne `[0,1,2].map()`) schneller und erweitert **`tsconfig.strict.json`** von **61 auf 68 strikte Module**.

### Übersicht Version 0.56

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Cockpit-`shadowBlur`-Gate (`src/aircraft/display.js`, `c172-display.js`) | LED-, Warnlampen- und Radio-Glow (`shadowBlur`) werden bei *Leistung* oder Touch (`!app.settings?.quality \|\| app.settings?.touch`) übersprungen — spart CPU-Gauss-Filter bei jedem Panel-Redraw auf Smartphones und schwachen Laptops. |
| Worker- & Kollisions-Performance (`src/world/city.worker.js`, `solid.js`) | `city.worker.js`: `geodeticInto()` mit wiederverwendetem `Float64Array(3)` spart `2 × N_trees` Array-Allokationen pro Vegetation-3D-Kachel; `model.num_points()`/`num_faces()` und `xf`-Achsen vor der Schleife gehoistet, dot-Produkt entrollt. `solid.js`: skalare `b0..b5`/`g0..g5` statt innerer `for (k)`-Loops, direkte `lo`/`hi`-Literale statt `[0,1,2].map()`. |
| **68 strikte TS-Module** (`tsconfig.strict.json`) | +7 Module (`dial-drive.js`, `markings.js`, `undercarriage.js`, `glass-water.js`, `temporal.js`, `quay-motion.js`, `solid.js` → **`61 → 68` Module**). Service Worker auf `trapanotto-v0.56.0`. |

## Rückblick auf Version 0.55 (Dezember 2026)

Trapanotto Flight Simulator **0.55** (Dezember 2026) drückt den mobilen Initial-Transfer erstmals **unter 200 KB gzip** (**`319.0 → 195.1 KB gz`**, **`302.3 KB raw`**, **`34 → 28` Requests**, **−38.8 %** in einem Schritt und **−98.5 %** gegenüber vor v0.18!) durch ein responsives **`alpine-valley-mobile.webp`** (`21.4 KB` statt `63.1 KB`) und echtes **`IntersectionObserver`**-Lazy-Loading für Flottenkarten unterhalb des mobilen Viewports.

### Übersicht Version 0.55

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Mobiles Hintergrundbild (`public/alpine-valley-mobile.webp`, `index.html`) | `560×315` WebP (`q=0.65`, **`21.4 KB`** statt `63.1 KB` Desktop, **−41.7 KB / −66 %**), über `<source media="(max-width: 760px)">` im `<picture>` ausgeliefert. Desktop & `<img src="/alpine-valley.jpg">` unverändert. |
| Flottenkarten Lazy-Loading (`src/ui/flight-menu.js`) | Echtes `IntersectionObserver` (`rootMargin: '80px'`) statt nativem `loading="lazy"` für Karten `3..8` auf Smartphones (`max-width: 760px`), da Chromium sonst alle 6 Offscreen-Karten sofort vorlädt. Suchtreffer hydratisieren sofort (`hydrateImg`). Desktop bleibt eager. |
| Messwert `MOBILE_DIST_V55` (`390×844`, `dpr: 2`) | **`28` Reqs, `302.3 KB raw`, `195.1 KB gz`** (v0.54: `34` Reqs, `425.9 KB raw`, `319.0 KB gz`), `Fleet loaded after scroll: 9 / 9`, `errs: []`. Service Worker auf `trapanotto-v0.55.0`. |

## Rückblick auf Version 0.54 (Dezember 2026)

Trapanotto Flight Simulator **0.54** (Dezember 2026) behebt das `priorLens`-Aliasing in **`CloudHistory.accumulate()`** (samt vollständigem Zero-GC-Umbau), eliminiert **`3 × N_tris`** Hauptthread- und Worker-Allokationen in **`src/world/quantized.js`** (`decodeTerrain()` & `directory()`, neu in **`tsconfig.strict.json`** → **61 strikte Module**) und entfernt sämtliche verbliebenen **`{ ...u }`**-Uniform-Spreads in der gesamten Engine (`weather-rain`, `environment`, `windshield`, `apron-equipment`, `crew`, `lounge`, `tbm-cabin`).

### Übersicht Version 0.54

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| `CloudHistory` Fix & Zero-GC (`src/engine/cloud-history.js`) | `u.lens` wird in `_prevLens` kopiert (verhindert Reproduktions-Aliasing mit `AtmosphereCore._lens` aus v0.53), `u.eye` in `_prevEye`. Wiederverwendete `_filterU`, `_lowWind`, `_lowShift`, `_travel` und skalare Berechnung (entfernt `sub`-Import). |
| Zero-GC Quantized-Mesh & **61 strikte TS-Module** (`src/world/quantized.js`) | `decodeTerrain()` akkumuliert Dreiecksnormalen skalar statt `[a, b, c]` pro Dreieck (`15k–40k` Arrays/Kachel im Worker). `directory()` baut das `24×24`-Kollisionsgrid direkt skalar ohne `[0,1,2].map()`/`bounds.set([...])`/Closure-Callbacks. Neu in `tsconfig.strict.json` (**`60 → 61` Module**). |
| Letzte `{ ...u }`-Uniform-Spreads eliminiert | `weather-rain.js` (`Shower`: `_u`, `Float32Array` `drift`/`velocity`/`eye`), `environment.js` (`_sceneU`, `_eye`, `_lens`, `_viewport`), `windshield.js` (`_frameU`, `_rig`, `_arc`), `apron-equipment.js`, `crew.js`, `lounge.js` und `tbm-cabin.js` nutzen wiederverwendete Uniform-Objekte und Typ-Arrays. Service Worker auf `trapanotto-v0.54.0`. |

## Rückblick auf Version 0.53 (Dezember 2026)

Trapanotto Flight Simulator **0.53** (Dezember 2026) stellt `program().use(values)` in **`src/engine/gl.js`** auf **active-uniform-gesteuerte Loops** um (spart **~75 %** ungenutzter Key-Lookups pro Draw-Pass!), macht **`AtmosphereCore.render()`** in `sky-core.js` **Zero-GC** (inkl. `_prevLens`-Kopie in `CameraResponse`), gibt in **`RoofDepth`** auf *Leistung* den Tiefenpuffer sofort auf `1×1` frei und erweitert **`tsconfig.strict.json`** auf **60 strikte Module**.

### Übersicht Version 0.53

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Active-Uniform-Dispatch (`src/engine/gl.js`, `tests/gl-perf.test.js`) | `program().use(values)` iteriert nur noch über die aktiven Shader-Uniforms (`entries`) statt über alle `80+` Keys des Uniform-Bags (Unit-Test prüft exakte Property-Zugriffe und Skip bei unveränderten Werten). |
| Zero-GC `AtmosphereCore.render()` (`src/engine/sky-core.js`, `camera-response.js`) | Wiederverwendete `_uniforms`, `Float32Array`-Felder (`_geoUV`, `_viewport`, `_lens`, `_strip`, `_dimensions`, `_streamOrigin`, `_burnOrigin`, `_lamp`) und Default-Arrays; `CameraResponse` kopiert `u.lens` in `_prevLens` gegen Aliasing beim Zoomen. |
| `RoofDepth` VRAM-Release & **60 strikte TS-Module** (`src/world/roof-depth.js`) | Auf deaktiviertem Target (`!target?.enabled`, z. B. *Leistung*) schrumpft `RoofDepth.depth` auf `1×1`; `_combineU` wiederverwendet. `roof-depth.js` in `tsconfig.strict.json` (**`59 → 60` Module**). Service Worker auf `trapanotto-v0.53.0`. |

## Rückblick auf Version 0.52 (Dezember 2026)

Trapanotto Flight Simulator **0.52** (Dezember 2026) stellt den Service Worker für **alle** release-versionierten statischen Dateien (`*.bin`, `*.webp`, `*.woff2`, `*.js`, `*.css`) auf **striktes Cache-First** um (spart bis zu **10.7 MB** Hintergrund-Redownloads bei jedem mobilen Wiederbesuch!), halbiert/kappt den mobilen **`Districts`**-Atlas auf `768×768` (**−64 % VRAM & Fill-Rate**) und macht **`Districts`** & **`FieldLights`** **Zero-GC** (inkl. Skip leerer Apron-Pavement-Passes).

### Übersicht Version 0.52

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Service Worker Cache-First (`public/sw.js`, `tests/sw.test.js`) | `CACHE = 'trapanotto-v0.52.0'`. Alle `STATIC_EXT`-Assets (`cumulus.bin`, `settlements.bin`, `routes.bin`, `seen.bin`, `*.webp`, `*.woff2`, Bundles) werden strikt cache-first ausgeliefert; HTML-Shell bleibt stale-while-revalidate. Abgesichert durch neue Unit-Tests in `tests/sw.test.js`. |
| Mobiler `Districts`-Atlas & Zero-GC (`src/world/districts.js`, `city.js`) | `Districts` bekommt `lowPower` von `Buildings`: auf Smartphones/Leistung **`768×768`** statt `1280×1280` (**−64 % VRAM & FBO-Pixel**). Wiederverwendete Typ-Arrays (`_clear4`, `_off2`, `_obs4`, `_rev2`, `_rng2`), Uniform-Objekte (`_terrainU`, `_roofsU`, `_shellU`, `_treeU`) und `_copses`. |
| Zero-GC `FieldLights` & `weakGraphics` (`src/world/airfield.js`, `src/engine/pacing.js`) | `FieldLights.draw()` sammelt sichtbare Apron-Kacheln zuerst in `_pavementTiles` und überspringt Shader-/Blend-/Texture-Pass komplett, wenn der Flugplatz ausserhalb liegt; wiederverwendete `_offset2`/`_stripPos`. `weakGraphics()` erkennt zusätzlich `virgl`, `svga`, `tegra`, `vivante` (Unit-Tests in `tests/pacing.test.js`). |

## Rückblick auf Version 0.51 (Dezember 2026)

Trapanotto Flight Simulator **0.51** (Dezember 2026) kappt den mobilen RAM-Kachel-Cache um **−69 %** (`GeoStream.setMemoryLimit(20 MB, 800)` auf `lowPower`), beschleunigt `World.elevation()` durch **`maxLoadedZ`**, stellt das **`City`**-Frustum-Culling auf skalare Mathematik um und macht **`Cockpit.draw()`** inkl. TBM-Schaltern/Yoke **Zero-GC** (ohne Canvas-2D-`shadowBlur` auf *Leistung*/Touch).

### Übersicht Version 0.51

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Mobiler RAM-Cap (`src/world/geo-stream.js`, `src/world/world.js`) | `GeoStream.setMemoryLimit(limit, maxEntries)` setzt Byte- und Eintragsgrenzen mit sofortiger LRU-Verdrängung (Unit-Test in `tests/geo-stream.test.js`). Auf `lowPower` reduziert `World` den JS-Heap-Cache von `64 MB / 2400` auf **`20 MB / 800`** (**−69 %**). |
| Schnelleres `World.elevation()` & `City`-Culling | `World.maxLoadedZ` startet den Höhen-Lookup direkt bei der höchsten geladenen Zoomstufe (spart ungenutzte `z15..17`-Key-Allokationen auf Mobilgeräten/Leistung). `World.select()` nutzt Schleife statt `Math.min(...map())`. `city.js`: skalares `visible()` ohne `sub()`/`dot()`-Allokationen. |
| Zero-GC `Cockpit` (`src/aircraft/cockpit.js`) | Wiederverwendete `Float32Array`-Felder (`_shaftA..C`, `_zero3`, `_lens2`, `_sunlight`, `_rotMat`, `_yokeOff`, `_switchOff`) statt `26+` Array-Allokationen pro Frame. `checklistGuide()` verzichtet auf `shadowBlur` bei *Leistung* und Touch. Service Worker auf `trapanotto-v0.51.0`. |

## Rückblick auf Version 0.50 (Dezember 2026)

Trapanotto Flight Simulator **0.50** (Dezember 2026) macht die Post-Processing-Pipeline (**`CameraResponse`**) weitgehend **Zero-GC**, senkt die Bloom-Upsample-Bandbreite auf **Hoch** um **−55.6 %** (`4`-Tap- statt `9`-Tap-Kernel), reduziert die Wasser-Spiegelungs-Fetches auf **Hoch** (`5`-Tap statt `7`-Tap) samt Tag/Nacht-Glitter-Guard in **`Optics`** und halbiert/reduziert den **`EngineAudio`**-Noise-Buffer um **−60 % RAM** (`2 s` statt `5 s`, skalares `flyby()`).

### Übersicht Version 0.50

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Zero-GC & 4-Tap-Bloom (`src/engine/camera-response.js`) | Wiederverwendete Uniform-/State-Objekte (`_halfU`, `_occU`, `_smoothU`, `_now`, `_motionU`, `_blockU`, `_blurU`, `_extractU`, `_spreadU`, `_meterU`, `_devU`). `spread`-Shader nutzt auf *Hoch* (`fast > .5`) einen bilinearen `4`-Tap-Kernel statt `9`-Tap (**−55.6 %** Bloom-Texturzugriffe); *Ultra* unverändert. |
| Wasser & Glitter (`src/engine/optics.js`) | `resolve`-Shader nutzt auf *Hoch* `5` Spiegelungs-Taps (`-2..2`) statt `7` (`-3..3`, **−29 %** `mirrorMap`-Fetches); `sunPath`/`moonPath`-GGX-Glitter nur noch bei Tag (`night < .99`) bzw. Nacht (`night > .01`). |
| Audio RAM & GC (`src/audio/audio.js`) | Looping-Noise-Buffer `2 s` statt `5 s` (**−60 % AudioBuffer-RAM**, Start-Offset `Math.random() * 1.5`), skalare Distanz-/Pan-Rechnung in `flyby()` ohne `sub()`/`dot()`-Allokationen. Service Worker auf `trapanotto-v0.50.0`. |
| Verifikation & Benchmarks (Apple M4, externe Host-Last `60–127`) | `format`/`lint`/`typecheck` (`59` strikte Module), `npm test`, `camera-render.js` **HDR & LDR** (je 10/10 `err: 0`), `build` (`785 ms`), `ci-smoke --profile` (`bytes: 90513, glError: 0`). `menu-performance --profile`: *Leistung* **60 FPS** (`0` Ruckler, P99 `20.3 ms`), *Jungfrau clear Ultra* **60 FPS** (P95 `19.6 ms`), *Jungfrau clouds Hoch* `48 FPS` (`hudResizes: 0`, `error: 0`). `streaming-bench`: *Hoch* `44 FPS`, P95 `32.3 ms`, P99 `35.8 ms`, `glError: 0`. |

## Rückblick auf Version 0.49 (Dezember 2026)

Trapanotto Flight Simulator **0.49** (Dezember 2026) senkt den mobilen Initial-Transfer auf **`425 KB raw / 319 KB gz`** (**`js: 56 KB gz`**, **`css: 9 KB gz`**, `35` Requests — **−44 % JS gzip seit v0.39** und **−96.6 % seit vor v0.18!**): **`flight-dialogs.js`** (`13.34 KB / 6.02 KB gz`) aus `ui.js` extrahiert, **`touch.css`** aus dem render-blockierenden `index.html` entfernt und `loading="lazy"` auf mobilen Flottenkarten vor `img.src` gesetzt.

### Übersicht Version 0.49

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Mobiler Initial-Transfer (`390×844` Produktion) | **`425 KB raw / 319 KB gz`** (`35` Requests; `html: 2 KB gz`, **`css: 9 KB gz`** statt `10 KB gz`, `woff2: 70 KB`, **`js: 56 KB gz`** statt `60 KB gz`, `webp: 181 KB / 10 reqs`). Statischer `main-*.js`-Graph: **`132.37 → 120.61 KB raw`** / **`55.33 → 51.13 KB gz`** (**`main-*.js` allein: `28.26 KB gz`**, **−46.4 % seit v0.46**). |
| Lazy `flight-dialogs.js` (`src/ui/flight-dialogs.js`, `src/ui/ui.js`) | `inputSettings`, `mixer`, `radioMenu`, `settings`, `emergencies`, `pilot`, `logbook`, `pause` und `end` (`−533` Zeilen aus `ui.js`) werden erst bei Bedarf nachgeladen; synchrone Pause-/Status-Übergänge bleiben erhalten. |
| Lazy `touch.css` & Flottenkarten (`index.html`, `src/main.js`, `src/ui/flight-menu.js`) | `touch.css` wird erst parallel zu `touch.js` in `touch.load()` geladen (nicht mehr render-blockierend). Auf Mobilgeräten (`max-width: 760px`) wird `img.loading = 'lazy'` für Flottenkarten `4..8` vor `img.src` gesetzt; Desktop lädt weiterhin alle 9 Thumbnails direkt. Service Worker auf `trapanotto-v0.49.0`. |

## Rückblick auf Version 0.48 (Dezember 2026)

Trapanotto Flight Simulator **0.48** (Dezember 2026) drückt den mobilen Initial-Transfer auf **`442 KB raw / 324 KB gzip`** (**`33` Requests**, **`js: 60 KB gz`** — **−40 % JS gzip seit v0.39** und **−96.5 % seit vor v0.18!**): `runway-data.js` extrahiert, `inspection.js`/`undercarriage.js` & `traffic.js` lazy-loaded, `keyMap` nach `controls-help.js` verlegt und Off-Screen-Wetter-WebPs per `IntersectionObserver` verzögert.

### Übersicht Version 0.48

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Mobiler Initial-Transfer (`390×844` Produktion) | **`442 KB raw / 324 KB gz`** (`33` Requests statt `41`; `html: 2 KB gz`, `css: 10 KB gz`, `woff2: 70 KB`, **`js: 60 KB gz`** statt `69 KB gz`, **`webp: 181 KB` / `10` reqs** statt `212 KB / 17 reqs`). Statischer `main-*.js`-Graph: **`150.09 → 132.37 KB raw`** / **`64.31 → 55.33 KB gz`** (**−42.0 % seit v0.46**). |
| Lazy `runwayShader`, `undercarriage`, `inspection` & `Traffic` | `src/world/runway-data.js` (striktes TS → **`59` strikte Module**) liefert `runway()`/`landingReport()` ohne Shader-Code (re-exportiert aus `runway.js`). `inspection.js` (und damit `undercarriage.js`) wird erst beim Aktivieren der Detailkamera geladen. `traffic.js` lädt erst in `loadFlightScene()` hinter einem leichten Proxy. |
| `keyMap` & Wetter-Thumbnails (`src/ui/controls-help.js`, `src/ui/flight-menu.js`) | `keyMap` in das lazy-geladene `controls-help.js` verschoben. Nicht sichtbare Wetter-WebPs (`weather/*.webp`) werden per `IntersectionObserver` (`rootMargin: '120px'`) erst kurz vor dem Scrollen geladen. Service Worker auf `trapanotto-v0.48.0`. |

## Rückblick auf Version 0.47 (Dezember 2026)

Trapanotto Flight Simulator **0.47** (Dezember 2026) verschiebt **`Flight`**, **`AircraftSystems`** (`systems.js` + alle 9 Flugzeug-Avionikmodule), **`aerobatics.js`/`rigid-flight.js`** und **`failures.js`** aus dem mobilen Initial-Startpfad: **erstmals unter 500 KB raw und unter 70 KB JS gzip** (**`491 KB raw / 365 KB gz`**, **`js: 69 KB gz`**, `41` Requests).

### Übersicht Version 0.47

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Mobiler Initial-Transfer (`390×844` Produktion) | **`491 KB raw / 365 KB gz`** (`41` Requests; `html: 2 KB gz`, `css: 10 KB gz`, `woff2: 70 KB`, **`js: 69 KB gz`** statt `100 KB gz` → **−31 % JS gzip** in einem Sprint, `webp: 212 KB`). Statischer `main-*.js`-Graph: **`232.80 → 150.09 KB raw`** / **`95.34 → 64.31 KB gz`** (**−32.5 %**). |
| Lazy `Flight` & `AircraftSystems` (`src/main.js`, `src/aircraft/systems.js`, `src/aircraft/switch-defs.js`) | `switches`/`keyCommands` in `switch-defs.js` (striktes TS, re-exportiert aus `systems.js`). `panelControls(f)` und `controlHint(id, f)` auf `AircraftSystems`. `menuFlightStub()` + `hydrateFlight()` verschieben `flight.js` (`17.99 KB / 7.92 KB gz`) und `systems.js` (`63.72 KB / 23.65 KB gz`) in `loadFlightScene()`. Null-Guard `f.systems?.running` in `traffic.js`. |
| `follow-camera.js` & Lazy `FAILURE_DEFS` (`src/flight/follow-camera.js`, `src/ui/ui.js`) | `follow()` aus `aerobatics.js` extrahiert (re-exportiert; striktes TS → **`58` strikte Module**), kappt die Kante zu `rigid-flight.js`/`performance.js`. `ui.js` lädt `FAILURE_DEFS` erst beim Öffnen des Notfall-Dialogs und nutzt `f.systems.panelControls(f)`. Service Worker auf `trapanotto-v0.47.0`. |
| Verifikation | `format`/`lint`/`typecheck` (`58` strikte Module), `npm test`, `MOBILE_DIST_V47`, `touch-test` PASS, `startup-test` PASS (`1088–2169 ms`, inkl. Linkskurve & Rückkehr). |

## Rückblick auf Version 0.46 (Dezember 2026)

Trapanotto Flight Simulator **0.46** (Dezember 2026) stellt **`GroundCover`** auf echtes **2-Pass-State-Batching** um (alle Kontaktschatten in einem `BLEND`-Pass, danach alle opaken Halme/Farne/Steine in einem Pass) und beseitigt per-Frame-Allokationen in **`Quays`**, **`SurfaceTraffic`**, **`forestShader`** und **`FieldTrafficDraw`**; **`tsconfig.strict.json`** wächst auf **56 strikte Module**.

### Übersicht Version 0.46

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| `GroundCover` 2-Pass-Batching (`src/world/ground-cover.js`) | Wiederverwendete `_u`, `_tile`, `_strip`, `_visTiles`/`_visBatches`; `BLEND`/`depthMask` nur noch **1× pro Frame** statt `2×` pro Kachel; `TEXTURE11`/`TEXTURE0` nur bei Wechsel gebunden; Einzelkachel-Fast-Path ohne zweites Rebind. |
| Zero-GC `Quays`, `SurfaceTraffic`, `Forest` & `FieldTrafficDraw` | `quays.js`: wachsender `dataBuf` (`Float32Array`), wiederverwendetes `_grouped` und Early-Return bei leeren Gruppen. `vehicles.js`: wiederverwendete `_lights`/`_waves`/`_batches`/`_groups`/`_jetGroup`/`_shipColor`/`_wakeOrigin`/`_wakeForward`, skalare Distanz-/Dot-Rechnung, kein `delete groups.jet`, `BLEND`-Guard bei leerem Frame. `forest.js`: wiederverwendetes `uniforms`-Objekt. `field-traffic-draw.js`: wiederverwendete `_panelU`/`_groundU`/`_bodyU` und Typed-Arrays. |
| `tsconfig.strict.json` (`41 → 56` Module) | +15 strikt geprüfte Module (`front-atlas.js`, `weather-rain.js`, `aerobatics.js`, `inspection.js`, `showcase.js`, `skydiver-pose.js`, `icons.js`, `basin-levels.js`, `district-grid.js`, `forest-batches.js`, `forest-species.js`, `lake-waves.js`, `shore-field.js`, `stream-city.js`, `tile-cache.js`). Service Worker auf `trapanotto-v0.46.0`. |
| WebGL2-Fix (`src/engine/camera-response.js`) | `CameraResponse.target()` gibt `TEXTURE0` nach dem Anlegen/Resizen einer Render-Target-Textur frei (`gl.bindTexture(gl.TEXTURE_2D, null)`) und verhindert damit einen `GL_INVALID_OPERATION`-Feedback-Loop (`air.tex`). |

## Rückblick auf Version 0.45 (Dezember 2026)

Trapanotto Flight Simulator **0.45** (Dezember 2026) eliminiert weitere **per-Frame-Allokationen** in **`CloudShadow`**, **`Airspace`** und **`Aircraft.rigState()`** (bisher `5` Arrays + `1` Objekt bis zu `3×`/Frame!) — damit ist die gesamte Render-Hauptschleife jetzt weitgehend **Zero-GC**.

### Übersicht Version 0.45

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Zero-GC `CloudShadow`, `Airspace` & `rigState()` | `cloud-shadow.js`: `_castU`, `_zeroPlane`, `_columnWind` statt per-Frame-`map()`/Spread. `airspace.js`: `emptyTrail`, `_aircraftU`, `_used`-`Set`, einmaliges `modelMatrix(a.dir)` und direkte Schleife ohne `[...sim.targets.map(...)]`. `aircraft.js`: `rigState()` befüllt ein persistentes `_rig`-Objekt mit `Float32Array`-Feldern in-place. Service Worker auf `trapanotto-v0.45.0`. |

## Rückblick auf Version 0.44 (Dezember 2026)

Trapanotto Flight Simulator **0.44** (Dezember 2026) beseitigt die letzten **GC-Allokationen in `SunMaps` (`landlight.js`), `Environment` (`environment.js`) und `LakeMirror` (`mirror.js`)** — inkl. In-Place-`skyCube` (`Float32Array(18)` ohne `.flat()`), direktem `world.draw(..., list)` statt `Object.create()` pro Cubemap-Face und skalarem `dominantLake()`.

### Übersicht Version 0.44

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Zero-GC `SunMaps` (`src/engine/landlight.js`) | Wiederverwendetes `_nearby`-Array (nur `reveal > 0.003` statt `[...buildings.structures()].filter(...)`), wiederverwendetes `_offset`-`Float32Array(3)` statt pro-Kachel-Arrays und direkte `Math.hypot()`-Distanz. |
| Zero-GC `Environment` (`src/engine/environment.js`, `world.js`) | `packSky()` schreibt `6×3` Himmelsfarben in-place in `_skyFlat` (`Float32Array(18)`) ohne `.map()`/`.flat()` pro Frame; `_faceTiles` + optionaler 3. Parameter `list` an `World.draw(shader, uniforms, list)` ersetzen `Object.create()` pro Cubemap-Face; skalare `far`-Distanzprüfung. |
| Zero-GC `LakeMirror` (`src/engine/mirror.js`) | Modulweites `lakeScore`-`Map` und skalare Vektorrechnung in `dominantLake()`, wiederverwendetes `_reflectionU` und `_viewport` in `render()`. Service Worker auf `trapanotto-v0.44.0`. |
| Verifikation | `437/437` Tests, `format`/`lint`/`typecheck` (`41` strikte Module), `build` (`661 ms`), `ci-smoke` (`bytes: 85816, glError: 0`, `CI dist OK`), `camera-render.js` (alle 10 HDR-Szenen `err: 0`). |

## Rückblick auf Version 0.43 (Dezember 2026)

Trapanotto Flight Simulator **0.43** (Dezember 2026) eliminiert die letzten **per-Frame-Array-/Objekt-/`Map`-/`Set`-Allokationen** in **`CameraResponse`**, **`PhotoAtlas`** und **`Districts`** und erweitert **`tsconfig.strict.json` auf `41` strikt typgeprüfte Module**.

### Übersicht Version 0.43

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Zero-GC `CameraResponse` (`src/engine/camera-response.js`) | Wiederverwendete Uniform-/Ziel-/Vektor-Puffer (`_airU`, `_shadeU`, `_temporalU`, `_litTarget`, `_extent`, `_halfExtent`, `_pixel`, `_pace`), Ping-Pong-`Map` (`_nextPlaces`/`places`) in `movers()` statt `new Map()` pro Frame, direkte `Math.hypot()`-Distanz statt `sub()`-Spread sowie persistentes `_prev`/`_prevEye`. |
| Zero-GC `PhotoAtlas` & `Districts` | `PhotoAtlas`: gecachtes `_uniforms` und wiederverwendete `Float32Array`-Puffer (`_clear`, `_area3`, `_rect`, `_crop`) statt pro-Kachel-Arrays. `Districts.prepare()`: wiederverwendetes `_targets`-`Set` statt `new Set(this.queue.map(...))`. Service Worker auf `trapanotto-v0.43.0`. |
| Strikte Typprüfung (`tsconfig.strict.json`) | Von **`37 → 41` Module** erweitert (`approach.js`, `preview-coverage.js`, `fine-photos.js`, `photo-url.js`). Mock-Kompatibilität in `World.draw()` via `this._parentUV ??=` / `this._tileVec ??=`. |
| Verifikation | `437/437` Tests, `typecheck` (`41` strikte Module), `camera-render.js` **HDR + LDR** (je 10 Szenen `err: 0`), `ci-smoke` (`bytes: 93339, glError: 0`, `CI dist OK`). |

## Rückblick auf Version 0.42 (Dezember 2026)

Trapanotto Flight Simulator **0.42** (Dezember 2026) beseitigt **Garbage-Collection-Allokationen pro Frame** in `World.select()`, `Buildings.draw()` und `FinePhotos.update()`, überspringt unnötige **`prune.sort()`-Durchläufe** unterhalb von `maxNodes` und begrenzt **`FinePhotos` auf schwachen Geräten (`lowPower`) auf max. `1` parallelen Abruf und `1024²` (−75 % VRAM pro Detailkachel)**.

### Übersicht Version 0.42

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Zero-GC `World.select()` (`src/world/world.js`) | Wiederverwendete Arrays (`roots`, `drawList`, `casters`, `queue`, `photos`, `_prune`) ohne per-Frame-Allokation; `prune.sort()` läuft nur noch bei `nodes.size > maxNodes` (abgelaufene Kacheln `< cutoff` werden direkt entfernt); `.reduce()`-Closure durch einfache Zählschleife ersetzt. |
| Zero-GC `Buildings.draw()` (`src/world/city.js`) | Vier per-Frame-`.filter()`-Aufrufe durch Einmal-Schleifen in wiederverwendete Arrays (`_fading`, `_solid`, `_solidWhole`, `_solidDetail`) ersetzt; `_single` statt `[tile]` pro Fading-Kachel; direkte `Math.hypot()`-Distanz statt `sub()`-Spread pro Baumkachel. |
| `FinePhotos` VRAM & GC (`src/world/fine-photos.js`) | `this.last` in-place aktualisiert, `_wanted` wiederverwendet und nur bei `canFetch` befüllt/sortiert; auf `world.lowPower` max. `1` paralleler Abruf (statt `3`) und `level <= 1` (`1024²` statt `2048²`, **−75 % VRAM/Kachel**). Service Worker auf `trapanotto-v0.42.0`. |

## Rückblick auf Version 0.41 (Dezember 2026)

Trapanotto Flight Simulator **0.41** (Dezember 2026) halbiert die **2D-HUD-Neuzeichnungsrate auf *Hoch*/*Ultra* (`30 Hz` statt `60 Hz`)**, ersetzt **Skalen-Trigonometrie & `toLocaleString`** durch vorberechnete Arrays bzw. einen gecachten `Intl.NumberFormat('de-CH')`, überspringt **teures Canvas-2D-`shadowBlur`** auf Mobilgeräten/*Leistung* und **pausiert Cockpit-`texSubImage2D`/`generateMipmap`-Uploads** im Pause-Dialog.

### Übersicht Version 0.41

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| HUD-2D-Canvas (`src/ui/hud.js`) | `Instruments.due()` drosselt unveränderte Neuzeichnungen auf *Hoch*/*Ultra* auf `33 ms` (~`30 Hz`; bei `app.drag`, Resize oder Einstellungswechsel sofort). Statische Skalenstriche (`dialShortTicks`/`dialLongTicks`) einmalig beim Laden berechnet; `chNumber = new Intl.NumberFormat('de-CH')` gecacht; `shadowBlur` auf `!s.quality || s.touch` deaktiviert. Unit-Tests in `tests/gl-perf.test.js` (`4/4` grün). |
| Cockpit-Texture-Uploads (`src/aircraft/cockpit.js`) | `Cockpit.refresh()` überspringt 2D-Neuzeichnung, `texSubImage2D` und `generateMipmap` bei pausiertem/beendetem Flug (`hasFrame && !app.replay`) und senkt *Hoch*-Frequenz leicht (`15 Hz`, TBM `20 Hz`; *Ultra* unverändert `18/25 Hz`, *Leistung* `10/12 Hz`). Service Worker auf `trapanotto-v0.41.0`. |
| Verifikation (`menu-performance` & `ci-smoke`) | `format`, `lint`, `typecheck`, `npm test`, `build` (`926 ms`), `ci-smoke` (Apple M4 Metal: `bytes: 100017, glError: 0`, `CI dist OK`), `menu-performance` (unter Fremdlast `load avg 70`: `CJ4 exterior Leistung` **`60 FPS`**, `CJ4 Jungfrau clear Ultra` **`60 FPS`**, `CJ4 Jungfrau clouds Hoch` **`55 FPS`**, `hudResizes: 0`, `error: 0`). Hinweis: `CI=1` SwiftShader lief unter externer Fremdlast (`load 68–160`) ins 60-s-Timeout. |

## Rückblick auf Version 0.40 (Dezember 2026)

Trapanotto Flight Simulator **0.40** (Dezember 2026) **verdoppelt die Apple-M4-Frame-Rate auf *Ultra* seit v0.26 (`25 → 52 FPS`, +108 %!)**: durch präzise abgestimmtes **`Ultra`/`Hoch`-Wolken-Raymarching** (`steps: 58`, `cloudScale: 0.56`, `lowDeck: 12+9` / `9+7`) sinkt ***Ultra*-P99 auf `42,4 ms` (−82,9 % vs. v0.26)**, ***Ultra*-Stotterer um −82 % (`45 → 8`)** und **`CJ4 Jungfrau clouds Ultra` steigt von `40 → 50 FPS` bei +38 % mehr Pixeln** (`1049×590 → 1234×694`).

### Übersicht Version 0.40

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Wolken-Raymarching (`weather.js`, `cloud-history.js`, `sky-core.js`) | `weather.js`: `steps: [20, 46, 58]` (vorher `68` auf *Ultra*, `growth` skaliert Schrittweite automatisch bis `52 km`). `cloud-history.js`: `lowDeck`-Stufen auf `12+9` (*Ultra*, Schwelle `steps > 52.`), `9+7` (*Hoch*) und `5+4` (*Leistung*). `sky-core.js`: `cloudScale: [0.36, 0.50, 0.56]` (−23,5 % *Ultra*-Wolkenpixel). Service Worker auf `trapanotto-v0.40.0`. |
| Apple-M4-`streaming-bench` (`105 m/s`, `Wolkentürme`) | *Ultra*: **`52 FPS` (+24 % vs. v0.39, +108 % vs. v0.26!)**, Median **`17,3 ms`**, P95 **`29,4 ms` (−37 %)**, P99 **`42,4 ms` (−29 % / −82,9 % vs. v0.26!)**, **`>33,4 ms`: `8` (vorher `45`, −82 %!)**. *Hoch*: **`52 FPS`**, Median **`18,7 ms`**, **P95 `23,2 ms` (Rekord)**, P99 **`32,1 ms`**, `>33,4 ms`: `4/417 (1,0 %)`, `glError: 0`. |
| Apple-M4-`menu-performance` & `cloud-render.js` | `Menu ms`: **`728 ms`**. `CJ4 Jungfrau clouds Ultra`: **`40 → 50 FPS`**, P95 **`59,8 → 31,6 ms`**, P99 **`80,3 → 48,1 ms`**, `over33`: **`63 → 19` (−70 %)** bei **`1234×694`** (+38 % Pixel). `CJ4 Jungfrau clouds Hoch`: **`53 FPS`**, P99 **`26,1 ms`**, `over33`: **`1`**. `CJ4 exterior Leistung` & `CJ4 Jungfrau clear Ultra`: **locked `60 FPS` (`0` Stotterer)**. Alle 11 `cloud-render.js`-Szenen `err: 0`. |

## Rückblick auf Version 0.39 (Dezember 2026)

Trapanotto Flight Simulator **0.39** (Dezember 2026) unterschreitet die **400-KB-Marke gzipped** (**`396 KB` gzipped / `573 KB` roh, JS genau `100 KB` gzip / `242 KB` roh, `41` Requests — `31,8×` kleiner als ungebündeltes Dev / ~0,31 s auf 4G!**) durch Extraktion von `apron-layout.js`, Lazy-Loading von `livery.js` und **`groundFrag`-Shader-Optimierungen** (`cloudShade`-Deduplizierung sowie mobile Schnee-/Ufer-Fast-Paths).

### Übersicht Version 0.39

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| `< 400 KB` gzip (`apron-layout.js`, `livery.js`) | `layouts`, `apronFor`, `apronStart`, `localPosition` und `crossings` nach `src/world/apron-layout.js` (strikte TS-Liste auf **`37` Module** erweitert) extrahiert — `apron.js` (`9,86 KB`) verlässt die Erstladung. `livery.js` (`6,40 KB`) wird im Einstellungsdialog erst bei Bedarf nachgeladen. Service Worker auf `trapanotto-v0.39.0`. |
| `groundFrag`-GPU-Optimierungen (`src/engine/sky-core.js`) | `cloudShade(p)` in `groundFrag` dedupliziert (1 `cloudShadow`-Tap weniger pro Terrain-Pixel auf allen Geräten, optisch identisch). Auf `lowPower` entfällt die 3. 3D-Noise-Oktave im Schnee-`ridge` sowie das `reliefTap`/`facet`/`caustic`-Flachwasserdetail (Desktop bit-identisch). |
| Mobile E2E-Messung (`390×844` DPR `3`, `dist/`) | **`rawKB`: `573 KB`** (vorher `589 KB`, **−16 KB**) · **`gzKB`: `396 KB`** (vorher `402 KB`, **−6 KB**; `41` Requests; `html: 2`, `css: 10`, `woff2: 70`, **`js: 100` (−6 KB!)**, `webp: 212`). `437/437` Tests, `startup-test` PASS (`856–2443 ms`), `livery-test` PASS, `touch-test` PASS, `ci-smoke` OK (`glError: 0`). |

## Rückblick auf Version 0.38 (Dezember 2026)

Trapanotto Flight Simulator **0.38** (Dezember 2026) unterschreitet **`600 KB` roh** bei der mobilen Erstladung (**`402 KB` gzipped / `589 KB` roh, JS nur noch `106 KB` gzip / `257 KB` roh — −55,8 % JS in drei Sprints, `21,4×` kleiner roh als ungebündeltes Dev / ~0,32 s auf 4G!**) durch Extraktion von `airport-spots.js` sowie Lazy-Loading von **`voyage.js`**, **`circuit.js`**, **`career.js`**, **`storm.js`+`weather-front.js`** und **`touch.js`** (erst ab `loading`/`flight`), plus Zero-Spread in den restlichen Draw-Pässen.

### Übersicht Version 0.38

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Lazy Splits (`airport-spots.js`, `main.js`, `ui.js`) | `apronAircraft`, `standAt` und `port` nach `src/flight/airport-spots.js` (strikte TS-Liste auf **`36` Module** erweitert) extrahiert. Dadurch werden `voyage.js` (`15,34 KB`), `field-traffic.js` (`9,23 KB`), `circuit.js` (`4,07 KB`), `career.js` (`9,14 KB`), `storm.js`+`weather-front.js` (`9,84 KB`) und `touch.js` (`8,01 KB`, erst ab `loading`/`flight`) komplett vom mobilen Menü entfernt. `main-*.js`: **`109,30 → 105,47 KB`** (`42,16 KB` gzip), Build in **`270 ms`**. Service Worker auf `trapanotto-v0.38.0`. |
| Restliche Zero-Spread-Uniform-Pfade | Persistente Zielobjekte mit `Object.assign()` in `airfield.js` (`_pavementU`), `ground-effects.js` (`_plumeU`), `taxi-guide.js` (`_guideU`), `cockpit.js` (`_cockpitU`), `interior.js` (`_interiorU`) und `main.js` (`gateUniforms`). |
| Mobile E2E-Messung (`390×844` DPR `3`, `dist/`) | **`rawKB`: `589 KB`** (vorher `651 KB`, **−62 KB**) · **`gzKB`: `402 KB`** (vorher `428 KB`, **−26 KB**; `42` Requests; `html: 2`, `css: 10`, `woff2: 70`, **`js: 106` (−26 KB!)**, `webp: 212`). `437/437` Tests, `startup-test` PASS (`1002–1641 ms`), `touch-test` PASS, `ci-smoke` OK (`glError: 0`). |
| Apple-M4-Benchmark (`streaming-bench`) | *Hoch*: **`51 FPS`**, Median **`19,0 ms`**, P95 **`28,2 ms`**, P99 **`37,2 ms`**, **Max `54,6 ms` (−62 % vs. v0.26!)**, `>33,4 ms`: `8/405 (2,0 %)`. *Ultra*: **`41 FPS`**, P99 **`61,1 ms`**, `glError: 0`. |

## Rückblick auf Version 0.37 (Dezember 2026)

Trapanotto Flight Simulator **0.37** (Dezember 2026) senkt die mobile Erstladung auf **`428 KB` gzipped (`651 KB` roh, JS nur noch `132 KB` gzip / `319 KB` roh — −45 % JS in zwei Sprints, `29,4×` kleiner als ungebündeltes Dev / ~0,34 s auf 4G!)** durch Verzögerung von **`AtmosphereCore`**, **`weatherAt`**, **`Instruments` (`hud.js`+`minimap.js`)** und **`barlow-condensed-latin-600.woff2`** auf `lowStartup` sowie Zero-Spread-Uniform-Pfade in `src/aircraft/aircraft.js`.

### Übersicht Version 0.37

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Verzögerte Grafik-/HUD-/Font-Pfade (`src/main.js`, `career-ui.js`) | `sky-core.js` (`59,90 KB`), `weather.js` (`22,54 KB`), `snow-cover.js` (`17,44 KB`), `hud.js`+`minimap.js` (`18,19 KB`) und `barlow-condensed-latin-600.woff2` (`22,30 KB`, auch in `career-ui.js` importiert) werden auf `lowStartup` erst beim Tipp auf **«Fliegen»** via `loadFlightScene()` nachgeladen und asynchron im `lateBatch` kompiliert (**0 eager Shader-Kompilierungen im mobilen Menü!**). `main-*.js`: **`126,39 → 109,30 KB`** (`51,61 → 43,79 KB` gzip). Service Worker auf `trapanotto-v0.37.0`. |
| Zero-Spread (`src/aircraft/aircraft.js`) | Persistente `_shadowU`, `_wetU` und `_drawU` mit `Object.assign()` in `projectShadow()`, `mirrorOnRunway()` und `draw()` statt drei per-Frame-Objekt-Spreads. |
| Mobile E2E-Messung (`390×844` DPR `3`, `dist/`) | **`rawKB`: `651 KB`** (vorher `776 KB`, **−125 KB**) · **`gzKB`: `428 KB`** (vorher `479 KB`, **−51 KB**; `46` Requests; `html: 2`, `css: 10`, `woff2: 70`, **`js: 132` (−51 KB!)**, `webp: 212`). `437/437` Tests, `startup-test` PASS (`515–983 ms`), `touch-test` PASS, `ci-smoke` OK (`glError: 0`). |

## Rückblick auf Version 0.36 (Dezember 2026)

Trapanotto Flight Simulator **0.36** (Dezember 2026) unterschreitet die **500-KB-Marke** bei der mobilen Erstladung (**`479 KB` gzipped / `776 KB` roh, −137 KB roh und −56 KB gzip in einem Sprint, `26,3×` kleiner als ungebündeltes Dev / ~0,38 s auf 4G!**) durch Verzögerung von **`Aircraft`**, **`FieldLights`** und **`ObstacleScene`** auf `lowStartup`, erzielt einen neuen **Apple-M4-Rekord auf *Hoch* (`56 FPS`, +55,6 % vs. v0.26)** und erweitert **`tsconfig.strict.json` auf `35` Module**.

### Übersicht Version 0.36

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Verzögerte Flugszene (`src/main.js`) | `Aircraft` (`50,99 KB`), `FieldLights` (`airfield.js`, `60,88 KB` inkl. Terminal-/Umgebungsszenerie), `ObstacleScene`/`pushback` (`6,52 KB`) und deren Transitivabhängigkeiten (`living-motion.js`, `airport-terminal.js`, `towns.js`, `solid.js`) werden auf `lowStartup` (Mobilgeräte / *Leistung*) erst beim Tipp auf **«Fliegen»** via `loadFlightScene()` nachgeladen (Desktop lädt und kompiliert weiterhin parallel während `startPrograms()`). `main-*.js`: **`198,14 → 126,39 KB`** (`81,17 → 51,61 KB` gzip, **−36 %!**). |
| Zero-Spread & Strict TS | Wiederverwendetes `lightUniforms`-Objekt für `lights.draw()` statt per-Frame-Spread. `tsconfig.strict.json` von `32 → 35` Module erweitert (`wind-altitude.js`, `touch-text.js`, `lakes.js`). Service Worker auf `trapanotto-v0.36.0`. |
| Mobile E2E-Messung (`390×844` DPR `3`, `dist/`) | **`rawKB`: `776 KB`** (vorher `913 KB`, **−137 KB**) · **`gzKB`: `479 KB`** (vorher `535 KB`, **−56 KB**; `html: 2`, `css: 10`, `woff2: 70`, **`js: 183` (−57 KB!)**, `webp: 212`). `437/437` Tests, `startup-test` PASS, `touch-test` PASS, `ci-smoke` OK (`glError: 0`). |
| Apple-M4-Benchmark (`v0.35.0`, `load avg 48`) | *Hoch*: **`56 FPS` (+55,6 % vs. v0.26)**, Median **`16,8 ms`**, P95 **`28,1 ms`**, P99 **`37,8 ms`**. *Ultra*: **`42 FPS` (+68 %)**, Median **`17,6 ms`**, P95 **`49,1 ms`**, P99 **`64,5 ms`**, `glError: 0`. |

## Rückblick auf Version 0.35 (Dezember 2026)

Trapanotto Flight Simulator **0.35** (Dezember 2026) senkt die mobile Erstladung weiter auf **`535 KB` gzipped (`913 KB` roh, `js`: `240 KB` gzip, −14 KB gzip vs. v0.33)** durch Lazy-Loading von **`live-weather.js`**, **`atc.js`**, **`touch.js`** und **`boarding.js`+`walk.js`** sowie **Zero-Spread-Uniform-Pfade** in `city.js` und `sky-core.js`.

### Übersicht Version 0.35

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Lazy Splits (`main.js`, `ui.js`) | `live-weather.js` (`9,56 KB` Chunk; `windAtAltitude` nach `src/engine/wind-altitude.js` extrahiert), `atc.js` (`9,52 KB` Chunk via `station()` + `ensureAtc`), `touch.js` (`8,01 KB` Chunk; `touchText` nach `src/ui/touch-text.js` extrahiert) sowie `boarding.js` (`4,48 KB`) + `walk.js` (`2,00 KB`) + `c172-cabin.js` (`6,03 KB`) werden erst bei Bedarf/Flugstart geladen. `main-*.js`: **`219,18 → 198,14 KB`** (`89,02 → 81,17 KB` gzip), `weather-*.js`: **`64,36 → 54,70 KB`**. Service Worker auf `trapanotto-v0.35.0`. |
| Zero-Spread-Uniform-Pfade (`city.js`, `sky-core.js`) | `Buildings.draw()`, `AtmosphereCore.render()` und `AtmosphereCore.overlay()` verwenden persistente Zielobjekte (`_drawUniforms`, `_groundUniforms`, `_overlayUniforms`) mit `Object.assign()` statt pro Frame neue `{ ...uniforms }`-Objekte zu allozieren. |
| Mobile E2E-Messung (`390×844` DPR `3`, `dist/`) | **`rawKB`: `913 KB`** (vorher `942 KB`, **−29 KB**) · **`gzKB`: `535 KB`** (vorher `545 KB`, **−10 KB**; `html: 2`, `css: 10`, `woff2: 70`, **`js: 240` (−14 KB)**, `webp: 212`). `437/437` Unit-Tests, `startup-test` PASS, `touch-test` PASS, `ci-smoke` OK (`glError: 0`). |

## Rückblick auf Version 0.34 (Dezember 2026)

Trapanotto Flight Simulator **0.34** (Dezember 2026) eliminiert teure **Vollbild-`backdrop-filter`-Blur-Pässe** auf Touch-/Mobilgeräten (`@media (hover: none) and (pointer: coarse), (max-width: 760px)` und `body.touch-ui`) und cached den **`Aircraft.projectShadow()`-FBO samt `generateMipmap`** im Stillstand und bei unveränderter Sonnen-/Fluglage.

### Übersicht Version 0.34

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Mobile GPU Fill-Rate (`style.css`, `departures.css`, `landing-replay.css`) | `backdrop-filter: none` / `-webkit-backdrop-filter: none` für `.setup-panel`, `.launchbar`, `#planner`, `.round`, `dialog:not(.preview)::backdrop`, `#checklist`, `#controlHint` und `dialog.flight-replay` auf Touch-/Mobilgeräten (inkl. Landscape-Smartphones `844×390`), kompensiert durch kontraststarke dunkle Hintergründe (`#0b1b2ef0`, `#0b1929e0`, `rgba(8, 17, 28, 0.94)`). Desktop-Ansicht unverändert. |
| Schatten-FBO-Cache (`src/aircraft/aircraft.js`) | Zero-Allocation-`syncShadowCache()` mit `Float64Array(22)` überspringt `512²`/`1024²`-Shadow-FBO-Neuaufbau und `gl.generateMipmap(TEXTURE_2D)`, solange Flugzeugmodell, Lage (`<= 0.002`), Sonne (`<= 0.002`), Fahrwerk (inkl. `0.04`-Schwelle), Tür, Klappen/Spoiler, Steuerflächen, Kompression und Heli-Heckrotor unverändert sind (Wrack erzwingt immer Neuberechnung). Mit Unit-Tests in `tests/gl-perf.test.js`. Service Worker auf `trapanotto-v0.34.0`. |

## Rückblick auf Version 0.33 (Dezember 2026)

Trapanotto Flight Simulator **0.33** (Dezember 2026) senkt die mobile Erstladung auf **`545 KB` gzipped (`942 KB` roh, −92,5 % vs. v0.17 / ~0,43 s auf 4G)**, behebt den **mobilen Menü-Idle-Loop (`450 ms`)**, drosselt die **GPU hinter dem Pause-Dialog (`~7 FPS`)** und cached den **`revision`-String** in `sky-core.js`.

### Übersicht Version 0.33

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Akku & Idle (`main.js`, `sky-core.js`) | Mobiler Menü-Idle auf `lowStartup` wechselt nach `startAreaReady` sauber auf `450 ms` (statt dauerhaft `65 ms` ohne `surroundings`). Statischer Pause-/Ended-Dialog (`!app.replay`) drosselt volle 3D-Renders auf `140 ms` (~7 FPS), reagiert aber sofort auf Einstellungs-/Grössenänderungen. `AtmosphereCore.render()` cached `this._revStr` ohne per-Frame-Array/`.join()`. Service Worker auf `trapanotto-v0.33.0`. |
| Single-Gen WebP-Optimierung | `alpine-valley.webp` (`95 → 63 KB`, `1120×630` q64 direkt aus `.jpg`), `alpine-dawn.webp` (`57 → 38 KB`), alle 9 `fleet/*.webp` sauber aus `67b4a1e` (`720 px`) neu codiert (`123 → 118 KB`, `480 px` q64). `tests/startup.js:23` prüft `app.showcase?.time ?? 0`. |
| Mobile E2E-Messung (`390×844` DPR `3`, `dist/`) | **`rawKB`: `942 KB`** (vorher `978 KB`, **−36 KB**) · **`gzKB`: `545 KB`** (vorher `582 KB`, **−37 KB**; `html: 2`, `css: 10`, `woff2: 70`, `js: 254`, `webp: 211`) · **23× kleiner** als ungebündeltes Dev (`~12,6 MB`). |

## Rückblick auf Version 0.32 (Dezember 2026)

Trapanotto Flight Simulator **0.32** (Dezember 2026) senkt die ***Hoch*-Post-FX-Raymarches (`airVolume: 8`, `SSR: 18`, `SSAO: 5`)** und ergänzt einen **`outcrop`-Fast-Path auf Mobilgeräten** — *Ultra* erreicht auf der Apple M4 GPU neue Bestwerte (**`43 FPS` (+72 %)**, P95 **`41,6 ms` (−56 %)**, P99 **`59,3 ms` (−76 %)**) und die mobile Erstladung überträgt real nur **`582 KB` gzipped (`978 KB` roh)**.

### Übersicht Version 0.32

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| *Hoch*-Post-FX & mobiler `outcrop` | `src/engine/camera-response.js`: `airVolume` `12 → 8`, `SSR` `25 → 18`, `SSAO` `7 → 5` auf *Hoch* (`Ultra` unverändert). `src/engine/sky-core.js`: vereinfachter Fels-`noise3`-Fast-Path statt 7+ Oktaven `outcrop()` auf `lowPower`. Dual-Array-PCF in `landlight.js` wurde nach gemessener M4-Regression (`46–48 FPS`, `Ultra 22–33 FPS`) bewusst zurückgerollt. Service Worker auf `trapanotto-v0.32.0`. |
| Apple-M4-Messung (`streaming-bench`, `105 m/s`, `Wolkentürme`) | *Ultra*: **`43 FPS` (+72 % vs. v0.26)** · P95 **`41,6 ms` (−56 %)** · P99 **`59,3 ms` (−76 %, 4,2× schneller!)**. *Hoch*: **`47 FPS`**, Median **`17,8 ms` (−29 %)**, P99 **`44,8 ms` (−59 %)**, `glError: 0`. |
| Mobile E2E-Messung (`390×844` DPR `3`, `dist/`) | **`rawKB`: `978 KB`** · **`gzKB`: `582 KB`** (`html: 2`, `css: 10`, `woff2: 70`, `js: 254`, `webp: 250`) · **`49` Requests** — auf 4G (10 Mbit/s) **~0,46 s** reiner Netzwerktransfer! |

## Rückblick auf Version 0.31 (Dezember 2026)

Trapanotto Flight Simulator **0.31** (Dezember 2026) eliminiert **Cascade-0-Shadow-Rebuilds über `180 m AGL`**, **`GroundCover`-8,6-ms-Spikes** und senkt den mobilen Tile-Cache auf **`160` Kacheln** — auf der Apple M4 GPU sinkt **Hoch-P99 auf `29,1 ms` (−74 % seit v0.26)**, **Max auf `63,6 ms` (−56 %)** und **`> 33,4 ms`-Stotterer auf nur `3 / 414` (`0,7 %`, −96 %!)**; **Ultra-P99 sinkt auf `63,3 ms` (−75 %)**.

### Übersicht Version 0.31

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Cascade-0, `GroundCover` & VRAM | `src/engine/landlight.js`: `useMicro = quality > 0 && cam.pos[1] - ground < 180` (vermeidet `1024²`/`1536²`-Cascade-0-Rebuilds im Reiseflug; Erst-Allokation bleibt komplett für `TEXTURE29`). `src/world/ground-cover.js`: Early-Out ab `agl > reach + 40`, `24 m`-Raster und max. `1` `groundSeeds()`-Build pro Frame. `src/world/world.js`: `maxNodes = 160` und `idleFrames = 120` auf `lowPower`/*Leistung* (**~90 MB weniger RAM/VRAM**). Service Worker auf `trapanotto-v0.31.0`. |
| Apple-M4-Verlauf (`streaming-bench`, `105 m/s`, `Wolkentürme`) | *Hoch*: **`36 → 41 → 50 → 49 → 52 FPS` (+44 %)** · P95 **`66,8 → 53,5 → 29,9 → 38,2 → 24,0 ms` (−64 %)** · P99 **`110,6 → 112,6 → 57,5 → 48,5 → 29,1 ms` (−74 %)** · Max **`144,0 → 63,6 ms` (−56 %)** · `> 33,4 ms`: **`67 (23 %) → 3 / 414 (0,7 %)` (−96 %)**. *Ultra*: P99 **`248,6 → 63,3 ms` (−75 %)**, `glError: 0`. |

## Rückblick auf Version 0.30 (Dezember 2026)

Trapanotto Flight Simulator **0.30** (Dezember 2026) unterschreitet auf Smartphones erstmals die **1-MB-Marke (`982 KB`, −55,7 % vs. v0.19, −92,2 % seit v0.17)** durch **lazy `career-ui.js` (inkl. `career.css`), `challenge-ui.js` (inkl. `challenges.js`) und `showcase.js`** sowie `lowPower`-Guards in `groundFrag`.

### Übersicht Version 0.30

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Sub-1-MB-Mobilstart | `career-ui.js` (`11,5 KB` + `7,9 KB` CSS), `challenge-ui.js` (`13,4 KB` inkl. `challenges.js`) und `showcase.js` (`2,3 KB`) über schlanke Lazy-Proxys erst bei Klick/Ansicht geladen (`src/ui/ui.js`, `src/ui/career-ui.js`, `src/ui/challenge-ui.js`, `src/main.js`). `tests/career-browser.js` wartet sauber per `waitForSelector('.duty')` auf den Lazy-Chunk. Service Worker auf `trapanotto-v0.30.0`. |
| Mobiler Alpen-Terrain-Shader | `src/engine/sky-core.js` (`groundFrag`): `lowPower`-Guards vor `farWood`, `strata`/`comb` (Felsbänder) und `snowRelief`/`iceFractures` sparen bis zu 10+ 3D-Noise-Taps pro Pixel auf Smartphones und schwachen GPUs. |
| Messwerte (`DIST_MOBILE_V30`, `390×844` DPR `3`, `dist/`) | **`totalKB`: 982 KB** (vorher `1’014 KB`, **−32 KB**; v0.19 `2’217 KB`, **−55,7 %**; vor v0.18 `~12,6 MB`, **−92,2 %**) · `main-*.js` **`218,9 KB` (`88,9 KB` gzip)** · alle 11 Lazy-Flags sauber (`hasCareerUi`, `hasChallengeUi`, `hasShowcase`, `hasAudio`, `hasSkyHq`, `hasCockpit`, `hasCity`, `hasVehicles`, `hasSeen`: `false`; `hasWebp: true`). |

## Rückblick auf Version 0.29 (Dezember 2026)

Trapanotto Flight Simulator **0.29** (Dezember 2026) optimiert die **volumetrischen Wolken-Shader für alle Qualitätsstufen** (`lod > 0,22`-Oktavenguard, weicherer `sun`-LOD, früherer `cloud.a > 0,985`-Abbruch, abgestimmte Ray-Steps/Skalen) und beschleunigt **Ultra auf der Apple M4 GPU auf `43 FPS` (+72 % seit v0.26; P99 `−71 %`)** sowie **Hoch-Median auf `17,6 ms` (P99 `−56 %`)**.

### Übersicht Version 0.29

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| Wolken-Shader & `lowDeck` | `src/engine/weather.js`: 3. `128³`-Oktave (`detail`) erst ab `lod > 0,22`, `sun`-Selbstverschattung mit `lod * 0,48`, Cirrus-4.-Oktave auf *Leistung* eingespart, früherer Abbruch bei `cloud.a > 0,985`, `steps: [20, 46, 68]`. `src/engine/sky-core.js`: Wolken-Skala `[0,36, 0,50, 0,64]`. `src/engine/cloud-history.js`: `lowDeck`-Schwellen auf `steps > 40` angepasst (`16` / `11` / `5` Basis-Steps). Service Worker auf `trapanotto-v0.29.0`. |
| Apple-M4-Verlauf (`streaming-bench`, `105 m/s`, `Wolkentürme`) | *Hoch*: **`36 → 41 → 50 → 49 FPS` (+36 %)** · Median **`25,2 → 18,7 → 18,4 → 17,6 ms` (−30 %)** · P99 **`110,6 → 112,6 → 57,5 → 48,5 ms` (−56 %)** · Max **`115,8 ms`**. *Ultra*: **`25 → 33 → 29 → 43 FPS` (+72 %)** · Median **`26,0 → 19,8 → 28,1 → 17,7 ms` (−32 %)** · P95 **`93,9 → 72,4 → 72,8 → 50,4 ms` (−46 %)** · P99 **`248,6 → 194,1 → 138,9 → 71,6 ms` (−71 %)**, `glError: 0`. |

## Rückblick auf Version 0.28 (Dezember 2026)

Trapanotto Flight Simulator **0.28** (Dezember 2026) beseitigt die **`100,6 ms`-Sync-Stalls in `Environment.receive()` (`gl.getBufferSubData`)**, steigert *Hoch* auf der echten **Apple M4 GPU auf `50 FPS` (+39 % seit v0.26)** und senkt die **`> 33,4 ms`-Stotterer um −87 % (`67 → 9` Frames)**.

### Übersicht Version 0.28

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| `Environment.receive()`-Stall behoben | Der Sub-Pass-Profiler auf der Apple M4 wies **`env.receive()` (`100,6 ms` max, `37,6 ms` P95, `11×` in 6 s)** als Hauptursache der Spikes in `sky.render()` nach. `src/engine/environment.js`: `4`-Frame-`fenceAge` vor `getSyncParameter`, Readback-Throttling (`8 s` / Wetterwechsel / erster Frame) und längere Cubemap-Pausen (`60` auf *Hoch* / `28` auf *Ultra*). `src/engine/mirror.js`: leicht geglättete `dirty`-Schwellen auf *Hoch* (`180 ms`, `0.9997`/`0.9995`). Service Worker auf `trapanotto-v0.28.0`. |
| Apple-M4-Vergleich (`streaming-bench`, `105 m/s`, `Wolkentürme`) | *Hoch*: **`36 → 41 → 50 FPS` (+39 %)** · Median **`25,2 → 18,7 → 18,4 ms` (−27 %)** · P95 **`66,8 → 53,5 → 29,9 ms` (−55 %)** · P99 **`110,6 → 112,6 → 57,5 ms` (−48 %)** · Frames `> 33,4 ms`: **`67 (23 %) → 59 (18 %) → 9 (2,2 %)` (−87 %)**. *Ultra*: P99 **`248,6 → 194,1 → 138,9 ms` (−44 %)**, P95 **`93,9 → 72,8 ms`**, `glError: 0`. |

## Rückblick auf Version 0.27 (Dezember 2026)

Trapanotto Flight Simulator **0.27** (Dezember 2026) führt ein **GPU-kostenbasiertes `UploadBudget` (`push(..., cost)` + `drain(..., maxCost)`)** ein und steigert die reale **Apple-M4-Streaming-Leistung (`105 m/s`, *Wolkentürme*) um +14 % FPS auf *Hoch* (`36 → 41`) und +32 % FPS auf *Ultra* (`25 → 33`)**.

### Übersicht Version 0.27

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| GPU-kostenbasiertes `UploadBudget` | `src/engine/upload-budget.js`: gewichtetes Budget (`maxCost`) bremst asynchrone Metal/ANGLE-Texturen+Mipmaps pro Frame, selbst wenn die CPU-Enqueue-Zeit `< 2,2 ms` bleibt. Gewichte in `world.js` (`1,0` Mesh / `1,5` Wasser & Foto), `fine-photos.js` (`2` / `4`), `city.js` (`2` / `3`), `districts.js` (`2`) und `main.js` (`2` / `3` / `4`). 2 neue Unit-Tests in `tests/upload-budget.test.js`. Service Worker auf `trapanotto-v0.27.0`. |
| Apple-M4-Messung (`streaming-bench`, `105 m/s`, `Wolkentürme`) | *Hoch*: **`36 → 41 FPS` (+14 %)**, Median **`25,2 → 18,7 ms` (−26 %)**, P95 **`66,8 → 53,5 ms` (−20 %)**, `worldDeferred: 0 → 22`. *Ultra*: **`25 → 33 FPS` (+32 %)**, Median **`26,0 → 19,8 ms` (−24 %)**, P95 **`93,9 → 72,4 ms` (−23 %)**, P99 **`248,6 → 194,1 ms` (−22 %)**, Max **`327,5 → 262,8 ms` (−20 %)**, `worldDeferred: 0 → 2’406`. |
| Pass-Breakdown *Hoch* (M4) | CPU-Spitze eindeutig in **`sky.render` (`3,77 ms` avg, `67,1 ms` max)**; alle anderen Passes `< 0,4 ms` avg (`world.draw 0,37`, `hud.draw 0,36`, `sunMaps 0,17`, `optics.finish 0,13`). → Fokus für **v0.28.0**. |

## Rückblick auf Version 0.26 (Dezember 2026)

Trapanotto Flight Simulator **0.26** (Dezember 2026) bestätigt den mobilen Startpfad über **`startup-test`**, misst die **reale Apple-M4-Streaming-Leistung (`streaming-bench`)** und erweitert **`tsconfig.strict.json` auf 32 strikte Module** (`gl.js`, `photo-atlas.js`, `minimap.js`, `load-progress.js` inkl. `response.body`-Null-Guard in `lakes.js`).

### Übersicht Version 0.26

| Bereich | Ergebnisse & Änderungen |
| --- | --- |
| `startup-test` | **PASS** — statisches Menü (`<picture>` `.backdrop` + `.jpg`-Fallback), alle 9 `480 px`-Flotten-Thumbnails (`>= 400 px`), lazy `F1` (`controls-help.js`), Nachladen/Abbruch/WebGL-Fehler (`Menü bedienbar nach 1’265 ms`). |
| `strictNullChecks` (`32` Module) | `src/engine/gl.js`, `src/world/photo-atlas.js`, `src/ui/minimap.js` und `src/ui/load-progress.js` zu `tsconfig.strict.json` hinzugefügt; fehlender `response.body`-Guard in `src/world/lakes.js:59` behoben. |
| Apple-M4-Messung (`streaming-bench`, `105 m/s`, `Wolkentürme`) | *Hoch*: **`36 FPS`**, Median `25,2 ms`, P95 `66,8 ms`, P99 `110,6 ms` (`worldUploaded: 299`, `worldDeferred: 0`, `glError: 0`). *Ultra*: **`25 FPS`**, Median `26,0 ms`, P95 `93,9 ms`, P99 `248,6 ms` (`worldUploaded: 618`, `worldDeferred: 0`, `glError: 0`). → Offener Fokus für **v0.27.0**: Upload-Budget/Spikes & Streaming-Glättung unter `105 m/s`. |

## Rückblick auf Version 0.25 (Dezember 2026)

Trapanotto Flight Simulator **0.25** (Dezember 2026) senkt den **mobilen Produktions-Transfer auf 1’014 KB (−44 KB vs. v0.24, −54 % vs. v0.19, −92 % seit v0.17)** durch **Lazy-Loading von `EngineAudio` (`37,7 KB`), `Impact` (`8,5 KB`) und `people.js` (`4,3 KB`)** in `src/main.js`.

### Übersicht Version 0.25

| Bereich | Umgesetzte Optimierungen |
| --- | --- |
| Lazy Audio, People & Impact | `EngineAudio` (`src/audio/audio.js`, `37,7 KB`) über einen schlanken Lazy-Proxy in `src/main.js` erst beim ersten Ton-Start geladen. `Cabin`/`Jumper` (`src/flight/people.js`, `4,3 KB`) erst beim Aufstehen/Absprung, `Impact`/`strike` (`src/flight/impact.js`, `8,5 KB`) erst beim Flugstart. Service Worker auf `trapanotto-v0.25.0`. |
| Messwerte (`DIST_MOBILE_V25`, `390×844` DPR `3`, `dist/`) | **`totalKB`: 1’014 KB** (vorher `1’058 KB`, **−44 KB**; vor v0.18 `~12,6 MB`, **−92,0 %**) · `main-*.js` **`253,2 KB`** (`102 KB` gzip) · Build **`536 ms`** · `hasAudio: false`, `hasImpact: false`, `hasSkyHq: false`, `hasCockpit: false`, `hasCity: false`, `hasVehicles: false`, `hasSeen: false`, `hasWebp: true`. |

## Rückblick auf Version 0.24 (Dezember 2026)

Trapanotto Flight Simulator **0.24** (Dezember 2026) senkt den **mobilen Produktions-Transfer auf 1’058 KB (−231 KB vs. v0.23, −52 % vs. v0.19, −91,6 % seit v0.17)** durch die **Auslagerung aller High-Quality-Himmels-/Optik-Passes (`sky-hq.js`)**, **`480 px` Flotten-Thumbnails (−159 KB)** und **lazy `controls-help.js`**.

### Übersicht Version 0.24

| Bereich | Umgesetzte Optimierungen |
| --- | --- |
| `sky-core.js` / `sky-hq.js` Split | `Optics`, `CloudShadow`, `LakeMirror`, `GroundCover`, `Shower` und `Windshield` (inkl. `camera-response.js`, `temporal.js`, `lake-waves.js`, `glass-water.js`) in `src/engine/sky-hq.js` ausgelagert (`sky-hq` `35,6 KB` + `camera-response` `25,8 KB` + `optics` `14,9 KB`). 16 `viewGLSL`-Imports auf `sky-core.js` umgestellt; `sky.js` bleibt als synchroner Kompatibilitäts-Wrapper für alle Render-Tests. `sky-core` sinkt von `199 KB` auf `60 KB`. |
| Flotten-Thumbnails & Lazy Hilfe | Alle 9 `public/fleet/*.webp` auf `480 px` WebP q72 skaliert (`282 KB → 123 KB`, **−159 KB / −56 %**; `naturalWidth === 480 >= 400`). `controls-help.js` in `src/ui/ui.js` per `import()` erst bei `F1`/Hilfe geladen. Service Worker auf `trapanotto-v0.24.0`. |
| Messwerte (`DIST_MOBILE_V24`, `390×844` DPR `3`, `dist/`) | **`totalKB`: 1’058 KB** (vorher `1’289 KB`, **−231 KB / −17,9 %**; vor v0.18 `~12,6 MB`, **−91,6 %**) · Build **`463 ms`** · `hasSkyHq: false`, `hasControlsHelp: false`, `hasCockpit: false`, `hasCity: false`, `hasVehicles: false`, `hasWebp: true`, `hasSeen: false`. |

## Rückblick auf Version 0.23 (Dezember 2026)

Trapanotto Flight Simulator **0.23** (Dezember 2026) senkt den **mobilen Produktions-Transfer auf 1’289 KB (−65 KB vs. v0.22, −42 % vs. v0.19, −90 % seit v0.17)** durch **Lazy-Loading der 6 reinen Flugmodule** über `lazyGl()`, **wiederverwendetes `OffscreenCanvas` in der `MiniMap`** und **allokationsfreies HUD-Throttling + Gradient-Cache**.

### Übersicht Version 0.23

| Bereich | Umgesetzte Optimierungen |
| --- | --- |
| Lazy Flugmodule (`lazyGl()`) | `Airspace` (`6,7 KB`), `SurfaceTraffic` (`21,7 KB`), `GroundEffects` (`12,3 KB`), `Plume` (`7,4 KB`), `GateRenderer` (`3,7 KB`) und `TaxiGuide` (`2,9 KB`) in `src/main.js` erst bei Bedarf geladen (Desktop-Warmup weiterhin vorab). Service Worker auf `trapanotto-v0.23.0`. |
| Zero-Alloc HUD & Minimap | `MiniMap` (`src/ui/minimap.js`) recycelt ein persistentes `688×688`-`OffscreenCanvas` statt bei jedem 42-px-Versatz `~1,9 MB` neu zu allokieren (`setTransform(2, 0, 0, 2, 0, 0)`). `Instruments` (`src/ui/hud.js`) cached den Kompass-Gradienten und ersetzt `[...].join()` in `due()` durch direkte Feldvergleiche (Unit-Test in `tests/gl-perf.test.js`). |
| Messwerte (`DIST_MOBILE_V23`, `390×844` DPR `3`, `dist/`) | **`totalKB`: 1’289 KB** (vorher `1’354 KB`, **−65 KB / −4,8 %**; vor v0.18 `~12,6 MB`, **−89,8 %**) · `hasVehicles: false`, `hasAirspace: false`, `hasCockpit: false`, `hasCity: false`, `hasWebp: true`, `hasSeen: false`. |

## Rückblick auf Version 0.22 (Dezember 2026)

Trapanotto Flight Simulator **0.22** (Dezember 2026) senkt den **mobilen Produktions-Transfer auf 1’354 KB (−245 KB vs. v0.21, −89 % seit v0.17)** durch **dynamisches Code-Splitting für `Cockpit`, `Buildings` und `Interior`** sowie automatisches Rolldown-Chunking ohne breite Verzeichnis-Regexes (`vite.config.js`).

### Übersicht Version 0.22

| Bereich | Umgesetzte Optimierungen |
| --- | --- |
| Dynamische Lazy-Chunks | `Cockpit` (`src/aircraft/cockpit.js`), `Buildings` (`src/world/city.js`) und `Interior` (`src/aircraft/interior.js`) werden in `src/main.js` per `import()` erst bei Bedarf (Flugstart, Cockpit-Ansicht, Kabine/Rundgang) bzw. nach dem Menü-Unlock auf Desktop geladen. Sichere Null-Guards in `ensureCockpit()`, `ensureBuildings()` und `ensureInterior()`. |
| Sauberes Rolldown-Splitting | Entfernen der zu breiten `codeSplitting.groups`-Regexes aus `vite.config.js` (zuvor zog `aircraft-fleet` versehentlich `engine`/`sky.js` und alle Display-Module an). Ergebnis: echte Lazy-Chunks `cockpit` (`124 KB` / `53 KB` gzip), `city` (`76 KB` / `30 KB` gzip) und `interior` (`38 KB` / `16 KB` gzip). Service Worker auf `trapanotto-v0.22.0`. |
| Messwerte (`DIST_MOBILE_V22`, `390×844` DPR `3`, `dist/`) | **`totalKB`: 1’354 KB** (vorher `1’599 KB`, **−245 KB / −15 %**; vor v0.18 `~12,6 MB`, **−89 %**) · `hasCockpit: false`, `hasCity: false`, `hasInterior: false`, `hasWebp: true`, `hasSeen: false`. |

## Rückblick auf Version 0.21 (Dezember 2026)

Trapanotto Flight Simulator **0.21** (Dezember 2026) senkt den **mobilen Produktions-Transfer auf 1’599 KB (−24 % vs. v0.20, −87 % seit v0.17)** durch **WebP-Hero-Bilder** mit `.jpg`-Fallback, **lazy `seen.bin`** im Terrain-Worker, einen konfigurierbaren **Anisotropie-Deckel (`4×` auf schwachen GPUs/Mobilgeräten)**, VRAM-Freigabe & Skalierung im `PhotoAtlas` sowie `Hoch`-Optimierungen bei Wald-Detailreichweite und Bloom-Stufen.

### Übersicht Version 0.21

| Bereich | Umgesetzte Optimierungen |
| --- | --- |
| WebP-Hero & Lazy `seen.bin` | `public/alpine-valley.webp` (`262 → 95 KB, −64 %`) und `public/alpine-dawn.webp` (`186 → 57 KB, −69 %`) per `<picture>`-Element mit `.jpg`-Fallback (`index.html`, `src/ui/startup.css`). `decode.worker.js` lädt `seen.bin` (`339 KB`) erst bei der ersten Geländekachel statt beim Worker-Start. Service Worker auf `trapanotto-v0.21.0`. |
| Textur-Bandbreite (`anisotropyInfo`) | `setAnisotropyCap(gl, weakDevice ? 4 : 16)` in `src/engine/gl.js` (auch von `fine-photos.js` und `materials.js` genutzt) reduziert Anisotropie auf Mobilgeräten/schwachen GPUs von `16×`/`8×` auf `4×` (getestet in `tests/gl-perf.test.js`). |
| Schwache Laptops auf *Hoch* | `PhotoAtlas` (`src/world/photo-atlas.js`): `1024×1024` und längeres Cooldown (`900/1250 ms`) bei `lowPower` auf *Hoch* sowie `release()` beim Wechsel auf *Leistung*. `Buildings` (`src/world/city.js`): `detailRange = 240` (statt `365`) bei `lowPower` auf *Hoch*. `CameraResponse` (`src/engine/camera-response.js`): 4 statt 5 Bloom-Stufen auf *Hoch*. |
| Messwerte (`DIST_MOBILE_V21`, `390×844` DPR `3`, `dist/`) | **`totalKB`: 1’599 KB** (vorher `2’104 KB`, **−505 KB / −24 %**; vor v0.18 `~12,6 MB`, **−87 %**) · **`32` Requests** · `hasWebp: true`, `hasJpg: false`, `hasSeen: false`, `hasTour: false`. |

## Rückblick auf Version 0.20 (Dezember 2026)

Trapanotto Flight Simulator **0.20** (Dezember 2026) optimiert die **Produktions-Ladezeit und Wiederbesuche auf Smartphones** durch einen versionierten Static-Asset-Service-Worker (`public/sw.js`, nur HTTPS), `powerPreference: 'low-power'` auf Mobilgeräten, Lazy-Loading für versteckte Szenen- und untere Flotten-Bilder, eine `4×` schnellere `128×128`-`fractureTexture`, optimierte `rasterLakes()`-Schleifen und verzögertes `layer.json`.

### Übersicht Version 0.20

| Bereich | Umgesetzte Optimierungen |
| --- | --- |
| Wiederbesuch-Cache (`sw.js`) | Versionierter HTTPS-Service-Worker (`public/sw.js`, `trapanotto-v0.20.0`): `cache-first` für gehashte `assets/*`, `stale-while-revalidate` für HTML/Bilder/Fonts/Binaries; Cross-Origin-APIs und Livewetter bleiben unberührt. Registrierung verzögert (2 s nach `graphicsReady`). |
| Mobil-GPU & Lazy-Bilder | `powerPreference: 'low-power'` + `failIfMajorPerformanceCaveat: false` auf Mobilgeräten (`src/main.js`). `loading="lazy"` + `decoding="async"` für versteckte `.tour-grid`-Karten (**−114 KB** beim Erststart, `src/ui/departure-picker.js`) und untere Flotten-Karten (`src/ui/flight-menu.js`, `fetchPriority` auf ersten zwei Karten). |
| Schnellerer Start & Worker-CPU | `fractureTexture(gl, 128)` auf `lowPower` (**4× schneller & 4× weniger VRAM**, `src/world/terrain-material.js`, `src/engine/sky.js`). `rasterLakes()` (`src/world/lakes.js`) ohne `Math.floor(i/size)`/`%` in den 262k-Pixel-Schleifen und ohne zweiten `inland`-Pass im `lowPower`-Modus. `layer.json` wird erst im `World`-Konstruktor geladen (`src/world/world.js`). |

## Rückblick auf Version 0.19 (Dezember 2026)

Trapanotto Flight Simulator **0.19** (Dezember 2026) senkt den Startaufwand auf Mobilgeräten und schwachen Laptops auf **7 statt 69 eager Shader-Programme (−90 %)**, verschiebt `Cockpit`, `Airspace`, `FieldLights` und `Aircraft.wet` in Lazy-Initialisierung, verkleinert Seemasken und Lackierungen im *Leistung*-Modus drastisch und komprimiert die Hero-Startbilder um **−44 %**.

### Übersicht Version 0.19

| Bereich | Umgesetzte Optimierungen |
| --- | --- |
| 7-Shader-Mobilstart | `Aircraft` (`src/aircraft/aircraft.js`): `wet`-Shader lazy erst im Regen auf der Piste, Schatten-FBO `512×512` (statt `1024×1024`), Lackierung `1024×1024` (statt `2048×2048`). `FieldLights` (`src/world/airfield.js`): lazy bis `strip.length + 7100 m`, `FieldDetail` > 160 m über Piste übersprungen. `Cockpit` und `Airspace` (`src/main.js`): lazy erst bei Cockpit-Ansicht bzw. aktivem Verkehr/Kondensstreifen. |
| Schneller Terrain-Worker & Preview | `rasterLakes()` (`src/world/lakes.js`) mit `256 px` statt `512 px` auf `lowPower` (**4× schneller & 4× weniger VRAM**). `decode.worker.js` überspringt `cliffMesh` bei `z < 14`. `World` (`src/world/world.js`): 1 Worker statt bis zu 3, reduzierte Concurrency (`4`/`3`), Preview `maxZ = 11` (statt `13`), Horizont `34 km`, kein `FinePhotos` auf *Leistung*, keine 360°-\`surroundings\`-Downloads im Menü. |
| Schneller Start-Gate & Hero-Bilder | Kürzere Wartezeiten im Mobil-/*Leistung*-Start (`1,2 s` Area / `2,2 s` LOD / `minLod = 11` bzw. `9` in `src/main.js`). `public/alpine-valley.jpg` + `public/alpine-dawn.jpg` auf `1280 px` q72 komprimiert (**806 KB → 448 KB, −44 %**). |
| Messwerte (Mobil-Bench `390×844` DPR `3`, SwiftShader, Dev-Fixture) | **`programsMenu`: 7** (statt 69, **−90 %**) · **`programsFlight`: 20** (**−71 %**) · **`tInteractive → tGraphics`: +15 ms** (`18’071 → 18’086 ms`, `quality: 0`). Hinweis: die `~18 s` im ungebündelten Dev-Server stammen aus 202 unminifizierten ESM-Modulen (`~12 MB`), nicht aus Shadern. |

## Rückblick auf Version 0.18 (Dezember 2026)

Trapanotto Flight Simulator **0.18** (Dezember 2026) halbiert bzw. drittelt den Startaufwand auf Mobilgeräten und *Leistung*-Systemen drastisch durch **Lazy Shader-/Asset-Ladung** (ohne 6-MB-`cumulus.bin`, `settlements.bin` oder 30+ nicht benötigte Shader beim Start), ergänzt ein physikalisches **Föhn-/Leewellen-Mikrowetter** in den Alpen und rendert den gesamten Strassen- und Schiffsverkehr über **GPU-Instancing** in maximal 3 Draw-Calls.

### Übersicht Version 0.18

| Bereich | Umgesetzte Neuerungen |
| --- | --- |
| Ultra-schneller Mobilstart | Auf *Leistung* / Mobilgeräten startet `Atmosphere` (`src/engine/sky.js`) nur mit den Kern-Shadern und `1×1`-Dummy-Texturen (`bindDummyTextures`); `Optics`, `SunMaps`, `CloudShadow`, `LakeMirror`, `Environment`, `SurfaceMaps`, `GroundCover`, `Shower`, `Windshield`, `WeatherMap`, `cumulus.bin` (6 MB) und `settlements.bin` (2,9 MB, `src/world/towns.js`) werden erst bei Bedarf nachgeladen. Das 3D-Rauschvolumen sinkt von `64³` auf `32³` (`8×` weniger Arbeit & VRAM, `gradientVolume` in `src/world/terrain-material.js`). `Buildings`, `SurfaceTraffic`, `Interior`, `TaxiGuide`, `GroundEffects`, `Plume` und `GateRenderer` starten ebenfalls lazy (`src/main.js`). |
| Föhn- & Leewellen-Mikrowetter | `foehnEffect()` (`src/engine/weather-front.js`) erzeugt bei starkem Wind (`>= 6 m/s`) im Alpenrelief (> 550 m Talhöhe) periodische Leewellen-Auf-/Abwinde (`±2,2 m/s`, ~9 km Wellenlänge) und zusätzliche Rotor-Böigkeit, gekoppelt an Live- und manuelles Wetter. |
| GPU-Instancing für Verkehr | `SurfaceTraffic` (`src/world/vehicles.js`) bündelt alle sichtbaren Autos, Lieferwagen und Schiffe in 3 wiederverwendbaren Instanzpuffern und zeichnet sie mit höchstens 3 `gl.drawElementsInstanced`-Calls statt 50–120 Einzel-Draws. |
| GitHub Pages Deployment | Automatisches Deployment über `.github/workflows/pages.yml` nach `https://trapanotto.github.io/flightsimulator/` nach vollständiger CI-Prüfung (`format:check`, `lint`, `typecheck`, `test`, `build --base=/flightsimulator/`, `ci-smoke`). |

## Rückblick auf Version 0.17 (Dezember 2026)

Trapanotto Flight Simulator **0.17** (Dezember 2026) optimiert gezielt **Bildrate, VRAM-Verbrauch und Akkuverbrauch** auf Mobilgeräten und schwachen Laptops (integrierte GPUs, wenig RAM/Kerne) ohne Einbussen in den Stufen *Hoch* und *Ultra*.

### Übersicht Version 0.17

| Bereich | Umgesetzte Optimierungen |
| --- | --- |
| Auflösung, Fillrate & Erkennung | `Pacer` skaliert bei thermischer Drosselung bis `0.48` (`src/engine/pacing.js`). Stufe *Leistung* auf `1280 px` Breite (−21 % Pixel auf Laptops) und `0.64 MP` Mobilfläche (−30 % Fillrate). `antialias: false` auf Mobilgeräten, Hintergrund-Tab pausiert den Render-Loop komplett (`document.hidden`). `weakGraphics()` erweitert (`MX`, `GT *M`, `Xclipse`, `Immortalis`, `Radeon Vega`) + `lowMemoryDevice()` (`<= 4 GB` RAM oder `<= 4` Kerne); schwache Geräte starten ohne Motion-Blur, Strassen- und Schiffsverkehr. |
| GPU-Pässe & Shader (`Leistung`) | Wolkenauflösung *Leistung* `0.46 → 0.36` (−39 % Pixel), Wolken-Steps `32 → 22`, `lowDeck`-Steps `8+9 → 5+5`. `groundFrag` überspringt auf *Leistung* (`lowPower`) ~15 teure 3D-Noise-Samples (`massif`-Erosion & `rubble`). `Aircraft.projectShadow()` überspringt den `1024×1024`-FBO- und Mipmap-Pass über ~164 m AGL (`shadowAmount <= 0.001`). |
| HUD & Cockpit-Uploads | 2D-HUD-Canvas auf *Leistung*/Touch auf `DPR <= 1.25` gedeckelt und Update-Intervall auf `>= 48 ms` gedrosselt (`src/ui/hud.js`). Cockpit-Display-Redraw, `texSubImage2D` und `generateMipmap` auf *Leistung* halbiert (`12 Hz` TBM / `10 Hz` übrige, `src/aircraft/cockpit.js`). |
| Gelände, Stadt & Verkehr | Gelände-LOD-Select `200 ms`, `maxNodes = 220` (−40 % VRAM) und GPU-Upload-Budget `1.2 ms` auf *Leistung* (`src/world/world.js`, `src/main.js`). Stadt-Upload `1.0 ms` und max. 1 Draco-WASM-Worker bei `<= 4` Kernen oder *Leistung* (`src/world/city.js`). Wiederverwendbarer `Float32Array`-Lichtpuffer, reduzierte Cull-Distanzen (`1450 m` Autos / `2600 m` Schiffe) und keine `lampBeam`-Lichtkegel auf *Leistung* (`src/world/vehicles.js`). |

## Rückblick auf Version 0.16 (Dezember 2026)

Trapanotto Flight Simulator **0.16** (Dezember 2026) baut das World-Streaming auf einen Multi-Worker-Pool mit automatischer Wiederherstellung aus, ergänzt 3 wählbare Lackierungen pro Flugzeugmuster (sofortiger Texturtausch ohne Geometrie-Rebuild), führt typgerechte Walkaround-Kollisionsgrenzen für alle 9 Flugzeuge ein, fügt einen Schneekristall-Scheibenmodus sowie `LOW ROTOR`- und Hüllkurven-Warntöne (`OVER-G`/`OVERSPEED`) hinzu und gleicht die TBM-Checkliste und Doku ab.

### Übersicht Version 0.16

| Bereich | Umgesetzte Neuerungen |
| --- | --- |
| Multi-Worker-City-Pool | `Buildings` (`src/world/city.js`) verteilt `.b3dm`/`.i3dm`-Dekodierung auf 1–3 parallele `city.worker.js`-Instanzen (Slot 0 reserviert für Scans & `.json`-Manifeste). Bei Worker-Abstürzen werden nur betroffene Jobs mit 30-s-Backoff zurückgesetzt und der Slot automatisch neu gestartet. |
| 3 Lackierungen pro Flugzeug | 27 Schweizer/Alpen-Lackierungen (`LIVERY_VARIANTS` in `src/aircraft/livery.js`, z. B. *Rega-Stil*, *Edelweiss*, *Patrouille*, *Gletscher*, *Alpingold*, *Nachtblau*). Auswahl unter *Einstellungen → Flug, Cockpit & HUD*, persistent in `src/ui/settings-store.js`, sofortiger Texturwechsel im Flug ohne Geometrie-Rebuild (`src/aircraft/aircraft.js`). |
| Walkaround, TBM-Checkliste & Doku | Typgerechte Kollisionsgrenzen (`aircraftWalk` in `src/flight/walk.js`) für alle 9 Muster inkl. H125, A320, CJ4, King Air, ASK 21 B, Pitts und EXTRA. TBM-Checkliste prüft zusätzlich `Generator` (`tbm-gen`) und `Zapfluft & Klima` (`tbm-bleed`); [Flotte.md](docs/Flotte.md) dokumentiert nun alle 5 TBM-MFD-Seiten inkl. `AIR`. |
| Schneescheibe & Aural-Warnings | Frost-/Schneekristall-Darstellung auf der Windschutzscheibe oberhalb der `0°`-Grenze (`src/engine/windshield.js`, `src/engine/sky.js`) mit langsamerem Anhaften. H125-`LOW ROTOR`-Alarm (`nr < 0.88`, Priorität 4) in `src/audio/callouts.js` sowie akustische `OVER-G`-/`OVERSPEED`-Warnung in `src/audio/audio.js`. |
| Strict TypeScript | `src/flight/walk.js` in `tsconfig.strict.json` aufgenommen (27 Kernmodule mit `strictNullChecks: true`). |

## Rückblick auf Version 0.15 (Dezember 2026)

Trapanotto Flight Simulator **0.15** (Dezember 2026) erweitert das Gesamtsystem nach einer 8-Domänen-Standanalyse (Phasen 0–3): Karriere-Saison 2, klassenspezifische Alpen-Parcours-Bestzeiten mit Sektor-Deltas, interaktives Schweizer ATC-Funkmenü, gruppierte Einstellungen mit HUD-Dichtemodi (`full`/`compact`/`off`), strukturelle Überlastungs-/Overspeed-Warnung, massiver GPU-/Wolken-Schub auf Apple M4 sowie geschärfte TypeScript-Prüfung inklusive `src/main.js`.

### Übersicht Version 0.15

| Bereich | Umgesetzte Neuerungen |
| --- | --- |
| Einstellungen, HUD & Barrierefreiheit | Einstellungen in vier klare Gruppen gegliedert (*Grafik & Leistung*, *Flug, Cockpit & HUD*, *Welt & Verkehr*, *Audio, Funk & Steuerung*). Drei HUD-Dichtemodi (`full`, `compact`, `off`), persistiert in `src/ui/settings-store.js`. Gecachte `getBoundingClientRect()`-Abfrage (max. alle 250 ms) und Screenreader-Ausgabe über `#hud-live` (`aria-live="assertive"`). |
| Interaktives Schweizer ATC-Menü | Neues Funkmenü (`radioMenu` in `src/ui/ui.js`, `pilotAction` in `src/flight/atc.js`, `app.atcAction` in `src/main.js`) für ATIS, Start-/Landefreigabe, Durchstarten, Ausweichplatz (inkl. Kurs, Distanz, Piste & QNH) und MAYDAY-Notruf sowie die letzten 6 Funksprüche. `F6` nutzt denselben Pfad. |
| Karriere 2, Parcours & Flughäfen | Karriere-Saison 2 mit 5 neuen Missionen (15 total / 45 ★, Ränge *Chefpilot* & *Alpenlegende*). Alpen-Parcours mit klassenspezifischen Bestzeiten (`byAircraft`), Tor-Zwischenzeiten (`splits`) und Live-Delta im HUD. Windsäcke und Kollider auf allen 9 Schweizer Flugplätzen (`runwayWindsocks`). |
| Flugphysik & Cockpit-Gefühl | Strukturelle Hüllkurve mit `OVER-G`-/`OVERSPEED`-Callouts und Hydraulikschaden bei anhaltender Extrembelastung (`src/flight/flight.js`). Pacejka-/Kamm-/Aquaplaning-Bremskraft (`wheelBrakeDecel`), reale Dichtehöhe (`OAT`+`QNH`), Vereisung, weiche Bauchlandung bei geklemmtem Fahrwerk und `HeadPhysics` 2.0. |
| GPU, Wolken & Streaming | Apple-M4-Optimierung (ANGLE Metal, `streaming-bench`, 105 m/s, Wolkentürme): **Hoch** 22 → **44 FPS** (Median 41,3 → **18,6 ms**, P99 242,3 → **80,4 ms**); **Ultra** 6 → **26 FPS** (Median 152,3 → **25,7 ms**, P99 508,4 → **183,0 ms**). Inkrementelles IBL, repariertes `CloudBudget`-Timer-Sampling, VRAM-`release()` (`1×1`), 403-Cooldown/Offline-Cache und `worker.onerror`-Wiederherstellung. |
| Audio, FMS & TypeScript | Voll gekoppeltes Hybrid-DSP (u. a. Stereo-L/R-Turbinen, Reverse, Spoiler-Pfeifen, H125-Vortex, samplegenaues LFO-Vario), grüner FMS-`TOD`-Marker & `VNAV FPM`. `src/main.js` in `tsconfig.json` aufgenommen, Kern-Interfaces in `src/types.d.ts` ergänzt, `strictNullChecks` auf 26 Kernmodule ausgeweitet. |

## Rückblick auf Version 0.14 (Dezember 2026)

| Bereich | Umgesetzte Neuerungen |
| --- | --- |
| 3D Alpen-Parcours | Sechs Schweizer Slalomkurse (Lauterbrunnen-Canyon, Zürichsee-Slalom, Engadin-Sprint, Brienzersee-Tiefflug, Vierwaldstättersee-Runde, Gotthard-Passflug) mit eigener WebGL2-Torus-Grafik (`src/engine/gate-renderer.js`), Bullseye-Zeitbonus (−1,0 s), Verpasst-Strafe (+5,0 s), Gold/Silber/Bronze-Medaillen, Tonfolgen, Kompass-Führung und lokalen Bestzeiten (`src/flight/challenges.js`, `src/ui/challenge-ui.js`). |
| Störungen & Notfälle | Sechs simulierbare Störungen (Triebwerksausfall, Vogelschlag, Bordnetzausfall, Fahrwerks-Störung, Hydraulikdruckverlust, Pitot-Vereisung) mit realen Flugphysik- und Schalter-Folgen (`src/flight/failures.js`), optionalem Zufallsmodus, Trainingsmenü in Pause/Einstellungen, Master-Warning-HUD/Ton sowie priorisiertem **MAYDAY / PAN-PAN**-Turmfunk mit Kurs zum nächsten Platz (`src/flight/atc.js`). |
| Cockpit-Gefühl & Zeitverlauf | Gedämpftes Feder-Masse-Modell für G-Kräfte, Aufsetzstoss, Bodenrollen, Böen, Stall-Buffet und Vogelschlag im Cockpit (`src/flight/head-physics.js`, automatisch stark beruhigt bei Instrumentenfokus) sowie optional weiterlaufende Tageszeit (20×). |
| Livewetter 2.0 | Echtes Open-Meteo-QNH (`pressure_msl`) für Höhenmesser und ATIS, Taupunkt, 0°-Grenze, Dichtehöhe, Vereisungsrisiko, Wolkenstockwerke, 80-m-Höhenwind mit Ekman-Drehung, Schweizer METAR-Zeile, weiches 12-s-Überblenden, **Echtzeit-Uhrzeitsync**, manuelles Aktualisieren sowie **Livewetter · 9 Schweizer Plätze** in einer Batch-Abfrage (`src/world/live-weather.js`). |

## Rückblick auf Version 0.13 (Dezember 2026)

| Bereich | Umgesetzte Neuerungen |
| --- | --- |
| Multi-Traffic-ATC & Funk-HUD | Pistenbelegungs-Prüfung (Halteanweisung am Boden, Durchstartanweisung im Endanflug), Seitenwind-Komponente im Anflugfunk und automatische Verkehrsansagen nach Uhrzeiger, Distanz und Höhendifferenz (`src/flight/atc.js`). Farblich priorisiertes Funkbanner und gecachte DOM-Referenzen im HUD (`src/ui/hud.js`). |
| Freiflug-Landeauswertung & Bestwerte | Persistente persönliche Bestwerte pro Flugplatz und Flugzeugmuster (`LandingRecords` in `src/flight/career.js`) mit automatischer Landeauswertung und 3D-Wiederholung auch nach freien Flügen (`src/ui/career-ui.js`). |
| Alpental-Akustik | Stereo-Frühreflexions- und Tal-Echo-Bus (`valleyBus` in `src/audio/audio.js`, `valleyAcoustics` in `src/audio/acoustic-scene.js`), gekoppelt an Talrelief, Flughöhe über Grund und Kabinendämpfung. |
| Regionale Mikrowetterzellen | Räumlich driftende Böen, orographische Auf-/Abwinde und morgendlicher/abendlicher Alpentalnebel für Wetterlagen 1–5 (`regionalWeather` in `src/engine/weather-front.js`), bei unveränderten Offline-Referenzwerten ohne Grid. |
| Bundle-Optimierung | Domänenbasiertes Vite-8/Rolldown-Code-Splitting (`vite.config.js`), das alle >500-kB-Warnungen beseitigt (grösster Chunk: `aircraft-fleet` mit 357 kB) und die Lazy-UI-Chunks (`landing-replay`, `stream-panel`, `route-panel`) erhält. |
| Segelflug-Vario & FMS VNAV | Akustisches Variometer für die ASK 21 B (`src/audio/vario.js`), gekoppelt an Netto/TE-Steigrate und Bordnetz. 3°-VNAV/Top-of-Descent-Berechnung (`computeVnav`) in der Bordnavigation (`src/flight/fms.js`, `src/flight/fms-display.js`) mit Sinkratenwarnung. |
| Minimap, HUD & Landerekorde | Windrichtungspfeil und Knotenanzeige auf der Minimap (`src/ui/minimap.js`), Zielpeilungs-Raute am Kompassband und G-Last-Anzeige (`src/ui/hud.js`), `F6`-Eintrag in der Steuerungshilfe (`src/ui/flight-menu.js`), sowie tabellarische **Landerekorde** mit 1-Klick-Anflug im Karrieremenü (`src/ui/career-ui.js`, `src/ui/career.css`). |
| VFR-Kraftstoffreserven | Tages-/Nachtreserven nach VFR (30 min Tag / 45 min Nacht), Restflugdauer und Warnstatus in der Streckenplanung (`src/flight/voyage.js`, `src/ui/route-panel.js`). |
| Renderer-Effizienz & strictNullChecks | WebGL2-Program-Bind-Cache (`src/engine/gl.js`), Zero-Alloc-Terrain- und Stadt-Draw-Loops mit Texturbind-Cache (`src/world/world.js`, `src/world/city.js`), sowie neues `tsconfig.strict.json` (`strictNullChecks: true` über 22 Kernmodule, eingebunden in `npm run typecheck`). |

## Rückblick auf Version 0.12 (Dezember 2026)

| Bereich | Umgesetzte Neuerungen |
| --- | --- |
| Joystick & Tastenbelegung | Web Gamepad API (`src/flight/gamepad.js`) mit Totzone, kubischer Empfindlichkeitskurve, Achsen-Invertierung, HOTAS-Schubachse und Edge-Trigger-Tasten (Fahrwerk, Klappen, Kamera, Pause). Frei belegbare Tasten im neuen Menü **«Eingabe & Joystick»** (`src/ui/ui.js`), persistent gespeichert (`src/ui/settings-store.js`). |
| HUD-Callouts | Aktive GPWS- und Funkhöhenmesser-Callouts (`PULL UP`, `STALL`, `MINIMUMS`, `RETARD`, `BANK ANGLE`, `LANDING GEAR`, `500..10`) erscheinen farblich abgestuft unter dem Kompass im HUD (`src/ui/hud.js`). |
| Schweizer ATC-Funk & ATIS | Synthetischer Turmfunk für alle neun Schweizer Plätze (`src/flight/atc.js`) mit automatischen Phasenfreigaben (Rollen, Start, Radarkontakt, Anflug, Landung, Durchstarten, Aufsetzen), wetterabhängigem ATIS (QNH, Wind, Himmel) und VHF-Rauschen/Sprachausgabe (`src/audio/atc-radio.js`). Manueller Abruf jederzeit per **`F6`**. |
| Nachtlicht & Atmosphäre | Zweizoniger Nacht-Landelichtkegel (enger Fernstrahl bis 230 m + breites Rollfeld-Flutlicht bis 120 m, verstärkt bei Nacht und Nässe) in `src/engine/ground-light.js`. Etwas klarere Fernsicht bei Schönwetter in `src/engine/weather.js`. Doppel-Gamma-Fix im AgX-Punchy-Tonemapping (`src/engine/camera-response.js`). |
| Repo & Typsicherheit | Alle 198 `docs/*.jpg` nach WebP konvertiert (**67,01 MB → 22,45 MB, −66,5 %**). `checkJs` in `tsconfig.json` auf **alle** sechs `src/`-Domänen ausgeweitet (`engine/`, `world/`, `flight/`, `aircraft/`, `audio/`, `ui/` — **0 Fehler**). Veraltete Test-Injektion in `tests/windshield.js` repariert (GPU-Median **0,097 ms**). |
| CI & Pages-Sicherheit | `tests/ci-smoke.js` prüft unter SwiftShader sowohl den Offline-Flugtest (Leistung-Profil) als auch das gebaute `dist/`-Bundle auf fehlerfreies Laden ohne `SyntaxError` oder HTTP-4xx/5xx. |

## Rückblick auf Version 0.11 (Dezember 2026)

| Bereich | Umgesetzte Neuerungen |
| --- | --- |
| Architektur & CI | `src/` in sechs klare Domänen gegliedert (`engine/`, `world/`, `flight/`, `aircraft/`, `audio/`, `ui/`). Einstellungen (`src/ui/settings-store.js`) und Steuerungshilfe (`src/ui/controls-help.js`) aus `main.js` bzw. `ui.js` herausgelöst. ESLint, Prettier, schrittweises `checkJs` (`npm run typecheck`) und ein schneller Offline-Playwright-Smoketest (`npm run ci-smoke`) in `.github/workflows/pages.yml` verankert. |
| Repo verschlankt | Die drei WAV-Hörproben in `docs/` wurden als 128-kbit/s-MP3 abgelegt (**11,72 MB → 0,98 MB, −91,6 %**). |
| Frame-Pacing & Streaming | Neues GPU-Upload-Budget (`src/engine/upload-budget.js`) priorisiert Terrain-, Foto-, Gebäude- und Baum-Uploads mit Zeitbudget pro Frame. Schattenkaskaden werden versetzt erneuert, `EXT_texture_filter_anisotropic` wird per `WeakMap` gecacht (bis 16×). Reproduzierbarer Offline-Streaming-Benchmark: `npm run streaming-bench`. |
| WebGL2-Grafik | AgX-Tonemapping, 9-Tap-Tent/Kawase-Multi-Mip-Bloom, YCoCg-TAA-Varianz-Clipping, 8-Richtungs-Kontakt-AO, dritte ultra-nahe Schattenkaskade `microSun` mit 8-Tap-Poisson-PCF, HDR-`RGBA16F`-Seespiegelung, Dual-Lobe-Henyey-Greenstein-Wolken, Triplanar-Fels an Steilhängen, prozedurale Fassaden-Normalenstörung, Waldrand-Transparenz, Schneegipfel-Reflexionsprobe am Flugzeug und dezente Instrumentenspiegelung in der Dämmerung. |
| Flugphysik | Entkoppelte 3-Rad-Bodenkräfte (`src/flight/wheel-forces.js`) mit statischer Schwerpunktaufteilung, Brems-Nick- und Kurven-Querlasttransfer, Kamm-Kreis, Pacejka-Kurve, Seitenwind-Wetterfahnenmoment und geschwindigkeitsabhängigem Aquaplaning. Reproduzierbarer POH-Vergleichsrahmen für alle neun Muster (`src/flight/poh-calibration.js`). |
| Hybrid-Audio & Callouts | Nahtlose 2-s-Stereo-Grundloops je Antriebsfamilie (`src/audio/engine-loops.js`) unter dem bestehenden AudioWorklet-Synthesizer. GPWS- und Funkhöhenmesser-Callouts (`500..10`, `MINIMUMS`, `RETARD`, `STALL`, `PULL UP`, `BANK ANGLE`, `LANDING GEAR`) in `src/audio/callouts.js` mit eigenem Regler im Klangmischer. |

### Messwerte auf GeForce RTX 3080 (Edge D3D11, Offline-Testgelände)

- **Streaming-Benchmark** (`npm run streaming-bench`, 105 m/s Tiefflug, Wolkentürme):
  - **Hoch**: 1152 Frames · **144 fps** · Median 6,9 ms · P95 7,6 ms · **P99 8,1 ms** (< 16,7 ms Ziel) · Max 9,5 ms · 0 Frames > 16,7 ms · `glError: 0`.
  - **Ultra**: 768 Frames · **96 fps** · Median 10,3 ms · P95 12,3 ms · **P99 13,3 ms** · Max 23,7 ms · 0 Frames > 33,4 ms · `glError: 0`.
- **Menü & Wolken** (`tests/menu-performance.js --profile`, 1708 × 960):
  - Menü bedienbar: **1’770 ms** (Baseline: 2’410 ms, **−27 %**) · Startgebiet bereit: **6’567 ms** (Baseline: 9’237 ms, **−29 %**).
  - Jungfrau · Wolkentürme (Ultra): **97 fps** (Baseline: 92 fps), P95 **12,00 ms** (13,20 ms), P99 **13,30 ms** (14,40 ms).

### POH-Abgleich (`src/flight/poh-calibration.js`, 120 Hz)

- **Abrissgeschwindigkeit `Vs1`**: Alle acht Flächenflugzeuge liegen innerhalb von **0–4 %** der publizierten Referenzwerte (z. B. C172: 46,7 vs. 48 kt; TBM 960: 63,7 vs. 61 kt; A320: 122,5 vs. 122 kt; ASK 21 B: 36,9 vs. 37 kt).
- **Segelflug & Helikopter**: ASK 21 B erreicht in ruhiger Luft eine Gleitzahl von **33,7 : 1** (POH ~34 : 1). H125 schwebt stabil bei **0,00 kt**.
- **Steigraten (SL, Vollgas)**: Bewusst grosszügig abgestimmte Gameplay-Schubwerte (`data.js` unverändert für stabile Karriere-/Platzrunden-Autopiloten): C172 1’413 fpm (POH 730), Pitts 2’608 fpm (2’700), TBM 960 3’521 fpm (2’380), King Air 360 3’780 fpm (2’731), Extra 330LX 5’068 fpm (3’200), A320 5’812 fpm (2’500), CJ4 6’454 fpm (3’854), H125 2’550 fpm (1’850).

## Rückblick auf Version 0.9

Die [Flugplanung](docs/Flugplanung.md) verbindet Start, Streckenflug, Umleitung, Anflug und Abstellen. Die vier Vorschläge lassen sich mit bis zu 24 eigenen Zwischenpunkten pro Strecke ändern. Ein lokales Flugbuch enthält die letzten 40 abgeschlossenen Reisen. Für die TBM stehen in Zürich und Samedan Rollwege bis zum Stand zur Verfügung.

![Geplanter Alpenflug mit Oberalp, Lukmanier und Maloja](docs/Flugplanung.webp)

Die [Skyhawk](docs/Skyhawk.md) hat eine bewegliche Tür und einen geführten Einstieg über den Tritt. TBM und Skyhawk behalten ihre Anzeigen in der Kabine. In beiden [Platzrunden](docs/Platzverkehr.md) teilen sich zwei Maschinen, die eigene TBM und ein Schlepper das Vorfeld. Die [Alpenfront](docs/Wetterfront.md) bewegt sich über ein grösseres Gebiet und bezieht die örtliche Talhöhe ein.

**Prüfungen vom 12. Dezember 2026.** Im abschliessenden lokalen Lauf bestanden 170 Tests. Fünf Live-Tests waren deaktiviert. Build und Formatprüfung gelangen. In Edge erreichte die TBM mit [vereinfachtem Testgelände](docs/Browserflug-09.json) nach 212,77 km und elf Wegpunkten den Stand S5 mit 0,73 m Abstand zum Zielpunkt. Der Browser speicherte die Ankunft im Flugbuch. Im getrennten [Physiktest](docs/Reiseflug-09.json) ergaben sich 212,78 km und ebenfalls 0,73 m. Weitere Browserprüfungen deckten beide Einstiege, die Wetterübergänge und die zwei Platzrunden jeweils bei Tag und Nacht ab.

**Offene Prüfung.** Ein früherer Lauf mit 169 bestandenen Tests einschliesslich Live-Daten endete im anschliessenden Browser-Starttest mit einer Zeitüberschreitung. Die vollständige Prüfreihe blieb offen. Beim beschleunigten Langstreckentest mit Streaming antwortete der Geodienst im Verlauf mit HTTP 403. Die Anfragen wurden gestoppt. Mit dem verfügbaren groben Höhenmodell setzte die TBM vor der Schwelle auf. Seit dem Vorfall werden die ersten Pistenkacheln priorisiert. Im [Test mit verspäteter Kachel](docs/Anflug-Verzoegerung.json) pausierte das Spiel 1’797 m vor der Schwelle und setzte den Flug nach dem Nachladen fort. Der erfolgreiche [Offline-Testflug](docs/Ankunft-Testflug.webp) lässt keine Aussage zur Zuverlässigkeit der Live-Ankunft zu.

[Zu den nächsten Ausbaustufen](#nächste-ausbaustufen)

## Rückblick auf Version 0.8

Die [Skyhawk](docs/Skyhawk.md) hat einen Pilotensitz mit 14 Rundinstrumenten, eigenen Bedienelementen und einem simulierten Bordnetz. Bei der TBM begegnet man in den beiden [Platzrunden](docs/Platzverkehr.md) einer landenden Maschine. Am Rollhalt lässt sich die Weiterfahrt vormerken. Die KI räumt die Piste oder startet bei einem Konflikt durch.

![Landende Citation vor der TBM am Rollhalt in Samedan](docs/S2-Tag.webp)

Die [Alpenfront](docs/Wetterfront.md) verbindet lokal wechselnden Niederschlag, Wolken, Wind, Sicht, Ton und einen Regenbogen. Die [drei Szenen](docs/Flugideen.webp) bringen den Piloten unmittelbar zum See, über die Altstadt oder ins Engadin. [Trams, Fussgänger und Boote](docs/Altstadt.md) beleben die Zürcher Limmat. Die Gebäude blenden über dem bereits sichtbaren Stadtbild ein.

**Prüfungen vom 12. Dezember 2026.** 149 bestandene Modultests einschliesslich Live-Geodaten, Produktionsbuild, zwölf Standardprüfungen in Edge und Formatprüfung. Beim 180°-Schwenk blieben 210 von 210 erfassten Kacheln geladen. Die zusätzlichen Tests decken 14 Zürcher Stadtansichten, die [Fassaden im Anflug](docs/Fassadenwechsel.json), beide Cockpits, 16 Wetteransichten, den Durchflug der Front, Wetterkarte und Szenenauswahl ab. Die TBM kehrte beim [Nachtflug in Zürich](docs/E5-Nacht-08.json) und bei allen drei [Flügen in Samedan](docs/Samedan.md) mit 0,72 bis 0,73 m Abstand zum Zielpunkt an den Stand zurück. Die Platzrunden sind automatisierte und zeitlich beschleunigte Flüge.

[Zu den nächsten Ausbaustufen](#nächste-ausbaustufen)

## Rückblick auf Version 0.7

Die [Platzrunde in Samedan](docs/Samedan.md) verbindet Vorfeld, Piste und sechs Flugabschnitte zu einem Talflug. Im [Nachtflug ab Zürich](docs/Platzrunde.md) und bei den drei Testflügen im Engadin hielt die Rollhilfe innerhalb eines Meters vom Ziel. Flugzeuge und Personen reagieren auf [Hindernisse](docs/Hindernisse.md). Die Bewegungen der acht Flächenflugzeuge im manuellen Modus entstehen aus [Kräften und Drehmomenten](docs/Flugdynamik.md).

Beim [Flug über Zürich](docs/Altstadt.md) sind vier Kirchen, die Limmat und zwei Brücken aus der Nähe erkennbar. Der Wechsel zu detaillierten Dächern verteilt sich auf mehr Bilder. Für die [Wasseroberfläche](docs/Spiegelungen.md) berechnet die zweite Kamera beide Wolkenschichten und Talnebel. Der zusätzliche Aufwand ist auf Ultra bei Nacht besonders spürbar.

**Prüfungen vom 12. Dezember 2026.** 127 Modultests einschliesslich Live-Daten, der Produktionsbuild, die zwölf Standardprüfungen in Edge und die Formatprüfung waren erfolgreich. Beim 180°-Schwenk über dem Zürichsee blieben in diesem Lauf alle 199 erfassten Detailkacheln erhalten. Ergänzende Browserprüfungen umfassen die Platzrunden, die manuell gesteuerte EXTRA, Gebäudekontakte, neun Altstadtansichten, den isolierten Dachvergleich und die Spiegelungen. Ein Vergleichsflug in einer installierten MSFS-Version und ein Abgleich der Flugdynamik mit Flugmessdaten stehen aus.

[Zu den nächsten Ausbaustufen](#nächste-ausbaustufen)

## Rückblick auf Version 0.6

Die [Platzrunde ab E5](docs/Platzrunde.md) verbindet den Rundgang, den Kaltstart, gut zwei Kilometer Rollweg, sechs Flugabschnitte, die Landung, das Einweisen und das Abstellen. Die mit **Z** zuschaltbare Rollhilfe hält vor der Piste und übergibt bei einem Lenkeingriff. Karte, Cockpit und Bodenpfeile verwenden denselben Weg.

![Rückkehr zum beleuchteten Stand E5 in Zürich](docs/E5-Nacht.webp)

Zürich hat ein neu gestaltetes Empfangsgebäude mit Hangar. Je fünf Personen beleben die [Vorfelder in Zürich und Samedan](docs/Flugplatz.md). Die [Bodeneffekte](docs/Gischt.webp) reagieren auf Geschwindigkeit, Nässe und Wind. Die [Hörprobe](docs/Vorfeld-Klang.mp3) gibt die Türmechanik, die Drehzahl des Antriebs und den Übergang zur Aussenansicht wieder.

**Prüfung der Version 0.6 am 12. Dezember 2026.** 93 Modultests einschliesslich der Live-Daten, der Produktionsbuild und die zwölf Standardprüfungen in Edge waren erfolgreich. Die vier [Flugprotokolle](docs/Platzrunde.md#prüfprotokoll) dokumentieren die Rückkehr nach rund 26,5 km bei Tag, Regen und Nacht. Der Testpilot steuert im beschleunigten Browserlauf. Unabhängig davon wurden die Bodenmannschaft in 14 Ansichten, der neue Empfang in sieben Ansichten sowie neun Szenen zu Bodeneffekten geprüft. Die Audioprüfung erfasst das Ausgangssignal im Browser. Ein vollständiger manueller Vergleich auf verschiedenen Rechnern bleibt offen.

## Frühere Messungen für Version 0.5

Vier Bereiche sind seit 0.4 weitergekommen. Die [Stadtansicht](docs/Stadtflug.md) verbindet Luftbilder und detaillierte Häuser über vereinfachte Gebäude. Die [TBM 960](docs/Flotte.md#daher-tbm-960) hat drei Bildschirme, einen ziehbaren Leistungshebel, ein simuliertes Bordnetz und einen animierten Einstieg. In [Zürich und Samedan](docs/Flugplatz.md) lässt sich der Flug am Standplatz beginnen. Eine tiefe zweite Wolkenschicht, überarbeitete Wolkenunterseiten und [Talnebel](docs/Samedan-Nebel.webp) verändern den Eindruck im Engadin.

Die Gesamtprüfung hat 72 Modultests mit Live-Daten, den Produktionsbuild und zwölf Browserprüfungen bestanden. Auf dem Testserver erreichte die TBM ab Standplatz in Zürich nach 2’097,1 m und in Samedan nach 168,0 m die Pistenmittellinie. Die getrennt gestartete Übungsrunde führte in Zürich durch sechs Wegpunkte zur Landung mit 561 ft/min und zum Abstellen. Die beiden Strecken sind seit 0.6 zu einer durchgehenden Runde in Zürich verbunden.

Die [Messwerte](docs/Stadtflug.md) dokumentieren das Nachladen der Stadtmodelle. Die zwölf Stadtflüge zeigen, dass alle 2’060 beim Schwenk gezählten Detailkacheln erhalten blieben. Bei 44 späten Detailpaketen auf gedrosselten Verbindungen waren die vereinfachten Gebietskacheln bereits eingeblendet. Ein einzelnes Bild benötigte im längsten Fall 180,5 ms. Die vollständigen Messungen stehen im [Stadtflugbericht](docs/Stadtflug.md).


## Funktionsumfang in 0.9

| Bereich | Spielbar und geprüft | Offen |
| --- | --- | --- |
| Flotte | Neun reale Vorbilder, bewegliche Steuerflächen, passende Antriebe und Fahrwerke, Kaltstart für motorisierte Muster, eigenständige Cockpits in TBM und C172 | Bedienabläufe für sieben weitere Muster, Einstieg und durchgehende Innenmodelle ausserhalb von TBM und Skyhawk |
| Steuerung | Acht Flächenflugzeuge mit Trägheit um drei Achsen, Auftriebsverlust pro Flügelabschnitt, Masse, Schwerpunkt und Bodeneffekt im manuellen Flug | Kalibrierung mit Messdaten, einzelne Lastpositionen, radweise Bodenkräfte, Rotorströmung |
| Pilot | Rundgang und Aussteigen im Stand, begehbare Innenräume, Sprung mit manuellem oder assistiertem Schirm, Gehen nach der Landung | Durchgehende Figur, frei begehbare Treppe und vollständige Interaktion mit dem Flugzeug |
| Atmosphäre | Zwei Wolkenschichten, Talnebel, ziehende Schauer, Regenbogen, Gewitter, Nacht, Lichter, Geländeschatten, 171 Seeobjekte mit Ufermasken und gespiegelter Umgebung | Unabhängige Wettergebiete, flächendeckendes Talmodell, Live-Wetter, durchgängige Wasserphysik |
| Stadt | Gebäudebezogene Farben und Materialien, Dachaufbauten, beleuchtete Fenster und Vorausladen mit weichen Übergängen, vier Zürcher Kirchen, zwei Brücken, Fluss und Stege, Kollisionen an Detailmodellen | Einzelne Kontursprünge, weitere ortstypische Fassaden und Brücken, Anschluss an die Uferwege |
| Bewegung | Eigene und fremde Kondensstreifen, simulierter Flugverkehr, Autos, Schiffe, Trams, Fussgänger, zwei KI-Szenarien mit Landung, Rollweg, Pushback und Start, reagierende Gepäckzüge, Einweiser und parkende Flugzeuge | Kreuzungen, weitere Brückendecks, Fahrpläne, dynamische Rollfreigaben und Funk |
| Klang | Lastabhängige Stereosynthese, Tür, Treppe, Fahrwerk, Bremsen, Kabinendämpfung, Vorbeiflug, Regen und Donner, getrennte Lautstärken | Aufnahmen je Antrieb und Lastzustand, akustische Reflexionen |
| Reise | Neun Flugplätze, vier Vorschläge, Wegpunkte, Höhenprofil, Tank und Zuladung, Umleitung und Flugbuch | Realistische Reserven, Funk- und Anflugverfahren, belastbare Ankunft bei langsamer Verbindung |
| Kontakt | Beim schweren Aufprall zerfällt das tatsächliche Aussenmodell. Rotation, Abprallen, Rutschen, Staub, Funken und ein treibstoffabhängiger Feuerball werden sichtbar. | Die Bauteile sind starre Gruppen. Materialbruch, Kraftstoffverteilung und Feuerverlauf sind künstlerisch vereinfacht. |

### Frühere Messungen für Version 0.4 am 12. Dezember 2026

**Zürichsee** auf Hoch, mit festem Blick vom See in Richtung Stadt. Ein Durchlauf lud 2’889 Gebäude in 210 Kacheln. Bei einer 180°-Drehung mit Rückkehr nach 1,13 Sekunden blieben 210 von 210 vollständig eingeblendeten Kacheln erhalten. Das ist eine Prüfung der Wiederverwendung. Beim ersten Laden über ein langsames Netz kann ein Quartier weiterhin verspätet erscheinen. Die Grenzen von 94, 210 und 346 Kacheln für Leistung, Hoch und Ultra betreffen die laufende Auswahl. Der Zwischenspeicher hält zusätzlich zuletzt sichtbare Kacheln für Kurven und Übergänge.

**Anflug zur Innenstadt** mit der Testkamera in Edge ohne sichtbares Browserfenster, RTX 3080, vorhandenes Browserprofil und 16 Sekunden Messzeit. Die Kamera bewegt sich mit 105 m/s auf die Stadt zu. Die Entfernungen sind horizontal vom Standort zur Mitte der neu hinzugekommenen Kachel gemessen. Der Wert sagt nichts darüber aus, ob einzelne Gebäude durch andere verdeckt sind.

| Durchlauf | Kacheln neu | Nächste beim Eintreffen | Unter 450 m | Median | 95. Perzentil | Maximum |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Hoch, 1190 × 724 vor der Anpassung am Stadtrand | 160 | 1105 m | 0 | 6,9 ms | 9,1 ms | 61,3 ms |
| Ultra, 2560 × 1440 vor der Anpassung am Stadtrand | 207 | 1292 m | 0 | 14,5 ms | 21,9 ms | 28,8 ms |
| Ultra, nach Anpassung der Reichweite | 202 | 1328 m | 0 | 9,1 ms | 25,9 ms | 589 ms |
| Ultra, mit begrenztem Fortschritt pro Bild | 209 | 1346 m | 0 | 7,8 ms | 14 ms | 24,6 ms |

Im dritten Durchlauf trat ein langer Aussetzer auf. Seine Ursache bleibt offen. Die Zeit für die Übergänge läuft jetzt pro Bild maximal 70 ms weiter. Der Einblendwert pro Kachel ändert sich um höchstens acht Prozentpunkte pro Renderbild. Im letzten Durchlauf mit 1874 Bildintervallen erfasste die Prüfung 0 Sprünge von mehr als 16 Prozentpunkten zwischen zwei Stichproben. Die Prüfung erfasst den Übergang der Kachel, keine Pixelunterschiede der gesamten Szene. Ein erneuter Test mit leerem Browserprofil und begrenzter Bandbreite steht aus.

[Anflug in 1440p](docs/Zuerich-Anflug.webp) · [Ufer bei Tag](docs/Zuerichsee-Tag.webp) · [Quartier im Tiefflug](docs/Zuerich-Quartier.webp) · [Nacht](docs/Zuerichsee-Nacht.webp) · [Wolkentürme](docs/Wolkentuerme.webp) · [Verkehr](docs/Kondensstreifen.webp) · [Hörprobe](docs/Klangprobe.mp3)

**Flugzeuge** im rechtwinkligen Blick auf die Markierung. Die Bildprüfung in Edge ergab auf der Tragfläche [283 × 283 Pixel](docs/Schweizerkreuz.webp), am Seitenleitwerk 196 × 197 Pixel. Bei schrägem Blick verkürzt die Perspektive die sichtbaren Arme. [Tragfläche](docs/Tragflaeche.webp) · [Fahrwerk](docs/Fahrwerk.webp) · [Triebwerk](docs/Triebwerk.webp)

**Funktionsprüfung** mit 57 erfolgreichen Modultests einschliesslich der Live-Prüfungen, Produktionsbuild und zwölf Browserprüfungen. Die zusätzliche Szenenfolge prüfte 13 Kombinationen aus Höhe, Ort, Wetter und Qualitätsstufe. Die beschleunigte Übungsrunde erreichte alle sechs Wegpunkte, die Auswertung und das Abstellen. Der aufgezeichnete Durchlauf ergab eine Sinkrate von 572 ft/min und einen auf 0,0 m gerundeten Abstand von der Mittellinie. Der letzte Eingriff an der Fernsicht wurde anschliessend mit Modultests, Build und erneutem Zürichsee-Test geprüft.

**Prüfablauf** mit `$env:LIVE='1'` und `npm.cmd run verify`. Die Szenenfolge über dem Brienzersee läuft separat mit `npm.cmd run scenery-test`. Für das Nachladen im schnellen Tiefflug gibt es `$env:FLYOVER='1'` und `npm.cmd run night-test`. Ergebnisse und Bilddateien entstehen lokal, die Flugsteuerung für die Messfahrten ist nur auf dem Testserver aktiv.

[Auswahl](docs/Interlaken.webp) · [Seeüberflug](docs/Brienzersee.webp) · [Kabine](docs/Kabine.webp) · [Fallschirm](docs/Fallschirm.webp) · [Aufprall](docs/Aufprall.webp) · [Endanflug](docs/Endanflug.webp) · [Abgestellt](docs/Abgestellt.webp)

## Nächste Ausbaustufen

Schlanke Roadmap für verbleibende Punkte nach Version 0.12.

| Priorität | Arbeit | Kriterium für die Abnahme |
| --- | --- | --- |
| 1 · Systemtiefe | Eigenständige Bordsysteme, Checklisten und Einstiege für die übrigen sechs Muster über TBM, Skyhawk und CJ4 hinaus. | Konsistente Stromkreise, Schalter und Warnlampen je Flugzeugtyp. |
| 2 · Multi-Traffic-ATC | Mehrere konkurrierende KI-Flüge mit dynamischen Rollfreigaben, Warteschleifen und Staffelungen jenseits der beiden festen Platzrunden. | Zwei+ KI-Maschinen teilen sich Pisten mit Warten, Durchstarten und Weiterrollen. |
| 3 · Wetter & Live-Daten | Unabhängige regionale Wetterzellen, dichteres Talnebelmodell und optionaler Live-Verkehr mit sauberem Offline-Fallback. | Durchgehende Flüge über mehrere Täler ohne abrupte Sichtwechsel oder Aussetzer. |
| 4 · Audio-Proben | Aufnahmen je Antrieb und Lastzustand als optionale Samples über den bestehenden Stereo-Loop-Layern sowie Tal-Reflexionen. | Hörbare akustische Kulisse zwischen Vorfeld, Cockpit und engem Alpental. |
| 5 · Strikteres TypeScript | Schrittweiser Übergang auf `strictNullChecks` / `.ts` in den Kernmodulen. | `npm run typecheck` fehlerfrei mit schärferen Prüfregeln. |

### Qualitätsmessung über alle Stufen

Den Zielrechner mit GPU, Treiber, Bildschirmauflösung und Browser dokumentieren. Dieselben Szenen bei leerem und gefülltem Cache wiederholen. Als Arbeitsziel für Hoch bei 1440p sind 60 Bilder pro Sekunde vorgesehen. Median, 95. Perzentil der Bildzeit, längste Unterbrechung, Speicherbedarf und übertragene Daten getrennt melden. Die [Messungen auf der RTX 3080](docs/Stadtflug.md) decken zwei 16-sekündige Anflüge mit fester Blickrichtung ab. Auf Ultra mit 2’560 × 1’440 Pixeln lag das 95. Perzentil bei 13,1 ms, der längste Bildabstand bei 18,7 ms. Ein Nachweis über einen ganzen Flug mit wechselndem Wetter und ohne störende Aussetzer steht noch aus.

## Rückblick auf Version 0.1 und 0.2

Die damaligen Arbeitsnamen und Testergebnisse beziehen sich auf frühere Entwicklungsstände. Aktuelle Flugzeuge und Tasten stehen in der [Anleitung](README.md).

### Reihenfolge und Abnahme

| Schritt | Umsetzung | So lässt sich das Ergebnis prüfen |
| --- | --- | --- |
| 1 · Höhen und Flugverhalten | Höhenbezug des Geländes mit drei Flugplätzen abgleichen. Rotation erst mit ausreichender Fahrt. Helikopter, Gleitflug, Strömungsabriss und harte Landung gesondert testen. | Zürich, Samedan und Bern liegen im Test höchstens fünf Meter neben der gerundeten Schwellenhöhe. Im Stillstand bleibt der Rumpf waagrecht. Die Tests für alle Muster laufen durch. |
| 2 · Pisten und Landungen | Auf den neun ausgewählten Flugplätzen die Oberfläche und Markierungen an der Pistenachse ausrichten. Beim Aufsetzen Sinkrate und Abweichung von der Mittellinie auswerten. | Ein Anflug auf Zürich zeigt die Piste und die Achse. Eine weiche Landung liefert eine Auswertung. Ein harter Aufprall beendet den Flug. |
| 3 · Tiefflug | Echte Gebäudedaten aus swissBUILDINGS3D für den Nahbereich ergänzen. Dekodierung ausserhalb des Renderthreads und begrenzter Speicher. | Bei einem Tiefflug oder Pistenstart werden Gebäude mit eigener Geometrie geladen. Die Einstellung lässt sich abschalten. Ein Ausfall der Gebäudequelle lässt das Gelände nutzbar. |
| 4 · Bild und Bedienung | Wolkenartefakte und überlagerte Hinweise beheben. Einstellungen, Datenfehler, Pause und Rückkehr zum Menü testen. | Startseite, Flug, Karte, Cockpit und Pause im gebauten Projekt in Edge prüfen. |
| 5 · Auslieferung | Automatische Tests, lokaler Start, Bedienung und Grenzen dokumentieren. | Produktionsbuild, Modultests und Browserdurchlauf sind reproduzierbar. |

### Qualitätsziel

Der Renderer verwendet WebGL2 direkt. Der Geländedienst, die Luftbilder und die optionale Gebäudeschicht werden bei Bedarf geladen. Begrenzte Sichtweite, Anfragen und Zwischenspeicher halten den Datenverbrauch unter Kontrolle. Für jedes Ergebnis werden Spielsimulation und Eignung zur realen Navigation klar getrennt.

### Stand am 12. Dezember 2026

Die fünf Schritte der Version 0.1 sind in der lokalen Fassung umgesetzt. Der damalige Prüflauf mit aktiviertem Live-Test bestand aus 23 Modultests, dem Produktionsbuild und zwei Browserdurchläufen in Microsoft Edge. Die folgenden Ergebnisse beziehen sich auf diese Testläufe.

1. Die Kachelwerte an den Startpositionen lagen in Zürich bei 422,15 m, in Samedan bei 1706,97 m und in Bern bei 509,04 m. Die Abweichungen von den gerundeten Vergleichshöhen blieben unter zwei Metern. Alle acht Flugmodelle hielten einen simulierten Reiseflug von 60 Sekunden durch.
2. Die Geometrietests prüften die Achsen aller neun Pisten. Die Landetests deckten ein sanftes Aufsetzen, Bremsen, zu hohe Sinkrate und fehlendes Fahrwerk ab. Der Browserdurchlauf zeigte [Abheben in Zürich](docs/Zuerich.webp) und separat den Beginn des Landeanflugs. Die Aufsetzprüfung erfolgte im Physiktest.
3. Die optionale Nahbereichsdarstellung umfasst Gebäude sowie ab der Stufe Hoch auch instanzierte Bäume. Im Starttest von Version 0.1 wurden 66 Gebäude- und 62 Vegetationskacheln angefordert. Der Test reagiert auch auf Dekodierfehler. Das reale Datenvolumen hängt von Sicht, Flughöhe und Zwischenspeicher ab.
4. Die Browserprüfungen umfassten die acht Modelle, Kameras, Instrumente, Karte, Wetterwechsel, die Ortssuche, Pause, den Wechsel des Fluggebiets und eine simulierte HTTP-403-Antwort. Nach einer solchen Antwort stoppt das Programm weitere Dienstanfragen.
5. Die [Anleitung](README.md), der Doppelklick-Start unter Windows, der Produktionsbuild in `dist` und die Tests unter `tests` liegen im Projekt.

### Version 0.2 · Falke T6 und Übungsrunde Zürich

Der Falke T6 ist das erste Referenzflugzeug. Im [3D-Cockpit](docs/Cockpit.webp) kann der Pilot den Kopf bewegen und die Instrumente näher betrachten. Zehn Schalter und ein Regler lassen sich anklicken. Die Simulation koppelt die Motorleistung an den Hochlauf und die Treibstoffversorgung. Steuerflächen, Klappen, Fahrwerk und Federbeine bewegen sich am Aussenmodell. Der [Kaltstart](docs/Kaltstart.webp) und die Checklisten stehen auf allen neun ausgewählten Pisten zur Verfügung.

Die fiktive Zürcher Übungsrunde führt in sechs Abschnitten zurück zur Piste 16. Karte und Fluginstrumente zeigen die Ziele. Die Software bewertet das Aufsetzen und wartet anschliessend auf das Abstellen. Die Runde startet und endet auf der Piste. Im Cockpit ist der Blickpunkt an den Sitz gebunden. Mit U wechselt man zum [Rundgang am Boden](docs/Rundgang.webp). Der freie Bereich ist auf 24 m um den abgestellten Falke begrenzt. Ein durchgehendes Einsteigen und Parkpositionen auf dem Vorfeld bleiben offen.

Der Prüflauf mit `$env:LIVE='1'` und `npm.cmd run verify` umfasste 28 bestandene Modultests, den Produktionsbuild und drei erfolgreiche Browserdurchläufe in Edge.

- Der Physiktest führt die vollständige Runde mit simulierten Steuereingaben auf einer Ebene und mit dem Höhenprofil aus elf echten Geländekacheln durch. Im zweiten Durchlauf setzte der Falke 392 m hinter der Schwelle mit 509 ft/min auf. Beide Durchläufe endeten nach dem Abbremsen mit gesetzter Parkbremse und ausgeschaltetem Motor. Der Test prüft auch, dass ein vorzeitiges Aufsetzen keinen Erfolg auslöst.
- Der Cockpittest prüft die Auswahl der Übung, die Wegpunktanzeige, den Rundgang, die Schalter mit der Maus, den Hochlauf, die Checkliste, den Massstab der Cockpitkarte, die Fahrwerksperre am Boden, das Abheben und die Pause.
- Der separate Test `npm.cmd run circuit-test` hat eine durchgehend gerenderte Runde im Browser mit gestreamtem Gelände absolviert. Ein Testprogramm erzeugt Steuereingaben und beschleunigt die Zeit. Im ersten erfolgreichen Durchlauf zeigte die Auswertung 568 ft/min und gerundet 0,0 m Abstand von der Mittellinie. [Endanflug](docs/Endanflug.webp) und [Abstellen](docs/Abgestellt.webp) wurden im Browser aufgenommen. Die Messung ist keine Leistungsprüfung in Echtzeit.
