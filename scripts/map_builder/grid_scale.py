from __future__ import annotations

import math

from .map_constants import (
    INITIAL_VIEW_FRACTION,
    MAP_PADDING_PX,
    MAX_PIXELS_PER_BLOCK,
    MAX_PIXELS_STREET_BLOCK,
    MIN_PIXELS_PER_BLOCK,
    REFERENCE_MAP_HEIGHT_PX,
    REFERENCE_MAP_WIDTH_PX,
    SNAKE_RADIUS_PX,
)


def meters_per_screen_pixel(
    lat_center: float,
    lat_span_deg: float,
    lng_span_deg: float,
    *,
    map_w: int = REFERENCE_MAP_WIDTH_PX,
    map_h: int = REFERENCE_MAP_HEIGHT_PX,
    view_fraction: float = INITIAL_VIEW_FRACTION,
    padding_px: int = MAP_PADDING_PX,
) -> float:
    """Meters per screen pixel at the locked game zoom (Leaflet fitBounds analogue)."""
    cos_lat = math.cos(math.radians(lat_center))
    visible_lat_m = max(lat_span_deg * view_fraction * 110_540.0, 1.0)
    visible_lng_m = max(lng_span_deg * view_fraction * 111_320.0 * cos_lat, 1.0)
    inner_w = max(map_w - 2 * padding_px, 100)
    inner_h = max(map_h - 2 * padding_px, 100)
    return max(visible_lat_m / inner_h, visible_lng_m / inner_w)


def pixels_per_block_from_cell_and_dot(
    cell_m: float,
    lat_center: float,
    bbox: tuple[float, float, float, float],
    *,
    snake_radius_px: float = SNAKE_RADIUS_PX,
    max_pixels: int = MAX_PIXELS_PER_BLOCK,
) -> int:
    """
    Steps along one grid block so dot centers are ~one diameter apart on screen.
    Uses slanted-grid cell length (m) and the rendered snake dot size (px).
    """
    south, west, north, east = bbox
    mpp = meters_per_screen_pixel(lat_center, north - south, east - west)
    dot_diameter_px = 2.0 * snake_radius_px
    block_screen_px = cell_m / mpp
    gaps = max(1.0, block_screen_px / dot_diameter_px)
    return max(MIN_PIXELS_PER_BLOCK, min(max_pixels, int(round(gaps)) + 1))
