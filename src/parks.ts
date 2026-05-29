import { gridLineFromName } from "./gridLine";
import type { PlayEdge } from "./types";
import type { PlayGraph } from "./playGraph";
import parkZonesJson from "../data/park_zones.json";

export type ParkZone = {
  name: string;
  streetMin: number;
  streetMax: number;
  aveMin: number;
  aveMax: number;
};

/** Shared with map build — `data/park_zones.json`. */
export const PARK_ZONES = parkZonesJson as ParkZone[];

export type ParkLatLng = { lat: number; lon: number };

/** Park name baked onto each edge at map build (`scripts/map_builder/parks.py`). */
export function parkOnEdge(edge: Pick<PlayEdge, "park">): string | null {
  const park = edge.park?.trim();
  return park || null;
}

function gridNumsAtNode(
  graph: PlayGraph,
  nodeId: number
): { st: number | null; av: number | null } {
  let st: number | null = null;
  let av: number | null = null;
  for (const { edgeId } of graph.adjacency.get(nodeId) ?? []) {
    const line = gridLineFromName(graph.edge(edgeId).name);
    if (!line) continue;
    if (line.kind === "st") st = line.num;
    if (line.kind === "ave") av = line.num;
  }
  return { st, av };
}

function nodeAtIntersection(
  graph: PlayGraph,
  street: number,
  avenue: number
): ParkLatLng | null {
  for (const n of graph.data.nodes) {
    const g = gridNumsAtNode(graph, n.id);
    if (g.st === street && g.av === avenue) return { lat: n.lat, lon: n.lon };
  }
  return null;
}

/**
 * Corner on an avenue line within the zone's street range.
 * Uses exact intersection when present; otherwise southern/northern extreme on that avenue.
 */
function cornerOnAvenue(
  graph: PlayGraph,
  avenue: number,
  streetMin: number,
  streetMax: number,
  end: "south" | "north"
): ParkLatLng | null {
  const targetSt = end === "south" ? streetMin : streetMax;
  const exact = nodeAtIntersection(graph, targetSt, avenue);
  if (exact) return exact;

  let best: ParkLatLng | null = null;
  let bestSt = end === "south" ? Infinity : -1;
  for (const n of graph.data.nodes) {
    const g = gridNumsAtNode(graph, n.id);
    if (g.av !== avenue || g.st == null) continue;
    if (g.st < streetMin || g.st > streetMax) continue;
    if (end === "south" && g.st < bestSt) {
      bestSt = g.st;
      best = { lat: n.lat, lon: n.lon };
    }
    if (end === "north" && g.st > bestSt) {
      bestSt = g.st;
      best = { lat: n.lat, lon: n.lon };
    }
  }
  return best;
}

/**
 * Rotated park quad from `data/park_zones.json` bounds only (not park-tagged edges).
 * East = lower avenue number, west = higher (Manhattan numbering).
 */
export function parkPolygonFromGraph(
  graph: PlayGraph,
  parkName: string
): ParkLatLng[] | null {
  const zone = PARK_ZONES.find((z) => z.name === parkName);
  if (!zone) return null;

  const { streetMin: s0, streetMax: s1, aveMin: a0, aveMax: a1 } = zone;
  const se = cornerOnAvenue(graph, a0, s0, s1, "south");
  const sw = cornerOnAvenue(graph, a1, s0, s1, "south");
  const nw = cornerOnAvenue(graph, a1, s0, s1, "north");
  const ne = cornerOnAvenue(graph, a0, s0, s1, "north");

  if (se && sw && nw && ne) {
    return [se, sw, nw, ne];
  }
  return null;
}

export function parkPolygonsFromGraph(graph: PlayGraph): Map<string, ParkLatLng[]> {
  const out = new Map<string, ParkLatLng[]>();
  for (const z of PARK_ZONES) {
    const poly = parkPolygonFromGraph(graph, z.name);
    if (poly) out.set(z.name, poly);
  }
  return out;
}
