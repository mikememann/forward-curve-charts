import { barIsFlat } from "@/lib/history";
import { londonYmd } from "@/lib/time";
import type { Bar } from "@/lib/types";

/** London cocoa and Chicago wheat are the only markets whose close-only days take IG's range. */
export function igOhlcMarket(marketId: string, ticker: string): "cocoa" | "wheat" | null {
  if (marketId === "cocoa" && ticker === "ICE:C") return "cocoa";
  if (marketId === "wheat" && (ticker === "ZW=F" || ticker === "ZWZ26.CBT")) return "wheat";
  return null;
}

export function sessionDay(unix: number): string {
  return londonYmd(new Date(unix * 1000));
}

/**
 * Keep the exchange close. Open, high and low come from IG, then the close is pulled inside the range.
 */
export function applyIgRange(bar: Bar, ig: Bar): Bar {
  const open = ig.open;
  const close = bar.close;
  return {
    ...bar,
    open,
    high: Math.max(ig.high, open, close),
    low: Math.min(ig.low, open, close),
    close,
    ohlcSource: "ig",
  };
}

/** Flat days after the last real candle. An IG-filled bar already has a range, so it ends the tail. */
export function flatTailStart(bars: Bar[]): number {
  let start = bars.length;
  for (let i = bars.length - 1; i >= 0; i--) {
    if (!barIsFlat(bars[i]) || bars[i].ohlcSource === "ig") break;
    start = i;
  }
  return start;
}

export function fillFlatTail(bars: Bar[], igBars: Bar[]): { bars: Bar[]; filled: string[]; missed: string[] } {
  const start = flatTailStart(bars);
  if (start >= bars.length) return { bars, filled: [], missed: [] };
  const byDay = new Map<string, Bar>();
  for (const ig of igBars) byDay.set(sessionDay(ig.time), ig);
  const filled: string[] = [];
  const missed: string[] = [];
  const next = bars.slice();
  for (let i = start; i < bars.length; i++) {
    const bar = bars[i];
    const day = sessionDay(bar.time);
    const ig = byDay.get(day);
    if (!ig) {
      missed.push(day);
      continue;
    }
    const replaced = applyIgRange(bar, ig);
    if (barIsFlat(replaced)) continue;
    next[i] = replaced;
    filled.push(day);
  }
  return { bars: next, filled, missed };
}
