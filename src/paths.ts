/** URLs under `public/data/` — respects Vite `base` (e.g. `/trash-snake/` on GitHub Pages). */
export function dataUrl(path: string): string {
  const clean = path.replace(/^\//, "").replace(/^data\//, "");
  return `${import.meta.env.BASE_URL}data/${clean}`;
}
