import L from "leaflet";
import { getStoreIcon } from "./iconSprites";
import { CRUMBL_CATEGORY, type EdgeStore, type StoreVisual } from "./types";
import { lerpEdgeLatLon, type PlayGraph } from "./playGraph";
import type { BodySegment, EdgeSnake } from "./edgeSnake";
import type { DeathScatter } from "./deathScatter";
import type { ParkLatLng } from "./parks";
import { GRID_SCALE, SNAKE_RADIUS as SNAKE_RADIUS_CFG } from "./mapConfig";

const SNAKE_COLOR = "#3ecf8e";
const SNAKE_STROKE = "#0a1218";
export const CRUMBL_COLOR = "#ff4fa8";
const ICON_STROKE = "#0a1218";

export const SNAKE_RADIUS = SNAKE_RADIUS_CFG;
const CRUMBL_HALO_RGBA = "255, 79, 168";
const CRUMBL_HALO_MIN_R = SNAKE_RADIUS * 1.55;
const CRUMBL_HALO_MAX_R = SNAKE_RADIUS * 2.75;
const CRUMBL_HALO_PERIOD_MS = 1500;
const HEAD_OUTLINE = 4.8;
const BODY_OUTLINE = 1.8;
const GAME_EMOJI_FONT = `${SNAKE_RADIUS * 2}px system-ui, Apple Color Emoji, Segoe UI Emoji, sans-serif`;
/** Smaller fraction = tighter zoom on play area. */
const INITIAL_VIEW_FRACTION = GRID_SCALE.initialViewFraction;
function drawEmoji(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fill: string,
  opts?: { stroke?: string; lineWidth?: number }
): void {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.font = GAME_EMOJI_FONT;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const stroke = opts?.stroke ?? ICON_STROKE;
  const lw = opts?.lineWidth ?? 3;
  if (lw > 0 && stroke !== "transparent") {
    ctx.lineWidth = lw;
    ctx.strokeStyle = stroke;
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
  ctx.restore();
}

const STORE_ICON_PX = SNAKE_RADIUS * 2.1;
const TAIL_ICON_PX = SNAKE_RADIUS * 2.35;
const TAIL_RING = "#3ecf8e";
const TAIL_EMOJI_FONT = `${TAIL_ICON_PX}px system-ui, Apple Color Emoji, Segoe UI Emoji, sans-serif`;

export type StoreDrawStyle = "map" | "tail";

function drawCrumblHalo(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  now: number
): void {
  const phase = (now % CRUMBL_HALO_PERIOD_MS) / CRUMBL_HALO_PERIOD_MS;
  const pulse = 0.5 + 0.5 * Math.sin(phase * Math.PI * 2);
  const r = CRUMBL_HALO_MIN_R + (CRUMBL_HALO_MAX_R - CRUMBL_HALO_MIN_R) * pulse;
  const alpha = 0.12 + 0.28 * pulse;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${CRUMBL_HALO_RGBA}, ${alpha})`;
  ctx.fill();
  ctx.restore();
}

function drawCrumblOnMap(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  now: number
): void {
  drawCrumblHalo(ctx, x, y, now);
  ctx.save();
  ctx.font = GAME_EMOJI_FONT;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = CRUMBL_COLOR;
  ctx.fillText("◉", x, y);
  ctx.restore();
}

export function graphHasCrumblStores(graph: PlayGraph): boolean {
  return graph.data.edges.some((e) =>
    e.stores.some((s) => s.category === CRUMBL_CATEGORY)
  );
}

/** Tail segment: same emoji/brand as the Pickups sidebar, with a thin green ring. */
export function drawTailPickup(
  ctx: CanvasRenderingContext2D,
  store: StoreVisual,
  x: number,
  y: number
): void {
  const half = TAIL_ICON_PX / 2;

  if (store.category === CRUMBL_CATEGORY) {
    ctx.save();
    ctx.font = TAIL_EMOJI_FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = CRUMBL_COLOR;
    ctx.fillText("◉", x, y);
    ctx.beginPath();
    ctx.arc(x, y, half + 1.5, 0, Math.PI * 2);
    ctx.strokeStyle = CRUMBL_COLOR;
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.restore();
    return;
  }

  const img = getStoreIcon(store.icon);
  if (img) {
    ctx.save();
    ctx.drawImage(img, x - half, y - half, TAIL_ICON_PX, TAIL_ICON_PX);
    ctx.beginPath();
    ctx.arc(x, y, half + 1, 0, Math.PI * 2);
    ctx.strokeStyle = TAIL_RING;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.font = TAIL_EMOJI_FONT;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#0f1419";
  ctx.fillText(store.emoji, x, y);
  ctx.beginPath();
  ctx.arc(x, y, half + 1, 0, Math.PI * 2);
  ctx.strokeStyle = TAIL_RING;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.restore();
}

export function drawStoreVisual(
  ctx: CanvasRenderingContext2D,
  store: StoreVisual,
  x: number,
  y: number,
  style: StoreDrawStyle = "map",
  now = performance.now()
): void {
  if (style === "tail") {
    drawTailPickup(ctx, store, x, y);
    return;
  }

  if (store.category === CRUMBL_CATEGORY) {
    drawCrumblOnMap(ctx, x, y, now);
    return;
  }

  const img = getStoreIcon(store.icon);
  if (img) {
    const half = STORE_ICON_PX / 2;
    ctx.drawImage(img, x - half, y - half, STORE_ICON_PX, STORE_ICON_PX);
    return;
  }

  drawEmoji(ctx, store.emoji, x, y, "#0f1419", { stroke: "transparent", lineWidth: 0 });
}

export function drawSnakeDot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  isHead: boolean
): void {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = SNAKE_COLOR;
  ctx.strokeStyle = SNAKE_STROKE;
  ctx.lineWidth = isHead ? HEAD_OUTLINE : BODY_OUTLINE;
  ctx.beginPath();
  ctx.arc(x, y, SNAKE_RADIUS, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** Screen pixels between adjacent game pixels along an edge (for margin math). */
export function blockScreenSpacingPx(
  graph: PlayGraph,
  map: L.Map,
  edgeId: number
): number {
  const e = graph.edge(edgeId);
  const step = e.pixels > 1 ? 1 : 0;
  const p0 = segmentScreenPoint(graph, map, edgeId, 0);
  const p1 = segmentScreenPoint(graph, map, edgeId, step);
  const d = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  return d > 2 ? d : SNAKE_RADIUS * 2;
}

/** Pan the locked map so the snake head stays at least `marginBlocks` from the viewport edge. */
export function followSnakeInView(
  map: L.Map,
  graph: PlayGraph,
  snake: EdgeSnake,
  marginBlocks = 5
): void {
  const head = snake.body[0];
  if (!head) return;

  const headLl = graph.pixelLatLon(head.edgeId, head.pixel);
  const margin = Math.round(
    blockScreenSpacingPx(graph, map, head.edgeId) * marginBlocks
  );
  const pad = L.point(margin, margin);

  map.panInside(L.latLng(headLl.lat, headLl.lon), {
    paddingTopLeft: pad,
    paddingBottomRight: pad,
    animate: false,
    noMoveStart: true,
  });
}

export function segmentScreenPoint(
  graph: PlayGraph,
  map: L.Map,
  edgeId: number,
  pixel: number
): L.Point {
  const ll = graph.pixelLatLon(edgeId, pixel);
  return map.latLngToContainerPoint([ll.lat, ll.lon]);
}

export function edgeLatLngs(graph: PlayGraph, edgeId: number): L.LatLngExpression[] {
  const e = graph.edge(edgeId);
  const na = graph.nodeById.get(e.a)!;
  const nb = graph.nodeById.get(e.b)!;
  const steps = Math.max(2, Math.min(24, e.pixels));
  const pts: L.LatLngExpression[] = [];
  for (let i = 0; i < steps; i++) {
    const t = steps <= 1 ? 0 : i / (steps - 1);
    const ll = lerpEdgeLatLon(na, nb, t);
    pts.push([ll.lat, ll.lon]);
  }
  return pts;
}

export function fitAndLockGameZoom(
  map: L.Map,
  graph: PlayGraph,
  focus?: { lat: number; lon: number },
  regionBbox?: { south: number; west: number; north: number; east: number }
): void {
  const pts: L.LatLngExpression[] = [];
  for (const e of graph.data.edges) {
    const na = graph.nodeById.get(e.a)!;
    const nb = graph.nodeById.get(e.b)!;
    pts.push([na.lat, na.lon], [nb.lat, nb.lon]);
  }
  if (!pts.length) return;

  const bounds = L.latLngBounds(pts);
  const sw = bounds.getSouthWest();
  const ne = bounds.getNorthEast();
  let latSpan = ne.lat - sw.lat;
  let lngSpan = ne.lng - sw.lng;

  // Guard against collapsed grids (bad map data) — never zoom to a few meters.
  const MIN_SPAN_DEG = 0.012;
  if (regionBbox) {
    latSpan = Math.max(latSpan, (regionBbox.north - regionBbox.south) * 0.2, MIN_SPAN_DEG);
    lngSpan = Math.max(lngSpan, (regionBbox.east - regionBbox.west) * 0.2, MIN_SPAN_DEG);
  } else {
    latSpan = Math.max(latSpan, MIN_SPAN_DEG);
    lngSpan = Math.max(lngSpan, MIN_SPAN_DEG);
  }

  const center = focus ? L.latLng(focus.lat, focus.lon) : bounds.getCenter();
  const latHalf = (latSpan * INITIAL_VIEW_FRACTION) / 2;
  const lngHalf = (lngSpan * INITIAL_VIEW_FRACTION) / 2;

  map.fitBounds(
    [
      [center.lat - latHalf, center.lng - lngHalf],
      [center.lat + latHalf, center.lng + lngHalf],
    ],
    { padding: [32, 32] }
  );
  const z = map.getZoom();
  map.setMinZoom(z);
  map.setMaxZoom(z);
  map.scrollWheelZoom.disable();
  map.doubleClickZoom.disable();
  if (map.touchZoom) map.touchZoom.disable();
  if (map.boxZoom) map.boxZoom.disable();
}

function drawStore(
  ctx: CanvasRenderingContext2D,
  map: L.Map,
  graph: PlayGraph,
  store: EdgeStore,
  edgeId: number,
  now: number
): void {
  const p = segmentScreenPoint(graph, map, edgeId, store.pixel);
  drawStoreVisual(ctx, store, p.x, p.y, "map", now);
}

function drawSnakeBody(
  ctx: CanvasRenderingContext2D,
  map: L.Map,
  graph: PlayGraph,
  snake: EdgeSnake
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const body = snake.body;

  for (let i = body.length - 1; i >= 1; i--) {
    const seg = body[i]!;
    const p = segmentScreenPoint(graph, map, seg.edgeId, seg.pixel);
    if (p.x < -24 || p.y < -24 || p.x > w + 24 || p.y > h + 24) continue;
    const icon = snake.iconAtBodyIndex(i);
    if (icon) {
      drawTailPickup(ctx, icon, p.x, p.y);
    } else {
      drawSnakeDot(ctx, p.x, p.y, false);
    }
  }

  const head = body[0]!;
  const hp = segmentScreenPoint(graph, map, head.edgeId, head.pixel);
  drawSnakeDot(ctx, hp.x, hp.y, true);
}

export function drawParkFill(
  ctx: CanvasRenderingContext2D,
  map: L.Map,
  ring: ParkLatLng[],
  alpha = 0.28
): void {
  if (ring.length < 3) return;
  ctx.save();
  ctx.beginPath();
  const first = map.latLngToContainerPoint(L.latLng(ring[0]!.lat, ring[0]!.lon));
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < ring.length; i++) {
    const p = map.latLngToContainerPoint(L.latLng(ring[i]!.lat, ring[i]!.lon));
    ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  ctx.fillStyle = `rgba(90, 155, 110, ${alpha})`;
  ctx.fill();
  ctx.restore();
}

export function drawEdgeScene(
  ctx: CanvasRenderingContext2D,
  map: L.Map,
  graph: PlayGraph,
  snake: EdgeSnake | null,
  opts?: {
    death?: DeathScatter;
    now?: number;
    parkFills?: ParkLatLng[][];
  }
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);

  const now = opts?.now ?? performance.now();

  for (const ring of opts?.parkFills ?? []) {
    drawParkFill(ctx, map, ring);
  }

  for (const e of graph.data.edges) {
    for (const store of e.stores) {
      const p = segmentScreenPoint(graph, map, e.id, store.pixel);
      if (p.x < -24 || p.y < -24 || p.x > w + 24 || p.y > h + 24) continue;
      drawStore(ctx, map, graph, store, e.id, now);
    }
  }
  if (opts?.death) {
    opts.death.draw(ctx, now);
    return;
  }

  if (snake && snake.phase !== "dead") {
    drawSnakeBody(ctx, map, graph, snake);
  }
}
