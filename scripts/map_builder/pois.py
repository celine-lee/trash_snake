from __future__ import annotations

import json
import math
import random
import re
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

import requests

from .log import PhaseLogger
from .osm_tags import osm_tag_str

OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]

OVERPASS_HEADERS = {
    "User-Agent": "TrashSnakeMapBuilder/0.1 (contact: github.com/celine-lee)",
    "Accept": "*/*",
}

RETRYABLE_HTTP = frozenset({429, 502, 503, 504})
QUERY_PAUSE_S = 3.0
MAX_ATTEMPTS_PER_QUERY = 5

CRUMBL_RE = re.compile(r"crumbl", re.I)
SNAP_MAX_M = 100.0
GRID_CELL = 0.0005

CATEGORY_EMOJI: dict[str, str] = {
    "coffee": "☕",
    "croissant": "🥐",
    "cookie": "🍪",
    "clothing": "👕",
    "shoes": "👟",
    "crumbl": "◉",
}

FILTER_CATEGORIES = ["coffee", "croissant", "cookie", "clothing", "shoes"]

# Fewer combined queries = fewer round trips and less rate limiting
POI_QUERY_BATCHES: list[tuple[str, str]] = [
    (
        "coffee",
        """
[out:json][timeout:60];
(
  node["amenity"="cafe"]({s},{w},{n},{e});
  node["amenity"="coffee_shop"]({s},{w},{n},{e});
  node["shop"="coffee"]({s},{w},{n},{e});
);
out;
""",
    ),
    (
        "bakery & pastry",
        """
[out:json][timeout:60];
(
  node["shop"="bakery"]({s},{w},{n},{e});
  node["shop"="confectionery"]({s},{w},{n},{e});
  node["shop"="pastry"]({s},{w},{n},{e});
);
out;
""",
    ),
    (
        "clothing",
        """
[out:json][timeout:60];
(
  node["shop"="clothes"]({s},{w},{n},{e});
  node["shop"="fashion"]({s},{w},{n},{e});
  node["shop"="boutique"]({s},{w},{n},{e});
);
out;
""",
    ),
    (
        "shoes",
        """
[out:json][timeout:60];
(
  node["shop"="shoes"]({s},{w},{n},{e});
  node["shop"="footwear"]({s},{w},{n},{e});
);
out;
""",
    ),
]


class NodeSnapper:
    def __init__(self, game_nodes: list[dict[str, Any]]) -> None:
        self.nodes = game_nodes
        self._ref_lat = float(sum(n["lat"] for n in game_nodes) / len(game_nodes))
        self._ref_lon = float(sum(n["lon"] for n in game_nodes) / len(game_nodes))
        self._buckets: dict[tuple[int, int], list[int]] = defaultdict(list)
        for i, n in enumerate(game_nodes):
            self._buckets[self._cell(n["lat"], n["lon"])].append(i)

    def _cell(self, lat: float, lon: float) -> tuple[int, int]:
        return (int(lat / GRID_CELL), int(lon / GRID_CELL))

    def _to_local_m(self, lat: float, lon: float) -> tuple[float, float]:
        cos_lat = math.cos(math.radians(self._ref_lat))
        x = (lon - self._ref_lon) * 111_320 * cos_lat
        y = (lat - self._ref_lat) * 110_540
        return x, y

    def nearest(self, lat: float, lon: float) -> int | None:
        px, py = self._to_local_m(lat, lon)
        cx, cy = self._cell(lat, lon)
        best_i: int | None = None
        best_d = SNAP_MAX_M + 1.0
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for i in self._buckets.get((cx + dx, cy + dy), ()):
                    n = self.nodes[i]
                    nx, ny = self._to_local_m(n["lat"], n["lon"])
                    d = math.hypot(px - nx, py - ny)
                    if d < best_d:
                        best_d = d
                        best_i = i
        if best_i is None or best_d > SNAP_MAX_M:
            return None
        return best_i


def _format_query(template: str, bbox: tuple[float, float, float, float]) -> str:
    s, w, n, e = bbox
    return template.format(s=s, w=w, n=n, e=e).strip()


def _post_query(url: str, query: str, timeout: int) -> requests.Response:
    body = f"data={requests.utils.quote(query, safe='')}"
    return requests.post(
        url,
        data=body,
        headers={**OVERPASS_HEADERS, "Content-Type": "application/x-www-form-urlencoded"},
        timeout=timeout,
    )


def _run_batch_query(
    label: str,
    query: str,
    log: PhaseLogger,
) -> list[dict] | None:
    last_err = ""
    url_cycle = 0
    for attempt in range(MAX_ATTEMPTS_PER_QUERY):
        url = OVERPASS_URLS[url_cycle % len(OVERPASS_URLS)]
        host = url.split("/")[2]
        try:
            r = _post_query(url, query, timeout=90)
            if r.status_code == 200:
                return r.json().get("elements", [])
            last_err = f"HTTP {r.status_code}"
            if r.status_code in RETRYABLE_HTTP:
                wait = min(90, 8 * (2**attempt))
                log.info(f"  {label} @ {host} → {r.status_code}, wait {wait}s…")
                time.sleep(wait)
            else:
                log.info(f"  {label} @ {host} → {r.status_code}")
                time.sleep(4)
        except requests.RequestException as exc:
            last_err = str(exc)
            log.info(f"  {label} @ {host} → {exc}")
            time.sleep(6 + attempt * 2)
        url_cycle += 1
    log.info(f"  {label} skipped after retries ({last_err})")
    return None


