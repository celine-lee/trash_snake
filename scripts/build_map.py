#!/usr/bin/env python3
"""
Phased map builder for Trash Snake.

Why is this slow?
  Phase 2 (streets) — OSMnx downloads the walk network from Overpass. Even a
  ~1 km radius can mean many sub-queries and minutes on a busy server.
  Phase 3 (POIs) — Usually faster (one compact node-only query).

Artifacts (under public/data/build/):
  region.json, bbox_preview.png, streets.json, establishments.json
Final game file:
  public/data/manhattan_map.json

Usage:
  python scripts/build_map.py              # full pipeline
  python scripts/build_map.py --preview    # phase 1 only (bbox + image)
  python scripts/build_map.py --force      # ignore cached phase artifacts
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUILD_DIR = ROOT / "public" / "data" / "build"
OUT_PATH = ROOT / "public" / "data" / "manhattan_map.json"
CACHE_DIR = ROOT / "cache"

# (south, west, north, east)
# Default: same grid logic as original core, larger rectangle (water mask clips rivers).
CORE_MANHATTAN_BBOX = (40.728, -74.005, 40.768, -73.965)  # original Chelsea–Midtown
WIDE_CORE_MANHATTAN_BBOX = (40.728, -74.005, 40.800, -73.955)  # north to ~96th, slightly wider
FULL_MANHATTAN_BBOX = (40.700, -74.020, 40.882, -73.907)

DEFAULT_RADIUS_M = 900  # used only when streets are fetched by point+radius, not bbox


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Build Trash Snake map (phased)")
    p.add_argument("--full", action="store_true", help="Full island-height bbox (slow)")
    p.add_argument(
        "--compact",
        action="store_true",
        help="Smaller legacy bbox (Chelsea–Midtown only)",
    )
    p.add_argument("--preview", action="store_true", help="Phase 1 only: describe bbox + preview image")
    p.add_argument("--force", action="store_true", help="Rebuild cached streets/POI artifacts")
    p.add_argument("--radius", type=int, default=DEFAULT_RADIUS_M, help="Street graph radius in meters")
    p.add_argument("--seed", type=int, default=42, help="Random seed for POI sampling")
    p.add_argument(
        "--pois-only",
        action="store_true",
        help="Skip phases 1–2; reuse streets.json, run POIs + assemble only",
    )
    return p.parse_args()


def main() -> None:
    # Allow running as script from repo root
    sys.path.insert(0, str(ROOT / "scripts"))
    from map_builder.assemble import run_assemble_phase
    from map_builder.log import PhaseLogger
    from map_builder.pois import POIS_PER_CATEGORY, run_pois_phase
    from map_builder.region import run_region_phase
    from map_builder.streets import run_streets_phase

    args = parse_args()
    if args.full:
        bbox = FULL_MANHATTAN_BBOX
        label = "full Manhattan bbox"
    elif args.compact:
        bbox = CORE_MANHATTAN_BBOX
        label = "core Manhattan (Chelsea–Midtown, original)"
    else:
        bbox = WIDE_CORE_MANHATTAN_BBOX
        label = "wide core (Chelsea–~96th St, original grid logic)"
    south, west, north, east = bbox
    center_lat = (south + north) / 2
    center_lon = (west + east) / 2
    radius = args.radius if not args.full else min(args.radius * 2, 1800)

    if args.preview:
        n_phases = 1
    elif args.pois_only:
        n_phases = 2
    else:
        n_phases = 4
    log = PhaseLogger(total_phases=n_phases)

    print("")
    print("Trash Snake — map builder")
    print("────────────────────────────────────────")
    print("Slow step is usually Phase 2: OSMnx → Overpass street download.")
    print("Use --preview first to confirm the bbox, then run without it.")
    print("")

    streets_path = BUILD_DIR / "streets.json"
    region_path = BUILD_DIR / "region.json"

    if args.pois_only:
        if not streets_path.exists():
            print("Error: --pois-only requires public/data/build/streets.json", file=sys.stderr)
            sys.exit(1)
        import json

        streets = json.loads(streets_path.read_text(encoding="utf-8"))
        nodes, edges = streets["nodes"], streets["edges"]
        raw_ave = streets.get("gridCellAveM")
        raw_st = streets.get("gridCellStM")
        grid_cell_ave_m = float(raw_ave) if isinstance(raw_ave, (int, float)) else None
        grid_cell_st_m = float(raw_st) if isinstance(raw_st, (int, float)) else None
        region_meta = (
            json.loads(region_path.read_text(encoding="utf-8"))
            if region_path.exists()
            else {"label": label, "bbox": {"south": south, "west": west, "north": north, "east": east}}
        )
        log.info("Skipping region & streets (using cached streets.json)")
    else:
        grid_cell_ave_m = None
        grid_cell_st_m = None
        log.phase("Region check & bbox preview")
        region_meta = run_region_phase(
            south, west, north, east, label, radius, BUILD_DIR, log
        )

        if args.preview:
            log.done("Preview only — open public/data/build/bbox_preview.png (or .svg)")
            print("")
            print("Next: npm run map   (full build)")
            return

        log.phase("Street network (OSMnx → Overpass)")
        nodes, edges, grid_cell_ave_m, grid_cell_st_m = run_streets_phase(
            center_lat,
            center_lon,
            radius,
            CACHE_DIR,
            streets_path,
            log,
            force=args.force,
            bbox=bbox,
        )

    log.phase("Establishments (Overpass, coarse sample)")
    pois_path = BUILD_DIR / "establishments.json"
    establishments = run_pois_phase(
        bbox,
        nodes,
        pois_path,
        POIS_PER_CATEGORY,
        args.seed,
        log,
        force=args.force,
    )

    log.phase("Assemble game artifact")
    run_assemble_phase(
        region_meta,
        nodes,
        edges,
        establishments,
        OUT_PATH,
        log,
        grid_cell_ave_m=grid_cell_ave_m,
        grid_cell_st_m=grid_cell_st_m,
    )
    log.done()

    print("")
    print("Artifacts:")
    print(f"  Preview:  {BUILD_DIR / 'bbox_preview.png'}")
    print(f"  Region:   {BUILD_DIR / 'region.json'}")
    print(f"  Streets:  {streets_path}")
    print(f"  POIs:     {pois_path}")
    print(f"  Play:     {OUT_PATH}")
    print("")
    print("Run the game: npm run dev")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nInterrupted — partial artifacts may be in public/data/build/", file=sys.stderr)
        sys.exit(130)
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        sys.exit(1)
