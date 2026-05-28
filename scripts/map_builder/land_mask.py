from __future__ import annotations

from pathlib import Path
from typing import Any

from shapely.geometry import Point
from shapely.ops import unary_union

WATER_TAGS: dict[str, Any] = {
    "natural": ["water", "bay", "strait"],
    "waterway": ["riverbank", "dock"],
    "landuse": "basin",
}


def _load_water_union(
    bbox: tuple[float, float, float, float],
    cache_dir: Path,
) -> Any | None:
    """Union of OSM water polygons in bbox (lon/lat). Cached as GeoJSON."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_path = cache_dir / "water_mask.geojson"
    if cache_path.exists():
        try:
            import geopandas as gpd

            gdf = gpd.read_file(cache_path)
            if len(gdf):
                return unary_union(gdf.geometry)
        except Exception:
            pass

    try:
        import osmnx as ox

        south, west, north, east = bbox
        gdf = ox.features_from_bbox(bbox=(west, south, east, north), tags=WATER_TAGS)
        if gdf is None or gdf.empty:
            return None
        gdf = gdf[gdf.geometry.notna()]
        if gdf.empty:
            return None
        gdf.to_file(cache_path, driver="GeoJSON")
        return unary_union(gdf.geometry)
    except Exception:
        return None


def point_on_land(
    lat: float,
    lon: float,
    water: Any | None,
    bbox: tuple[float, float, float, float],
) -> bool:
    south, west, north, east = bbox
    # Quick reject: Hudson / rivers on west and south tip
    if lon < west + 0.0012:
        return False
    if lat < south + 0.0015 and lon < west + 0.004:
        return False
    if water is None:
        return True
    pt = Point(lon, lat)
    if water.contains(pt):
        return False
    if water.touches(pt):
        return False
    return True


def filter_grid_to_land(
    nodes: list[dict[str, Any]],
    edges: list[dict[str, Any]],
    bbox: tuple[float, float, float, float],
    cache_dir: Path,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    water = _load_water_union(bbox, cache_dir)
    keep = [
        n
        for n in nodes
        if point_on_land(float(n["lat"]), float(n["lon"]), water, bbox)
    ]
    if len(keep) == len(nodes):
        return nodes, edges
    old_to_new = {n["id"]: i for i, n in enumerate(keep)}
    for i, n in enumerate(keep):
        n["id"] = i
    new_edges: list[dict[str, Any]] = []
    for e in edges:
        a, b = e["a"], e["b"]
        if a not in old_to_new or b not in old_to_new:
            continue
        new_edges.append({**e, "a": old_to_new[a], "b": old_to_new[b]})
    return keep, new_edges