def fetch_overpass(bbox: tuple[float, float, float, float], log: PhaseLogger) -> list[dict]:
    n_batches = len(POI_QUERY_BATCHES)
    log.info(f"Querying Overpass ({n_batches} combined requests, ~{n_batches * 15}s if healthy)…")
    seen_ids: set[int] = set()
    elements: list[dict] = []

    for i, (label, template) in enumerate(POI_QUERY_BATCHES, 1):
        log.info(f"  [{i}/{n_batches}] {label}")
        query = _format_query(template, bbox)
        batch = _run_batch_query(label, query, log)
        if batch is None:
            continue
        added = 0
        for el in batch:
            eid = el.get("id")
            if eid is not None and eid not in seen_ids:
                seen_ids.add(eid)
                elements.append(el)
                added += 1
        log.info(f"    +{added} nodes ({len(elements)} total)")
        if i < n_batches:
            time.sleep(QUERY_PAUSE_S)

    if not elements:
        raise RuntimeError(
            "All Overpass POI queries failed (rate limit or timeout). "
            "Wait a few minutes and run: npm run map:pois"
        )
    return elements


def element_coords(el: dict) -> tuple[float, float] | None:
    if el.get("type") == "node" and "lat" in el:
        return el["lat"], el["lon"]
    return None


def is_crumbl(tags: dict[str, str]) -> bool:
    for key in ("name", "brand", "operator"):
        val = tags.get(key, "")
        if val and CRUMBL_RE.search(val):
            return True
    return False


def categorize_element(tags: dict[str, str]) -> list[str]:
    cats: list[str] = []
    if is_crumbl(tags):
        cats.append("crumbl")

    amenity = tags.get("amenity", "")
    shop = tags.get("shop", "")
    craft = tags.get("craft", "")

    if amenity in ("cafe", "coffee_shop") or shop == "coffee":
        cats.append("coffee")
    if shop == "bakery" or craft == "bakery":
        cats.append("croissant")
    if shop in ("confectionery", "pastry", "chocolate"):
        cats.append("cookie")
    if shop in ("clothes", "fashion", "boutique"):
        cats.append("clothing")
    if shop in ("shoes", "footwear"):
        cats.append("shoes")
    return cats


def coarse_sample(
    establishments: list[dict[str, Any]],
    per_category: int,
    seed: int,
    log: PhaseLogger,
) -> list[dict[str, Any]]:
    rng = random.Random(seed)
    crumbl = [e for e in establishments if e["category"] == "crumbl"]
    rest = [e for e in establishments if e["category"] != "crumbl"]

    by_cat: dict[str, list[dict]] = defaultdict(list)
    for e in rest:
        by_cat[e["category"]].append(e)

    kept: list[dict] = list(crumbl)
    for cat in FILTER_CATEGORIES:
        pool = by_cat.get(cat, [])
        if len(pool) <= per_category:
            kept.extend(pool)
            log.info(f"  {cat}: kept all {len(pool)}")
        else:
            rng.shuffle(pool)
            kept.extend(pool[:per_category])
            log.info(f"  {cat}: sampled {per_category} of {len(pool)}")

    rng.shuffle(kept)
    log.info(f"Coarse POI total: {len(kept)} (incl. {len(crumbl)} Crumbl)")
    return kept


def process_and_snap(
    elements: list[dict],
    game_nodes: list[dict],
    per_category: int,
    seed: int,
    log: PhaseLogger,
) -> list[dict[str, Any]]:
    snapper = NodeSnapper(game_nodes)
    seen: set[tuple[str, int, str]] = set()
    establishments: list[dict[str, Any]] = []

    for el in elements:
        tags = el.get("tags") or {}
        coords = element_coords(el)
        if not coords:
            continue
        lat, lon = coords
        categories = categorize_element(tags)
        if not categories:
            continue
        idx = snapper.nearest(lat, lon)
        if idx is None:
            continue
        name = osm_tag_str(tags.get("name") or tags.get("brand"), default="Unnamed")
        brand = osm_tag_str(tags.get("brand")) if tags.get("brand") else None
        website = None
        for key in ("website", "contact:website", "url"):
            val = (tags.get(key) or "").strip()
            if val:
                website = val if "://" in val else f"https://{val}"
                break
        osm_image = None
        for key in ("image", "logo", "brand:logo", "image:logo"):
            val = (tags.get(key) or "").strip()
            if val.startswith("http://") or val.startswith("https://"):
                osm_image = val
                break
        for cat in categories:
            key = (name, idx, cat)
            if key in seen:
                continue
            seen.add(key)
            establishments.append(
                {
                    "name": name,
                    "brand": brand,
                    "category": cat,
                    "emoji": CATEGORY_EMOJI[cat],
                    "nodeId": idx,
                    "lat": lat,
                    "lon": lon,
                    "website": website,
                    "osmImage": osm_image,
                    "osmTags": dict(tags),
                }
            )

    log.info(f"Snapped {len(establishments)} POIs before coarse sampling")
    return coarse_sample(establishments, per_category, seed, log)


def run_pois_phase(
    bbox: tuple[float, float, float, float],
    game_nodes: list[dict],
    pois_path: Path,
    per_category: int,
    seed: int,
    log: PhaseLogger,
    force: bool = False,
) -> list[dict[str, Any]]:
    if pois_path.exists() and not force:
        data = json.loads(pois_path.read_text(encoding="utf-8"))
        log.info(f"Reusing cached POIs → {pois_path} ({len(data)} places)")
        return data

    elements = fetch_overpass(bbox, log)
    establishments = process_and_snap(elements, game_nodes, per_category, seed, log)
    pois_path.parent.mkdir(parents=True, exist_ok=True)
    pois_path.write_text(json.dumps(establishments, indent=2), encoding="utf-8")
    log.info(f"Wrote POI artifact → {pois_path}")
    return establishments
