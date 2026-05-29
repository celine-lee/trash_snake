"""Load shared JSON config from `data/` at repo root."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = REPO_ROOT / "data"


def load_data_json(filename: str) -> Any:
    return json.loads((DATA_DIR / filename).read_text(encoding="utf-8"))


_map_config: dict[str, Any] | None = None
_poi_categories: dict[str, Any] | None = None


def map_config() -> dict[str, Any]:
    global _map_config
    if _map_config is None:
        _map_config = load_data_json("map_config.json")
    return _map_config


def poi_categories_config() -> dict[str, Any]:
    global _poi_categories
    if _poi_categories is None:
        _poi_categories = load_data_json("poi_categories.json")
    return _poi_categories
