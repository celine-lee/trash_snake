import L from "leaflet";
import { EdgeSnake } from "./edgeSnake";
import { DeathScatter, DEATH_SCATTER_MS } from "./deathScatter";
import {
  drawEdgeScene,
  edgeLatLngs,
  fitAndLockGameZoom,
  followSnakeInView,
  graphHasCrumblStores,
} from "./edgeRender";
import { collectIconPaths, preloadStoreIcons, storeIconUrl } from "./iconSprites";
import { loadPlayGraph, type PlayGraph } from "./playGraph";
import { CRUMBL_CATEGORY, type GameMap } from "./types";
import { neighborhoodOnEdge } from "./neighborhood";
import { parkOnEdge, parkPolygonsFromGraph, type ParkLatLng } from "./parks";
import { StoreSpawner } from "./storeSpawner";

const BASE_TICK_MS = 110;
const MIN_TICK_MS = 40;
const TICK_SPEEDUP_MS = 5;
const VIEW_MARGIN_BLOCKS = 5;
/** Resume auto-pan this long after the player finishes dragging the map. */
const AUTO_PAN_RESUME_MS = 6_000;

/** Brighter overlay: snake segment, tail, and turn options at endpoints. */
function streetHighlightEdgeIds(): Set<number> {
  const out = new Set<number>();
  if (!snake) return out;
  out.add(snake.edgeId);
  for (const seg of snake.body) out.add(seg.edgeId);
  const e = graph.edge(snake.edgeId);
  for (const nodeId of [e.a, e.b]) {
    for (const { edgeId } of graph.adjacency.get(nodeId) ?? []) {
      out.add(edgeId);
    }
  }
  return out;
}

const MOVE_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "w",
  "a",
  "s",
  "d",
  "W",
  "A",
  "S",
  "D",
]);

let mapData: GameMap;
let graph: PlayGraph;
let snake: EdgeSnake | null = null;
let tickTimer: number | null = null;
let tickMs = BASE_TICK_MS;
let needsRedraw = true;
let deathScatter: DeathScatter | null = null;
let deathScatterDone = false;
let gameOverShown = false;

const canvas = document.getElementById("game-canvas") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const mapWrap = document.getElementById("map-wrap") as HTMLElement;
const collectionsEl = document.getElementById("collections")!;
const survivalEl = document.getElementById("survival")!;
const statusEl = document.getElementById("status")!;
const restartBtn = document.getElementById("restart") as HTMLButtonElement;
const startBtn = document.getElementById("start") as HTMLButtonElement;
const overlayStartBtn = document.getElementById("overlay-start") as HTMLButtonElement;
const overlay = document.getElementById("overlay")!;
const overlayTitle = document.getElementById("overlay-title")!;
const overlayMsg = document.getElementById("overlay-msg")!;
const locationEl = document.getElementById("location")!;
const dirCurrentEl = document.getElementById("dir-current")!;
const dirQueuedEl = document.getElementById("dir-queued")!;
const pickupLogEl = document.getElementById("pickup-log")!;

let leafletMap: L.Map | null = null;
let streetBaseLayer: L.LayerGroup | null = null;
let streetHighlightLayer: L.LayerGroup | null = null;
let lastStreetHighlightKey = "";
let parkPolygonsByName: Map<string, ParkLatLng[]> | null = null;
let snakeInPark = false;
let savedTickBeforePark: number | null = null;
/** Ignore map move events fired by our own camera pan. */
let cameraFollowActive = false;
/** While dragging or shortly after, skip auto-pan so hand-panning sticks. */
let suppressAutoPanUntil = 0;
let storeSpawner: StoreSpawner | null = null;

function markDirty(): void {
  needsRedraw = true;
}

function syncCanvasSize(): void {
  if (!leafletMap) return;
  const size = leafletMap.getSize();
  canvas.width = size.x;
  canvas.height = size.y;
}

function clearTickTimer(): void {
  if (tickTimer !== null) {
    window.clearInterval(tickTimer);
    tickTimer = null;
  }
}

