# swisstopo open-data endpoints: verified reference

Verified 2026-12-07 with curl (`Origin: http://localhost:5173`, UA `fsim-research/0.1`). Legend: **[V]** = verified by a real request or by parsing real bytes. **[I]** = inferred. **[U]** = unverified or guess.

All endpoints below returned `Access-Control-Allow-Origin: *`. Every one is anonymous (no key). WebGL texture uploads need `crossOrigin="anonymous"` or `fetch` with `mode:"cors"`. That works because the header is `*`.

Main docs: https://docs.geo.admin.ch/ (machine-readable index: https://docs.geo.admin.ch/llms.txt, each page has a `.md` twin, e.g. `/visualize-data/terrain-service.md`).
Note: the `.md` pages have their code blocks and URL examples stripped. The real URLs were found by probing.

---------------------------------------------------------------------

## 0. Summary table

| Need | URL template | Status |
|---|---|---|
| Orthophoto | `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg` | [V] 256 px JPEG, z0..z20, XYZ |
| Terrain | `https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/20250101/{z}/{x}/{y}.terrain` | [V] quantized-mesh 1.0, TMS, z0..z18 |
| Terrain layer.json | `https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/layer.json` | [V] |
| Buildings 3D Tiles | `https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json` | [V] nested external tilesets, b3dm + Draco |
| Vegetation | `https://3d.geo.admin.ch/ch.swisstopo.vegetation.3d/v1/tileset.json` | [V] cmpt/i3dm instanced trees |
| Bridges, cable cars | `https://3d.geo.admin.ch/ch.swisstopo.swisstlm3d.3d/v1/tileset.json` | [V] b3dm + Draco |
| Place names | `https://3d.geo.admin.ch/ch.swisstopo.swissnames3d.3d/v2/tileset.json` | [V] 3D Tiles 1.1, GLB point labels |
| Vector tiles | `https://vectortiles.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0/{z}/{x}/{y}.pbf` | [V] MVT, gzip, z0..z14 only |
| TileJSON | `https://vectortiles.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0/tiles.json` | [V] (`metadata.json` also works) |
| DEM rasters | STAC `https://data.geo.admin.ch/api/stac/v1/collections/ch.swisstopo.swissalti3d/items?bbox=...` | [V] COG GeoTIFF 0.5 m and 2 m, LZW, CORS + Range OK |

Surprises:
- Terrain tiles are **not gzip-encoded**. They are raw quantized-mesh and big: 90 to 540 KB per tile.
- Missing terrain tiles return **HTTP 403** (S3 AccessDenied XML), not 404. The same applies to terrain or 3D Tiles paths that do not exist.
- The undated buildings `tileset.json` now points to a **new 20261116 revision**, which is newer than the one listed in the docs (20260520).
- Buildings are Draco-compressed, so a Draco decoder (WASM) is mandatory. The vegetation trees are Draco too.
- Heights across all swisstopo layers are Swiss orthometric (LN02-like), placed in the ellipsoidal height slot. See section 8.
- The vector tiles stop at z14. There is no overzoom unless the client does it.

---------------------------------------------------------------------

## 1. SWISSIMAGE orthophoto (WMTS / XYZ)

