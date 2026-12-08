/** Worst fill is the far side of the entry zone: the high for a buy, the low for a sell. */
export function worstFill(direction: "long" | "short" | "context" | undefined, entryLow: number, entryHigh: number): number {
  return direction === "short" ? Math.min(entryLow, entryHigh) : Math.max(entryLow, entryHigh);
}

export function worstReward(input: {
  direction?: "long" | "short" | "context";
  entryLow: number;
  entryHigh: number;
  stop: number;
  t1: number | null;
  t2: number | null;
}): { fill: number; risk: number; rr1: number | null; rr2: number | null } | null {
  if (![input.entryLow, input.entryHigh, input.stop].every((n) => Number.isFinite(n))) return null;
  const fill = worstFill(input.direction, input.entryLow, input.entryHigh);
  const risk = Math.abs(fill - input.stop);
  if (risk === 0) return null;
  const ratio = (target: number | null) => (target == null || !Number.isFinite(target) ? null : Math.abs(target - fill) / risk);
  return { fill, risk, rr1: ratio(input.t1), rr2: ratio(input.t2) };
}

export function zScore(values: number[]): number | null {
  const xs = values.filter((n) => Number.isFinite(n));
  if (xs.length < 20) return null;
  const mean = xs.reduce((sum, n) => sum + n, 0) / xs.length;
  const variance = xs.reduce((sum, n) => sum + (n - mean) ** 2, 0) / xs.length;
  const sd = Math.sqrt(variance);
  if (sd === 0) return 0;
  return (xs[xs.length - 1] - mean) / sd;
}

/** Where the latest close sits among the same calendar month over the earlier bars. */
export function monthPercentile(bars: { time: number; close: number }[]): { percentile: number; low: number; high: number; samples: number } | null {
  if (bars.length < 30) return null;
  const last = bars[bars.length - 1];
  const month = new Date(last.time * 1000).getUTCMonth();
  const year = new Date(last.time * 1000).getUTCFullYear();
  const prior = bars.filter((bar) => {
    const date = new Date(bar.time * 1000);
    return date.getUTCMonth() === month && date.getUTCFullYear() < year && date.getUTCFullYear() >= year - 5;
  }).map((bar) => bar.close);
  if (prior.length < 4) return null;
  const below = prior.filter((close) => close <= last.close).length;
  const sorted = [...prior].sort((a, b) => a - b);
  return {
    percentile: Math.round((100 * below) / prior.length),
    low: sorted[0],
    high: sorted[sorted.length - 1],
    samples: prior.length,
  };
}

export function sessionStats(bars: { time: number; high: number; low: number; close: number; volume: number }[]): {
  previous: number | null;
  high: number;
  low: number;
  vwap: number | null;
} | null {
  if (bars.length < 2) return null;
  const last = bars[bars.length - 1];
  const day = new Date(last.time * 1000).toISOString().slice(0, 10);
  const session = bars.filter((bar) => new Date(bar.time * 1000).toISOString().slice(0, 10) === day);
  const use = session.length ? session : [last];
  let high = -Infinity;
  let low = Infinity;
  let pv = 0;
  let vol = 0;
  for (const bar of use) {
    high = Math.max(high, bar.high);
    low = Math.min(low, bar.low);
    if (bar.volume > 0) {
      pv += ((bar.high + bar.low + bar.close) / 3) * bar.volume;
      vol += bar.volume;
    }
  }
  const previousBar = bars[bars.length - 1 - use.length];
  return {
    previous: previousBar?.close ?? null,
    high,
    low,
    vwap: vol > 0 ? pv / vol : null,
  };
}
