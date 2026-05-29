import L from "leaflet";
import { loadStoreIcon } from "./iconSprites";
import { gridLineFromName, sameGridLine, type GridLine } from "./gridLine";
import { CRUMBL_CATEGORY, type EdgeStore, type Establishment } from "./types";
import type { PlayGraph } from "./playGraph";

export type SnakePhase = "playing" | "stopped" | "dead";

export interface BodySegment {
  edgeId: number;
  pixel: number;
  icon?: Establishment;
}

export type ScreenVec = { dx: number; dy: number };

export const KEY_TO_SCREEN: Record<string, ScreenVec> = {
  ArrowUp: { dx: 0, dy: -1 },
  w: { dx: 0, dy: -1 },
  W: { dx: 0, dy: -1 },
  ArrowRight: { dx: 1, dy: 0 },
  d: { dx: 1, dy: 0 },
  D: { dx: 1, dy: 0 },
  ArrowDown: { dx: 0, dy: 1 },
  s: { dx: 0, dy: 1 },
  S: { dx: 0, dy: 1 },
  ArrowLeft: { dx: -1, dy: 0 },
  a: { dx: -1, dy: 0 },
  A: { dx: -1, dy: 0 },
};

const SCREEN_LABELS: Array<{ label: string; vec: ScreenVec }> = [
  { label: "up", vec: { dx: 0, dy: -1 } },
  { label: "right", vec: { dx: 1, dy: 0 } },
  { label: "down", vec: { dx: 0, dy: 1 } },
  { label: "left", vec: { dx: -1, dy: 0 } },
];

function dot(a: ScreenVec, b: ScreenVec): number {
  return a.dx * b.dx + a.dy * b.dy;
}

export function screenVecToLabel(v: ScreenVec): string {
  let best = "—";
  let bestDot = 0.35;
  for (const { label, vec } of SCREEN_LABELS) {
    const d = dot(v, vec);
    if (d > bestDot) {
      bestDot = d;
      best = label;
    }
  }
  return best;
}

export class EdgeSnake {
  edgeId: number;
  pixel: number;
  dir: 1 | -1 | null = null;
  /** Last arrow pressed — applied at the next intersection. */
  desiredDir: ScreenVec | null = null;
  body: BodySegment[] = [];
  /** Newest pickup at index 0 → rendered on `body[1]`, like the sidebar list order. */
  segmentIcons: Establishment[] = [];
  /** Pickup points: +5 Crumbl, +1 other. */
  collectionScore = 0;
  private readonly runStartedAt = performance.now();
  private frozenSurvivalSec: number | null = null;
  phase: SnakePhase = "playing";
  stopReason: "self" | null = null;
  pickupLog: Establishment[] = [];
  private growSkips = 0;
  private pendingTailIcons: Establishment[] = [];
  /** Fires when a pickup extends the tail (speed up in main). */
  onGrow?: () => void;
  /** Fires once when the run ends (tail collision). */
  onDeath?: () => void;
  /** Fires after any shop is collected (spawn scheduling, etc.). */
  onPickup?: () => void;
  /** Fires when a Crumbl at a fixed site is collected (refractory respawn). */
  onCrumblPickup?: (loc: { edgeId: number; pixel: number }) => void;

  constructor(
    readonly graph: PlayGraph,
    edgeId: number,
    pixel: number
  ) {
    this.edgeId = edgeId;
    this.pixel = pixel;
    this.body = [{ edgeId, pixel }];
  }

  length(): number {
    return Math.max(0, this.body.length - 1);
  }

  /** Whole seconds from run start until death. */
  survivalSeconds(): number {
    if (this.frozenSurvivalSec != null) return this.frozenSurvivalSec;
    return Math.floor((performance.now() - this.runStartedAt) / 1000);
  }

  private lineKey(edgeId: number): GridLine | null {
    return gridLineFromName(this.graph.edge(edgeId).name || "");
  }

  /** Travel direction in screen space (stable at segment ends). */
  travelVec(map: L.Map): ScreenVec | null {
    if (this.dir === null) return null;
    const e = this.graph.edge(this.edgeId);
    const fromNode = this.dir > 0 ? e.a : e.b;
    return this.graph.screenDirectionFromNode(map, this.edgeId, fromNode);
  }

  currentDirectionLabel(map: L.Map): string {
    const v = this.travelVec(map);
    return v ? screenVecToLabel(v) : "—";
  }

