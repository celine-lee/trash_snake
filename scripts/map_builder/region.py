from __future__ import annotations

import io
import json
import math
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import requests
from PIL import Image, ImageDraw

from .log import PhaseLogger

NOMINATIM_URL = "https://nominatim.openstreetmap.org/reverse"
USER_AGENT = "TrashSnakeMapBuilder/0.1 (local dev; github.io/celine-lee)"


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlon / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def bbox_corners(
    south: float, west: float, north: float, east: float
) -> dict[str, tuple[float, float]]:
    return {
        "SW": (south, west),
        "SE": (south, east),
        "NW": (north, west),
        "NE": (north, east),
        "center": ((south + north) / 2, (west + east) / 2),
    }


def reverse_label(lat: float, lon: float, session: requests.Session) -> str:
    try:
        r = session.get(
            NOMINATIM_URL,
            params={"lat": lat, "lon": lon, "format": "json", "zoom": 16},
            headers={"User-Agent": USER_AGENT},
            timeout=15,
        )
        if r.status_code != 200:
            return f"{lat:.4f}, {lon:.4f}"
        data = r.json()
        return data.get("display_name", f"{lat:.4f}, {lon:.4f}")
    except requests.RequestException:
        return f"{lat:.4f}, {lon:.4f}"


def describe_bbox(
    south: float,
    west: float,
    north: float,
    east: float,
    label: str,
    graph_radius_m: int | None,
    log: PhaseLogger,
) -> dict[str, Any]:
    center_lat, center_lon = (south + north) / 2, (west + east) / 2
    width_km = haversine_km(center_lat, west, center_lat, east)
    height_km = haversine_km(south, center_lon, north, center_lon)

    log.info(f"Region label: {label}")
    log.info(f"Bounding box (south, west, north, east): {south}, {west}, {north}, {east}")
    log.info(f"Approx size: {width_km:.2f} km wide × {height_km:.2f} km tall")
    if graph_radius_m:
        log.info(f"Street download uses {graph_radius_m} m radius around center (circle ⊂ box)")

    session = requests.Session()
    log.info("Looking up place names (Nominatim, ~1 req/s)…")
    corners = bbox_corners(south, west, north, east)
    place_names: dict[str, str] = {}
    for name, (lat, lon) in corners.items():
        place_names[name] = reverse_label(lat, lon, session)
        log.info(f"  {name:6s} ({lat:.4f}, {lon:.4f}) → {place_names[name]}")
        time.sleep(1.05)

    meta = {
        "label": label,
        "bbox": {"south": south, "west": west, "north": north, "east": east},
        "center": {"lat": center_lat, "lon": center_lon},
        "sizeKm": {"width": round(width_km, 2), "height": round(height_km, 2)},
        "graphRadiusM": graph_radius_m,
        "placeNames": place_names,
    }
    return meta


def _lat_lon_to_tile(lat: float, lon: float, zoom: int) -> tuple[int, int]:
    lat_rad = math.radians(lat)
    n = 2**zoom
    x = int((lon + 180.0) / 360.0 * n)
    y = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
    return x, y


