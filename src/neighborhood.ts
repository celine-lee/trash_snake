import type { PlayEdge } from "./types";

/** Neighborhood baked onto each edge at map build (`scripts/map_builder/neighborhoods.py`). */
export function neighborhoodOnEdge(edge: Pick<PlayEdge, "neighborhood" | "name">): string {
  const hood = edge.neighborhood?.trim();
  if (hood) return hood;
  return "Manhattan";
}
