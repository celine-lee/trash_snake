/** Match `data/map_config.json` gridScale and `scripts/map_builder/grid_scale.py`. */
import { GRID_SCALE, SNAKE_RADIUS } from "./mapConfig";

export const INITIAL_VIEW_FRACTION = GRID_SCALE.initialViewFraction;
const MAP_PADDING_PX = GRID_SCALE.mapPaddingPx;
const REFERENCE_MAP_WIDTH_PX = GRID_SCALE.referenceMapWidthPx;
const REFERENCE_MAP_HEIGHT_PX = GRID_SCALE.referenceMapHeightPx;
const MIN_PIXELS_PER_BLOCK = GRID_SCALE.minPixelsPerBlock;
const MAX_PIXELS_PER_BLOCK = GRID_SCALE.maxPixelsPerBlock;
export const MAX_PIXELS_STREET_BLOCK = GRID_SCALE.maxPixelsStreetBlock;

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
