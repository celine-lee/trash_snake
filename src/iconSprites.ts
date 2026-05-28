/** Cached store brand PNGs from map build (`public/data/icons/`). */

import { dataUrl } from "./paths";

const cache = new Map<string, HTMLImageElement>();
const loading = new Map<string, Promise<HTMLImageElement | null>>();

export function storeIconUrl(relPath: string): string {
  return dataUrl(relPath);
}

export function getStoreIcon(relPath: string | undefined): HTMLImageElement | null {
  if (!relPath) return null;
  const img = cache.get(relPath);
  if (img && img.complete && img.naturalWidth > 0) return img;
  return null;
}

export function loadStoreIcon(relPath: string): Promise<HTMLImageElement | null> {
  const cached = getStoreIcon(relPath);
  if (cached) return Promise.resolve(cached);

  const pending = loading.get(relPath);
  if (pending) return pending;

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      cache.set(relPath, img);
      loading.delete(relPath);
      resolve(img);
    };
    img.onerror = () => {
      loading.delete(relPath);
      resolve(null);
    };
    img.src = storeIconUrl(relPath);
  });
  loading.set(relPath, promise);
  return promise;
}

export function collectIconPaths(establishments: Array<{ icon?: string }>): string[] {
  const paths = new Set<string>();
  for (const e of establishments) {
    if (e.icon) paths.add(e.icon);
  }
  return [...paths];
}

export async function preloadStoreIcons(paths: string[]): Promise<void> {
  await Promise.all(paths.map((p) => loadStoreIcon(p)));
}
