export const HIDDEN_MARKETS_KEY = "mm-charts:hidden:v2";
const LEGACY_HIDDEN_KEY = "mm-charts:hidden:v1";

/** Discontinued proxies stay out of the list until someone restores them. */
export const DEFAULT_HIDDEN = ["ez-pmi", "uk-pmi"];

export function legacyHiddenKey(): string {
  return LEGACY_HIDDEN_KEY;
}

/** A saved list is kept. A browser that has never saved one starts with the discontinued proxies hidden. */
export function initialHidden(stored: string | null, legacy: string | null = null): string[] {
  if (stored != null) return readHidden(stored);
  return [...new Set([...DEFAULT_HIDDEN, ...readHidden(legacy)])];
}

/** Ids the browser list should skip. Storage is a JSON array of market ids. */
export function readHidden(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const ids = parsed.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length < 80);
    return [...new Set(ids)];
  } catch {
    return [];
  }
}

export function hideMarket(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids : [...ids, id];
}

export function showMarket(ids: string[], id: string): string[] {
  return ids.filter((item) => item !== id);
}

/** A preferred id stays when it is visible. Otherwise the first catalog id that is not hidden. */
export function defaultMarketId(preferred: string | null, hidden: Iterable<string>, catalog: string[]): string {
  const skip = new Set(hidden);
  if (preferred && !skip.has(preferred)) return preferred;
  return catalog.find((id) => !skip.has(id)) ?? preferred ?? catalog[0] ?? "brent";
}
