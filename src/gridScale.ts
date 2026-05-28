/** Match scripts/map_builder/grid_scale.py and src/edgeRender.ts */
import { SNAKE_RADIUS } from "./edgeRender";

export const INITIAL_VIEW_FRACTION = 0.28;
const MAP_PADDING_PX = 32;
const REFERENCE_MAP_WIDTH_PX = 900;
const REFERENCE_MAP_HEIGHT_PX = 700;
const MIN_PIXELS_PER_BLOCK = 2;
const MAX_PIXELS_PER_BLOCK = 12;
const MAX_PIXELS_STREET_BLOCK = 16;

export function metersPerScreenPixel(
  latCenter: number,
  latSpanDeg: number,
  lngSpanDeg: number,
  mapW = REFERENCE_MAP_WIDTH_PX,
  mapH = REFERENCE_MAP_HEIGHT_PX
): number {
  const cosLat = Math.cos((latCenter * Math.PI) / 180);
  const visibleLatM = Math.max(latSpanDeg * INITIAL_VIEW_FRACTION * 110_540, 1);
  const visibleLngM = Math.max(lngSpanDeg * INITIAL_VIEW_FRACTION * 111_320 * cosLat, 1);
  const innerW = Math.max(mapW - 2 * MAP_PADDING_PX, 100);
  const innerH = Math.max(mapH - 2 * MAP_PADDING_PX, 100);
  return Math.max(visibleLatM / innerH, visibleLngM / innerW);
}

export function pixelsPerBlockFromCellAndDot(
  cellM: number,
  latCenter: number,
  bbox: { south: number; west: number; north: number; east: number },
  snakeRadiusPx = SNAKE_RADIUS,
  maxPixels = MAX_PIXELS_PER_BLOCK
): number {
  const mpp = metersPerScreenPixel(latCenter, bbox.north - bbox.south, bbox.east - bbox.west);
  const dotDiameterPx = 2 * snakeRadiusPx;
  const blockScreenPx = cellM / mpp;
  const gaps = Math.max(1, blockScreenPx / dotDiameterPx);
  return Math.max(
    MIN_PIXELS_PER_BLOCK,
    Math.min(maxPixels, Math.round(gaps) + 1)
  );
}

export { MAX_PIXELS_STREET_BLOCK };
