import L from "leaflet";
import {
  CRUMBL_CATEGORY,
  type GameAxis,
  type GameMap,
  type PlayEdge,
  type PlayGraphData,
  type PlayNode,
} from "./types";
import type { ScreenVec } from "./edgeSnake";
import { SNAKE_RADIUS } from "./edgeRender";
import {
  MAX_PIXELS_STREET_BLOCK,
  pixelsPerBlockFromCellAndDot,
} from "./gridScale";
import {
  edgeMatchesGridLine,
  gridLineFromName,
  streetLineFromOsmTags,
} from "./gridLine";
import {
  AXIS_LABELS,
  DEFAULT_PIXELS_PER_BLOCK,
  DEFAULT_START_AVE,
  DEFAULT_START_ST,
  MANHATTAN_ANGLE_DEG,
} from "./mapConfig";
import { categoryEmoji, CRUMBL_SEEDS } from "./poiConfig";
import { dataUrl } from "./paths";

export { DEFAULT_START_AVE, DEFAULT_START_ST } from "./mapConfig";

export function pixelsPerBlockFromData(data: PlayGraphData): number {
  return Math.max(2, data.pixelsPerBlock ?? DEFAULT_PIXELS_PER_BLOCK);
}

/** Drop dangling stubs (degree-1 leaves) where the snake cannot turn. */
export function pruneDeadEndEdges<T extends PlayEdge>(edges: T[]): T[] {
  let remaining = [...edges];
  for (;;) {
    const degree = new Map<number, number>();
    for (const e of remaining) {
      degree.set(e.a, (degree.get(e.a) ?? 0) + 1);
      degree.set(e.b, (degree.get(e.b) ?? 0) + 1);
    }
    const pruneIds = new Set<number>();
    for (const e of remaining) {
      if ((degree.get(e.a) ?? 0) <= 1 || (degree.get(e.b) ?? 0) <= 1) {
        pruneIds.add(e.id);
      }
    }
    if (pruneIds.size === 0) break;
    remaining = remaining.filter((e) => !pruneIds.has(e.id));
  }
  return remaining.map((e, i) => ({ ...e, id: i }));
}

function ensureStartAfterPrune(data: PlayGraphData): void {
  const edgeById = new Map(data.edges.map((e) => [e.id, e]));
  const corner = startAtAvenueAndStreet(
    data.edges,
    DEFAULT_START_AVE,
    DEFAULT_START_ST
  );
  if (corner) {
    data.start = corner;
    return;
  }
  const start = data.start;
  const edge = edgeById.get(start.edgeId);
  if (edge) {
    if (start.pixel >= edge.pixels) start.pixel = Math.max(0, edge.pixels - 1);
    return;
  }
  const e = data.edges[0];
  if (!e) return;
  data.start = {
    edgeId: e.id,
    pixel: Math.floor(e.pixels / 2),
    dir: 1,
    nodeId: e.a,
  };
}

/** Interpolate along the OSM edge in projected x/y so the path matches the street graph. */
export function lerpEdgeLatLon(
  na: PlayNode,
  nb: PlayNode,
  t: number
): { lat: number; lon: number } {
  if (
    na.x != null &&
    na.y != null &&
    nb.x != null &&
    nb.y != null &&
    (Math.abs(nb.x - na.x) > 1e-6 || Math.abs(nb.y - na.y) > 1e-6)
  ) {
    const x = na.x + (nb.x - na.x) * t;
    const y = na.y + (nb.y - na.y) * t;
    const dx = nb.x - na.x;
    const dy = nb.y - na.y;
    const dLon = nb.lon - na.lon;
    const dLat = nb.lat - na.lat;
    const lon = Math.abs(dx) > 1e-6 ? na.lon + ((x - na.x) / dx) * dLon : na.lon + t * dLon;
    const lat = Math.abs(dy) > 1e-6 ? na.lat + ((y - na.y) / dy) * dLat : na.lat + t * dLat;
    return { lat, lon };
  }
  return {
    lat: na.lat + (nb.lat - na.lat) * t,
    lon: na.lon + (nb.lon - na.lon) * t,
  };
}

export class PlayGraph {
  readonly edgesById: Map<number, PlayEdge>;
  readonly nodeById: Map<number, PlayNode>;
  readonly adjacency: Map<number, Array<{ edgeId: number; other: number }>>;

