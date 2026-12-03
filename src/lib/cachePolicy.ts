/** How long a successful response may be served without running a function again. */
export type CacheKind = "daily" | "intraday" | "quote" | "watchlist" | "curve" | "catalog" | "none";

export const QUOTE_POLL_MS = 10 * 60_000;
export const WATCHLIST_POLL_MS = 30 * 60_000;

/**
 * Browser max-age is short so the screen still refreshes.
 * s-maxage is what keeps the function from running. stale-while-revalidate
 * serves the cached body, which carries its own fetched-at / last-bar time.
 */
export function cacheControl(kind: CacheKind): string {
  switch (kind) {
    case "daily":
      return "public, max-age=300, s-maxage=21600, stale-while-revalidate=86400";
    case "intraday":
      return "public, max-age=60, s-maxage=600, stale-while-revalidate=1800";
    case "quote":
      return "public, max-age=60, s-maxage=900, stale-while-revalidate=1800";
    case "watchlist":
      return "public, max-age=60, s-maxage=900, stale-while-revalidate=1800";
    case "curve":
      return "public, max-age=120, s-maxage=3600, stale-while-revalidate=21600";
    case "catalog":
      return "public, max-age=300, s-maxage=86400, stale-while-revalidate=86400";
    default:
      return "private, no-store";
  }
}

export function ohlcCacheKind(timeframe: string): CacheKind {
  return timeframe === "1d" || timeframe === "1w" ? "daily" : "intraday";
}

/** Preview deployments must not run the archive or COT jobs. */
export function cronShouldRun(vercelEnv: string | undefined): boolean {
  return !vercelEnv || vercelEnv === "production";
}
