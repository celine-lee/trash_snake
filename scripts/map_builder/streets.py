from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import networkx as nx
import osmnx as ox

from .log import PhaseLogger
from .osm_tags import osm_tag_str
from .rect_grid import build_rectangular_grid, measure_block_cells_m
from .street_filter import filter_grid_streets


def graph_to_game(G_ll: nx.MultiDiGraph, G_proj: nx.MultiDiGraph) -> tuple[list[dict], list[dict]]:
    osm_to_game: dict[int, int] = {}
    nodes: list[dict[str, Any]] = []

    for i, osm_id in enumerate(G_proj.nodes()):
        osm_to_game[osm_id] = i
        px, py = G_proj.nodes[osm_id]["x"], G_proj.nodes[osm_id]["y"]
        ll = G_ll.nodes[osm_id]
        nodes.append(
            {
                "id": i,
                "x": round(px, 2),
                "y": round(py, 2),
                "lat": ll["y"],
                "lon": ll["x"],
            }
        )

    edge_map: dict[tuple[int, int], str] = {}
    for u, v, _key, data in G_proj.edges(keys=True, data=True):
        a, b = osm_to_game[u], osm_to_game[v]
        if a == b:
            continue
        key = (min(a, b), max(a, b))
        name = osm_tag_str(data.get("name") or data.get("ref"))
        if name and (key not in edge_map or len(name) > len(edge_map[key])):
            edge_map[key] = name

    edges = [{"a": a, "b": b, "name": edge_map[(a, b)]} for a, b in sorted(edge_map)]
    return nodes, edges


def _to_rectangular_grid(
    osm_nodes: list[dict[str, Any]],
    osm_edges: list[dict[str, Any]],
    bbox: tuple[float, float, float, float] | None,
    cache_dir: Path | None,
    log: PhaseLogger,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], float, float]:
    filtered = filter_grid_streets(osm_nodes, osm_edges)
    log.info(f"  Numbered grid streets: {len(osm_edges)} → {len(filtered)} OSM edges")
    cell_ave_m, cell_st_m = measure_block_cells_m(osm_nodes, filtered)
    nodes, edges = build_rectangular_grid(osm_nodes, filtered, bbox, cache_dir)
    log.info(
        f"  Rectangular grid: {len(nodes)} nodes, {len(edges)} edges "
        f"(~{cell_ave_m:.0f}m ave blocks, ~{cell_st_m:.0f}m st blocks)"
    )
    return nodes, edges, cell_ave_m, cell_st_m


def run_streets_phase(
    center_lat: float,
    center_lon: float,
    radius_m: int,
    cache_dir: Path,
    streets_path: Path,
    log: PhaseLogger,
    force: bool = False,
    bbox: tuple[float, float, float, float] | None = None,
) -> tuple[list[dict], list[dict], float, float]:
    osm_cache_path = streets_path.parent / "streets_osm.json"
    if not force and osm_cache_path.exists():
        raw = json.loads(osm_cache_path.read_text(encoding="utf-8"))
        osm_nodes, osm_edges = raw["nodes"], raw["edges"]
        log.info(f"Reusing streets_osm.json ({len(osm_nodes)} nodes) → rectangular grid")
        nodes, edges, cell_ave_m, cell_st_m = _to_rectangular_grid(
            osm_nodes, osm_edges, bbox, cache_dir, log
        )
        streets_path.write_text(
            json.dumps(
                {
                    "nodes": nodes,
                    "edges": edges,
                    "gridCellAveM": round(cell_ave_m, 2),
                    "gridCellStM": round(cell_st_m, 2),
                },
                separators=(",", ":"),
            ),
            encoding="utf-8",
        )
        return nodes, edges, cell_ave_m, cell_st_m

    cache_dir.mkdir(parents=True, exist_ok=True)
    ox.settings.use_cache = True
    ox.settings.cache_folder = str(cache_dir)
    ox.settings.log_console = True

    log.info(
        "Downloading walkable streets via OSMnx (calls Overpass; often the slowest step)…"
    )

    if bbox is not None:
        south, west, north, east = bbox
        log.info(f"  Bbox: S{south} W{west} N{north} E{east} (full rectangle)")
        G_ll = ox.graph_from_bbox(
            bbox=(west, south, east, north),
            network_type="walk",
            simplify=True,
        )
    else:
        log.info(f"  Center: ({center_lat:.4f}, {center_lon:.4f}), radius: {radius_m} m")
        G_ll = ox.graph_from_point(
            (center_lat, center_lon),
            dist=radius_m,
            network_type="walk",
            simplify=True,
        )
    G_proj = ox.project_graph(G_ll)
    log.info(f"  Graph: {G_proj.number_of_nodes()} nodes, {G_proj.number_of_edges()} edges")

    nodes, edges = graph_to_game(G_ll, G_proj)
    streets_path.parent.mkdir(parents=True, exist_ok=True)
    osm_cache_path.write_text(
        json.dumps({"nodes": nodes, "edges": edges}, separators=(",", ":")),
        encoding="utf-8",
    )
    log.info(f"  Cached raw OSM graph → {osm_cache_path.name}")

    nodes, edges, cell_ave_m, cell_st_m = _to_rectangular_grid(nodes, edges, bbox, cache_dir, log)
    streets_path.write_text(
        json.dumps(
            {
                "nodes": nodes,
                "edges": edges,
                "gridCellAveM": round(cell_ave_m, 2),
                "gridCellStM": round(cell_st_m, 2),
            },
            separators=(",", ":"),
        ),
        encoding="utf-8",
    )
    log.info(f"Wrote streets artifact → {streets_path}")
    return nodes, edges, cell_ave_m, cell_st_m
