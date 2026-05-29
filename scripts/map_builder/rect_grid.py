from __future__ import annotations

import math
import re
import statistics
from collections import defaultdict
from pathlib import Path
from typing import Any, Optional

from .land_mask import filter_grid_to_land
from .neighborhoods import neighborhood_for
from .parks import park_for

from .map_constants import MANHATTAN_ANGLE_DEG

_AVE_RE = re.compile(r"(?i)(\d+)(?:st|nd|rd|th)?\s*(?:avenue|ave)\b")
_ST_RE = re.compile(r"(?i)(?:(east|west|north|south)\s+)?(\d+)(?:st|nd|rd|th)?\s*(?:street|st)\b")
_SERVICE = re.compile(r"(?i)\bservice\b")


def _rotate_to_grid(x: float, y: float, rad: float) -> tuple[float, float]:
    c, s = math.cos(rad), math.sin(rad)
    return x * c - y * s, x * s + y * c


def _from_grid(u: float, v: float, rad: float) -> tuple[float, float]:
    c, s = math.cos(rad), math.sin(rad)
    return u * c + v * s, -u * s + v * c


def _latlon_to_xy(lat: float, lon: float, ref: dict[str, float]) -> tuple[float, float]:
    cos_lat = math.cos(math.radians(ref["lat"]))
    x = ref["x"] + (lon - ref["lon"]) * 111_320.0 * cos_lat
    y = ref["y"] + (lat - ref["lat"]) * 110_540.0
    return x, y


def _xy_to_latlon(x: float, y: float, ref: dict[str, float]) -> tuple[float, float]:
    cos_lat = math.cos(math.radians(ref["lat"]))
    lat = ref["lat"] + (y - ref["y"]) / 110_540.0
    lon = ref["lon"] + (x - ref["x"]) / (111_320.0 * cos_lat)
    return lat, lon


def _parse_ave(name: str) -> int | None:
    m = _AVE_RE.search(name)
    return int(m.group(1)) if m else None


def _parse_st(name: str) -> int | None:
    m = _ST_RE.search(name)
    return int(m.group(2)) if m else None


def _ordinal(n: int) -> str:
    if 10 <= n % 100 <= 13:
        suf = "th"
    else:
        suf = {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suf}"


def _canonical_ave_name(an: int, names: list[str]) -> str:
    clean = [n for n in names if not _SERVICE.search(n)]
    if clean:
        return max(clean, key=len)
    return f"{_ordinal(an)} Avenue"


def _canonical_st_name(sn: int, names: list[str]) -> str:
    clean = [n for n in names if not _SERVICE.search(n)]
    if clean:
        return max(clean, key=len)
    prefix = ""
    for n in clean or names:
        m = re.match(r"(?i)(east|west|north|south)\s+", n)
        if m:
            prefix = m.group(1).title() + " "
            break
    return f"{prefix}{_ordinal(sn)} Street"


def _edge_meta(street: int, avenue: int) -> dict[str, str]:
    meta: dict[str, str] = {"neighborhood": neighborhood_for(street, avenue)}
    park = park_for(street, avenue)
    if park:
        meta["park"] = park
    return meta


def _fill_numbered_lines(
    lines: list[tuple[int, float]],
) -> list[tuple[int, float]]:
    """Insert every integer street/avenue number between detected OSM lines (linear interp)."""
    if len(lines) < 2:
        return lines
    out: list[tuple[int, float]] = []
    for i in range(len(lines) - 1):
        n1, v1 = lines[i]
        n2, v2 = lines[i + 1]
        if not out or out[-1][0] != n1:
            out.append((n1, v1))
        if n2 <= n1:
            continue
        for n in range(n1 + 1, n2):
            t = (n - n1) / (n2 - n1)
            out.append((n, v1 + t * (v2 - v1)))
    if not out or out[-1][0] != lines[-1][0]:
        out.append(lines[-1])
    return out


def _regularize_line_positions(
    lines: list[tuple[int, float]],
) -> list[tuple[int, float]]:
    """
    Snap mis-detected lines (e.g. 14th St hugging 15th) to sit evenly between neighbors.
    OSM can place a street's median far off when many micro-segments are mis-tagged.
    """
    if len(lines) < 3:
        return lines
    nums = [n for n, _ in lines]
    coords = [v for _, v in lines]
    gaps = [coords[i + 1] - coords[i] for i in range(len(coords) - 1)]
    med_gap = float(statistics.median(gaps))
    if med_gap <= 0:
        return lines
    hi = med_gap * 1.32
    lo = med_gap * 0.68
    changed = True
    while changed:
        changed = False
        for i in range(1, len(coords) - 1):
            g_prev = coords[i] - coords[i - 1]
            g_next = coords[i + 1] - coords[i]
            if g_prev <= hi and g_next >= lo:
                continue
            new_v = (coords[i - 1] + coords[i + 1]) / 2.0
            if abs(new_v - coords[i]) > 0.5:
                coords[i] = new_v
                changed = True
    return list(zip(nums, coords))


