// Forests and trees: instanced procedural trees placed from vector-tile forest polygons.
export { VegetationSystem, type VegetationOptions, type VegetationStats } from './vegetationSystem';
export { SPECIES, SP, SPECIES_COUNT, pickSpecies, speciesWeights, altitudeDensity, FOREST_LINE, TREE_LINE } from './species';
export { CellGenerator, SLOT, INSTANCE_STRIDE, type GenParams, type CellResult } from './placement';
export { GrassField, GrassClass, type GrassOptions, type GrassStats } from './grass';
export { buildAtlas, TILE_ID } from './atlas';
export { buildSpeciesMesh, buildAllMeshes, type MeshData } from './meshes';