  constructor(readonly data: PlayGraphData) {
    this.edgesById = new Map(data.edges.map((e) => [e.id, e]));
    this.nodeById = new Map(data.nodes.map((n) => [n.id, n]));
    this.adjacency = new Map();
    for (const e of data.edges) {
      for (const [node, other] of [
        [e.a, e.b],
        [e.b, e.a],
      ] as const) {
        if (!this.adjacency.has(node)) this.adjacency.set(node, []);
        this.adjacency.get(node)!.push({ edgeId: e.id, other });
      }
    }
  }

  edge(id: number): PlayEdge {
    return this.edgesById.get(id)!;
  }

  /** Lat/lon at a pixel index along edge (a → b), straight in projected meters. */
  pixelLatLon(edgeId: number, pixel: number): { lat: number; lon: number } {
    const e = this.edge(edgeId);
    const na = this.nodeById.get(e.a)!;
    const nb = this.nodeById.get(e.b)!;
    const t = e.pixels <= 1 ? 0 : pixel / (e.pixels - 1);
    return lerpEdgeLatLon(na, nb, t);
  }

  /** Cardinal direction when entering `edgeId` from `fromNodeId`. */
  travelAxis(edgeId: number, fromNodeId: number): GameAxis {
    const e = this.edge(edgeId);
    const na = this.nodeById.get(e.a)!;
    const nb = this.nodeById.get(e.b)!;
    const rad = (MANHATTAN_ANGLE_DEG * Math.PI) / 180;
    let dx: number;
    let dy: number;
    if (fromNodeId === e.a) {
      dx = (nb.x ?? 0) - (na.x ?? 0);
      dy = (nb.y ?? 0) - (na.y ?? 0);
    } else {
      dx = (na.x ?? 0) - (nb.x ?? 0);
      dy = (na.y ?? 0) - (nb.y ?? 0);
    }
    const [du, dv] = rotateToGrid(dx, dy, rad);
    return axisFromDelta(du, dv);
  }

  /** Screen-space unit vector leaving `fromNodeId` along `edgeId`. */
  screenDirectionFromNode(map: L.Map, edgeId: number, fromNodeId: number): ScreenVec | null {
    const e = this.edge(edgeId);
    const other = fromNodeId === e.a ? e.b : e.a;
    const na = this.nodeById.get(fromNodeId)!;
    const nb = this.nodeById.get(other)!;
    const p0 = map.latLngToContainerPoint([na.lat, na.lon]);
    const p1 = map.latLngToContainerPoint([nb.lat, nb.lon]);
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return null;
    return { dx: dx / len, dy: dy / len };
  }

  /** Screen direction from pixel `fromPixel` toward +1 (a→b) or -1 (b→a). */
  screenDirectionOnEdge(
    map: L.Map,
    edgeId: number,
    fromPixel: number,
    sign: 1 | -1
  ): ScreenVec | null {
    const e = this.edge(edgeId);
    const toPixel =
      sign > 0
        ? Math.min(e.pixels - 1, fromPixel + 1)
        : Math.max(0, fromPixel - 1);
    if (toPixel === fromPixel) return null;
    const ll0 = this.pixelLatLon(edgeId, fromPixel);
    const ll1 = this.pixelLatLon(edgeId, toPixel);
    const p0 = map.latLngToContainerPoint([ll0.lat, ll0.lon]);
    const p1 = map.latLngToContainerPoint([ll1.lat, ll1.lon]);
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return null;
    return { dx: dx / len, dy: dy / len };
  }

  streetLabel(edgeId: number): string {
    const name = this.edge(edgeId).name;
    if (!name) return "on an unmarked street";
    const n = name.toLowerCase();
    if (n.includes("avenue") || n.includes(" ave")) {
      const num = name.match(/(\d+)/);
      return num ? `on ${num[1]}th ave` : `on ${name}`;
    }
    if (n.includes("street") || n.includes(" st")) {
      const num = name.match(/(\d+)/);
      return num ? `on ${num[1]}th street` : `on ${name}`;
    }
    return `on ${name}`;
  }
}

function rotateToGrid(x: number, y: number, rad: number): [number, number] {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [x * c - y * s, x * s + y * c];
}

function axisFromDelta(du: number, dv: number): GameAxis {
  if (Math.abs(du) >= Math.abs(dv)) return du > 0 ? 0 : 2;
  return dv > 0 ? 1 : 3;
}