def _segment_length_m(
    u1: float,
    v1: float,
    u2: float,
    v2: float,
    ref: dict[str, float],
    rad: float,
) -> float:
    x1, y1 = _from_grid(u1, v1, rad)
    x2, y2 = _from_grid(u2, v2, rad)
    return math.hypot(x2 - x1, y2 - y1)


def _block_cells_m(
    ave_lines: list[tuple[int, float]],
    st_lines: list[tuple[int, float]],
    ref: dict[str, float],
    rad: float,
) -> tuple[float, float]:
    """
  Along avenue: between consecutive streets (shorter blocks).
  Along street: between consecutive avenues (longer blocks).
    """
    along_avenue: list[float] = []
    along_street: list[float] = []
    if len(ave_lines) >= 1 and len(st_lines) >= 2:
        u_mid = statistics.median([u for _, u in ave_lines])
        for i in range(len(st_lines) - 1):
            _, v1 = st_lines[i]
            _, v2 = st_lines[i + 1]
            along_avenue.append(_segment_length_m(u_mid, v1, u_mid, v2, ref, rad))
    if len(st_lines) >= 1 and len(ave_lines) >= 2:
        v_mid = statistics.median([v for _, v in st_lines])
        for i in range(len(ave_lines) - 1):
            _, u1 = ave_lines[i]
            _, u2 = ave_lines[i + 1]
            along_street.append(_segment_length_m(u1, v_mid, u2, v_mid, ref, rad))
    ave_m = float(statistics.median(along_avenue)) if along_avenue else 80.0
    st_m = float(statistics.median(along_street)) if along_street else 80.0
    return ave_m, st_m


def _median_block_cell_m(
    ave_lines: list[tuple[int, float]],
    st_lines: list[tuple[int, float]],
    ref: dict[str, float],
    rad: float,
) -> float:
    """Typical block length (m) — median of avenue- and street-block sizes."""
    ave_m, st_m = _block_cells_m(ave_lines, st_lines, ref, rad)
    return float(statistics.median([ave_m, st_m]))


def _median_gap_m_along_axis(
    lines: list[tuple[int, float]],
    perp_coord: float,
    ref: dict[str, float],
    rad: float,
    along_u: bool,
) -> float:
    gaps: list[float] = []
    for i in range(len(lines) - 1):
        c1, c2 = lines[i][1], lines[i + 1][1]
        if along_u:
            gaps.append(_segment_length_m(c1, perp_coord, c2, perp_coord, ref, rad))
        else:
            gaps.append(_segment_length_m(perp_coord, c1, perp_coord, c2, ref, rad))
    return float(statistics.median(gaps)) if gaps else 80.0


def _square_blocks_centered(
    lines: list[tuple[int, float]],
    cell_m: float,
) -> list[tuple[int, float]]:
    """Equal cell_m steps centered on OSM median line position (square blocks)."""
    if len(lines) < 2 or cell_m <= 0:
        return lines
    nums = [n for n, _ in lines]
    center = statistics.median([c for _, c in lines])
    mid = (len(nums) - 1) / 2.0
    return [(nums[i], center + (i - mid) * cell_m) for i in range(len(nums))]


def _bbox_uv_bounds(
    bbox: tuple[float, float, float, float],
    ref: dict[str, float],
    rad: float,
) -> tuple[float, float, float, float]:
    south, west, north, east = bbox
    us: list[float] = []
    vs: list[float] = []
    for lat, lon in ((south, west), (south, east), (north, west), (north, east)):
        x, y = _latlon_to_xy(lat, lon, ref)
        u, v = _rotate_to_grid(x - ref["x"], y - ref["y"], rad)
        us.append(u)
        vs.append(v)
    pad = 40.0
    return min(us) - pad, max(us) + pad, min(vs) - pad, max(vs) + pad


def _numbered_lines_from_osm(
    nodes: list[dict[str, Any]],
    edges: list[dict[str, Any]],
) -> tuple[
    list[tuple[int, float]],
    list[tuple[int, float]],
    dict[str, float],
    float,
    dict[int, list[str]],
    dict[int, list[str]],
]:
    """Avenue/street line positions in slanted (u,v) from filtered OSM edges."""
    rad = math.radians(MANHATTAN_ANGLE_DEG)
    node_by = {n["id"]: n for n in nodes}
    ref = {
        "x": statistics.median(n["x"] for n in nodes),
        "y": statistics.median(n["y"] for n in nodes),
        "lat": statistics.median(n["lat"] for n in nodes),
        "lon": statistics.median(n["lon"] for n in nodes),
    }
    ave_u: dict[int, list[float]] = defaultdict(list)
    ave_names: dict[int, list[str]] = defaultdict(list)
    st_v: dict[int, list[float]] = defaultdict(list)
    st_names: dict[int, list[str]] = defaultdict(list)

    for e in edges:
        name = (e.get("name") or "").split(";")[0].strip()
        if not name:
            continue
        try:
            na = node_by[e["a"]]
            nb = node_by[e["b"]]
        except KeyError:
            continue
        ua, va = _rotate_to_grid(na["x"] - ref["x"], na["y"] - ref["y"], rad)
        ub, vb = _rotate_to_grid(nb["x"] - ref["x"], nb["y"] - ref["y"], rad)
        u_mid = (ua + ub) / 2
        v_mid = (va + vb) / 2
        an = _parse_ave(name)
        sn = _parse_st(name)
        if an is not None:
            ave_u[an].append(u_mid)
            ave_names[an].append(name)
        elif sn is not None:
            st_v[sn].append(v_mid)
            st_names[sn].append(name)

    ave_lines = sorted((n, statistics.median(us)) for n, us in ave_u.items())
    st_lines = sorted((n, statistics.median(vs)) for n, vs in st_v.items())
    return ave_lines, st_lines, ref, rad, ave_names, st_names


