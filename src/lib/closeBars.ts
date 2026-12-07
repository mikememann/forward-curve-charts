/** A stored day whose open, high and low are the close. ICE publishes that for a session with no traded range. */
export function isFlatBar(bar: { open: number; high: number; low: number; close: number }): boolean {
  return bar.open === bar.high && bar.high === bar.low && bar.low === bar.close;
}

/**
 * Each run is a stretch of close-only days plus the real bar on its left, so a line can join
 * the last candle to those days. Runs stay separate so the line does not cut across the candles.
 */
export function closeOnlyRuns<T extends { open: number; high: number; low: number; close: number }>(bars: T[]): T[][] {
  const flat = bars.map(isFlatBar);
  const runs: T[][] = [];
  let i = 0;
  while (i < bars.length) {
    if (!flat[i]) {
      i++;
      continue;
    }
    const start = i > 0 ? i - 1 : i;
    let end = i;
    while (end + 1 < bars.length && flat[end + 1]) end++;
    runs.push(bars.slice(start, end + 1));
    i = end + 1;
  }
  return runs;
}