**URL [V]:** `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg`
- It is plain XYZ: z/x/y, y counted from the north (Google/OSM scheme), and `{z}/{x}/{y}` fills the `TileMatrix/TileCol/TileRow` slots. Verified by the Interlaken tile numbers below.
- The `Time` slot is `current`. It is the `<Default>` in the capabilities (https://wmts.geo.admin.ch/EPSG/3857/1.0.0/WMTSCapabilities.xml, 1.78 MB, ACAO `*`). The docs warn that tiles may change without a new Time value, so cache with care.
- The WMTS layer id `ch.swisstopo.swissimage` is the "SWISSIMAGE Hintergrund" mosaic. Its capabilities TileMatrixSet is `3857_20`, so it is defined to z20.
- Tile size: **256x256 JPEG** [V] (`file` reports 256x256, baseline, 3 components).
- Bounds (capabilities WGS84BoundingBox): lon 5.140242..11.47757, lat 45.398181..48.230651. Outside Switzerland it is SPOT5 satellite imagery at 5 m.

Samples near Interlaken (lon 7.85, lat 46.68), all `200 image/jpeg`, `Access-Control-Allow-Origin: *`, `Accept-Ranges: bytes`, no Content-Encoding:

| z | x/y | bytes |
|---|---|---|
| 14 | 8549/5783 | 30011 |
| 17 | 68394/46271 | 25000 |
| 18 | 136788/92543 | 23225 |
| 19 | 273576/185087 | 21644 |
| 20 | 547152/370174 | 19043 |
| 21 | 1094304/740348 | **400** (not defined) |

**Max zoom = 20** [V] (z21 returns 400). The z19 and z20 tiles are served and are not stretched to a 256 px blank. Native resolution is about 10 cm, which is about 0.10 m/px at 46.7 N on z20. The abstract says the yearly *download copy* of the pyramid only goes to z18.
Other headers: `Access-Control-Allow-Methods: GET, HEAD, OPTIONS`, `Access-Control-Allow-Headers: Content-Type, Authorization, x-requested-with, Origin, Accept`.
Alternatives [U]: LV95 (EPSG:2056) and 4326 WMTS exist (see the docs), but 3857 is the easy one for XYZ tiling.

---------------------------------------------------------------------

## 2. Terrain: Cesium quantized-mesh

Docs: https://docs.geo.admin.ch/visualize-data/terrain-service.md

**Old host is dead:** `terrain100.geo.admin.ch` does not resolve (curl code 000) [V].

### 2.1 layer.json [V]

| URL | content | notes |
|---|---|---|
| `https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/layer.json` | the latest manifest, 314 B, `application/json` | `tiles` = `["20250101/{z}/{x}/{y}.terrain?v={version}"]` (relative to `.../v1/`) |
| `https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/20250101/layer.json` | same fields, 304 B (content-type served as `application/vnd.quantized-mesh`) | `tiles` = `["{z}/{x}/{y}.terrain?v={version}"]` (relative to `.../v1/20250101/`) |
| `https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/20201203/layer.json` | older publication, gzip, 11.6 KB | **has the full `available` array for z0..z16** |

Contents of the 20250101 `layer.json` [V]:
```json
{"attribution":"","bounds":[-180,-90,180,90],"description":"","extensions":["metadata","octvertexnormals"],
 "format":"quantized-mesh-1.0","maxzoom":18,"metadataAvailability":10,"minzoom":0,"name":"",
 "projection":"EPSG:4326","scheme":"tms",
 "tiles":["20250101/{z}/{x}/{y}.terrain?v={version}"],"version":"1.43646.0"}
```
- `scheme: tms`, geographic EPSG:4326 tiling, **z0 has 2 tiles x 1 tile** (global-geodetic). Do not flip y.
- There is **no `available` array** in the new layer.json. Availability is carried in the **`metadata` extension of the tiles** (`metadataAvailability: 10`).
- **No `watermask`**. Extensions are only `metadata` and `octvertexnormals`.
- Available publication times per the docs: `20201203`, `20250101` [V both resolve]. `v={version}` is only a cache-buster. Not needed in practice (the tile loads without it [V]).
- The 20201203 layer.json is the useful one for a coverage map. Fields [V]: `tilejson 2.1.0`, `scheme tms`, `projection EPSG:4326`, `version 3924.0.0`, `available` has 17 entries (z0..z16). Each entry is a list of rectangles `{startX,startY,endX,endY}`, e.g. z10 has 5 rectangles, z15 has 358, z16 has 742. Its tiles are older data, but the coverage footprint of the older set shows where tiles exist. Coverage at z17/z18 is in the 20250101 tile metadata (see 2.3).

### 2.2 Tile URL, tile math, headers [V]

`https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/20250101/{z}/{x}/{y}.terrain`
(the docs' example is `.../v1/20250101/11/2130/1550.terrain?v=1.43646.0`)

Tile index (TMS, geodetic): `x = floor((lon+180)/360 * 2^(z+1))`, `y = floor((lat+90)/180 * 2^z)`. y counts **from the south**. The tile span is `180/2^z` degrees in both axes. Verified: Matterhorn (7.6586, 45.9766) maps to 12/4270/3094. That tile has maxHeight 4477.34, which is the Matterhorn summit.

Response headers: `HTTP 200`, `Content-Type: application/vnd.quantized-mesh`, **no Content-Encoding** (even with `Accept-Encoding: gzip`), `Access-Control-Allow-Origin: *`, `Vary: Origin`, `Cache-Control: max-age=10800,public`, ETag, `Accept-Ranges: bytes`, served by CloudFront/S3. The bytes are raw (first byte `be dd dc 4c ...` is the double of `center.x`), so you do not need to gunzip.

Sizes of real tiles near the Matterhorn:

| z/x/y | bytes | vertices | triangles | geometricerror (m) |
|---|---|---|---|---|
| 0/0/0 | 4527 | 214 | 392 | 77830 |
| 5/33/24 | 3475 | | | 2465 |
| 10/1067/773 | 90276 | 4286 | 8430 | 77.06 |
| 12/4270/3094 | 272056 | 13623 | 27095 | 19.27 |
| 14/17081/12376 | 540510 | 27057 | 53907 | 4.82 |
| 16/68324/49507 | 434963 | 21796 | 43303 | 1.20 |
| 17/136648/99015 | 127719 | 6427 | 12599 | 0.60 |
| 18/273297/198030 | 210601 | 10599 | 20800 | 0.0376, `"leaf":true` |
| 19/546595/396060 | 111 B XML | | | **403** (maxzoom is 18) |

Typical tile ~ 100 to 540 KB, so a flight sim will want to cap the depth and budget the bandwidth.

### 2.3 Availability and the world outside Switzerland [V]

- **Missing tile gives HTTP 403** `application/xml` `<Error><Code>AccessDenied</Code>` (111 bytes). It is not 404 and not an empty tile.
- Tiles exist at z0..z4 globally (z0 tile is a whole-earth mesh, 4.5 KB). Coverage beyond that is regional:
  - z8: 8/269/196 and 8/265/195 return 200. 8/270/199 returns 403. 7/130/97 returns 403.
  - z6: 6/65/48 and 6/66/48 return 200. 6/64/48 returns 403.
  - A buffer around Switzerland has coarse real terrain: Milan 10/1076/770 (200, 5.7 KB, 289 vertices, heights 42 to 43 m, i.e. the plain). Freiburg i.B. 12/4274/3140 (200, 667 B, 26 vertices, 230..448 m). Lake Constance 12/4304/3132 (200, 1.1 KB, 48 vertices).
  - Far away: Paris 8/259/197 returns 403. Munich 10/1089/785 returns 403. Test tile 12/4000/2000 returns 403.
- In practice: request lazily, treat 403 as "no data", and fall back to the parent tile (or flat sea level). Do not retry 403 (the docs say stop on 403, which here is also the "missing" signal. Cache the negative result per tile).
- Tile metadata extension carries `available` for descendants only at tiles z0 (levels z1..z4) and z10 (levels z11..z18 under that tile). Tiles at z5..z9 and z11..z18 carry no `available`. So per-tile availability is only self-contained from z10 down. z5..z9 coverage has to come from probing or from the 20201203 layer.json. [V] by parsing z0, z5, z6, z10, z12, z14, z18 tiles.

### 2.4 Quantized-mesh 1.0 byte layout (little endian) [V: parsed by hand against real tiles]

```
Header (88 bytes)
  double CenterX, CenterY, CenterZ        // ECEF (WGS84) tile centre, metres
  float  MinimumHeight, MaximumHeight     // metres
  double BoundingSphereCenterX, Y, Z      // ECEF
  double BoundingSphereRadius
  double HorizonOcclusionPointX, Y, Z     // ECEF scaled space
uint32 vertexCount
uint16 u[vertexCount]   // zig-zag delta coded: u[i] = u[i-1] + zigzagDecode(v)
uint16 v[vertexCount]   // same
uint16 height[vertexCount] // same
//  decoded range 0..32767.   u: west->east, v: south->north
//  heightMetres = Min + h/32767 * (Max - Min)
// pad to 2 bytes (vertexCount<=65536) or 4 bytes (else)
uint32 triangleCount
uint16|uint32 indices[triangleCount*3]   // high-water-mark encoded
//   decode: code=idx[i]; idx = highest - code; if (code==0) highest++
uint32 westVertexCount;  idx[westVertexCount]    // then south, east, north
// extensions (until EOF): { uint8 extensionId; uint32 extensionLength; payload }
//   id 1 = octvertexnormals: 2 bytes per vertex (oct-encoded normals, vertexCount*2 bytes) [V sizes match]
//   id 4 = metadata: uint32 jsonLength + UTF-8 JSON
//        { "geometricerror": 19.27, "surfacearea": 2.4e7, "leaf": true?,
//          "available": [ [ {startX,startY,endX,endY}, ... ], ... ] }   // only on z0 and z10 tiles
```
Parsed sample (12/4270/3094): minH 2050.0, maxH 4477.34, bounding-sphere radius 3008 m, 13623 vertices, 27095 triangles, edges W/S/E/N = 53/44/25/31, extension ids [1 (27246 B), 4 (74 B)], file end exactly at EOF. The index maximum equals vertexCount-1, so the high-water-mark decode is right. Vertex u,v are in the tile's lon/lat rectangle (lon = west + u/32767 * tileWidthDeg, lat = south + v/32767 * tileHeightDeg).
Heights decoded from the Matterhorn tile are 2050 to 4476.75 m, so the top matches the summit.

---------------------------------------------------------------------

## 3. 3D Tiles (buildings, vegetation, bridges and cable cars, names)

Docs: https://docs.geo.admin.ch/visualize-data/3d-tiles.md. Host `3d.geo.admin.ch`, pattern `/{layerName}/{version}/[{time}/]tileset.json`. All return ACAO `*`. tileset.json is served `gzip` or `br` when asked (the bodies decode as JSON) or raw. Tile payloads (b3dm/i3dm/glb) are not content-encoded.

| layer | version | latest tileset | dated revisions (docs) |
|---|---|---|---|
| swissBUILDINGS3D | v1 | `.../ch.swisstopo.swissbuildings3d.3d/v1/tileset.json` | 20260520, 20251121, 20240918, 20230303 (actual undated root now serves **20261116**) |
| vegetation | v1 | `.../ch.swisstopo.vegetation.3d/v1/tileset.json` | 20240412, 20250728 |
| swissTLM3D (bridges, cable cars) | v1 | `.../ch.swisstopo.swisstlm3d.3d/v1/tileset.json` | 20260520, 20250501, 20240224, 20230303 |
| swissNAMES3D | **v2** | `.../ch.swisstopo.swissnames3d.3d/v2/tileset.json` | 20260817 |

### 3.1 swissBUILDINGS3D [V]

- `v1/tileset.json` (1759 B): `asset.version "1.1"`, root geometricError 4579.38, `refine ADD`, **box** bounding volumes (ECEF OBB), two children that are **external tilesets**: `20261116/sb2_0/tileset.json` (geometricError 4579) and `20261116/sb3_0/tileset.json` (3017). `sb2_0` is swissBUILDINGS3D 2.0, `sb3_0` is 3.0 (the STAC collection `ch.swisstopo.swissbuildings3d_3_0` is labelled "3.0 Beta"). Interlaken and Zurich resolve to `sb3_0`. `sb2_0` has a different footprint (lat 45.87..47.22).
- Each sub-tileset is `asset.version "1.0"`, **region** bounding volumes, geometricError, `refine ADD`. They chain further external tilesets: `sb3_0/tileset.json` -> `tileset4.json` -> `tileset1.json` -> `.../11/891/890.b3dm`. Depth up to about 12. A client has to implement nested external tilesets, with the base URL changing at each hop (URIs are relative to the *referencing* tileset).
- Older dated revision `20260520/tileset.json`: 293 KB, 1100 tile nodes, content = 545 `b3dm` + 6 external `json`.
- Leaf tiles have `geometricError 0`. Leaf b3dm example near Interlaken: `https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/20261116/sb3_0/11/891/890.b3dm` (5460 B, `binary/octet-stream`, ACAO `*`, `Cache-Control: max-age=10800`). URL pattern is `{time}/sb3_0/{z}/{x}/{y}.b3dm`. Take actual URIs from the tilesets, do not synthesise.
- Also `.../v1/20261116/tileset.json` exists and is the 1.1 root that the undated URL serves (uses `sb2_0/` and `sb3_0/` children).

**b3dm header (28 bytes, little endian) [V]:**
```
char[4] magic = "b3dm"; uint32 version = 1; uint32 byteLength;
uint32 featureTableJSONByteLength; uint32 featureTableBinaryByteLength;
uint32 batchTableJSONByteLength;   uint32 batchTableBinaryByteLength;
then: featureTable JSON (space padded) | FT binary | batchTable JSON | BT binary | GLB (starts at 28+sum, 8-byte aligned)
```
Sample leaf: `b3dm 1 5460 | ftJSON 92 | ftBin 0 | btJSON 736 | btBin 0`, then `glTF` v2, length 4604 (JSON chunk 2392 B, BIN chunk 2184 B).
- Feature table: `{"BATCH_LENGTH":1,"RTC_CENTER":[4342531.74,598746.44,4617451.73]}`. **RTC_CENTER is present** (ECEF metres, and it lies on the ellipsoid at height 0 under the tile). Add it to the glTF vertex positions after applying the node matrices. A glTF Y-up to Z-up fix is still applied before adding RTC_CENTER (Cesium convention): the node translation (378.3, 405.0, -52.2) gives (x, -z, y) = (378.3, 52.2, 405.0), and RTC + that lands exactly at the batch-table Lat/Lon (46.680271, 7.850420). [V by computation]
- Batch table (JSON, one entry per building): `DACH_MAX, DACH_MIN, EGID, GELAENDEPUNKT, GESAMTHOEHE, Height, Latitude, Longitude, OBJEKTART ("Gebaeude Einzelhaus"), ERSTELLUNG_JAHR, HERKUNFT, ...`. So attributes can be read per building.
- glTF JSON: `asset.generator "glTF-Transform v3.10.1"`, 1 node (translation + rotation quaternion), 1 mesh with 2 primitives (mode 4 = triangles) with attributes `NORMAL, POSITION, _BATCHID` plus `indices`, accessors 8, bufferViews 2 (both Draco), `extensionsUsed` AND `extensionsRequired` = **`["KHR_draco_mesh_compression"]`**. No images, no textures: **untextured**, flat colours via `pbrMetallicRoughness.baseColorFactor` (e.g. [0.886,0.851,0.565] walls, [0.812,0.247,0.247] roof), `doubleSided true`, `metallicFactor 0`, `roughnessFactor 0`. No KTX2, no meshopt. So you need a Draco decoder. Draco attribute ids inside `KHR_draco_mesh_compression`: NORMAL 0, POSITION 1, _BATCHID 2. Positions are decoded in the node's local space, with min/max in the accessor (about +/-60 m, z 0..21 m).
- Do not assume the 20260520 revision is identical: it was not fetched as a tile, only as tileset.

### 3.2 Vegetation [V]

- `v1/tileset.json`: 1.59 MB (gzip 295 KB), `asset.version "1.0"`, root region, geometricError 54.7, 5249 nodes. Content = 3778 `.i3dm` + 11 external `tilesetN.json` (e.g. `20250728/tileset6.json`). The undated URL resolves into the `20250728/` folder.
- Interlaken leaf: `https://3d.geo.admin.ch/ch.swisstopo.vegetation.3d/v1/20250728/10/427/443.i3dm` (2872 B). Despite the `.i3dm` extension the payload is a **`cmpt`** (composite) holding two `i3dm`s. cmpt header = `magic "cmpt", version 1, byteLength, tilesLength`, then the inner tiles back to back.
- i3dm header (32 bytes) = `magic "i3dm", version, byteLength, ftJSON, ftBin, btJSON, btBin, gltfFormat` (gltfFormat 0 = **URI string**, here `../../Tree-2.glb`, resolving to `https://3d.geo.admin.ch/ch.swisstopo.vegetation.3d/v1/20250728/Tree-2.glb`).
- Feature table JSON: `{"INSTANCES_LENGTH":27,"POSITION":{"byteOffset":0},"EAST_NORTH_UP":false,"SCALE":{"byteOffset":324},"NORMAL_RIGHT":{"byteOffset":432},"NORMAL_UP":{"byteOffset":756}}`. POSITION is float32 x3 per instance in **absolute ECEF metres** (no RTC_CENTER, e.g. 4342947.5, 598742.0, 4617832.5. Float32 gives about 0.5 m jitter). SCALE is a float32 per instance (6.0 sampled, i.e. uniform). Orientation is given by NORMAL_UP and NORMAL_RIGHT (float32 x3 each, not oct-encoded). Batch table has `Height`, `Name` ("Tree").
- `Tree-2.glb` (88532 B, `model/gltf-binary`): Draco compressed (`KHR_draco_mesh_compression`), 2 meshes, 2 images (textured with small textures).

### 3.3 swissTLM3D bridges and cable cars [V]

- `v1/tileset.json` (573 B): 3D Tiles 1.0, root region, geometricError 828.9, one child -> `20260520/tileset.json` (867 KB, 3309 nodes, 3033 `b3dm`, depth 11, region volumes, root geometricError 6553). A leaf example URI is `5/0/0.b3dm`, a root one is `4/7/4.b3dm`. Content pattern is `{z}/{x}/{y}.b3dm` relative to `v1/20260520/`.
- Sample `.../v1/20260520/4/7/4.b3dm` (189708 B): same header as buildings: `BATCH_LENGTH 21`, `RTC_CENTER` (ECEF), batch table with Longitude/Latitude etc. (btJSON 6608), glTF with 4 nodes, 4 meshes, 3 materials, Draco required, no textures.

### 3.4 swissNAMES3D labels [V]

- `v2/tileset.json` (3.2 MB, 742 KB gzipped): **3D Tiles 1.1**, `tilesetVersion "20260817"`, 9156 nodes, content = 5915 `.glb` (**no b3dm**), region volumes, per-tile `transform` (4x4 column-major ECEF frame), root geometricError 9633. URIs look like `20260817/zoomlevel2/11/1064/719.glb`, with depth up to 7. The docs say: do not construct GLB URLs, resolve them from the manifest.
- The GLB (2844 B sample, `model/gltf-binary`) uses `EXT_mesh_features` + `EXT_structural_metadata` (both required), one point primitive (`mode 0`) with `POSITION` + `_FEATURE_ID_0`, no Draco. Property table class `label`: `sourceId, text, type, tier` (STRING), `fontSize, heightOffset, maxDistance, longitude, latitude, groundHeight, labelHeight` (FLOAT64). Good source for peaks, towns and lakes labels. Strings use `values` + `stringOffsets` (UINT32) buffer views.

---------------------------------------------------------------------

## 4. Vector tiles (MapLibre style Base Map)

Docs: https://docs.geo.admin.ch/visualize-data/vector-tiles.md

- Tile URL [V]: `https://vectortiles.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0/{z}/{x}/{y}.pbf`. XYZ (y from the north, Web Mercator, extent 4096, MVT version 2). Headers: `Content-Type: application/x-protobuf`, **`Content-Encoding: gzip`**, ACAO `*`.
- TileJSON [V]: `.../v1.0.0/tiles.json` (gzip, 1986 B) and `.../v1.0.0/metadata.json` (br). (`tilejson.json` returns 404.) It lists `tiles` on shards `vectortiles0..4.geo.admin.ch` (same path; shard CORS verified on `vectortiles3`). `minzoom 0`, **`maxzoom 14`**, bounds [3.57, 44.18, 13.66, 48.88], center [8.6, 46.5, 7], attribution `© swisstopo`.
- Over z14 the server returns **404** (checked z15..z18) so overzoom z14 tiles client-side.
- Sample sizes: z14 Interlaken 8549/5783 = 151 KB gzipped (3979 building polys), z14 Zurich airport 8581/5731 = 19.7 KB.
- Other tilesets: `ch.swisstopo.relief.vt`. Styles at `https://vectortiles.geo.admin.ch/styles/{ch.swisstopo.basemap.vt|lightbasemap.vt|imagerybasemap.vt|basemap-winter.vt}/style.json` [U: path from docs, not fetched].
- A whole-tileset `.mbtiles` (about 900 MB) also exists (not downloaded).

Source layers of `ch.swisstopo.base.vt` (from tiles.json, all z0..z14) and observed values [V by decoding real tiles]:

| source-layer | geometry | useful attributes / values seen |
|---|---|---|
| `water` | polygon | `class`: `lake`, `river`, `pool` |
| `waterway` | line | `class`: `river`, `stream`, `riverbank`, `shoreline`; `name`, `intermittent`, `width` |
| `water_name` | line | `class`, `name` |
| `bathymetry` | polygon | `lake_depth`, `lake_depth_ft` |
| `landcover` | polygon | `class`: `wood`, `grass`, `farmland`, `ice`; `subclass`: `forest`, `woody_plant`, `loose_forest`, `scrub`, `park`, `glacier`, `plant_nursery` (z8 has wood and ice only) |
| `landcover_pt` | point | `class`, `subclass` (3435 pts in one z14 tile, i.e. single trees/bushes) |
| `landuse` | polygon | `class`: `residential`, `parking`, `pitch`, `school`, `cemetery`, `zoo`, `hospital`, `college`, `sports`, `swimming_pool` |
| `park` | polygon | `class`, `name` |
| `transportation` | line | `class`: `motorway`, `trunk`, `primary`, `secondary`, `tertiary`, `minor`, `track`, `path`, `trail`, `footway`, `rail`, `cable_car`, `mask_terrain`; `subclass`: `rail`, `narrow_gauge`, `funicular`, `steps`, `covered_bridge`, `avalanche_protector`, `mask_*`; `brunnel`: `bridge`, `tunnel`, `ford`; `surface`: `paved`, `unpaved`; also `layer`, `ramp`, `oneway`, `service`, `sac_scale` |
| `transportation_name` | line | `class`, `name`, `ref`, `brunnel` |
| `building` | polygon | `class` (`roof`, `place_of_worship`, `greenhouse`, `construction`, `covered_bridge`, `tower`), **`render_height`** (e.g. 5..23 m) and `render_min_height` |
| `building_ln` | line | `class`, `name` |
| `construct` | polygon | `class`: `weir`, `platform`, `barrier` |
| `aeroway` | polygon | `class`: **`runway`** seen at LSZH (other classes such as taxiway/apron were not seen in the tiles sampled) |
| `aerodrome_label` | point | `class` (`international` seen), `name`, `icao`, `iata`, `ele` (m, 430 for LSZH) |
| `place` | point | `class`: `city`, `town`, `village`, `hamlet`; `name`, `name:de/fr/it/rm`, `rank`, `population`, `capital` |
| `mountain_peak` | point | `name`, `class`, `rank`, `ele` |
| `poi`, `housenumber`, `spot_elevation`, `contour_line`, `contour_line_pt`, `administrative_unit`, `boundary`, `area_name`, `extent`, `shortest_path` | | (contours have `ele`, `class`) |

---------------------------------------------------------------------

## 5. Elevation rasters (STAC, swissALTI3D)

- API root `https://data.geo.admin.ch/api/stac/v1/` [V]. Collection `.../collections/ch.swisstopo.swissalti3d` [V]: `summaries: gsd [0.5, 2.0]`, `proj:epsg [2056]`, license `proprietary`, extent lon 5.95..10.50, lat 45.72..47.82, updated 2026-09-26, temporal 2019..2026 (updated on a 6-year cycle).
- Items: `.../collections/ch.swisstopo.swissalti3d/items?bbox=7.85,46.68,7.851,46.681&limit=5` [V]. Each item is a **1 km x 1 km tile** `swissalti3d_{year}_{E km}-{N km}`, one item per year (2019, 2025 ...). Item assets are `{id}_0.5_2056_5728.tif`, `{id}_0.5_2056_5728.xyz.zip`, `{id}_2_2056_5728.tif`, `{id}_2_2056_5728.xyz.zip`. (5728 = LN02 vertical CRS. EPSG 2056 = LV95 horizontal.)
- Asset URL pattern [V]: `https://data.geo.admin.ch/ch.swisstopo.swissalti3d/swissalti3d_2025_2631-1169/swissalti3d_2025_2631-1169_2_2056_5728.tif` (replace `_2_` by `_0.5_` for 0.5 m). Naming: the first number is the easting in km (2631 => E 2'631'000) and the second the northing in km of the **southern** edge (1169 => N 1'169'000..1'170'000). [V from the GeoTIFF tiepoint].
- STAC asset type is `image/tiff; application=geotiff; profile=cloud-optimized`.
- Real file inspected (2 m, 1'084'529 B, `Content-Length` also in HEAD): 500x500 px, **float32** (`SampleFormat 3`, 32 bit), **LZW** (`Compression 5`, Predictor 1 = none), **128x128 internal tiles** (16 tiles), a second IFD exists (overview), NoData **-9999**, pixel scale 2.0 m, tiepoint (0,0) -> E 2631000 / N 1170000 (top-left corner), CRS "CH1903+ / LV95". The 0.5 m file is 16'738'650 B (2000x2000 px).
- **No terrain-RGB / ready-made DEM tiles exist** on this service, and there is no WMTS of heights. You would have to convert to RGB tiles yourself, or use the quantized-mesh tiles above (simplest).
- CORS [V]: `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, HEAD`, preflight `OPTIONS` with `Access-Control-Request-Headers: range` returns 204 with `Access-Control-Allow-Headers: range`. **HTTP Range works**: `Range: bytes=0-1023` returns `206 Partial Content`, `Content-Range: bytes 0-1023/1084529`. (HEAD does not show `Accept-Ranges`, but the 206 proves it). `Cache-Control: max-age=7200, public`. No Content-Encoding.
- So geotiff.js style COG reads work in the browser, but each file is a LV95 raster (needs reprojection to lon/lat and LZW decoding). It is only useful for a high-resolution ground-height or collision lookup.
- Point height queries (REST `height` service) exist too, see https://docs.geo.admin.ch/access-data/get-point-height.md [U: not exercised, intended for interactive use only. Do not use it per frame].

---------------------------------------------------------------------

## 6. Terms of use, attribution, limits

Sources: https://www.geo.admin.ch/en/general-terms-of-use-fsdi (published 30 May 2022), https://docs.geo.admin.ch/get-started/overview.md, https://docs.geo.admin.ch/llms.txt.
- Free of charge, no registration, no API key. "subject to the provisions on fair use".
- **Attribution (3.1):** cite the source as in the lower right corner of map.geo.admin.ch: **"Data: swisstopo"**. In the vector tiles' TileJSON the attribution string is `© swisstopo`. Use e.g. `© swisstopo` (plus the data-set name if wanted: SWISSIMAGE, swissALTI3D, swissBUILDINGS3D, swissTLM3D, swissNAMES3D). Per-dataset legal terms are on geocat.ch under "Legal restrictions" [U: the per-dataset geocat pages were not fetched. STAC collection license is `proprietary`, which here means swisstopo OGD terms with source required].
- Processed data you publish must be published under your name (3.3), citing the source.
- **Fair use (2.3):** no numeric per-second limit is published in the text. The stated guideline: "integration of geoservices in web applications with an average of 20,000 users per day or desktop applications corresponds to fair use". For higher volumes contact **info@geo.admin.ch** (terms) or **webgis@swisstopo.ch** (docs). Excessive use gets restricted. Scraping and grid-looping over `identify` is blocked. Use STAC for bulk data.
- Docs rules: send a `User-Agent` with app name and contact (browsers cannot set `User-Agent` from JS. Use `Referer`/Origin as sent. Just do not hammer). **HTTP 429 -> exponential backoff with jitter (1, 2, 4, 8 s ... max 64 s). HTTP 403 -> stop** (docs). Note that on `3d.geo.admin.ch` a 403 also means "tile does not exist", so handle that as a cache miss.
- Updates: the docs mention the tiles may change without a new `Time` dimension. Version your local cache.

---------------------------------------------------------------------

## 7. Airports

Source: **OurAirports** `airports.csv` and `runways.csv` (https://davidmegginson.github.io/ourairports-data/, public domain, downloaded 2026-12-07), filtered to CH idents. **Not AIP-verified.** Full data is in `docs/airports.json` (13 requested + 6 extras: LSMD Duebendorf, LSMA Alpnach, LSGL Lausanne, LSGE Ecuvillens, LSZL Locarno, LSGK Saanen).

Caveats [V by computing from the coordinates]:
- Threshold coordinates are OurAirports runway *end points*. Displaced thresholds are listed separately and are **not** applied.
- Several runway `length_m` values (from OA length_ft) disagree with the great-circle distance between the two end points: LSZA 1415 vs 1350 m, LSZR 1455 vs 1319 m, LSZS 1800 vs 1842 m, LSZG 06L/24R 500 vs 393 m. `length_m_from_coords` is included in the JSON. For rendering use the coordinates.
- Some grass strips lack end elevations (null) or heading. `bearing_le_to_he_computed` is given in every case.
- LSZH `01H/19H` is a 308 m grass helicopter strip. LSMM Meiringen is a military base. Check their access/usage separately.
- Elevations are airport ARP elevations converted from feet.

| ICAO | name | ARP lat, lon | elev m | runways (length x width m, surface) |
|---|---|---|---|---|
| LSZH | Zurich | 47.458056, 8.548056 | 432 | 10/28 2500x60 conc; 14/32 3300x60 conc; 16/34 3700x60 conc |
| LSGG | Geneva | 46.238098, 6.10895 | 430 | 04/22 3900x50 conc |
| LSZB | Bern-Belp | 46.912736, 7.498819 | 509 | 14/32 1730x30 asph; plus grass strips |
| LSZA | Lugano-Agno | 46.004299, 8.91058 | 279 | 01/19 1415x30 asph |
| LSGS | Sion | 46.219166, 7.326944 | 482 | 07/25 2000x40 asph; 07G/25G grass |
| LSZS | Samedan (Engadin) | 46.5341, 9.88411 | 1707 | 03/21 1800x40 asph |
| LSMM | Meiringen | 46.742324, 8.108919 | 578 | 10/28 2003x40 asph |
| LSME | Emmen | 47.092444, 8.305184 | 427 | 04/22 2502x40 asph |
| LSMP | Payerne | 46.8432, 6.91506 | 447 | 05/23 2858x40 asph |
| LSZR | St. Gallen-Altenrhein | 47.485001, 9.56077 | 398 | 10/28 1455x30 asph; 10L/28R grass |
| LSZG | Grenchen | 47.181599, 7.41719 | 430 | 06/24 1000x23 asph; grass strips |
| LSGC | Les Eplatures | 47.0839, 6.79284 | 1027 | 05/23 1130x27 asph |
| LSPV | Wangen-Lachen | 47.204835, 8.867346 | 407 | 08/26 500x18 asph |

**The full per-runway table with both threshold lat/lon (6 decimals, WGS84), threshold elevation, heading, lighting, displaced-threshold lengths is the JSON file `C:\Users\ricca\OneDrive\Desktop\fsim\docs\airports.json`.** Structure:

```json
{ "source": "...", "datum": "...",
  "airports": [ { "icao":"LSZH","name":"Zürich Airport","arp":{"lat":47.458056,"lon":8.548056},"elevation_m":432.0,"tier":"core",
      "runways":[ { "le":"10","he":"28",
          "le_threshold":{"lat":47.4589,"lon":8.537470,"elev_m":424.0},
          "he_threshold":{"lat":47.4566,"lon":8.570450,"elev_m":431.6},
          "length_m":2500.0,"width_m":60.0,"surface":"concrete","lighted":true,
          "le_heading_true_oa":96.0,"bearing_le_to_he_computed":95.9,"length_m_from_coords":2493,
          "le_displaced_threshold_m":null,"he_displaced_threshold_m":null } ] } ] }
```
(the sample above is abbreviated; the file has all airports and runways.)

---------------------------------------------------------------------

## 8. Height datum observation [V numerically, interpretation I]

- Terrain tile 12/4270/3094 reaches maxHeight 4477.34 m (Matterhorn is 4477.5 m above the Swiss LN02/RAN95 datum). Geoid undulation in Switzerland is about +49 m, so an ellipsoidal height would read about 4526 m.
- A building (batch table `GELAENDEPUNKT` 561.38 m ground height) decodes to an ECEF position whose geodetic ellipsoid height is 556.66 m at the base (RTC_CENTER + translation, y-up to z-up applied), and its (lat, lon) matches the batch table to 1e-12 deg.
- So swisstopo terrain, buildings and (presumably) all 3D layers put **orthometric Swiss heights directly into the ellipsoidal height slot**. They are self-consistent, so rendering them together needs no geoid correction. Do not mix with real ellipsoidal sources (GPS altitude) without adding about 49 m. Airport elevations from OurAirports (MSL) are in the same frame.

## 9. Recommended minimum for a first working sim

1. Imagery: XYZ JPEG tiles, z up to 18 or 19 for flying (z20 exists).
2. Terrain: quantized-mesh z0..z18, TMS, 403 = missing, no gzip, parse as in section 2.4, and use the layer.json 20201203 `available` ranges to avoid probing.
3. Buildings: tileset.json -> nested external tilesets -> b3dm with Draco (WASM decoder) and RTC_CENTER. Untextured colour-only.
4. Trees: i3dm inside cmpt, instanced from `Tree-N.glb` (Draco).
5. Vector tiles z14 for roads/rails/water/forest/runway overlays (overzoom beyond 14).
