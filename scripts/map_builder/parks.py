"""Park zones on the Manhattan grid (street × avenue), baked onto edges at build."""

from __future__ import annotations

from .config import load_data_json


def _load_park_zones() -> list[tuple[str, int, int, int, int]]:
    raw = load_data_json("park_zones.json")
    zones: list[tuple[str, int, int, int, int]] = []
    for z in raw:
        zones.append(
            (
                str(z["name"]),
                int(z["streetMin"]),
                int(z["streetMax"]),
                int(z["aveMin"]),
                int(z["aveMax"]),
            )
        )
    return zones


# (name, street_min, street_max, avenue_min, avenue_max) — inclusive
PARK_ZONES: list[tuple[str, int, int, int, int]] = _load_park_zones()


def park_for(street: int, avenue: int) -> str | None:
    st = int(street)
    av = int(avenue)
    for name, s0, s1, a0, a1 in PARK_ZONES:
        if s0 <= st <= s1 and a0 <= av <= a1:
            return name
    return None
