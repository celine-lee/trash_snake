import L from "leaflet";
import type { Establishment } from "./types";
import type { PlayGraph } from "./playGraph";
import type { BodySegment } from "./edgeSnake";
import { drawSnakeDot, drawTailPickup, segmentScreenPoint } from "./edgeRender";

export const DEATH_SCATTER_MS = 1500;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  spin: number;
  icon?: Establishment;
  isHead: boolean;
  born: number;
}

export class DeathScatter {
  private particles: Particle[] = [];
  private started = 0;
  finished = false;

  private constructor(
    readonly graph: PlayGraph,
    readonly map: L.Map
  ) {}

  static fromBody(
    graph: PlayGraph,
    map: L.Map,
    body: BodySegment[],
    segmentIcons: Establishment[] = []
  ): DeathScatter {
    const fx = new DeathScatter(graph, map);
    const pts: { x: number; y: number; icon?: Establishment; isHead: boolean }[] = [];
    for (let i = 0; i < body.length; i++) {
      const seg = body[i]!;
      const p = segmentScreenPoint(graph, map, seg.edgeId, seg.pixel);
      const icon = i > 0 ? segmentIcons[i - 1] : undefined;
      pts.push({ x: p.x, y: p.y, icon, isHead: i === 0 });
    }
    if (!pts.length) return fx;

    let cx = 0;
    let cy = 0;
    for (const p of pts) {
      cx += p.x;
      cy += p.y;
    }
    cx /= pts.length;
    cy /= pts.length;

    const now = performance.now();
    for (const p of pts) {
      const dx = p.x - cx;
      const dy = p.y - cy;
      const dist = Math.hypot(dx, dy) || 1;
      const burst = 2.4 + Math.random() * 4.8;
      const jitter = (Math.random() - 0.5) * 3.2;
      fx.particles.push({
        x: p.x,
        y: p.y,
        vx: (dx / dist) * burst + jitter,
        vy: (dy / dist) * burst + jitter,
        rot: (Math.random() - 0.5) * 0.6,
        spin: (Math.random() - 0.5) * 0.22,
        icon: p.icon,
        isHead: p.isHead,
        born: now,
      });
    }
    fx.started = now;
    return fx;
  }

  advance(now: number): void {
    if (this.finished) return;
    const elapsed = now - this.started;
    const dt = 1 / 60;
    for (const p of this.particles) {
      p.vy += 0.35;
      p.vx *= 0.985;
      p.vy *= 0.985;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.spin;
    }
    if (elapsed >= DEATH_SCATTER_MS) this.finished = true;
  }

  draw(ctx: CanvasRenderingContext2D, now: number): void {
    const elapsed = now - this.started;
    const fadeStart = DEATH_SCATTER_MS * 0.45;
    for (const p of this.particles) {
      const age = Math.max(0, elapsed - (p.born - this.started));
      let alpha = 1;
      if (elapsed > fadeStart) {
        alpha = Math.max(0, 1 - (elapsed - fadeStart) / (DEATH_SCATTER_MS - fadeStart));
      }
      alpha *= 0.92 - age * 0.00008;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      if (p.icon) {
        drawTailPickup(ctx, p.icon, 0, 0);
      } else {
        drawSnakeDot(ctx, 0, 0, p.isHead);
      }
      ctx.restore();
    }
  }
}
