from __future__ import annotations

import math
import statistics
from collections import defaultdict
from typing import Any, Optional

from .grid_scale import pixels_per_block_from_cell_and_dot
from .map_constants import (
    AXIS_LABELS,
    DEFAULT_PIXELS_PER_BLOCK,
    DEFAULT_START_AVE,
    DEFAULT_START_ST,
    MANHATTAN_ANGLE_DEG,
    MAX_PIXELS_STREET_BLOCK,
    SNAKE_RADIUS_PX,
)
from .pois import CRUMBL_CATEGORY
from .rect_grid import _parse_ave, _parse_st


def _start_at_avenue_and_street(
    play_edges: list[dict[str, Any]],
    avenue_num: int,
    street_num: int,
) -> dict[str, Any] | None:
    ave_nodes: set[int] = set()
    st_nodes: set[int] = set()
    for e in play_edges:
        name = (e.get("name") or "").split(";")[0].strip()
        an = _parse_ave(name)
        sn = _parse_st(name)
        if an == avenue_num:
            ave_nodes.add(e["a"])
            ave_nodes.add(e["b"])
        if sn == street_num:
            st_nodes.add(e["a"])
            st_nodes.add(e["b"])
    cross = ave_nodes & st_nodes
    if not cross:
        return None
    node_id = next(iter(cross))

    def _at_node(edge: dict[str, Any], node: int) -> dict[str, Any] | None:
        pixels = max(1, edge.get("pixels", 4))
        if edge["a"] == node:
            return {"edgeId": edge["id"], "pixel": 0, "dir": 1, "nodeId": node}
        if edge["b"] == node:
            return {
                "edgeId": edge["id"],
                "pixel": pixels - 1,
                "dir": -1,
                "nodeId": node,
            }
        return None

    for e in play_edges:
        name = (e.get("name") or "").split(";")[0].strip()
        if _parse_ave(name) == avenue_num:
            start = _at_node(e, node_id)
            if start:
                return start
    for e in play_edges:
        name = (e.get("name") or "").split(";")[0].strip()
        if _parse_st(name) == street_num:
            start = _at_node(e, node_id)
            if start:
                return start
    return None



def _rotate_to_grid(x: float, y: float, rad: float) -> tuple[float, float]:
    c, s = math.cos(rad), math.sin(rad)
    return x * c - y * s, x * s + y * c


def _axis_from_delta(du: float, dv: float) -> int:
    """0=SE (+u), 1=NE (+v), 2=NW (-u), 3=SW (-v)."""
    if abs(du) >= abs(dv):
        return 0 if du > 0 else 2
    return 1 if dv > 0 else 3


def _edge_length_m(ax: float, ay: float, bx: float, by: float) -> float:
    return math.hypot(bx - ax, by - ay)


def _median_edge_length_m(
    edges: list[dict],
    node_by_id: dict[int, dict],
) -> float:
    lengths: list[float] = []
    for e in edges:
        na, nb = node_by_id[e["a"]], node_by_id[e["b"]]
        lengths.append(_edge_length_m(na["x"], na["y"], nb["x"], nb["y"]))
    return float(statistics.median(lengths)) if lengths else 80.0


def pixels_per_block_from_cell_m(block_m: float) -> int:
    """Fallback when bbox/viewport scaling is unavailable."""
    return max(2, min(12, int(round(block_m / 20.0))))


def _grid_line_from_street_name(name: str) -> tuple[str, int] | None:
    n = (name or "").split(";")[0].strip()
    if not n:
        return None
    an = _parse_ave(n)
    if an is not None:
        return ("ave", an)
    sn = _parse_st(n)
    if sn is not None:
        return ("st", sn)
    return None


def _street_line_from_osm_tags(tags: dict | None) -> tuple[str, int] | None:
    if not tags:
        return None
    street = (tags.get("addr:street") or "").strip()
    if not street:
        return None
    return _grid_line_from_street_name(street)


def _edge_on_grid_line(edge_name: str, kind: str, num: int) -> bool:
    line = _grid_line_from_street_name(edge_name)
    return line is not None and line[0] == kind and line[1] == num


