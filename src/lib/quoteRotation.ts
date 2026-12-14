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

/** A stored row keeps the flag from the minute it was written. Recompute it on read. */
export function freshenQuoteFlags(quotes: Quote[], now = new Date()): Quote[] {
  return quotes.map((quote) => {
    if (quote.last == null || quote.asOfUnix == null || quote.stale) return quote;
    if (!isStaleQuote(quote.asOfUnix, now)) return quote;
    return { ...quote, stale: true };
  });
}