  queuedDirectionLabel(map: L.Map): string {
    if (!this.desiredDir) return "—";
    const cur = this.travelVec(map);
    if (cur && dot(cur, this.desiredDir) > 0.92) return "—";
    return screenVecToLabel(this.desiredDir);
  }

  private isUTurn(edgeId: number, fromNode: number, incoming: ScreenVec, map: L.Map): boolean {
    if (edgeId === this.edgeId) return true;
    const out = this.graph.screenDirectionFromNode(map, edgeId, fromNode);
    if (!out) return true;
    return dot(incoming, out) < -0.7;
  }

  private pickEdgeAtNode(
    nodeId: number,
    want: ScreenVec,
    incoming: ScreenVec,
    map: L.Map
  ): number | null {
    let best: number | null = null;
    let bestDot = -Infinity;
    for (const { edgeId } of this.graph.adjacency.get(nodeId) ?? []) {
      if (this.isUTurn(edgeId, nodeId, incoming, map)) continue;
      const out = this.graph.screenDirectionFromNode(map, edgeId, nodeId);
      if (!out) continue;
      const score = dot(want, out);
      if (score > bestDot) {
        bestDot = score;
        best = edgeId;
      }
    }
    return bestDot > 0.35 ? best : null;
  }

  private pickStraightOnLine(nodeId: number, incoming: ScreenVec, map: L.Map): number | null {
    const current = this.lineKey(this.edgeId);
    if (!current) return null;
    let best: number | null = null;
    let bestDot = 0.75;
    for (const { edgeId } of this.graph.adjacency.get(nodeId) ?? []) {
      if (this.isUTurn(edgeId, nodeId, incoming, map)) continue;
      const lk = this.lineKey(edgeId);
      if (!lk || !sameGridLine(current, lk)) continue;
      const out = this.graph.screenDirectionFromNode(map, edgeId, nodeId);
      if (!out) continue;
      const align = dot(incoming, out);
      if (align > bestDot) {
        bestDot = align;
        best = edgeId;
      }
    }
    return best;
  }

  private pickBestForward(nodeId: number, incoming: ScreenVec, map: L.Map): number | null {
    let best: number | null = null;
    let bestDot = 0.35;
    for (const { edgeId } of this.graph.adjacency.get(nodeId) ?? []) {
      if (this.isUTurn(edgeId, nodeId, incoming, map)) continue;
      const out = this.graph.screenDirectionFromNode(map, edgeId, nodeId);
      if (!out) continue;
      const align = dot(incoming, out);
      if (align > bestDot) {
        bestDot = align;
        best = edgeId;
      }
    }
    return best;
  }

  private crossIntersection(nodeId: number, map: L.Map): number | null {
    const incoming = this.travelVec(map);
    if (!incoming) return null;
    const want = this.desiredDir ?? incoming;
    const turned = this.pickEdgeAtNode(nodeId, want, incoming, map);
    if (turned !== null) return turned;
    const straight = this.pickStraightOnLine(nodeId, incoming, map);
    if (straight !== null) return straight;
    return this.pickBestForward(nodeId, incoming, map);
  }

  handleInput(key: string, map: L.Map): boolean {
    const want = KEY_TO_SCREEN[key];
    if (!want) return false;

    if (this.dir === null) {
      const e = this.graph.edge(this.edgeId);
      const towardB = this.graph.screenDirectionFromNode(map, this.edgeId, e.a);
      const towardA = this.graph.screenDirectionFromNode(map, this.edgeId, e.b);
      const dotB = towardB ? dot(want, towardB) : -1;
      const dotA = towardA ? dot(want, towardA) : -1;
      if (dotB <= 0.35 && dotA <= 0.35) return false;
      this.desiredDir = want;
      this.dir = dotB >= dotA ? 1 : -1;
      this.phase = "playing";
      this.step(map);
      return true;
    }

    this.desiredDir = want;
    return true;
  }

  private die(): void {
    if (this.phase === "dead") return;
    this.frozenSurvivalSec = this.survivalSeconds();
    this.phase = "dead";
    this.stopReason = "self";
    this.onDeath?.();
  }