def _snap_establishment_to_edge(
    lat: float,
    lon: float,
    edge_list: list[dict],
    nodes: list[dict],
    osm_tags: dict | None = None,
) -> tuple[int, int] | None:
    """Return (edge_id, pixel_index) along nearest edge (prefer addr:street line)."""
    street_line = _street_line_from_osm_tags(osm_tags)
    pool = edge_list
    if street_line:
        kind, num = street_line
        on_street = [
            e for e in edge_list if _edge_on_grid_line(e.get("name") or "", kind, num)
        ]
        if on_street:
            pool = on_street

    best: tuple[int, int] | None = None
    best_d = 1e18
    node_by_id = {n["id"]: n for n in nodes}
    for e in pool:
        na, nb = node_by_id[e["a"]], node_by_id[e["b"]]
        ax, ay = na["lon"], na["lat"]
        bx, by = nb["lon"], nb["lat"]
        dx, dy = bx - ax, by - ay
        len2 = dx * dx + dy * dy
        if len2 < 1e-6:
            continue
        t = max(0.0, min(1.0, ((lon - ax) * dx + (lat - ay) * dy) / len2))
        px, py = ax + t * dx, ay + t * dy
        d = (lon - px) ** 2 + (lat - py) ** 2
        if d < best_d:
            pixels = max(1, e["pixels"])
            best_d = d
            best = (e["id"], int(round(t * (pixels - 1))))
    return best


MAX_MAP_STORES = 26
MIN_STORE_GAP_M = 140.0


def _thin_edge_stores(play_edges: list[dict], nodes: list[dict]) -> None:
    node_by_id = {n["id"]: n for n in nodes}
    cands: list[dict] = []
    rank = 0
    for e in play_edges:
        for store in e["stores"]:
            na, nb = node_by_id[e["a"]], node_by_id[e["b"]]
            pixels = max(1, e["pixels"])
            t = store["pixel"] / (pixels - 1) if pixels > 1 else 0.0
            lat = na["lat"] + (nb["lat"] - na["lat"]) * t
            lon = na["lon"] + (nb["lon"] - na["lon"]) * t
            cands.append(
                {
                    "edge_id": e["id"],
                    "store": store,
                    "priority": 0 if store.get("category") == CRUMBL_CATEGORY else 1,
                    "lat": lat,
                    "lon": lon,
                    "rank": rank,
                }
            )
            rank += 1
    if len(cands) <= MAX_MAP_STORES:
        return

    cands.sort(key=lambda c: (c["priority"], c["rank"]))
    kept: list[dict] = []

    def dist_m(a: dict, b: dict) -> float:
        cos_lat = math.cos(math.radians((a["lat"] + b["lat"]) / 2))
        dx = (b["lon"] - a["lon"]) * 111_320 * cos_lat
        dy = (b["lat"] - a["lat"]) * 110_540
        return math.hypot(dx, dy)

    for c in cands:
        if len(kept) >= MAX_MAP_STORES:
            break
        if any(dist_m(c, k) < MIN_STORE_GAP_M for k in kept):
            continue
        kept.append(c)

    for e in play_edges:
        e["stores"] = []
    for c in kept:
        play_edges[c["edge_id"]]["stores"].append(c["store"])


