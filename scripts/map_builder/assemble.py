from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .log import PhaseLogger
from .play_graph import build_play_graph
from .pois import CRUMBL_CATEGORY, FILTER_CATEGORIES
from .store_icons import attach_store_icons


def run_assemble_phase(
    region_meta: dict[str, Any],
    nodes: list[dict],
    edges: list[dict],
    establishments: list[dict],
    out_path: Path,
    log: PhaseLogger,
    *,
    grid_cell_ave_m: float | None = None,
    grid_cell_st_m: float | None = None,
) -> None:
    icons_dir = out_path.parent / "icons"
    log.info("Resolving store icons (cache → OSM image → favicon → emoji)…")
    attach_store_icons(establishments, icons_dir, log)

    log.info("Building play graph (straight edges with pixel steps)…")
    bbox_meta = region_meta.get("bbox") or {}
    bbox_tuple: tuple[float, float, float, float] | None = None
    if all(k in bbox_meta for k in ("south", "west", "north", "east")):
        bbox_tuple = (
            float(bbox_meta["south"]),
            float(bbox_meta["west"]),
            float(bbox_meta["north"]),
            float(bbox_meta["east"]),
        )
    play_graph = build_play_graph(
        nodes,
        edges,
        establishments,
        grid_cell_ave_m=grid_cell_ave_m,
        grid_cell_st_m=grid_cell_st_m,
        bbox=bbox_tuple,
    )
    n_edges = len(play_graph["edges"])
    n_stores = sum(len(e["stores"]) for e in play_graph["edges"])
    ppb_ave = play_graph.get("pixelsPerBlockAvenue", "?")
    ppb_st = play_graph.get("pixelsPerBlockStreet", "?")
    ave_m = play_graph.get("blockMetersAvenue", "?")
    st_m = play_graph.get("blockMetersStreet", "?")
    log.info(
        f"  {n_edges} edges, {n_stores} stores · "
        f"ave {ppb_ave} px (~{ave_m}m), st {ppb_st} px (~{st_m}m)"
    )

    payload = {
        "meta": {
            "source": "OpenStreetMap + Overpass API",
            "region": region_meta.get("label"),
            "bbox": region_meta.get("bbox"),
            "placeNames": region_meta.get("placeNames"),
            "previewImage": region_meta.get("previewImage"),
            "nodeCount": len(nodes),
            "edgeCount": n_edges,
            "establishmentCount": len(establishments),
            "storeOnEdges": n_stores,
        },
        "nodes": nodes,
        "edges": edges,
        "establishments": establishments,
        "categories": FILTER_CATEGORIES,
        "playGraph": play_graph,
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    size_kb = out_path.stat().st_size / 1024
    log.info(f"Game artifact → {out_path} ({size_kb:.0f} KB)")
    for cat in FILTER_CATEGORIES + [CRUMBL_CATEGORY]:
        n = sum(1 for e in establishments if e["category"] == cat)
        log.info(f"  {cat}: {n}")
