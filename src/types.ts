export type FilterCategory =
  | "coffee"
  | "croissant"
  | "cookie"
  | "clothing"
  | "shoes";

export type Category = FilterCategory | "crumbl";

export type GameAxis = 0 | 1 | 2 | 3;

/** Visual for a store on the map or snake segment. */
export interface StoreVisual {
  name: string;
  category: Category;
  emoji: string;
  /** Relative to `public/data/`, e.g. `icons/starbucks.png` */
  icon?: string;
}

export interface Establishment extends StoreVisual {
  nodeId?: number;
  lat?: number;
  lon?: number;
}

export interface EdgeStore extends StoreVisual {
  pixel: number;
}

export interface PlayEdge {
  id: number;
  a: number;
  b: number;
  name: string;
  /** 0=SE, 1=NE, 2=NW, 3=SW — shared by all segments on the same street name. */
  axis: GameAxis;
  pixels: number;
  stores: EdgeStore[];
}

export interface PlayNode {
  id: number;
  lat: number;
  lon: number;
  /** Projected meters (OSMnx); used for straight-edge interpolation. */
  x?: number;
  y?: number;
}

export interface PlayGraphData {
  pixelMeters: number;
  /** Legacy / max of avenue and street step counts. */
  pixelsPerBlock?: number;
  pixelsPerBlockAvenue?: number;
  pixelsPerBlockStreet?: number;
  blockMeters?: number;
  blockMetersAvenue?: number;
  blockMetersStreet?: number;
  pixelMetersAvenue?: number;
  pixelMetersStreet?: number;
  /** Snake dot radius on canvas (px); used when deriving pixelsPerBlock. */
  snakeRadiusPx?: number;
  angleDeg: number;
  axisLabels: string[];
  nodes: PlayNode[];
  edges: PlayEdge[];
  start: { edgeId: number; pixel: number; dir: 1 | -1; nodeId: number };
}

export interface GameMap {
  meta: {
    source: string;
    bbox: { south: number; west: number; north: number; east: number };
    nodeCount?: number;
    edgeCount?: number;
    establishmentCount?: number;
    storeOnEdges?: number;
  };
  nodes?: Array<{ id: number; x: number; y: number; lat: number; lon: number }>;
  edges?: Array<{ a: number; b: number; name?: string }>;
  establishments: Establishment[];
  categories: FilterCategory[];
  playGraph?: PlayGraphData;
}

export const CRUMBL_CATEGORY = "crumbl" as const;

export const AXIS_CARDINAL: Record<GameAxis, string> = {
  0: "SE",
  1: "NE",
  2: "NW",
  3: "SW",
};
