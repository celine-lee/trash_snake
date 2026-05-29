import type { EdgeSnake } from "./edgeSnake";
import { loadStoreIcon } from "./iconSprites";
import { snapToEdge, type PlayGraph } from "./playGraph";
import { CRUMBL_CATEGORY, type EdgeStore, type Establishment } from "./types";

const SPAWN_INTERVAL_BASE_MS = 14_000;
const SPAWN_PICKUP_DELAY_BASE_MS = 5_000;
const SPAWN_SCORE_FACTOR = 0.997;
const MIN_SPAWN_INTERVAL_MS = 4_500;
const MIN_PICKUP_DELAY_MS = 2_200;
const SPAWN_BLOCK_RADIUS = 3;
const MAX_ACTIVE_STORES = 22;
const INITIAL_SPAWN_COUNT = 10;
/** Wider search + tighter packing so we can actually place INITIAL_SPAWN_COUNT near start. */
const INITIAL_SPAWN_BLOCK_RADIUS = 5;
const INITIAL_MIN_GAP_M = 48;
const MIN_SPAWN_GAP_M = 90;

/** Refractory N (ms) before a eaten Crumbl respawns at its fixed location. */
export const CRUMBL_REFRACTORY_MS = 5_000;

type CrumblSite = {
  key: string;
  edgeId: number;
  pixel: number;
  name: string;
  emoji: string;
  icon?: string;
};

function crumblKey(lat: number, lon: number): string {
  return `${lat.toFixed(5)},${lon.toFixed(5)}`;
}

function distM(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number }
): number {
  const cos = Math.cos((Math.PI / 180) * ((a.lat + b.lat) / 2));
  return Math.hypot((b.lon - a.lon) * 111_320 * cos, (b.lat - a.lat) * 110_540);
}

function scaledDelay(base: number, min: number, score: number): number {
  return Math.max(min, base * Math.pow(SPAWN_SCORE_FACTOR, score));
}

export class StoreSpawner {
  private readonly shopPool: Establishment[];
  private readonly crumblSites: CrumblSite[];
  private readonly refractoryUntil = new Map<string, number>();
  private nextPeriodicAt = 0;
  private pickupSpawnAt: number | null = null;
  private rng: () => number;

