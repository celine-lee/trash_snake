# Trash Snake

Snake on a real Manhattan street graph. Food is cafés and shops from OpenStreetMap. Map data is built offline once; the game is a static web app.

## Two repos, two roles

| | **`trash_snake` (this repo)** | **`celine-lee.github.io`** |
|--|-------------------------------|----------------------------|
| **Purpose** | Source code + map builder | What GitHub Pages actually serves |
| **You edit** | `src/`, `scripts/`, `public/data/` | Only the built `trash-snake/` folder |
| **Visitors** | — | [celine-lee.github.io/trash-snake/](https://celine-lee.github.io/trash-snake/) |

**Live site = copy of `dist/` in the site repo.** You do not need to deploy `trash_snake` to GitHub for the game to work. Keep this repo for development, map rebuilds, and future changes; push updates to the site repo when you want them public.

**Workflow:** develop here → `npm run deploy:pages` → commit `trash-snake/` in `celine-lee.github.io` → push.

---

## Two parts (inside this repo)

```
┌─────────────────────┐     manhattan_map.json     ┌──────────────────┐
│  Map builder (Py)   │ ─────────────────────────► │  Game (Vite/TS)  │
│  npm run map        │     public/data/           │  npm run dev     │
└─────────────────────┘                            └──────────────────┘
        │                                                    │
   Overpass / OSMnx                                     fetch JSON only
   (slow, local only)                                  Leaflet + canvas
```

The game never calls Overpass at runtime. Commit `public/data/manhattan_map.json` (and `public/data/icons/` if present) after `npm run map`.

---

## Project layout

| Path | Role |
|------|------|
| `scripts/build_map.py` | CLI entry; runs phases, sets bbox/radius defaults |
| `scripts/map_builder/` | OSM streets, Overpass POIs, assemble → `manhattan_map.json` |
| `src/main.ts` | UI, Leaflet, tick loop, deploy wiring |
| `src/edgeSnake.ts` | Snake movement, pickups, tail collision |
| `src/edgeRender.ts` | Canvas draw (streets, snake, shops, Crumbl halo) |
| `src/playGraph.ts` | Load map JSON, graph geometry |
| `src/storeSpawner.ts` | Runtime shop spawns + fixed Crumbl sites |
| `src/paths.ts` | Asset URLs (`import.meta.env.BASE_URL` for `/trash-snake/`) |
| `public/data/` | Map JSON, icons, seeds (copied into `dist/data/` on build) |

Intermediate artifacts in `public/data/build/` can be deleted; the builder regenerates them.

---

## Commands

```bash
# One-time setup
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
npm install

npm run map:preview   # ~10s — check bbox_preview.png + logs
npm run map           # full build → public/data/manhattan_map.json
npm run dev           # develop at http://localhost:5173/
```

Optional: `npm run map:full`, `npm run map:pois`, `--force` on the map script to ignore cache.

### Production-like preview (important)

| Command | Build | Open in browser |
|---------|--------|-----------------|
| `npm run dev` | none (live TS) | **http://localhost:5173/** |
| `npm run build && npm run preview` | `base: /` | **http://localhost:4173/** |
| `npm run preview:pages` | `base: /trash-snake/` | **http://localhost:4173/trash-snake/** (URL printed in terminal) |

**Why preview can look broken**

1. **Wrong URL** — After `build:pages`, assets live at `/trash-snake/assets/…`. Opening **http://localhost:4173/** shows broken/unstyled HTML. Use **http://localhost:4173/trash-snake/** only.

2. **Wrong preview command** — `npm run preview` (no `--base`) serves `dist/` from `/`, but a `build:pages` output expects `/trash-snake/`. CSS, JS, and `data/manhattan_map.json` all 404 → broken page. Always use **`npm run preview:pages`**, which runs `vite preview --base=/trash-snake/`.

3. **Mixed builds** — `npm run build && npm run preview` uses root paths and works at **http://localhost:4173/**, but that is **not** the same layout as GitHub Pages. For deploy parity, use `preview:pages`.

For day-to-day work, **`npm run dev`** at **http://localhost:5173/** is simplest and always works.

---

## Deploy to [celine-lee.github.io](https://celine-lee.github.io)

The public URL is **https://celine-lee.github.io/trash-snake/** (subfolder so your homepage stays at the root).

GitHub Pages only serves the **`celine-lee.github.io`** repo. This repo (`trash_snake`) is the workshop; you copy a production build into the site repo and push.

### Before you start

- [ ] **Node:** `npm install` done in `trash_snake`
- [ ] **Map data:** `public/data/manhattan_map.json` exists (run `npm run map` once if not)
- [ ] **Site repo layout:** both repos share a parent folder, e.g.  
  `Project/trash_snake/` and `Project/celine-lee.github.io/`

`deploy:pages` copies into `../celine-lee.github.io/trash-snake/`. If your site repo lives elsewhere, copy `dist/` manually into `trash-snake/` there after `npm run build:pages`.

### When to rebuild the map

| You changed… | Run before deploy |
|--------------|-----------------|
| Game code, visuals, spawns (`src/`) | `npm run deploy:pages` only |
| Map area, POIs, streets (`scripts/`, bbox) | `npm run map`, commit `public/data/`, then `npm run deploy:pages` |
| Snake size (`SNAKE_RADIUS` in `edgeRender.ts`) | Optional `npm run map` for grid spacing; `deploy:pages` is enough for visuals |

### Step 1 — Preview (recommended)

```bash
cd trash_snake
npm run preview:pages
```

Open **http://localhost:4173/trash-snake/** (not the root URL). Play a round; confirm map, icons, and Crumbl load.

### Step 2 — Build and copy into the site repo

```bash
cd trash_snake
npm run deploy:pages
```

This runs `npm run build:pages` (`base=/trash-snake/`) and replaces `../celine-lee.github.io/trash-snake/` with the contents of `dist/` (`index.html`, `assets/`, `data/`, …).

No change to your homepage is required. Link from anywhere you like to  
**https://celine-lee.github.io/trash-snake/** (full URL also works in external posts).

### Step 3 — Commit and push the site repo

```bash
cd ../celine-lee.github.io
git status
git add trash-snake
git commit -m "Add Trash Snake game"
git push
```

### Step 4 — Confirm live

Wait ~30–90 seconds for GitHub Pages to rebuild, then open:

**https://celine-lee.github.io/trash-snake/**


### Updating later

After any change in `trash_snake`:

```bash
npm run deploy:pages
cd ../celine-lee.github.io
git add trash-snake && git commit -m "Update Trash Snake" && git push
```

You do **not** need to push `trash_snake` to GitHub for the game to update on your site (unless you want a separate project repo for backup).

### npm scripts reference

| Script | What it does |
|--------|----------------|
| `npm run build:pages` | Production build with `/trash-snake/` asset paths → `dist/` |
| `npm run deploy:pages` | `build:pages` + copy `dist/` → `../celine-lee.github.io/trash-snake/` |
| `npm run preview:pages` | `build:pages` + `vite preview --base=/trash-snake/`; use URL above |

---

## Data

- Streets & POIs: [OpenStreetMap](https://www.openstreetmap.org/) via OSMnx and Overpass  
- Basemap tiles: CARTO (Leaflet)  
- No API keys required
