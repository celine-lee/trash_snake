from __future__ import annotations

import re
from typing import Any

# Numbered NYC grid: "6th Avenue", "West 23rd Street", etc. + Broadway.
_BROADWAY = re.compile(r"(?i)\bbroadway\b")
_NUMBERED_GRID = re.compile(
    r"(?i)(?:"
    r"\d+(?:st|nd|rd|th)?\s*(?:street|st|avenue|ave)\b"
    r"|\d+\s+(?:street|st|avenue|ave)\b"
    r"|(?:east|west|north|south)\s+\d+.*(?:street|st|avenue|ave)\b"
    r")"
)


def is_numbered_street_or_avenue(name: str | None) -> bool:
    if not name or not str(name).strip():
        return False
    n = str(name).strip()
    if _BROADWAY.search(n):
        return True
    if not re.search(r"\d", n):
        return False
    return _NUMBERED_GRID.search(n) is not None


def filter_grid_streets(
    nodes: list[dict[str, Any]],
    edges: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Keep only numbered streets/avenues and Broadway."""
    return [e for e in edges if is_numbered_street_or_avenue(e.get("name"))]
