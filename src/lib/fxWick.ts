import type { Bar } from "@/lib/types";

const NEIGHBOURS = 10;
const RANGE_MULTIPLE = 5;
/** A wick this far from the open/close is a bad print, not a session. */
const WILD_FRACTION = 0.1;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Pull one daily wick back to the surrounding range.
 * The wick has to clear both 5x the neighbours' median high-low and a tenth of
 * the price. Quiet FX fails the first test on an ordinary day, and a real move
 * such as June 2016 fails the second. Open and close stay put.
 */
export function clampFxDailyWicks(bars: Bar[]): Bar[] {
  if (bars.length < 5) return bars;
  return bars.map((bar, index) => {
    const sample: number[] = [];
    const from = Math.max(0, index - NEIGHBOURS);
    const to = Math.min(bars.length - 1, index + NEIGHBOURS);
    for (let i = from; i <= to; i++) {
      if (i === index) continue;
      const range = bars[i].high - bars[i].low;
      if (Number.isFinite(range) && range >= 0) sample.push(range);
    }
    if (sample.length < 4) return bar;
    const typical = median(sample);
    if (!(typical > 0)) return bar;
    const bodyHigh = Math.max(bar.open, bar.close);
    const bodyLow = Math.min(bar.open, bar.close);
    const mid = (bodyHigh + bodyLow) / 2;
    const limit = typical * RANGE_MULTIPLE;
    const wild = Math.max(limit, Math.abs(mid) * WILD_FRACTION);
    const high = bar.high - bodyHigh > wild ? bodyHigh + limit : bar.high;
    const low = bodyLow - bar.low > wild ? bodyLow - limit : bar.low;
    if (high === bar.high && low === bar.low) return bar;
    return { ...bar, high, low };
  });
}