def _prune_dead_end_edges(play_edges: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Remove dangling stubs (degree-1 leaves) where a U-turn is the only exit."""
    remaining = list(play_edges)
    while True:
        degree: dict[int, int] = defaultdict(int)
        for e in remaining:
            degree[e["a"]] += 1
            degree[e["b"]] += 1
        prune_ids = {
            e["id"]
            for e in remaining
            if degree[e["a"]] <= 1 or degree[e["b"]] <= 1
        }
        if not prune_ids:
            break
        remaining = [e for e in remaining if e["id"] not in prune_ids]
    for i, e in enumerate(remaining):
        e["id"] = i
    return remaining


def _normalize_axes_by_street_name(edges: list[dict]) -> None:
    by_name: dict[str, list[dict]] = defaultdict(list)
    for e in edges:
        name = (e.get("name") or "").strip()
        if name:
            by_name[name].append(e)
    for group in by_name.values():
        axes = [e["axis"] for e in group]
        majority = max(set(axes), key=axes.count)
        for e in group:
            e["axis"] = majority


def _edge_pixels_for_name(
    name: str,
    du: float,
    dv: float,
    pixels_along_avenue: int,
    pixels_along_street: int,
) -> int:
    """Avenue segments = between streets; street segments = between avenues."""
    n = (name or "").split(";")[0].strip()
    if _parse_ave(n) is not None:
        return pixels_along_avenue
    if _parse_st(n) is not None:
        return pixels_along_street
    return pixels_along_street if abs(du) >= abs(dv) else pixels_along_avenue


def build_play_graph(
    nodes: list[dict],
    edges: list[dict],
    establishments: list[dict],
    *,
    grid_cell_ave_m: Optional[float] = None,
    grid_cell_st_m: Optional[float] = None,
    grid_cell_m: Optional[float] = None,
    bbox: Optional[tuple[float, float, float, float]] = None,
) -> dict[str, Any]:
    """Straight segment graph: each edge has a fixed axis and pixel length."""
    rad = math.radians(MANHATTAN_ANGLE_DEG)
    node_by_id = {n["id"]: n for n in nodes}
    if grid_cell_ave_m and grid_cell_st_m:
        block_ave_m, block_st_m = grid_cell_ave_m, grid_cell_st_m
    else:
        block_ave_m = block_st_m = (
            grid_cell_m if grid_cell_m and grid_cell_m > 0 else _median_edge_length_m(
                edges, node_by_id
            )
        )
    lat_center = float(statistics.median(n["lat"] for n in nodes))
    if bbox is not None:
        pixels_along_avenue = pixels_per_block_from_cell_and_dot(
            block_ave_m, lat_center, bbox
        )
        pixels_along_street = pixels_per_block_from_cell_and_dot(
            block_st_m, lat_center, bbox, max_pixels=MAX_PIXELS_STREET_BLOCK
        )
    else:
        pixels_along_avenue = pixels_per_block_from_cell_m(block_ave_m)
        pixels_along_street = pixels_per_block_from_cell_m(block_st_m)
    pixel_meters_ave = block_ave_m / max(pixels_along_avenue - 1, 1)
    pixel_meters_st = block_st_m / max(pixels_along_street - 1, 1)

    play_edges: list[dict[str, Any]] = []
    for i, edge in enumerate(edges):
        a, b = edge["a"], edge["b"]
        na, nb = node_by_id[a], node_by_id[b]
        du, dv = _rotate_to_grid(nb["x"] - na["x"], nb["y"] - na["y"], rad)
        pixels = _edge_pixels_for_name(
            edge.get("name") or "",
            du,
            dv,
            pixels_along_avenue,
            pixels_along_street,
        )
        axis = _axis_from_delta(du, dv)
        pe: dict[str, Any] = {
            "id": i,
            "a": a,
            "b": b,
            "name": edge.get("name") or "",
            "axis": axis,
            "pixels": pixels,
            "stores": [],
        }
        if edge.get("neighborhood"):
            pe["neighborhood"] = edge["neighborhood"]
        if edge.get("park"):
            pe["park"] = edge["park"]
        play_edges.append(pe)

    _normalize_axes_by_street_name(play_edges)
    play_edges = _prune_dead_end_edges(play_edges)

    for est in establishments:
        lat, lon = est.get("lat"), est.get("lon")
        if lat is None or lon is None:
            continue
        snap = _snap_establishment_to_edge(
            lat, lon, play_edges, nodes, est.get("osmTags")
        )
        if snap is None:
            continue
        eid, pixel = snap
        store: dict[str, Any] = {
            "pixel": pixel,
            "name": est["name"],
            "category": est["category"],
            "emoji": est["emoji"],
        }
        if est.get("icon"):
            store["icon"] = est["icon"]
        play_edges[eid]["stores"].append(store)

    _thin_edge_stores(play_edges, nodes)

    best_start = _start_at_avenue_and_street(
        play_edges, DEFAULT_START_AVE, DEFAULT_START_ST
    )
    if best_start is None:
        best_score = -1
        for e in play_edges:
            for node_id, toward_b in ((e["a"], False), (e["b"], True)):
                deg = sum(
                    1
                    for o in play_edges
                    if o["id"] != e["id"] and node_id in (o["a"], o["b"])
                )
                score = e["pixels"] * (1 + deg)
                if score > best_score:
                    best_score = score
                    mid = e["pixels"] // 2
                    best_start = {
                        "edgeId": e["id"],
                        "pixel": mid,
                        "dir": 1 if toward_b else -1,
                        "nodeId": node_id,
                    }

    return {
        "pixelMeters": round(pixel_meters_st, 2),
        "pixelMetersAvenue": round(pixel_meters_ave, 2),
        "pixelMetersStreet": round(pixel_meters_st, 2),
        "pixelsPerBlock": max(pixels_along_avenue, pixels_along_street),
        "pixelsPerBlockAvenue": pixels_along_avenue,
        "pixelsPerBlockStreet": pixels_along_street,
        "blockMeters": round(statistics.median([block_ave_m, block_st_m]), 2),
        "blockMetersAvenue": round(block_ave_m, 2),
        "blockMetersStreet": round(block_st_m, 2),
        "snakeRadiusPx": SNAKE_RADIUS_PX,
        "angleDeg": MANHATTAN_ANGLE_DEG,
        "axisLabels": list(AXIS_LABELS),
        "nodes": [
            {
                "id": n["id"],
                "lat": n["lat"],
                "lon": n["lon"],
                "x": n["x"],
                "y": n["y"],
            }
            for n in nodes
        ],
        "edges": play_edges,
        "start": best_start or {"edgeId": 0, "pixel": 0, "dir": 1, "nodeId": play_edges[0]["a"]},
    }
