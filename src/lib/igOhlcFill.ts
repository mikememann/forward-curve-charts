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

/** Cocoa prints in tenths of a pound. CBOT wheat prints in quarter cents. */
export function igOhlcTick(kind: "cocoa" | "wheat"): number {
  return kind === "wheat" ? 0.25 : 0.1;
}

export function roundTick(value: number, tick: number): number {
  const places = (tick.toString().split(".")[1] ?? "").length;
  const rounded = Math.round(value / tick) * tick;
  return Number(rounded.toFixed(places));
}

/**
 * IG's range, shifted so IG's close lands on the exchange close.
 * A 30-cent CFD basis then stays a 30-cent shift, not a wick down to the close.
 */
export function applyIgRange(bar: Bar, ig: Bar, tick: number): Bar {
  const delta = bar.close - ig.close;
  const open = roundTick(ig.open + delta, tick);
  const high = roundTick(ig.high + delta, tick);
  const low = roundTick(ig.low + delta, tick);
  const close = roundTick(bar.close, tick);
  return {
    ...bar,
    open,
    high: Math.max(high, open, close),
    low: Math.min(low, open, close),
    close,
    ohlcSource: "ig",
  };
}

export function closeOnlyBar(bar: Bar, tick: number): Bar {
  const close = roundTick(bar.close, tick);
  return { time: bar.time, open: close, high: close, low: close, close, volume: bar.volume };
}

/** A Yahoo bar that is pinned to one side, with almost no volume. Not a full session. */
export function isPartialBar(bar: Bar): boolean {
  if (barIsFlat(bar) || bar.ohlcSource === "ig") return false;
  const range = bar.high - bar.low;
  const pinned = bar.close === bar.low || bar.close === bar.high;
  return pinned && bar.volume < 100 && range <= bar.close * 0.015;
}

/** An IG fill whose open is still on the IG level and whose close was clamped to the other extreme. */
export function igBarNeedsRecentre(bar: Bar): boolean {
  if (bar.ohlcSource !== "ig") return false;
  const basis = Math.abs(bar.open - bar.close);
  const range = bar.high - bar.low;
  return range > 0 && basis >= range * 0.75 && basis >= bar.close * 0.01;
}

/** Close-only days this far back still get an IG range. Older dojis are left alone. */
export const RECENT_FLAT_BARS = 30;

export function barsNeedingIgRange(bars: Bar[]): number[] {
  const start = Math.max(0, bars.length - RECENT_FLAT_BARS);
  const indexes: number[] = [];
  for (let i = start; i < bars.length; i++) {
    const bar = bars[i];
    if (barIsFlat(bar) || isPartialBar(bar) || igBarNeedsRecentre(bar)) indexes.push(i);
  }
  return indexes;
}

export function fillFlatTail(
  bars: Bar[],
  igBars: Bar[],
  tick: number,
  skipDays?: ReadonlySet<string>,
): { bars: Bar[]; filled: string[]; missed: string[]; reverted: string[] } {
  const indexes = barsNeedingIgRange(bars);
  if (!indexes.length) return { bars, filled: [], missed: [], reverted: [] };
  const byDay = new Map<string, Bar>();
  for (const ig of igBars) byDay.set(sessionDay(ig.time), ig);
  const filled: string[] = [];
  const missed: string[] = [];
  const reverted: string[] = [];
  const next = bars.slice();
  for (const i of indexes) {
    const bar = bars[i];
    const day = sessionDay(bar.time);
    if (skipDays?.has(day)) {
      if (bar.ohlcSource === "ig") {
        next[i] = closeOnlyBar(bar, tick);
        reverted.push(day);
      }
      continue;
    }
    const ig = byDay.get(day);
    if (!ig) {
      if (bar.ohlcSource === "ig") {
        next[i] = closeOnlyBar(bar, tick);
        reverted.push(day);
      } else {
        missed.push(day);
      }
      continue;
    }
    const replaced = applyIgRange(bar, ig, tick);
    if (barIsFlat(replaced)) {
      if (bar.ohlcSource === "ig") {
        next[i] = closeOnlyBar(bar, tick);
        reverted.push(day);
      } else {
        missed.push(day);
      }
      continue;
    }
    next[i] = replaced;
    filled.push(day);
  }
  return { bars: next, filled, missed, reverted };
}
