import { isStaleQuote } from "@/lib/time";
import type { Quote } from "@/lib/types";

/**
 * Crons fire on a few minutes of the hour, so `floor(now/60000) % markets`
 * kept refreshing the same slots and left Brent on 8 Dec. The snapshot stores
 * the next index and each fill advances it by one.
 */
export function quoteCursor(next: unknown, length: number): number {
  if (length <= 0) return 0;
  const n = typeof next === "number" && Number.isFinite(next) ? Math.floor(next) : 0;
  return ((n % length) + length) % length;
}

/**
 * A market with no stored row is filled once, and the cursor stays where it was.
 * Adding one pair does not add a write: the fill still stores the same snapshot.
 */
export function quoteFillIndex(due: unknown, ids: string[], storedIds: Iterable<string>): { index: number; next: number } {
  const length = ids.length;
  if (!length) return { index: 0, next: 0 };
  const cursor = quoteCursor(due, length);
  const have = new Set(storedIds);
  const missing = ids.findIndex((id) => !have.has(id));
  if (missing >= 0 && missing !== cursor) return { index: missing, next: cursor };
  return { index: cursor, next: (cursor + 1) % length };
}

/**
 * One fill still writes the snapshot once. A card that is already behind
 * is refreshed before a card that is current, and the cursor still advances.
 */
export function staleQuoteIndex(
  ids: string[],
  quotes: { id: string; asOfUnix: number | null; stale: boolean; last: number | null }[],
  now = new Date(),
): number | null {
  let best: { index: number; asOf: number } | null = null;
  for (let index = 0; index < ids.length; index++) {
    const quote = quotes.find((row) => row.id === ids[index]);
    if (!quote || quote.last == null || quote.asOfUnix == null) continue;
    if (!quote.stale && !isStaleQuote(quote.asOfUnix, now)) continue;
    if (!best || quote.asOfUnix < best.asOf) best = { index, asOf: quote.asOfUnix };
  }
  return best?.index ?? null;
}

/** A stored row keeps the flag from the minute it was written. Recompute it on read. */
export function freshenQuoteFlags(quotes: Quote[], now = new Date()): Quote[] {
  return quotes.map((quote) => {
    if (quote.last == null || quote.asOfUnix == null || quote.stale) return quote;
    if (!isStaleQuote(quote.asOfUnix, now)) return quote;
    return { ...quote, stale: true };
  });
}
