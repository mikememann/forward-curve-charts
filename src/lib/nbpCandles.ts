import { barIsFlat } from "@/lib/history";
import { londonYmd } from "@/lib/time";
import type { Bar } from "@/lib/types";

/** p/therm × 0.1 × GBPUSD = USD/MMBtu. 217 p/therm at 1.31 is about 28.4. */
export function pthermToUsd(ptherm: number, gbpUsd: number): number {
  return ptherm * 0.1 * gbpUsd;
}

export function sessionDay(unix: number): string {
  return londonYmd(new Date(unix * 1000));
}

/** Recent close-only NBP=F days. One IG page covers this window; older dojis stay put. */
export const NBP_IG_BARS = 90;

const SCALES = [1, 10, 100, 1000];

export function gbpOnDay(day: string, byDay: Map<string, number>): number | null {
  if (byDay.has(day)) return byDay.get(day) ?? null;
  const cursor = new Date(`${day}T12:00:00Z`);
  for (let i = 0; i < 4; i++) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    const key = cursor.toISOString().slice(0, 10);
    if (byDay.has(key)) return byDay.get(key) ?? null;
  }
  return null;
}

/** IG close divided by the p/therm implied by the Yahoo settlement. Snaps to a power of ten. */
export function igPthermScale(ratios: number[]): number | null {
  const usable = ratios.filter((n) => Number.isFinite(n) && n > 0);
  if (usable.length < 5) return null;
  usable.sort((a, b) => a - b);
  const mid = usable[Math.floor(usable.length / 2)];
  const low = usable[Math.floor(usable.length * 0.1)];
  const high = usable[Math.floor(usable.length * 0.9)];
  if (!(low > 0) || high / low > 1.2) return null;
  let best = SCALES[0];
  let err = Infinity;
  for (const scale of SCALES) {
    const next = Math.abs(mid - scale) / scale;
    if (next < err) {
      err = next;
      best = scale;
    }
  }
  return err <= 0.15 ? best : null;
}

/**
 * Shift a converted range so its close lands on the settlement.
 * A basis gap stays a shift of the whole candle, not a wick pinned to the close.
 */
export function settlementRange(
  bar: Bar,
  range: { open: number; high: number; low: number; close: number },
  source: "ig" | "ice",
): Bar | null {
  const delta = bar.close - range.close;
  const open = range.open + delta;
  const high = range.high + delta;
  const low = range.low + delta;
  const close = bar.close;
  const top = Math.max(high, open, close);
  const bottom = Math.min(low, open, close);
  if (!(top > bottom)) return null;
  return { ...bar, open, high: top, low: bottom, close, ohlcSource: source };
}

/** Converted IG close within this fraction of the settlement is the same month. Further away is left close-only. */
export const NBP_MONTH_TOLERANCE = 0.12;

function recentFlats(bars: Bar[]): number[] {
  const start = Math.max(0, bars.length - NBP_IG_BARS);
  const indexes: number[] = [];
  for (let i = start; i < bars.length; i++) {
    if (barIsFlat(bars[i]) && !bars[i].ohlcSource) indexes.push(i);
  }
  return indexes;
}

/**
 * Past close-only days: IG open/high/low, converted from p/therm, Yahoo close kept.
 * `igScale` is IG's quote divided by p/therm (1 when IG is already p/therm).
 */
export function fillNbpFromIg(
  bars: Bar[],
  igBars: Bar[],
  gbpByDay: Map<string, number>,
  igScale: number,
): { bars: Bar[]; filled: string[]; missed: string[] } {
  const indexes = recentFlats(bars);
  if (!indexes.length || !(igScale > 0)) return { bars, filled: [], missed: [] };
  const igByDay = new Map<string, Bar>();
  for (const ig of igBars) igByDay.set(sessionDay(ig.time), ig);
  const filled: string[] = [];
  const missed: string[] = [];
  const next = bars.slice();
  for (const i of indexes) {
    const bar = bars[i];
    const day = sessionDay(bar.time);
    const ig = igByDay.get(day);
    const gbp = gbpOnDay(day, gbpByDay);
    if (!ig || gbp == null) {
      missed.push(day);
      continue;
    }
    const converted = {
      open: pthermToUsd(ig.open / igScale, gbp),
      high: pthermToUsd(ig.high / igScale, gbp),
      low: pthermToUsd(ig.low / igScale, gbp),
      close: pthermToUsd(ig.close / igScale, gbp),
    };
    if (bar.close !== 0 && Math.abs(converted.close - bar.close) / Math.abs(bar.close) > NBP_MONTH_TOLERANCE) {
      missed.push(day);
      continue;
    }
    const replaced = settlementRange(bar, converted, "ig");
    if (!replaced) {
      missed.push(day);
      continue;
    }
    next[i] = replaced;
    filled.push(day);
  }
  return { bars: next, filled, missed };
}

/** Today's ICE 10-minute range, converted, on the existing settlement bar. */
export function applyIceNbpDay(
  bars: Bar[],
  day: string,
  range: { open: number; high: number; low: number; close: number },
  gbp: number,
): { bars: Bar[]; applied: boolean } {
  const index = bars.findIndex((bar) => sessionDay(bar.time) === day);
  if (index < 0 || !(gbp > 0)) return { bars, applied: false };
  const replaced = settlementRange(bars[index], {
    open: pthermToUsd(range.open, gbp),
    high: pthermToUsd(range.high, gbp),
    low: pthermToUsd(range.low, gbp),
    close: pthermToUsd(range.close, gbp),
  }, "ice");
  if (!replaced) return { bars, applied: false };
  const next = bars.slice();
  next[index] = replaced;
  return { bars: next, applied: true };
}