def measure_block_cell_m(nodes: list[dict[str, Any]], edges: list[dict[str, Any]]) -> float:
    """Typical block length (m) from slanted ave/st line spacing in OSM."""
    ave_m, st_m = measure_block_cells_m(nodes, edges)
    return float(statistics.median([ave_m, st_m]))


def measure_block_cells_m(
    nodes: list[dict[str, Any]], edges: list[dict[str, Any]]
) -> tuple[float, float]:
    """(along_avenue_m, along_street_m) from detected slanted line spacing."""
    if not edges or not nodes:
        return 80.0, 80.0
    ave_lines, st_lines, ref, rad, _, _ = _numbered_lines_from_osm(nodes, edges)
    if len(ave_lines) < 2 or len(st_lines) < 2:
        return 80.0, 80.0
    ave_lines = _regularize_line_positions(_fill_numbered_lines(ave_lines))
    st_lines = _regularize_line_positions(_fill_numbered_lines(st_lines))
    return _block_cells_m(ave_lines, st_lines, ref, rad)


def build_rectangular_grid(
    nodes: list[dict[str, Any]],
    edges: list[dict[str, Any]],
    bbox: Optional[tuple[float, float, float, float]] = None,
    cache_dir: Optional[Path] = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """
    Regular Manhattan grid: every numbered ave × street in range, continuous lines.
    """
    if not edges or not nodes:
        return nodes, edges

    ave_lines, st_lines, ref, rad, ave_names, st_names = _numbered_lines_from_osm(nodes, edges)

    if len(ave_lines) < 2 or len(st_lines) < 2:
        return nodes, edges

    ave_lines = _regularize_line_positions(_fill_numbered_lines(ave_lines))
    st_lines = _regularize_line_positions(_fill_numbered_lines(st_lines))

    u_min, u_max, v_min, v_max = (
        _bbox_uv_bounds(bbox, ref, rad) if bbox else (-1e9, 1e9, -1e9, 1e9)
    )

    grid_nodes: dict[tuple[int, int]] = {}
    new_nodes: list[dict[str, Any]] = []

    for ai, (_an, u) in enumerate(ave_lines):
        if u < u_min - 1 or u > u_max + 1:
            continue
        for si, (_sn, v) in enumerate(st_lines):
            if v < v_min - 1 or v > v_max + 1:
                continue
            x, y = _from_grid(u, v, rad)
            x += ref["x"]
            y += ref["y"]
            lat, lon = _xy_to_latlon(x, y, ref)
            nid = len(new_nodes)
            grid_nodes[(ai, si)] = nid
            new_nodes.append(
                {
                    "id": nid,
                    "x": round(x, 2),
                    "y": round(y, 2),
                    "lat": lat,
                    "lon": lon,
                }
            )

    if len(new_nodes) < 4:
        return nodes, edges

    new_edges: list[dict[str, Any]] = []

    for ai, (an, _u) in enumerate(ave_lines):
        if _u < u_min - 1 or _u > u_max + 1:
            continue
        label = _canonical_ave_name(an, ave_names[an])
        for si in range(len(st_lines) - 1):
            k0, k1 = (ai, si), (ai, si + 1)
            if k0 in grid_nodes and k1 in grid_nodes:
                sn = st_lines[si][0]
                new_edges.append(
                    {
                        "a": grid_nodes[k0],
                        "b": grid_nodes[k1],
                        "name": label,
                        **_edge_meta(sn, an),
                    }
                )

    for si, (sn, _v) in enumerate(st_lines):
        if _v < v_min - 1 or _v > v_max + 1:
            continue
        label = _canonical_st_name(sn, st_names[sn])
        for ai in range(len(ave_lines) - 1):
            k0, k1 = (ai, si), (ai + 1, si)
            if k0 in grid_nodes and k1 in grid_nodes:
                an = ave_lines[ai][0]
                new_edges.append(
                    {
                        "a": grid_nodes[k0],
                        "b": grid_nodes[k1],
                        "name": label,
                        **_edge_meta(sn, an),
                    }
                )

    if bbox and cache_dir is not None:
        new_nodes, new_edges = filter_grid_to_land(new_nodes, new_edges, bbox, cache_dir)

    return new_nodes, new_edges
