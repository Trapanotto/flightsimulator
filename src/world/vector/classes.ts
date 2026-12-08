// Class codes stored in the Uint8Array `classes` of every set. 0 is always "other / unknown".
// Source: swisstopo `ch.swisstopo.base.vt` (verified against real z14 tiles, see docs/swisstopo-api.md section 4).

export const WaterClass = { OTHER: 0, LAKE: 1, RIVER: 2, POOL: 3 } as const; // POOL = swimming pools (excluded by isWater)
export const WATER_CLASS: Record<string, number> = { lake: 1, river: 2, pool: 3, ocean: 1, reservoir: 1 };

export const WaterwayClass = { OTHER: 0, RIVER: 1, STREAM: 2, CANAL: 3, RIVERBANK: 4, SHORELINE: 5, DRAIN: 6 } as const;
export const WATERWAY_CLASS: Record<string, number> = { river: 1, stream: 2, canal: 3, riverbank: 4, shoreline: 5, drain: 6, ditch: 6 };

/** Forest polygons (landcover class `wood`), coded by `subclass`. */
export const ForestClass = { FOREST: 1, LOOSE_FOREST: 2, WOODY_PLANT: 3, SCRUB: 4 } as const;
export const FOREST_SUBCLASS: Record<string, number> = { forest: 1, loose_forest: 2, woody_plant: 3, scrub: 4 };

/** Non-forest landcover polygons. */
export const LandcoverClass = { OTHER: 0, GRASS: 1, FARMLAND: 2, ICE: 3, ROCK: 4, SCREE: 5, WETLAND: 6, SAND: 7, VINEYARD: 8, ORCHARD: 9, PARK: 10 } as const;
export const LANDCOVER_CLASS: Record<string, number> = {
  grass: 1, meadow: 1, farmland: 2, ice: 3, glacier: 3, rock: 4, bare_rock: 4, scree: 5, wetland: 6, sand: 7,
  vineyard: 8, orchard: 9, plant_nursery: 2,
};

export const LanduseClass = {
  OTHER: 0, RESIDENTIAL: 1, INDUSTRIAL: 2, COMMERCIAL: 3, RETAIL: 4, PARKING: 5, PITCH: 6, SCHOOL: 7, COLLEGE: 8, UNIVERSITY: 9,
  HOSPITAL: 10, CEMETERY: 11, ZOO: 12, SPORTS: 13, SWIMMING_POOL: 14, RECREATION: 15, CAMP_SITE: 16, QUARRY: 17, RAILWAY: 18, PARK: 19,
} as const;
export const LANDUSE_CLASS: Record<string, number> = {
  residential: 1, industrial: 2, commercial: 3, retail: 4, parking: 5, pitch: 6, school: 7, kindergarten: 7, college: 8, university: 9,
  hospital: 10, cemetery: 11, zoo: 12, sports: 13, stadium: 13, swimming_pool: 14, recreation: 15, camp_site: 16, quarry: 17, railway: 18, park: 19,
};

export const RoadClass = {
  OTHER: 0, MOTORWAY: 1, TRUNK: 2, PRIMARY: 3, SECONDARY: 4, TERTIARY: 5, MINOR: 6, SERVICE: 7, TRACK: 8, PATH: 9, FOOTWAY: 10, STEPS: 11, FERRY: 12,
} as const;
export const ROAD_CLASS: Record<string, number> = {
  motorway: 1, trunk: 2, primary: 3, secondary: 4, tertiary: 5, minor: 6, service: 7, track: 8, path: 9, trail: 9, bridleway: 9, footway: 10,
  pedestrian: 10, steps: 11, ferry: 12,
};
/** Roads a car can drive on. */
export const isDrivableRoad = (c: number) => c >= RoadClass.MOTORWAY && c <= RoadClass.TRACK;

export const RailClass = { OTHER: 0, RAIL: 1, NARROW_GAUGE: 2, FUNICULAR: 3, CABLE_CAR: 4, TRAM: 5, SUBWAY: 6, RACK_RAIL: 7 } as const;

/** Bit flags in LineSet.flags. */
export const LineFlag = { TUNNEL: 1, BRIDGE: 2, ONEWAY: 4, FORD: 8, REVERSE: 16, UNPAVED: 32, SIDING: 64 } as const;

export const BuildingClass = { DEFAULT: 0, PLACE_OF_WORSHIP: 1, GREENHOUSE: 2, CONSTRUCTION: 3, COVERED_BRIDGE: 4, TOWER: 5 } as const;
export const BUILDING_CLASS: Record<string, number> = { place_of_worship: 1, greenhouse: 2, construction: 3, covered_bridge: 4, tower: 5 };

export const AerowayClass = { OTHER: 0, RUNWAY: 1, TAXIWAY: 2, APRON: 3, HELIPAD: 4, AERODROME: 5 } as const;
export const AEROWAY_CLASS: Record<string, number> = { runway: 1, taxiway: 2, apron: 3, helipad: 4, aerodrome: 5 };

export const AerodromeLabelClass = { OTHER: 0, INTERNATIONAL: 1, REGIONAL: 2, MILITARY: 3, PRIVATE: 4, OTHER_PUBLIC: 5 } as const;
export const AERODROME_CLASS: Record<string, number> = { international: 1, regional: 2, military: 3, private: 4, public: 5 };

export const PlaceClass = { OTHER: 0, CITY: 1, TOWN: 2, VILLAGE: 3, HAMLET: 4, SUBURB: 5, NEIGHBOURHOOD: 6, ISOLATED: 7 } as const;
export const PLACE_CLASS: Record<string, number> = { city: 1, town: 2, village: 3, hamlet: 4, suburb: 5, quarter: 5, neighbourhood: 6, isolated_dwelling: 7 };

export const PeakClass = { OTHER: 0, PEAK: 1, SADDLE: 2, VOLCANO: 3 } as const;
export const PEAK_CLASS: Record<string, number> = { peak: 1, saddle: 2, volcano: 3 };