function followCameraToSnake(): void {
  if (!snake || !leafletMap || snake.phase === "dead" || deathScatter) return;
  if (cameraFollowActive) return;
  if (performance.now() < suppressAutoPanUntil) return;
  cameraFollowActive = true;
  try {
    followSnakeInView(leafletMap, graph, snake, VIEW_MARGIN_BLOCKS);
  } finally {
    cameraFollowActive = false;
  }
}

function startTickLoop(): void {
  clearTickTimer();
  tickTimer = window.setInterval(() => {
    if (!snake || !leafletMap || snake.phase === "dead") return;
    snake.tick(leafletMap);
    followCameraToSnake();
    if (storeSpawner?.tick(snake, performance.now())) {
      updateStatus();
      markDirty();
    }
    syncHud();
    syncStreetHighlight();
    markDirty();
    if (snake.dir === null && snake.phase === "playing") {
      statusEl.textContent = "Press ↑↓←→ or WASD to start";
    }
  }, tickMs);
}

function speedUpAfterGrow(): void {
  if (snakeInPark) return;
  tickMs = Math.max(MIN_TICK_MS, tickMs - TICK_SPEEDUP_MS);
  startTickLoop();
}

function updateStatus(): void {
  if (deathScatter || snake?.phase === "dead") return;
  const storeCount = graph.data.edges.reduce((n, e) => n + e.stores.length, 0);
  const streets = graph.data.edges.length;
  statusEl.textContent = `${storeCount} shops on map`;
}

function updateLocation(): void {
  if (!snake || snake.phase === "dead") {
    if (deathScatter) locationEl.textContent = "—";
    return;
  }
  const edge = graph.edge(snake.edgeId);
  const park = parkOnEdge(edge);
  const place = park ?? neighborhoodOnEdge(edge);
  const parts: string[] = [place, graph.streetLabel(snake.edgeId)];
  if (snake.dir === null) {
    parts.push("press an arrow to start");
  }
  locationEl.textContent = parts.join(" · ");
}

function updateDirectionBoxes(): void {
  if (!snake || !leafletMap || snake.phase === "dead") {
    dirCurrentEl.textContent = "—";
    dirQueuedEl.textContent = "—";
    return;
  }
  dirCurrentEl.textContent =
    snake.dir === null ? "—" : snake.currentDirectionLabel(leafletMap);
  dirQueuedEl.textContent = snake.queuedDirectionLabel(leafletMap);
}

function renderPickupLog(): void {
  if (!snake) {
    pickupLogEl.innerHTML = "";
    return;
  }
  pickupLogEl.innerHTML = "";
  for (const e of snake.pickupLog) {
    const li = document.createElement("li");
    if (e.category === CRUMBL_CATEGORY) li.className = "crumbl-pickup";

    const iconEl = document.createElement("span");
    iconEl.className = "pickup-log-icon";
    if (e.category === CRUMBL_CATEGORY) {
      iconEl.textContent = "◉";
    } else if (e.icon) {
      const img = document.createElement("img");
      img.src = storeIconUrl(e.icon);
      img.alt = "";
      img.width = 22;
      img.height = 22;
      img.decoding = "async";
      iconEl.appendChild(img);
    } else {
      iconEl.textContent = e.emoji;
    }

    const nameEl = document.createElement("span");
    nameEl.className = "pickup-log-name";
    nameEl.textContent = e.name;

    li.appendChild(iconEl);
    li.appendChild(nameEl);
    pickupLogEl.appendChild(li);
  }
}

function syncParkState(): void {
  if (!snake || snake.phase === "dead") {
    snakeInPark = false;
    savedTickBeforePark = null;
    return;
  }
  const inPark = parkOnEdge(graph.edge(snake.edgeId)) !== null;
  if (inPark && !snakeInPark) {
    savedTickBeforePark = tickMs;
    tickMs = BASE_TICK_MS;
    startTickLoop();
  } else if (!inPark && snakeInPark) {
    tickMs = savedTickBeforePark ?? tickMs;
    savedTickBeforePark = null;
    startTickLoop();
  }
  snakeInPark = inPark;
}