/** Merge OSM micro-segments that share a street name through degree-2 nodes. */
export function consolidateStreetChains(
  edges: Array<{ a: number; b: number; name?: string }>
): Array<{ a: number; b: number; name: string }> {
  if (!edges.length) return [];

  const adj = new Map<number, Array<{ other: number; idx: number }>>();
  const add = (node: number, other: number, idx: number) => {
    if (!adj.has(node)) adj.set(node, []);
    adj.get(node)!.push({ other, idx });
  };
  edges.forEach((e, i) => {
    add(e.a, e.b, i);
    add(e.b, e.a, i);
  });

  const used = new Array<boolean>(edges.length).fill(false);
  const merged: Array<{ a: number; b: number; name: string }> = [];

  const walkChain = (start: number, prev: number, name: string): number => {
    let cur = start;
    let back = prev;
    while (true) {
      const opts = (adj.get(cur) ?? []).filter((n) => !used[n.idx] && n.other !== back);
      if (opts.length !== 1) break;
      const { other, idx } = opts[0]!;
      if ((edges[idx]!.name ?? "").trim() !== name) break;
      used[idx] = true;
      back = cur;
      cur = other;
    }
    return cur;
  };

  for (let ei = 0; ei < edges.length; ei++) {
    if (used[ei]) continue;
    used[ei] = true;
    const e = edges[ei]!;
    const name = (e.name ?? "").trim();
    let a = e.a;
    let b = e.b;
    if (name) {
      a = walkChain(a, b, name);
      b = walkChain(b, a, name);
    }
    merged.push({ a, b, name: name || e.name || "" });
  }

  return merged;
}

function normalizeAxesByName(edges: PlayEdge[]): void {
  const byName = new Map<string, PlayEdge[]>();
  for (const e of edges) {
    const name = e.name.trim();
    if (!name) continue;
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name)!.push(e);
  }
  for (const group of byName.values()) {
    const counts = new Map<GameAxis, number>();
    for (const e of group) {
      counts.set(e.axis, (counts.get(e.axis) ?? 0) + 1);
    }
    let best: GameAxis = group[0]!.axis;
    let bestN = 0;
    for (const [ax, n] of counts) {
      if (n > bestN) {
        bestN = n;
        best = ax;
      }
    }
    for (const e of group) e.axis = best;
  }
}

export function snapToEdge(
  lat: number,
  lon: number,
  edges: PlayEdge[],
  nodes: Map<number, Pick<PlayNode, "lat" | "lon">>,
  osmTags?: Record<string, string> | null
): { edgeId: number; pixel: number } | null {
  const streetLine = streetLineFromOsmTags(osmTags);
  let pool = edges;
  if (streetLine) {
    const onStreet = edges.filter((e) => edgeMatchesGridLine(e.name || "", streetLine));
    if (onStreet.length > 0) pool = onStreet;
  }

  let best: { edgeId: number; pixel: number } | null = null;
  let bestD = Infinity;
  for (const e of pool) {
    const na = nodes.get(e.a)!;
    const nb = nodes.get(e.b)!;
    const ax = na.lon;
    const ay = na.lat;
    const bx = nb.lon;
    const by = nb.lat;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-12) continue;
    const t = Math.max(0, Math.min(1, ((lon - ax) * dx + (lat - ay) * dy) / len2));
    const px = ax + t * dx;
    const py = ay + t * dy;
    const d = (lon - px) ** 2 + (lat - py) ** 2;
    if (d < bestD) {
      bestD = d;
      const pix = Math.max(0, Math.min(e.pixels - 1, Math.round(t * (e.pixels - 1))));
      best = { edgeId: e.id, pixel: pix };
    }
  }
  return best;
}

