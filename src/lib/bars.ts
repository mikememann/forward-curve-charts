import type { Bar } from "@/lib/types";

/** High is the highest of the four prints, and low is the lowest. A bad feed cannot leave the close outside the range. */
export function sanitiseBar<T extends Pick<Bar, "open" | "high" | "low" | "close">>(bar: T): T {
  const high = Math.max(bar.open, bar.high, bar.low, bar.close);
  const low = Math.min(bar.open, bar.high, bar.low, bar.close);
  if (high === bar.high && low === bar.low) return bar;
  return { ...bar, high, low };
}

export function sanitiseBars<T extends Pick<Bar, "open" | "high" | "low" | "close">>(bars: T[]): T[] {
  return bars.map((bar) => sanitiseBar(bar));
}
