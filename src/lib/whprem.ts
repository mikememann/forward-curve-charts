import type { Bar } from "@/lib/types";

/** US cents per pound to US dollars per tonne. */
export const CENTS_LB_TO_USD_T = 22.0462;

export const WHPREM_NOTE =
  "White premium in USD per tonne: London No.5 (ICE, USD/t) minus NY No.11 (Yahoo, US cents per lb × 22.0462). " +
  "Pairing is No.5 Mar with No.11 Mar, May with May, Aug with Jul, Oct with Oct, and Dec with Oct (No.11 has no December). " +
  "The pair rolls on the earlier expiry: No.11 on the 15th of the month before delivery, No.5 on the 15th of the delivery month. " +
  "No back-adjustment. Closes only, drawn as a line. The No.5 leg is the ICE settlement, not the IG daily candle. No.5 history starts in December 2024, so the spread starts there. " +
  "Yahoo no longer lists the expired No.11 months, so those days use the current paired contract, which still has a daily file through the No.5 history.";

const WHITES = [
  { code: "H", month: 3 },
  { code: "K", month: 5 },
  { code: "Q", month: 8 },
  { code: "V", month: 10 },
  { code: "Z", month: 12 },
] as const;

export function pairForWhite(code: string): { code: string; month: number; label: string } {
  switch (code) {
    case "H": return { code: "H", month: 3, label: "No.5 Mar against No.11 Mar" };
    case "K": return { code: "K", month: 5, label: "No.5 May against No.11 May" };
    case "Q": return { code: "N", month: 7, label: "No.5 Aug against No.11 Jul" };
    case "V": return { code: "V", month: 10, label: "No.5 Oct against No.11 Oct" };
    case "Z": return { code: "V", month: 10, label: "No.5 Dec against No.11 Oct" };
    default: return { code: "H", month: 3, label: "No.5 Mar against No.11 Mar" };
  }
}

/** Earlier of No.5's 15th of the delivery month and No.11's 15th of the month before delivery. */
export function pairEnds(whiteYear: number, whiteMonth: number, rawYear: number, rawMonth: number): number {
  const white = Date.UTC(whiteYear, whiteMonth - 1, 15) / 1000;
  const raw = Date.UTC(rawYear, rawMonth - 2, 15) / 1000;
  return Math.min(white, raw);
}

export interface SpreadLeg {
  from: number;
  to: number;
  label: string;
  rawTicker: string;
}

export function spreadLegs(fromUnix: number, toUnix: number): SpreadLeg[] {
  const fromYear = new Date(fromUnix * 1000).getUTCFullYear() - 1;
  const toYear = new Date(toUnix * 1000).getUTCFullYear() + 1;
  const ends: { end: number; label: string; rawTicker: string }[] = [];
  for (let year = fromYear; year <= toYear; year++) {
    for (const white of WHITES) {
      const raw = pairForWhite(white.code);
      const yy = String(year).slice(-2);
      ends.push({
        end: pairEnds(year, white.month, year, raw.month),
        label: `${raw.label} ${year}`,
        rawTicker: `SB${raw.code}${yy}.NYB`,
      });
    }
  }
  ends.sort((a, b) => a.end - b.end);
  const legs: SpreadLeg[] = [];
  let start = fromUnix;
  for (const row of ends) {
    if (row.end <= fromUnix) continue;
    if (start >= toUnix) break;
    const to = Math.min(row.end, toUnix);
    if (to > start) legs.push({ from: start, to, label: row.label, rawTicker: row.rawTicker });
    start = row.end;
  }
  return legs;
}

export function dayKey(unix: number): string {
  return new Date(unix * 1000).toISOString().slice(0, 10);
}

/** Close-only spread. A high of one leg is not the high of the difference. */
export function whitePremium(white: Bar[], raw: Bar[], from: number, to: number): Bar[] {
  const rawByDay = new Map<string, number>();
  for (const bar of raw) rawByDay.set(dayKey(bar.time), bar.close);
  const out: Bar[] = [];
  for (const bar of white) {
    if (bar.time < from || bar.time >= to) continue;
    const other = rawByDay.get(dayKey(bar.time));
    if (other == null) continue;
    const close = Math.round((bar.close - other * CENTS_LB_TO_USD_T) * 100) / 100;
    out.push({ time: bar.time, open: close, high: close, low: close, close, volume: 0 });
  }
  return out;
}
