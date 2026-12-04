import type { Timeframe } from "@/lib/types";

/** Visible window ending at the latest bar. */
export type RangePreset = "3M" | "6M" | "1Y" | "2Y" | "All";

export const RANGE_PRESETS: RangePreset[] = ["3M", "6M", "1Y", "2Y", "All"];

export function rangeStart(endUnix: number, preset: RangePreset): number {
  if (preset === "All") return 1;
  const d = new Date(endUnix * 1000);
  if (preset === "3M") d.setUTCMonth(d.getUTCMonth() - 3);
  else if (preset === "6M") d.setUTCMonth(d.getUTCMonth() - 6);
  else if (preset === "1Y") d.setUTCFullYear(d.getUTCFullYear() - 1);
  else d.setUTCFullYear(d.getUTCFullYear() - 2);
  return Math.floor(d.getTime() / 1000);
}

/**
 * 15-minute and hourly series are too short for these windows, especially on IG.
 * Daily and weekly already carry the archive and the free history, so they stay.
 */
export function timeframeForRange(current: Timeframe): Timeframe {
  if (current === "15m" || current === "1h") return "1d";
  return current;
}

/** Logical indexes for a window ending at the last bar, with a small right margin. */
export function logicalWindow(times: number[], spanSec: number): { from: number; to: number } | null {
  if (!times.length || !(spanSec > 0)) return null;
  const end = times[times.length - 1];
  const fromTime = end - spanSec;
  let start = 0;
  for (let i = 0; i < times.length; i++) {
    if (times[i] >= fromTime) {
      start = i;
      break;
    }
  }
  return { from: start, to: times.length + 4 };
}
