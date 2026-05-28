from __future__ import annotations

import math
import re
from collections import defaultdict
from typing import Any

SNAP_M = 32.0
_AVE = re.compile(r"(?i)\b(?:avenue|ave)\b")
_ST = re.compile(r"(?i)\b(?:street|st)\b")


def _dist_m(na: dict, nb: dict) -> float:
    return math.hypot(nb["x"] - na["x"], nb["y"] - na["y"])


def _primary_name(name: str) -> str:
    return (name or "").split(";")[0].strip()


def _names_at_node(node_id: int, edges: list[dict]) -> set[str]:
    out: set[str] = set()
    for e in edges:
        if e["a"] == node_id or e["b"] == node_id:
            out.add(_primary_name(e.get("name") or ""))
    return out


def _should_bridge(names_a: set[str], names_b: set[str]) -> bool:
    if not names_a or not names_b:
        return False
    if names_a == names_b:
        return False
    all_names = names_a | names_b
    has_ave = any(_AVE.search(n) for n in all_names)
    has_st = any(_ST.search(n) for n in all_names)
    if has_ave and has_st:
        return True
    # Numbered street meets numbered avenue spelled differently at corner
    return len(all_names) >= 2


def bridge_grid_corners(
    nodes: list[dict[str, Any]],
    edges: list[dict[str, Any]],
    snap_m: float = SNAP_M,
) -> tuple[list[dict[str, Any]], int]:
    """
    Merge endpoint nodes that should be the same intersection but OSM left a gap.
    """
    if not edges:
        return edges, 0

    node_by = {n["id"]: n for n in nodes}
    endpoints: set[int] = set()
    for e in edges:
        endpoints.add(e["a"])
        endpoints.add(e["b"])

    parent = {nid: nid for nid in endpoints}

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    merged_pairs = 0
    ep = list(endpoints)
    for i in range(len(ep)):
        for j in range(i + 1, len(ep)):
            a, b = ep[i], ep[j]
            if find(a) == find(b):
                continue
            na, nb = node_by[a], node_by[b]
            if _dist_m(na, nb) > snap_m:
                continue
            names_a = _names_at_node(a, edges)
            names_b = _names_at_node(b, edges)
            if not _should_bridge(names_a, names_b):
                continue
            union(a, b)
            merged_pairs += 1

    if merged_pairs == 0:
        return edges, 0

    remap = {nid: find(nid) for nid in endpoints}
    out: list[dict[str, Any]] = []
    seen: set[tuple[int, int]] = set()
    for e in edges:
        a, b = remap[e["a"]], remap[e["b"]]
        if a == b:
            continue
        key = (min(a, b), max(a, b))
        if key in seen:
            continue
        seen.add(key)
        out.append({**e, "a": a, "b": b})

    return out, merged_pairs
