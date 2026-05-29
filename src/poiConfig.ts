import crumblSeedJson from "../data/crumbl_seed.json";
import poiCategoriesJson from "../data/poi_categories.json";

export const POI_CATEGORIES_CONFIG = poiCategoriesJson;

export const FILTER_CATEGORIES = poiCategoriesJson.filterCategories;
export const CRUMBL_CATEGORY = poiCategoriesJson.crumblCategory;
export const POIS_PER_CATEGORY_CAP = poiCategoriesJson.perCategoryCap;

export type FilterCategory = (typeof FILTER_CATEGORIES)[number];
export type Category = FilterCategory | typeof CRUMBL_CATEGORY;

export const CRUMBL_SEEDS = crumblSeedJson as Array<{
  name: string;
  label?: string;
  lat: number;
  lon: number;
}>;

const emojiByCategory = poiCategoriesJson.categories as Record<string, { emoji: string }>;

export function categoryEmoji(category: string): string {
  return emojiByCategory[category]?.emoji ?? "?";
}