function allParkFills(): ParkLatLng[][] {
  if (!parkPolygonsByName) parkPolygonsByName = parkPolygonsFromGraph(graph);
  return [...parkPolygonsByName.values()];
}

function syncHud(): void {
  if (!snake) return;
  collectionsEl.textContent = String(snake.collectionScore);
  survivalEl.textContent = `${snake.survivalSeconds()}s`;
  syncParkState();
  updateLocation();
  updateDirectionBoxes();
  renderPickupLog();
  updateStatus();
  markDirty();
}

function showGameOver(): void {
  if (!snake || gameOverShown) return;
  gameOverShown = true;
  overlayTitle.textContent = "Trash! How much are you trying to consume?";
  overlayMsg.textContent = `Collections ${snake.collectionScore} · ${snake.survivalSeconds()}s survived. Go again?`;
  overlay.classList.remove("hidden");
  restartBtn.hidden = false;
  startBtn.hidden = true;
}

function beginDeathScatter(): void {
  if (!snake || !leafletMap || deathScatter) return;
  clearTickTimer();
  deathScatter = DeathScatter.fromBody(graph, leafletMap, [...snake.body], [
    ...snake.segmentIcons,
  ]);
  deathScatterDone = false;
  gameOverShown = false;
  statusEl.textContent = "Ouch!";
  markDirty();
  window.setTimeout(() => {
    if (!deathScatterDone && deathScatter) {
      deathScatter.finished = true;
      deathScatterDone = true;
      showGameOver();
      markDirty();
    }
  }, DEATH_SCATTER_MS + 80);
}

function wireSnakeCallbacks(s: EdgeSnake): void {
  s.onGrow = () => speedUpAfterGrow();
  s.onDeath = () => beginDeathScatter();
  s.onPickup = () => {
    if (storeSpawner) {
      storeSpawner.onPickup(s.collectionScore);
      markDirty();
    }
  };
  s.onCrumblPickup = ({ edgeId, pixel }) => {
    storeSpawner?.onCrumblCollected(edgeId, pixel);
    markDirty();
  };
}

function initStreetBaseLayer(): void {
  if (!leafletMap || !graph || !streetBaseLayer) return;
  streetBaseLayer.clearLayers();
  for (const e of graph.data.edges) {
    L.polyline(edgeLatLngs(graph, e.id), {
      color: "#b8c4d4",
      weight: 1.5,
      opacity: 1,
      lineCap: "round",
      lineJoin: "round",
    }).addTo(streetBaseLayer);
  }
}

function syncStreetHighlight(): void {
  if (!leafletMap || !graph || !streetHighlightLayer) return;
  const ids = snake && snake.phase !== "dead" ? streetHighlightEdgeIds() : new Set<number>();
  const key = [...ids].sort((a, b) => a - b).join(",");
  if (key === lastStreetHighlightKey) return;
  lastStreetHighlightKey = key;
  streetHighlightLayer.clearLayers();
  for (const eid of ids) {
    L.polyline(edgeLatLngs(graph, eid), {
      color: "#8fa3be",
      weight: 6,
      opacity: 0.9,
      lineCap: "round",
      lineJoin: "round",
    }).addTo(streetHighlightLayer);
  }
}

function initLeaflet(): void {
  leafletMap = L.map("leaflet-map", {
    zoomControl: true,
    attributionControl: true,
    keyboard: false,
  });

  L.tileLayer("https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png", {
    maxZoom: 20,
    subdomains: "abcd",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>',
  }).addTo(leafletMap);

  streetBaseLayer = L.layerGroup().addTo(leafletMap);
  streetHighlightLayer = L.layerGroup().addTo(leafletMap);
  initStreetBaseLayer();
  syncStreetHighlight();

  const start = graph.data.start;
  const startLl = graph.pixelLatLon(start.edgeId, start.pixel);
  fitAndLockGameZoom(leafletMap, graph, startLl, mapData.meta.bbox);

  leafletMap.on("dragstart", () => {
    suppressAutoPanUntil = Number.POSITIVE_INFINITY;
  });
  leafletMap.on("dragend", () => {
    suppressAutoPanUntil = performance.now() + AUTO_PAN_RESUME_MS;
  });

  leafletMap.on("move zoom resize", () => {
    syncCanvasSize();
    markDirty();
  });

  setTimeout(() => {
    leafletMap?.invalidateSize();
    syncCanvasSize();
    markDirty();
  }, 150);
}

