import mapConfigJson from "../data/map_config.json";

export const MAP_CONFIG = mapConfigJson;

export const MANHATTAN_ANGLE_DEG = MAP_CONFIG.angleDeg;
export const DEFAULT_START_AVE = MAP_CONFIG.spawn.avenue;
export const DEFAULT_START_ST = MAP_CONFIG.spawn.street;
export const DEFAULT_PIXELS_PER_BLOCK = MAP_CONFIG.defaultPixelsPerBlock;
export const AXIS_LABELS = MAP_CONFIG.axisLabels;
export const GRID_SCALE = MAP_CONFIG.gridScale;
export const SNAKE_RADIUS = MAP_CONFIG.gridScale.snakeRadiusPx;
