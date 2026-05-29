"""Grid/play constants from `data/map_config.json`."""

from __future__ import annotations

from .config import map_config

_cfg = map_config()
_gs = _cfg["gridScale"]

MANHATTAN_ANGLE_DEG = float(_cfg["angleDeg"])
DEFAULT_START_AVE = int(_cfg["spawn"]["avenue"])
DEFAULT_START_ST = int(_cfg["spawn"]["street"])
DEFAULT_PIXELS_PER_BLOCK = int(_cfg["defaultPixelsPerBlock"])
AXIS_LABELS = tuple(_cfg["axisLabels"])

INITIAL_VIEW_FRACTION = float(_gs["initialViewFraction"])
MAP_PADDING_PX = int(_gs["mapPaddingPx"])
REFERENCE_MAP_WIDTH_PX = int(_gs["referenceMapWidthPx"])
REFERENCE_MAP_HEIGHT_PX = int(_gs["referenceMapHeightPx"])
SNAKE_RADIUS_PX = float(_gs["snakeRadiusPx"])
MIN_PIXELS_PER_BLOCK = int(_gs["minPixelsPerBlock"])
MAX_PIXELS_PER_BLOCK = int(_gs["maxPixelsPerBlock"])
MAX_PIXELS_STREET_BLOCK = int(_gs["maxPixelsStreetBlock"])
