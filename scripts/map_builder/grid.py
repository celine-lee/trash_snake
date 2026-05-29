from __future__ import annotations

import math
from typing import Any

# Manhattan street grid ≈ 29° east of true north (projected meters)
from .map_constants import MANHATTAN_ANGLE_DEG
STREET_CELL_M = 20.0


def _rotate_to_grid(x: float, y: float, rad: float) -> tuple[float, float]:
    c, s = math.cos(rad), math.sin(rad)
    return x * c - y * s, x * s + y * c


def _rotate_from_grid(u: float, v: float, rad: float) -> tuple[float, float]:
    c, s = math.cos(rad), math.sin(rad)
    return u * c + v * s, -u * s + v * c


def _game_axis_path(c0: int, r0: int, c1: int, r1: int) -> list[tuple[int, int]]:
    """L-shaped path using only ±col / ±row (game NE/SE/NW/SW)."""
    cells: list[tuple[int, int]] = [(c0, r0)]
    c, r = c0, r0
    dc, dr = c1 - c0, r1 - r0

    def step_c() -> None:
        nonlocal c
        while c != c1:
            c += 1 if dc > 0 else -1
            cells.append((c, r))

    def step_r() -> None:
        nonlocal r
        while r != r1:
            r += 1 if dr > 0 else -1
            cells.append((c, r))

    if abs(dc) >= abs(dr):
        step_c()
        step_r()
    else:
        step_r()
        step_c()
    return cells


def _dilate_axis(walkable: list[int], cols: int, rows: int) -> None:
    src = walkable[:]
    dirs = ((1, 0), (-1, 0), (0, 1), (0, -1))
    for r in range(rows):
        for c in range(cols):
            if not src[r * cols + c]:
                continue
            for dc, dr in dirs:
                nc, nr = c + dc, r + dr
                if 0 <= nc < cols and 0 <= nr < rows:
                    walkable[nr * cols + nc] = 1


def _bridge_axis_gaps(walkable: list[int], cols: int, rows: int) -> None:
    dirs = ((1, 0), (-1, 0), (0, 1), (0, -1))
    for r in range(rows):
        for c in range(cols):
            if not walkable[r * cols + c]:
                continue
            for dc, dr in dirs:
                nc, nr = c + 2 * dc, r + 2 * dr
                if not (0 <= nc < cols and 0 <= nr < rows):
                    continue
                if not walkable[nr * cols + nc]:
                    continue
                walkable[(r + dr) * cols + (c + dc)] = 1


def _classify_name(name: str) -> str:
    n = name.lower()
    if "avenue" in n or n.endswith(" ave") or " ave." in n:
        return "avenue"
    if "street" in n or " st" in n or "road" in n or "broadway" in n:
        return "street"
    return "street"


def build_play_grid(
    nodes: list[dict],
    edges: list[dict],
    establishments: list[dict],
) -> dict[str, Any]:
    """Rasterize streets into a tilted walkable grid; snap POIs to cells."""
    rad = math.radians(MANHATTAN_ANGLE_DEG)
    node_by_id = {n["id"]: n for n in nodes}

    us: list[float] = []
    vs: list[float] = []
    for n in nodes:
        u, v = _rotate_to_grid(n["x"], n["y"], rad)
        us.append(u)
        vs.append(v)

    pad = STREET_CELL_M * 2
    min_u, max_u = min(us) - pad, max(us) + pad
    min_v, max_v = min(vs) - pad, max(vs) + pad
    cols = int(math.ceil((max_u - min_u) / STREET_CELL_M)) + 1
    rows = int(math.ceil((max_v - min_v) / STREET_CELL_M)) + 1

    def uv_to_cr(u: float, v: float) -> tuple[int, int]:
        c = int((u - min_u) / STREET_CELL_M)
        r = int((v - min_v) / STREET_CELL_M)
        return max(0, min(cols - 1, c)), max(0, min(rows - 1, r))

    walkable = [0] * (cols * rows)
    labels: list[str] = [""] * (cols * rows)
    lats = [0.0] * (cols * rows)
    lons = [0.0] * (cols * rows)

    def mark(c: int, r: int, name: str = "") -> None:
        if 0 <= c < cols and 0 <= r < rows:
            i = r * cols + c
            walkable[i] = 1
            if name and not labels[i]:
                labels[i] = name

    for edge in edges:
        a, b = edge["a"], edge["b"]
        na, nb = node_by_id[a], node_by_id[b]
        ua, va = _rotate_to_grid(na["x"], na["y"], rad)
        ub, vb = _rotate_to_grid(nb["x"], nb["y"], rad)
        c0, r0 = uv_to_cr(ua, va)
        c1, r1 = uv_to_cr(ub, vb)
        name = edge.get("name") or ""
        for c, r in _game_axis_path(c0, r0, c1, r1):
            mark(c, r, name)

    _dilate_axis(walkable, cols, rows)
    _bridge_axis_gaps(walkable, cols, rows)

    # Fill cell centers (lat/lon) for rendering
    for r in range(rows):
        for c in range(cols):
            i = r * cols + c
            if not walkable[i]:
                continue
            u = min_u + (c + 0.5) * STREET_CELL_M
            v = min_v + (r + 0.5) * STREET_CELL_M
            x, y = _rotate_from_grid(u, v, rad)
            # Approximate: use nearest node lat/lon offset from projected delta
            nn = min(nodes, key=lambda n: (n["x"] - x) ** 2 + (n["y"] - y) ** 2)
            dx, dy = x - nn["x"], y - nn["y"]
            scale_lat = 1.0 / 110_540
            scale_lon = 1.0 / (111_320 * math.cos(math.radians(nn["lat"])))
            lats[i] = nn["lat"] + dy * scale_lat
            lons[i] = nn["lon"] + dx * scale_lon

    grid_pois: list[dict] = []
    for e in establishments:
        best_i: int | None = None
        best_d = 1e18
        for r in range(rows):
            for c in range(cols):
                i = r * cols + c
                if not walkable[i]:
                    continue
                d = (lats[i] - e["lat"]) ** 2 + (lons[i] - e["lon"]) ** 2
                if d < best_d:
                    best_d = d
                    best_i = i
        if best_i is None:
            continue
        gc, gr = best_i % cols, best_i // cols
        grid_pois.append(
            {
                "c": gc,
                "r": gr,
                "name": e["name"],
                "category": e["category"],
                "emoji": e["emoji"],
            }
        )

    # Start on best intersection (degree >= 2; prefer 4-way)
    start = (cols // 2, rows // 2)
    best_deg = -1
    for r in range(rows):
        for c in range(cols):
            if not walkable[r * cols + c]:
                continue
            n = sum(
                1
                for dc, dr in ((1, 0), (-1, 0), (0, 1), (0, -1))
                if 0 <= c + dc < cols
                and 0 <= r + dr < rows
                and walkable[(r + dr) * cols + (c + dc)]
            )
            if n >= 2 and n > best_deg:
                best_deg = n
                start = (c, r)

    return {
        "angleDeg": MANHATTAN_ANGLE_DEG,
        "cellM": STREET_CELL_M,
        "cols": cols,
        "rows": rows,
        "minU": min_u,
        "minV": min_v,
        "walkable": walkable,
        "lat": lats,
        "lon": lons,
        "labels": labels,
        "pois": grid_pois,
        "start": {"c": start[0], "r": start[1]},
    }