function startGame(): void {
  if (!leafletMap) return;
  clearTickTimer();
  storeSpawner?.reset();
  overlay.classList.add("hidden");
  restartBtn.hidden = true;
  startBtn.hidden = false;
  mapWrap.focus();

  deathScatter = null;
  deathScatterDone = false;
  gameOverShown = false;
  tickMs = BASE_TICK_MS;
  snakeInPark = false;
  savedTickBeforePark = null;

  const s = graph.data.start;
  snake = new EdgeSnake(graph, s.edgeId, s.pixel);
  wireSnakeCallbacks(snake);
  storeSpawner?.seedInitialNearHead(snake);
  collectionsEl.textContent = "0";
  survivalEl.textContent = "0s";
  syncHud();
  syncCanvasSize();
  lastStreetHighlightKey = "";
  syncStreetHighlight();
  followCameraToSnake();
  markDirty();
  startTickLoop();
}

function renderFrame(): void {
  requestAnimationFrame(renderFrame);
  if (!leafletMap || !graph) return;

  const animatingDeath = deathScatter && !deathScatter.finished;
  if (!snake && !deathScatter) return;

  if (!needsRedraw && !animatingDeath) return;

  const now = performance.now();
  if (deathScatter && !deathScatter.finished) {
    deathScatter.advance(now);
    needsRedraw = true;
    if (deathScatter.finished && !deathScatterDone) {
      deathScatterDone = true;
      showGameOver();
    }
  }

  needsRedraw = false;
  syncCanvasSize();
  drawEdgeScene(ctx, leafletMap, graph, snake, {
    death: deathScatter ?? undefined,
    now,
    parkFills: allParkFills(),
  });

  if (animatingDeath || graphHasCrumblStores(graph)) {
    needsRedraw = true;
  }
}

function onKeyDown(e: KeyboardEvent): void {
  if (!MOVE_KEYS.has(e.key)) return;
  e.preventDefault();
  if (!leafletMap || !graph) return;
  if (deathScatter && !deathScatter.finished) return;
  if (snake?.phase === "dead") return;
  if (!snake) startGame();
  if (!snake) return;
  if (snake.handleInput(e.key, leafletMap)) {
    followCameraToSnake();
    syncHud();
    syncStreetHighlight();
    markDirty();
  }
}

async function init(): Promise<void> {
  document.addEventListener("keydown", onKeyDown, true);
  restartBtn.addEventListener("click", startGame);
  startBtn.addEventListener("click", startGame);
  overlayStartBtn.addEventListener("click", startGame);

  try {
    const loaded = await loadPlayGraph();
    mapData = loaded.map;
    graph = loaded.graph;
    parkPolygonsByName = parkPolygonsFromGraph(graph);
    await preloadStoreIcons(collectIconPaths(mapData.establishments));
    for (const e of graph.data.edges) e.stores = [];
    storeSpawner = new StoreSpawner(graph, mapData.establishments);
    initLeaflet();
    const streets = graph.data.edges.length;
    const pool = storeSpawner ? mapData.establishments.length : 0;
    statusEl.textContent = `${streets} walkable segments · ${pool} shops in pool`;
    updateLocation();

    overlayTitle.textContent = "Trash Snake";
    overlayMsg.textContent =
      "Classic Snake on the Manhattan grid. Arrows change direction; keep moving to collect shops.";
    overlay.classList.remove("hidden");
    restartBtn.hidden = true;
    renderFrame();
  } catch (err) {
    statusEl.textContent = err instanceof Error ? err.message : String(err);
    overlayTitle.textContent = "Map required";
    overlayMsg.textContent = "Run: npm run map — then reload.";
    overlay.classList.remove("hidden");
    startBtn.hidden = true;
  }
}

init();
