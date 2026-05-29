import L from "leaflet";
import { gridLineFromName } from "./gridLine";
import type { PlayGraph } from "./playGraph";

const LABEL_FONT = "700 13px system-ui, -apple-system, sans-serif";
const LABEL_FILL = "#f8fbff";
const LABEL_STROKE = "rgba(240, 68, 200, 0.72)";
const LABEL_OFFSET_PX = 9;
const MIN_SCREEN_LEN_PX = 5;
const AVENUE_LABEL_EVERY_STREETS = 20;

export type GridLabel = {
  kind: "ave" | "st";
  num: number;
  text: string;
  edgeId: number;
  pixel: number;
};

function inViewport(x: number, y: number, w: number, h: number, pad: number): boolean {
  return x >= -pad && y >= -pad && x <= w + pad && y <= h + pad;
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

/** Avenue segment south of street N (between N and N+1) when N is a multiple of 20. */
function shouldLabelAvenueSegment(graph: PlayGraph, edgeId: number): boolean {
  const e = graph.edge(edgeId);
  const a = gridNumsAtNode(graph, e.a);
  const b = gridNumsAtNode(graph, e.b);
  if (a.st == null || b.st == null) return false;
  const lo = Math.min(a.st, b.st);
  return lo > 0 && lo % AVENUE_LABEL_EVERY_STREETS === 0;
}

/** Avenue: every 20th street. Street numbers: every 5th, one visible segment at draw time. */
export function gridLabelsFromGraph(graph: PlayGraph): GridLabel[] {
  const labels: GridLabel[] = [];
  const streetByNum = new Map<number, GridLabel[]>();

  for (const e of graph.data.edges) {
    const line = gridLineFromName(e.name);
    if (!line) continue;
    const pixel = Math.max(0, Math.floor(e.pixels / 2));
    const lab: GridLabel = {
      kind: line.kind,
      num: line.num,
      text: String(line.num),
      edgeId: e.id,
      pixel,
    };
    if (line.kind === "ave") {
      if (shouldLabelAvenueSegment(graph, e.id)) labels.push(lab);
      continue;
    }
    if (line.num % 5 !== 0) continue;
    const list = streetByNum.get(line.num) ?? [];
    list.push(lab);
    streetByNum.set(line.num, list);
  }

  for (const list of streetByNum.values()) {
    labels.push(...list);
  }
  return labels;
}

function toScreen(
  graph: PlayGraph,
  map: L.Map,
  edgeId: number,
  pixel: number
): L.Point {
  const ll = graph.pixelLatLon(edgeId, pixel);
  return map.latLngToContainerPoint([ll.lat, ll.lon]);
}

function drawOneLabel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string
): void {
  ctx.lineWidth = 4;
  ctx.strokeStyle = LABEL_STROKE;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = LABEL_FILL;
  ctx.fillText(text, x, y);
}

export function drawGridLabels(
  ctx: CanvasRenderingContext2D,
  map: L.Map,
  graph: PlayGraph,
  labels: GridLabel[]
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const pad = 28;
  const streetDrawn = new Set<number>();

  ctx.save();
  ctx.font = LABEL_FONT;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (const lab of labels) {
    if (lab.kind === "st") {
      if (streetDrawn.has(lab.num)) continue;
    }

    const e = graph.edge(lab.edgeId);
    const endPixel = Math.max(1, e.pixels - 1);
    const mid = toScreen(graph, map, lab.edgeId, lab.pixel);
    if (!inViewport(mid.x, mid.y, w, h, pad)) continue;

    if (lab.kind === "st") streetDrawn.add(lab.num);

    const p0 = toScreen(graph, map, lab.edgeId, 0);
    const p1 = toScreen(graph, map, lab.edgeId, endPixel);
    let dx = p1.x - p0.x;
    let dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy);
    if (len < MIN_SCREEN_LEN_PX) continue;
    dx /= len;
    dy /= len;

    const nx = -dy;
    const ny = dx;
    const x = mid.x + nx * LABEL_OFFSET_PX;
    const y = mid.y + ny * LABEL_OFFSET_PX;

    drawOneLabel(ctx, x, y, lab.text);
  }

  ctx.restore();
}
