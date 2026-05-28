from __future__ import annotations

from typing import Any


def osm_tag_str(value: Any, default: str = "") -> str:
    """Coerce OSM tag values (sometimes lists) to a single string."""
    if value is None:
        return default
    if isinstance(value, list):
        parts = [osm_tag_str(v) for v in value]
        joined = "; ".join(p for p in parts if p)
        return joined or default
    if isinstance(value, (int, float)):
        return str(value)
    text = str(value).strip()
    return text or default