def stitch_tile_preview(
    south: float,
    west: float,
    north: float,
    east: float,
    out_path: Path,
    log: PhaseLogger,
    zoom: int = 14,
) -> bool:
    """Stitch OSM raster tiles for a quick geographic snapshot (no API key)."""
    x_min, y_min = _lat_lon_to_tile(north, west, zoom)
    x_max, y_max = _lat_lon_to_tile(south, east, zoom)
    rows: list[list[Image.Image]] = []
    log.info(f"Stitching OSM tiles at zoom {zoom} ({x_max - x_min + 1}×{y_max - y_min + 1})…")
    for y in range(y_min, y_max + 1):
        row: list[Image.Image] = []
        for x in range(x_min, x_max + 1):
            url = f"https://tile.openstreetmap.org/{zoom}/{x}/{y}.png"
            r = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=20)
            if r.status_code != 200:
                log.info(f"  tile {x},{y} failed ({r.status_code})")
                return False
            row.append(Image.open(io.BytesIO(r.content)).convert("RGB"))
        rows.append(row)
    w = sum(t.width for t in rows[0])
    h = sum(row[0].height for row in rows)
    mosaic = Image.new("RGB", (w, h))
    y_off = 0
    for row in rows:
        x_off = 0
        for tile in row:
            mosaic.paste(tile, (x_off, y_off))
            x_off += tile.width
        y_off += row[0].height
    draw = ImageDraw.Draw(mosaic)
    draw.rectangle([4, 4, w - 4, h - 4], outline="#3ecf8e", width=3)
    draw.text((12, 12), f"bbox S{south} W{west} N{north} E{east}", fill="#ffffff")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    mosaic.save(out_path, "PNG")
    log.info(f"  Saved tile mosaic → {out_path}")
    return True


def write_bbox_preview_png(
    south: float,
    west: float,
    north: float,
    east: float,
    out_path: Path,
    log: PhaseLogger,
) -> bool:
    """Download a static map image for the bbox (tile stitch, then optional static API)."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        if stitch_tile_preview(south, west, north, east, out_path, log):
            return True
    except Exception as exc:
        log.info(f"  Tile stitch failed ({exc})")

    params = {
        "bbox": f"{west},{south},{east},{north}",
        "format": "png",
        "maptype": "osmarenderer",
        "width": 720,
        "height": 520,
        "markers": f"{(south + north) / 2},{(west + east) / 2},lightblue1",
    }
    url = f"https://staticmap.openstreetmap.de/staticmap.php?{urlencode(params)}"
    log.info("Trying static map API…")
    try:
        r = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=60)
        if r.status_code == 200 and "image" in r.headers.get("content-type", ""):
            out_path.write_bytes(r.content)
            log.info(f"  Saved preview → {out_path}")
            return True
    except requests.RequestException as exc:
        log.info(f"  Static API failed ({exc})")

    write_bbox_preview_svg(south, west, north, east, out_path.with_suffix(".svg"), log)
    return False


def write_bbox_preview_svg(
    south: float,
    west: float,
    north: float,
    east: float,
    out_path: Path,
    log: PhaseLogger,
) -> bool:
    w, h = 720, 520
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}">
  <rect width="100%" height="100%" fill="#1a2332"/>
  <rect x="40" y="40" width="{w-80}" height="{h-80}" fill="none" stroke="#3ecf8e" stroke-width="3" stroke-dasharray="8 6"/>
  <text x="{w//2}" y="28" fill="#e8eef7" font-family="system-ui" font-size="14" text-anchor="middle">Trash Snake — bbox preview (not to scale)</text>
  <text x="{w//2}" y="{h-50}" fill="#8b9cb3" font-family="monospace" font-size="12" text-anchor="middle">S {south}  W {west}  N {north}  E {east}</text>
  <text x="{w//2}" y="{h-28}" fill="#8b9cb3" font-family="system-ui" font-size="11" text-anchor="middle">Open staticmap in browser or re-run when online for PNG</text>
</svg>"""
    out_path.write_text(svg, encoding="utf-8")
    log.info(f"  Saved SVG fallback → {out_path}")
    return True


def run_region_phase(
    south: float,
    west: float,
    north: float,
    east: float,
    label: str,
    graph_radius_m: int | None,
    build_dir: Path,
    log: PhaseLogger,
) -> dict[str, Any]:
    meta = describe_bbox(south, west, north, east, label, graph_radius_m, log)
    preview_png = build_dir / "bbox_preview.png"
    write_bbox_preview_png(south, west, north, east, preview_png, log)
    if preview_png.exists():
        meta["previewImage"] = "build/bbox_preview.png"
    else:
        meta["previewImage"] = "build/bbox_preview.svg"
    region_path = build_dir / "region.json"
    region_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    log.info(f"Wrote region artifact → {region_path}")
    return meta
