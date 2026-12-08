import { formatLondon, isStaleQuote } from "@/lib/time";

/**
 * A daily chart body stored as one JSON string.
 * A request returns that string. It does not parse the bars or build them again.
 * Range buttons only change the visible window, so one body covers 3M through All.
 */

export function readyKey(seriesId: string): string {
  return `ohlc:v1:ready:${seriesId}`;
}

export function weeklyReadyKey(seriesId: string): string {
  return `${readyKey(seriesId)}:1w`;
}

/** Monday-style buckets matching the weekly chart: seven-day groups of compact rows. */
export function bucketWeekly(rows: number[][]): number[][] {
  const map = new Map<number, number[]>();
  for (const row of rows) {
    const key = Math.floor(row[0] / (7 * 86400));
    const prev = map.get(key);
    if (!prev) {
      map.set(key, [row[0], row[1], row[2], row[3], row[4], row[5] ?? 0]);
      continue;
    }
    prev[0] = row[0];
    if (row[2] > prev[2]) prev[2] = row[2];
    if (row[3] < prev[3]) prev[3] = row[3];
    prev[4] = row[4];
    prev[5] = (prev[5] ?? 0) + (row[5] ?? 0);
  }
  return [...map.values()].sort((a, b) => a[0] - b[0]);
}

/** One pre-serialised body for a named delivery, so picking that contract is a single KV read. */
export function contractReadyKey(seriesId: string, strip: string): string {
  return `${readyKey(seriesId)}:${strip}`;
}

/** True when the stored chart string already holds this exact bar list. */
export function readyCovers(text: string, rows: number[][]): boolean {
  const last = rows[rows.length - 1];
  if (!text.startsWith("{") || !last) return false;
  const marker = `"time":${last[0]},"open":${last[1]},"high":${last[2]},"low":${last[3]},"close":${last[4]},"volume":${last[5] ?? 0}}`;
  if (!text.includes(marker)) return false;
  let count = 0;
  let from = 0;
  for (;;) {
    const at = text.indexOf('"time":', from);
    if (at < 0) break;
    count++;
    from = at + 7;
  }
  return count === rows.length;
}

export interface ReadyHeader {
  ticker: string;
  marketId: string;
  name: string;
  currency: string | null;
  units: string | null;
  pence: boolean;
  instrumentName: string | null;
  exchange: string | null;
  contractLabel: string | null;
  continuous: boolean;
  proxyNote: string | null;
  infoNote: string | null;
  exactness: string | null;
  licence: string | null;
  attribution: string | null;
  source: string;
  delayNote: string;
  warnings: string[];
  sma200Daily: number | null;
  fetchedAt: string;
  iceContracts?: { marketId: number; strip: string; label: string; nearExpiry?: boolean }[];
  iceStrip?: string | null;
}

/** Compact rows are [time, open, high, low, close, volume], oldest first. */
export function chartReadyJson(header: ReadyHeader, rows: number[][], timeframe = "1d"): string {
  const last = rows[rows.length - 1];
  const lastBarUnix = last ? last[0] : null;
  const body = {
    ...header,
    timeframe,
    times: "Europe/London",
    lastBarUnix,
    quoteTimeUnix: lastBarUnix,
    ageSeconds: lastBarUnix == null ? null : Math.max(0, Math.round(Date.now() / 1000 - lastBarUnix)),
    lastPrice: last ? last[4] : null,
    stale: false,
    staleReason: null,
    clientEnrich: true,
    priceSource: "free",
  };
  const head = JSON.stringify(body);
  const parts = new Array<string>(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const high = Math.max(row[1], row[2], row[3], row[4]);
    const low = Math.min(row[1], row[2], row[3], row[4]);
    parts[i] = `{"time":${row[0]},"open":${row[1]},"high":${high},"low":${low},"close":${row[4]},"volume":${row[5] ?? 0}}`;
  }
  return `${head.slice(0, -1)},"bars":[${parts.join(",")}]}`;
}

/**
 * The stored chart says stale:false even when the last bar is days behind.
 * Rewrite only the header fields. The bar array is not parsed.
 */
export function patchReadyFreshness(text: string, now = new Date()): string {
  const match = /"lastBarUnix":(\d+)/.exec(text);
  if (!match || !text.startsWith("{")) return text;
  const unix = Number(match[1]);
  const stale = isStaleQuote(unix, now);
  const reason = stale
    ? `Last bar is ${formatLondon(unix, "date")}. That session is behind the latest trading day, so this is not a current price.`
    : null;
  const age = Math.max(0, Math.round(now.getTime() / 1000 - unix));
  return text
    .replace(/"ageSeconds":(?:null|-?\d+)/, `"ageSeconds":${age}`)
    .replace(/"stale":(?:true|false)/, `"stale":${stale}`)
    .replace(/"staleReason":(?:null|"(?:\\.|[^"\\])*")/, `"staleReason":${JSON.stringify(reason)}`);
}

export function sma200(rows: number[][]): number | null {
  const ranged = rows.filter((row) => !(row[1] === row[2] && row[2] === row[3] && row[3] === row[4]));
  const use = ranged.length >= 200 ? ranged : rows;
  if (use.length < 200) return null;
  let sum = 0;
  for (let i = use.length - 200; i < use.length; i++) sum += use[i][4];
  return sum / 200;
}