  private enterEdge(edgeId: number, fromNode: number): void {
    const e = this.graph.edge(edgeId);
    this.edgeId = edgeId;
    if (fromNode === e.a) {
      this.dir = 1;
      this.pixel = 0;
    } else {
      this.dir = -1;
      this.pixel = e.pixels - 1;
    }
  }

  tick(map: L.Map): void {
    if (this.phase === "dead" || this.phase !== "playing" || this.dir === null) return;
    this.step(map);
  }

  /** One grid pixel forward; tail follows unless we are growing from a pickup. */
  private step(map: L.Map): void {
    if (this.dir === null) return;

    const e = this.graph.edge(this.edgeId);
    const nextPix = this.pixel + this.dir;

    if (nextPix < 0 || nextPix >= e.pixels) {
      const node = this.dir > 0 ? e.b : e.a;
      const nextEdge = this.crossIntersection(node, map);
      if (nextEdge === null) {
        this.syncHead();
        this.die();
        return;
      }
      this.enterEdge(nextEdge, node);
      if (!this.commitStep()) {
        this.die();
      }
      return;
    }

    const prev = this.pixel;
    this.pixel = nextPix;
    if (!this.commitStep()) {
      this.pixel = prev;
      this.syncHead();
      this.die();
    }
  }

  /** Shift body: +1 head cell, −1 tail unless growing. Returns false on self-hit. */
  private commitStep(): boolean {
    this.collectStores();
    const willGrow = this.growSkips > 0;
    if (this.hitsOwnBody(willGrow)) return false;

    this.body.unshift({ edgeId: this.edgeId, pixel: this.pixel });

    if (willGrow) {
      this.growSkips--;
      const icon = this.pendingTailIcons.shift();
      if (icon) this.segmentIcons.unshift(icon);
    } else if (this.body.length > 1) {
      this.body.pop();
      while (this.segmentIcons.length > this.body.length - 1) {
        this.segmentIcons.pop();
      }
    }

    return true;
  }

  /** Icon shown on body segment `bodyIndex` (0 = head). */
  iconAtBodyIndex(bodyIndex: number): Establishment | undefined {
    if (bodyIndex <= 0) return undefined;
    return this.segmentIcons[bodyIndex - 1];
  }

  private syncHead(): void {
    this.body[0] = { edgeId: this.edgeId, pixel: this.pixel };
  }

  /** Same grid cell — exact index or shared corner (different edges meet at one node). */
  private samePlayCell(
    a: { edgeId: number; pixel: number },
    b: { edgeId: number; pixel: number }
  ): boolean {
    if (a.edgeId === b.edgeId && a.pixel === b.pixel) return true;
    const la = this.graph.pixelLatLon(a.edgeId, a.pixel);
    const lb = this.graph.pixelLatLon(b.edgeId, b.pixel);
    const cos = Math.cos((Math.PI / 180) * ((la.lat + lb.lat) / 2));
    const dx = (lb.lon - la.lon) * 111_320 * cos;
    const dy = (lb.lat - la.lat) * 110_540;
    const cellM = this.graph.data.pixelMeters ?? 6;
    return Math.hypot(dx, dy) < cellM * 0.55;
  }

  private hitsOwnBody(willGrow: boolean): boolean {
    const head = { edgeId: this.edgeId, pixel: this.pixel };
    const tailIdx = this.body.length - 1;
    for (let i = 1; i < this.body.length; i++) {
      if (!willGrow && i === tailIdx) continue;
      if (this.samePlayCell(head, this.body[i]!)) return true;
    }
    return false;
  }

  private collectStores(): void {
    const e = this.graph.edge(this.edgeId);
    const remain: typeof e.stores = [];
    for (const store of e.stores) {
      if (store.pixel === this.pixel) {
        if (store.category === CRUMBL_CATEGORY) {
          this.onCrumblPickup?.({ edgeId: this.edgeId, pixel: store.pixel });
        }
        const eaten: Establishment = {
          name: store.name,
          category: store.category,
          emoji: store.emoji,
          icon: store.icon,
        };
        this.pickupLog.unshift(eaten);
        if (eaten.icon) void loadStoreIcon(eaten.icon);
        this.collectionScore += store.category === CRUMBL_CATEGORY ? 5 : 1;
        this.pendingTailIcons.push(eaten);
        this.growSkips++;
        this.onGrow?.();
        this.onPickup?.();
      } else {
        remain.push(store);
      }
    }
    e.stores = remain;
  }
}
