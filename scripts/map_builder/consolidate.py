from __future__ import annotations

from collections import defaultdict
from typing import Any


def consolidate_street_chains(
    nodes: list[dict[str, Any]],
    edges: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Merge degree-2 chains where both sides share the same street name.
    Turns many OSM micro-segments into one edge per block/run.
    """
    if not edges:
        return edges

    adj: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for i, e in enumerate(edges):
        adj[e["a"]].append((e["b"], i))
        adj[e["b"]].append((e["a"], i))

    used = [False] * len(edges)
    merged: list[dict[str, Any]] = []

    def walk_chain(start: int, prev: int, name: str) -> tuple[int, list[int]]:
        cur, back = start, prev
        extra: list[int] = []
        while True:
            opts = [(o, idx) for o, idx in adj[cur] if not used[idx] and o != back]
            if len(opts) != 1:
                break
            other, idx = opts[0]
            if (edges[idx].get("name") or "").strip() != name:
                break
            used[idx] = True
            extra.append(idx)
            back, cur = cur, other
        return cur, extra

    for ei, e in enumerate(edges):
        if used[ei]:
            continue
        used[ei] = True
        name = (e.get("name") or "").strip()
        a, b = e["a"], e["b"]
        if name:
            a, pre = walk_chain(a, b, name)
            post: list[int] = []
            b, post = walk_chain(b, a, name)
            _ = pre, post
        merged.append({"a": a, "b": b, "name": name or e.get("name") or ""})

    return merged