/** Start on the named ave × st intersection (pixel at the corner node). */
export function startAtAvenueAndStreet(
  edges: PlayEdge[],
  avenueNum: number,
  streetNum: number
): PlayGraphData["start"] | null {
  const aveNodes = new Set<number>();
  const stNodes = new Set<number>();

  for (const e of edges) {
    const line = gridLineFromName(e.name || "");
    if (!line) continue;
    if (line.kind === "ave" && line.num === avenueNum) {
      aveNodes.add(e.a);
      aveNodes.add(e.b);
    }
    if (line.kind === "st" && line.num === streetNum) {
      stNodes.add(e.a);
      stNodes.add(e.b);
    }
  }

  let nodeId: number | null = null;
  for (const n of aveNodes) {
    if (stNodes.has(n)) {
      nodeId = n;
      break;
    }
  }
  if (nodeId == null) return null;

  const atNode = (e: PlayEdge, node: number): PlayGraphData["start"] | null => {
    if (e.a === node) {
      return { edgeId: e.id, pixel: 0, dir: 1, nodeId: node };
    }
    if (e.b === node) {
      return { edgeId: e.id, pixel: Math.max(0, e.pixels - 1), dir: -1, nodeId: node };
    }
    return null;
  };

  for (const e of edges) {
    const line = gridLineFromName(e.name || "");
    if (!line || line.kind !== "ave" || line.num !== avenueNum) continue;
    const start = atNode(e, nodeId);
    if (start) return start;
  }
  for (const e of edges) {
    const line = gridLineFromName(e.name || "");
    if (!line || line.kind !== "st" || line.num !== streetNum) continue;
    const start = atNode(e, nodeId);
    if (start) return start;
  }
  return null;
}

function nearLatLon(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
  maxM = 45
): boolean {
  const cos = Math.cos((Math.PI / 180) * ((a.lat + b.lat) / 2));
  const dx = (b.lon - a.lon) * 111_320 * cos;
  const dy = (b.lat - a.lat) * 110_540;
  return Math.hypot(dx, dy) < maxM;
}

const AVE_RE = /(\d+)(?:st|nd|rd|th)?\s*(?:avenue|ave)\b/i;
const ST_RE = /(?:(?:east|west|north|south)\s+)?(\d+)(?:st|nd|rd|th)?\s*(?:street|st)\b/i;

function parseAve(name: string): number | null {
  const m = name.match(AVE_RE);
  return m ? Number(m[1]) : null;
}

function parseSt(name: string): number | null {
  const m = name.match(ST_RE);
  return m ? Number(m[1]) : null;
}

function edgePixelsForName(
  name: string,
  du: number,
  dv: number,
  pixelsAvenue: number,
  pixelsStreet: number
): number {
  const n = name.split(";")[0]!.trim();
  if (parseAve(n) != null) return pixelsAvenue;
  if (parseSt(n) != null) return pixelsStreet;
  return Math.abs(du) >= Math.abs(dv) ? pixelsStreet : pixelsAvenue;
}