  constructor(
    private readonly graph: PlayGraph,
    establishments: Establishment[],
    seed = Date.now()
  ) {
    const withCoords = establishments.filter((e) => e.lat != null && e.lon != null);
    this.shopPool = withCoords.filter((e) => e.category !== CRUMBL_CATEGORY);
    this.crumblSites = [];
    const seenCrumbl = new Set<string>();

    for (const est of withCoords) {
      if (est.category !== CRUMBL_CATEGORY) continue;
      const key = crumblKey(est.lat!, est.lon!);
      if (seenCrumbl.has(key)) continue;
      const snap = snapToEdge(
        est.lat!,
        est.lon!,
        this.graph.data.edges,
        this.graph.nodeById,
        est.osmTags
      );
      if (!snap) continue;
      seenCrumbl.add(key);
      this.crumblSites.push({
        key,
        edgeId: snap.edgeId,
        pixel: snap.pixel,
        name: est.name,
        emoji: est.emoji || "◉",
        icon: est.icon,
      });
    }

    let s = seed >>> 0;
    this.rng = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0x1_0000_0000;
    };
  }

  reset(): void {
    for (const e of this.graph.data.edges) e.stores = [];
    this.refractoryUntil.clear();
    this.pickupSpawnAt = null;
    this.nextPeriodicAt = performance.now() + scaledDelay(SPAWN_INTERVAL_BASE_MS, MIN_SPAWN_INTERVAL_MS, 0);
    this.placeAllCrumbl();
  }

  seedInitialNearHead(snake: EdgeSnake, count = INITIAL_SPAWN_COUNT): void {
    const head = this.graph.pixelLatLon(snake.edgeId, snake.pixel);
    const radiusM = INITIAL_SPAWN_BLOCK_RADIUS * (this.graph.data.blockMeters ?? 80);
    const candidates: Array<{
      est: Establishment;
      edgeId: number;
      pixel: number;
      dist: number;
      pos: { lat: number; lon: number };
    }> = [];

    for (const est of this.shopPool) {
      if (est.lat == null || est.lon == null) continue;
      const dist = distM(head, { lat: est.lat, lon: est.lon });
      if (dist > radiusM) continue;
      const snap = snapToEdge(
        est.lat,
        est.lon,
        this.graph.data.edges,
        this.graph.nodeById,
        est.osmTags
      );
      if (!snap) continue;
      const pos = this.graph.pixelLatLon(snap.edgeId, snap.pixel);
      if (distM(head, pos) > radiusM) continue;
      candidates.push({ est, edgeId: snap.edgeId, pixel: snap.pixel, dist, pos });
    }
    candidates.sort((a, b) => a.dist - b.dist);

    const placedPos: Array<{ lat: number; lon: number }> = [];
    for (const c of candidates) {
      if (placedPos.length >= count) break;
      if (this.isShopOnMap(c.est)) continue;
      if (placedPos.some((p) => distM(p, c.pos) < INITIAL_MIN_GAP_M)) continue;
      const edge = this.graph.edge(c.edgeId);
      if (edge.stores.some((s) => s.pixel === c.pixel)) continue;

      const store: EdgeStore = {
        pixel: c.pixel,
        name: c.est.name,
        category: c.est.category,
        emoji: c.est.emoji,
        icon: c.est.icon,
      };
      edge.stores.push(store);
      if (store.icon) void loadStoreIcon(store.icon);
      placedPos.push(c.pos);
    }
  }

  onPickup(score: number): void {
    const at = performance.now() + scaledDelay(SPAWN_PICKUP_DELAY_BASE_MS, MIN_PICKUP_DELAY_MS, score);
    if (this.pickupSpawnAt == null || at < this.pickupSpawnAt) this.pickupSpawnAt = at;
  }

  onCrumblCollected(edgeId: number, pixel: number, now = performance.now()): void {
    const site = this.crumblSites.find((c) => c.edgeId === edgeId && c.pixel === pixel);
    if (!site) return;
    this.refractoryUntil.set(site.key, now + CRUMBL_REFRACTORY_MS);
  }

  tick(snake: EdgeSnake, now: number): boolean {
    if (snake.phase === "dead") return false;
    let changed = this.processCrumblRefractory(now);

    if (now >= this.nextPeriodicAt) {
      if (this.trySpawnNearHead(snake)) changed = true;
      this.nextPeriodicAt = now + scaledDelay(SPAWN_INTERVAL_BASE_MS, MIN_SPAWN_INTERVAL_MS, snake.collectionScore);
    }
    if (this.pickupSpawnAt != null && now >= this.pickupSpawnAt) {
      if (this.trySpawnNearHead(snake)) changed = true;
      this.pickupSpawnAt = null;
    }
    return changed;
  }

  private placeAllCrumbl(): void {
    for (const site of this.crumblSites) {
      if (!this.refractoryUntil.has(site.key)) this.placeCrumblSite(site);
    }
  }

  private placeCrumblSite(site: CrumblSite): void {
    const edge = this.graph.edge(site.edgeId);
    if (edge.stores.some((s) => s.category === CRUMBL_CATEGORY && s.pixel === site.pixel)) return;
    const store: EdgeStore = {
      pixel: site.pixel,
      name: site.name,
      category: CRUMBL_CATEGORY,
      emoji: site.emoji,
      icon: site.icon,
    };
    edge.stores.push(store);
    if (store.icon) void loadStoreIcon(store.icon);
  }

  private processCrumblRefractory(now: number): boolean {
    let changed = false;
    for (const site of this.crumblSites) {
      const until = this.refractoryUntil.get(site.key);
      if (until == null || now < until) continue;
      this.refractoryUntil.delete(site.key);
      this.placeCrumblSite(site);
      changed = true;
    }
    return changed;
  }

  private nonCrumblCount(): number {
    return this.graph.data.edges.reduce(
      (n, e) => n + e.stores.filter((s) => s.category !== CRUMBL_CATEGORY).length,
      0
    );
  }

  private spawnRadiusM(): number {
    return SPAWN_BLOCK_RADIUS * (this.graph.data.blockMeters ?? 80);
  }

  private isShopOnMap(est: Establishment): boolean {
    for (const e of this.graph.data.edges) {
      for (const s of e.stores) {
        if (s.category === CRUMBL_CATEGORY) continue;
        if (s.name === est.name && s.category === est.category) return true;
      }
    }
    return false;
  }

  private tooClose(pos: { lat: number; lon: number }): boolean {
    for (const e of this.graph.data.edges) {
      for (const s of e.stores) {
        if (distM(pos, this.graph.pixelLatLon(e.id, s.pixel)) < MIN_SPAWN_GAP_M) return true;
      }
    }
    return false;
  }

  private trySpawnNearHead(snake: EdgeSnake): boolean {
    if (this.nonCrumblCount() >= MAX_ACTIVE_STORES) return false;

    const head = this.graph.pixelLatLon(snake.edgeId, snake.pixel);
    const radiusM = this.spawnRadiusM();
    const candidates: Array<{ est: Establishment; edgeId: number; pixel: number; dist: number }> = [];

    for (const est of this.shopPool) {
      if (this.isShopOnMap(est) || est.lat == null || est.lon == null) continue;
      const dist = distM(head, { lat: est.lat, lon: est.lon });
      if (dist > radiusM) continue;
      const snap = snapToEdge(
        est.lat,
        est.lon,
        this.graph.data.edges,
        this.graph.nodeById,
        est.osmTags
      );
      if (!snap) continue;
      const at = this.graph.pixelLatLon(snap.edgeId, snap.pixel);
      if (distM(head, at) > radiusM) continue;
      candidates.push({ est, edgeId: snap.edgeId, pixel: snap.pixel, dist });
    }
    if (!candidates.length) return false;

    candidates.sort((a, b) => a.dist - b.dist);
    const pickFrom = candidates.slice(0, Math.min(24, candidates.length));
    for (let attempt = 0; attempt < pickFrom.length; attempt++) {
      const c = pickFrom[Math.floor(this.rng() * pickFrom.length)]!;
      const pos = this.graph.pixelLatLon(c.edgeId, c.pixel);
      const edge = this.graph.edge(c.edgeId);
      if (edge.stores.some((s) => s.pixel === c.pixel) || this.tooClose(pos)) continue;

      const store: EdgeStore = {
        pixel: c.pixel,
        name: c.est.name,
        category: c.est.category,
        emoji: c.est.emoji,
        icon: c.est.icon,
      };
      edge.stores.push(store);
      if (store.icon) void loadStoreIcon(store.icon);
      return true;
    }
    return false;
  }
}
