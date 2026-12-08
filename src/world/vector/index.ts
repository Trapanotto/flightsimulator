// Vector tile (MVT) data service. See docs in types.ts (data model) and service.ts (API).
export { VectorSystem, type VectorSystemOptions } from './system';
export { VectorTileService, type VectorServiceOptions } from './service';
export * from './types';
export * from './classes';
export { decodeMvt, decodeGeometry, classifyRings, ringArea, type MvtTile, type MvtLayer, type MvtFeature } from './mvt';
export { maybeGunzip, gunzip, isGzip } from './gzip';
export { buildVectorTile, decodeVectorTile, clipLineToBox, USED_LAYERS } from './build';
export { TileProjector, tileWorldBounds, worldToTile } from './project';
export { triangulatePolygonSet, triangulatePolygon, triangulateRings } from './triangulate';
export {
  pointInPolygonSet, pointInPolygon, polygonArea, polygonSetArea, ringSignedArea, polygonBounds,
  polylineLength, cumulativeLengths, pointAtDistance, resamplePolyline, closestOnPolyline, type PathSample,
} from './geom';
export { rasterizeMask, rasterizeMaskWorld, rasterizeSources, maskSources, type MaskSource, type MaskLayerName, type LayerSelector } from './raster';
export {
  VectorWaterMaskProvider, GeoTileMapper, buildWaterMask, chamferDistance, decodeShoreDistance, SHORE_DIST_MAX,
  type WaterMaskInfo, type GeoBounds, type VectorWaterMaskOptions,
} from './waterMask';
export { buildRoadGraph, type RoadGraph, type GraphPath, type RoadGraphOptions } from './roadgraph';
export { InlineLoader, WorkerPoolLoader, createDefaultLoader, type TileLoader } from './loader';
export { DEFAULT_TILE_URL, type LoadResult } from './fetchTile';