function median(nums: number[]): number {
  if (!nums.length) return 80;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

export function buildPlayGraphFromMap(map: GameMap): PlayGraphData {
  const nodes = map.nodes!;
  const osmEdges = map.edges ?? [];
  const rad = (MANHATTAN_ANGLE_DEG * Math.PI) / 180;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const alongAvenue: number[] = [];
  const alongStreet: number[] = [];
  for (const edge of osmEdges) {
    const na = nodeById.get(edge.a)!;
    const nb = nodeById.get(edge.b)!;
    const len = Math.hypot(nb.x - na.x, nb.y - na.y);
    const n = (edge.name || "").split(";")[0]!.trim();
    if (parseAve(n) != null) alongAvenue.push(len);
    else if (parseSt(n) != null) alongStreet.push(len);
    else {
      const [du, dv] = rotateToGrid(nb.x - na.x, nb.y - na.y, rad);
      if (Math.abs(du) >= Math.abs(dv)) alongStreet.push(len);
      else alongAvenue.push(len);
    }
  }
  const blockAveM = median(alongAvenue);
  const blockStM = median(alongStreet);
  const latCenter =
    nodes.reduce((s, n) => s + n.lat, 0) / Math.max(nodes.length, 1);
  const bbox = map.meta?.bbox;
  const pixelsAvenue = bbox
    ? pixelsPerBlockFromCellAndDot(blockAveM, latCenter, bbox)
    : Math.max(2, Math.min(12, Math.round(blockAveM / 20)));
  const pixelsStreet = bbox
    ? pixelsPerBlockFromCellAndDot(blockStM, latCenter, bbox, SNAKE_RADIUS, MAX_PIXELS_STREET_BLOCK)
    : Math.max(2, Math.min(16, Math.round(blockStM / 20)));

  const playEdges: PlayEdge[] = osmEdges.map((edge, i) => {
    const na = nodeById.get(edge.a)!;
    const nb = nodeById.get(edge.b)!;
    const [du, dv] = rotateToGrid(nb.x - na.x, nb.y - na.y, rad);
    const pixels = edgePixelsForName(
      edge.name || "",
      du,
      dv,
      pixelsAvenue,
      pixelsStreet
    );
    return {
      id: i,
      a: edge.a,
      b: edge.b,
      name: edge.name || "",
      neighborhood: edge.neighborhood,
      park: edge.park,
      axis: axisFromDelta(du, dv),
      pixels,
      stores: [],
    };
  });

  normalizeAxesByName(playEdges);
  const prunedEdges = pruneDeadEndEdges(playEdges);

  const cornerStart = startAtAvenueAndStreet(
    prunedEdges,
    DEFAULT_START_AVE,
    DEFAULT_START_ST
  );
  let bestStart: PlayGraphData["start"] =
    cornerStart ?? {
      edgeId: 0,
      pixel: 0,
      dir: 1,
      nodeId: prunedEdges[0]!.a,
    };
  if (!cornerStart) {
    let bestScore = -1;
    for (const e of prunedEdges) {
      for (const [nodeId, dir] of [
        [e.a, -1],
        [e.b, 1],
      ] as const) {
        const deg = prunedEdges.filter(
          (o) => o.id !== e.id && (o.a === nodeId || o.b === nodeId)
        ).length;
        const score = e.pixels * (1 + deg);
        if (score > bestScore) {
          bestScore = score;
          bestStart = {
            edgeId: e.id,
            pixel: Math.floor(e.pixels / 2),
            dir: dir as 1 | -1,
            nodeId,
          };
        }
      }
    }
  }

  const pixelMetersAve = blockAveM / Math.max(pixelsAvenue - 1, 1);
  const pixelMetersSt = blockStM / Math.max(pixelsStreet - 1, 1);

  return {
    pixelMeters: Math.round(pixelMetersSt * 100) / 100,
    pixelMetersAvenue: Math.round(pixelMetersAve * 100) / 100,
    pixelMetersStreet: Math.round(pixelMetersSt * 100) / 100,
    pixelsPerBlock: Math.max(pixelsAvenue, pixelsStreet),
    pixelsPerBlockAvenue: pixelsAvenue,
    pixelsPerBlockStreet: pixelsStreet,
    blockMeters: Math.round(median([blockAveM, blockStM]) * 100) / 100,
    blockMetersAvenue: Math.round(blockAveM * 100) / 100,
    blockMetersStreet: Math.round(blockStM * 100) / 100,
    snakeRadiusPx: SNAKE_RADIUS,
    angleDeg: MANHATTAN_ANGLE_DEG,
    axisLabels: [...AXIS_LABELS],
    nodes: nodes.map((n) => ({ id: n.id, lat: n.lat, lon: n.lon, x: n.x, y: n.y })),
    edges: prunedEdges,
    start: bestStart,
  };
}

export async function loadPlayGraph(): Promise<{ map: GameMap; graph: PlayGraph }> {
  const res = await fetch(dataUrl("manhattan_map.json"));
  if (!res.ok) throw new Error("Map not found. Run: npm run map");
  const map = (await res.json()) as GameMap;

  for (const s of CRUMBL_SEEDS) {
    const pos = { lat: s.lat, lon: s.lon };
    const exists = map.establishments.some(
      (e) =>
        e.category === CRUMBL_CATEGORY &&
        e.lat != null &&
        e.lon != null &&
        nearLatLon(pos, { lat: e.lat, lon: e.lon })
    );
    if (!exists) {
      map.establishments.push({
        name: s.name,
        category: CRUMBL_CATEGORY,
        emoji: categoryEmoji(CRUMBL_CATEGORY),
        lat: s.lat,
        lon: s.lon,
      });
    }
  }

  let data: PlayGraphData;
  if (map.playGraph?.edges?.length) {
    data = map.playGraph;
  } else if (map.nodes?.length && map.edges?.length) {
    data = buildPlayGraphFromMap(map);
  } else {
    throw new Error("Map missing street graph. Re-run: npm run map");
  }

  if (map.nodes?.length) {
    const xyById = new Map(map.nodes.map((n) => [n.id, n]));
    for (const pn of data.nodes) {
      const src = xyById.get(pn.id);
      if (src && pn.x == null) {
        pn.x = src.x;
        pn.y = src.y;
      }
    }
  }

  data.edges = pruneDeadEndEdges(data.edges);
  ensureStartAfterPrune(data);

  const ppb = pixelsPerBlockFromData(data);
  for (const e of data.edges) {
    if (!e.pixels || e.pixels < 2) e.pixels = ppb;
  }

  return { map, graph: new PlayGraph(data) };
}
