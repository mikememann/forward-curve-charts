import { discontinuedOn } from "@/lib/discontinued";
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
 * Discontinued markets are left alone. Among the stale cards, the one tried
 * least recently goes next, so a failing card cannot take every cron.
 */
export function staleQuoteIndex(
  ids: string[],
  quotes: { id: string; asOfUnix: number | null; stale: boolean; last: number | null; triedUnix?: number | null }[],
  now = new Date(),
): number | null {
  let best: { index: number; tried: number; asOf: number } | null = null;
  for (let index = 0; index < ids.length; index++) {
    const id = ids[index];
    if (discontinuedOn(id)) continue;
    const quote = quotes.find((row) => row.id === id);
    if (!quote) continue;
    const behind = quote.stale || quote.last == null || quote.asOfUnix == null || isStaleQuote(quote.asOfUnix, now);
    if (!behind) continue;
    const tried = quote.triedUnix ?? 0;
    const asOf = quote.asOfUnix ?? 0;
    const earlier = !best || tried < best.tried || (tried === best.tried && (asOf < best.asOf || (asOf === best.asOf && index < best.index)));
    if (earlier) best = { index, tried, asOf };
  }
  return best?.index ?? null;
}

/** Record this refresh on the card. The price date can stay old. */
export function withAttempt(quote: Quote, nowMs: number): Quote {
  return { ...quote, triedUnix: Math.floor(nowMs / 1000) };
}

/** A stored row keeps the flag from the minute it was written. Recompute it on read. */
export function freshenQuoteFlags(quotes: Quote[], now = new Date()): Quote[] {
  return quotes.map((quote) => {
    if (quote.last == null || quote.asOfUnix == null || quote.stale) return quote;
    if (!isStaleQuote(quote.asOfUnix, now)) return quote;
    return { ...quote, stale: true };
  });
}
