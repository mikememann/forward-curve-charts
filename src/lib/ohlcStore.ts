import { discontinuedOn } from "@/lib/discontinued";
import { barIsFlat } from "@/lib/history";
import type { Bar } from "@/lib/types";

/**
 * Permanent daily OHLC.
 *
 * One series per chart ticker. A contract roll does not reuse the old file:
 * Chicago wheat ZWZ26.CBT stays stored when the chart moves to ZWH27.CBT, and
 * the continuous file (ZW=F) is separate. TTF's chart file is TTF=F. Yahoo does
 * not keep a long per-month TTF strip, so the IG month roll is not written into
 * this file; the chart still joins the short live IG tail at request time.
 * London cocoa's IG archive is its own series (IG points), not the ICE GBP/t file.
 *
 * Values are sharded by calendar year. A run merges new days and a few days of
 * overlap, and it never deletes a stored day.
 */

export const OVERLAP_SEC = 4 * 86400;

/**
 * Writes were paused for the UTC day the free cap was hit.
 * The next UTC midnight lifts it. A later day is never paused by that date.
 */
export function kvWritesPaused(now = new Date()): boolean {
  return now.toISOString().slice(0, 10) === "2026-12-04";
}

/** Which series this hour owns. No cursor key, so a run does not write just to remember its place. */
export function rotationIndex(length: number, nowMs: number): number {
  if (length <= 0) return 0;
  return Math.floor(nowMs / 3_600_000) % length;
}

/**
 * Next daily file to refresh.
 * Discontinued markets are left out. The hour rotates the stalest-first list,
 * and ids already tried with no new bar (this isolate only) are skipped.
 * Nothing is written just to remember the place.
 */
export function pickHistoryTarget(
  rows: { id: string; marketId: string; last: number }[],
  passed: ReadonlySet<string>,
  nowMs: number,
): string | null {
  const open = rows.filter((row) => !discontinuedOn(row.marketId));
  if (!open.length) return null;
  const ordered = [...open].sort((a, b) => a.last - b.last || a.id.localeCompare(b.id));
  const start = rotationIndex(ordered.length, nowMs);
  const rotated = [...ordered.slice(start), ...ordered.slice(0, start)];
  return (rotated.find((row) => !passed.has(row.id)) ?? rotated[0]).id;
}
/** A larger file is exported one year at a time so the response stays small. */
export const CSV_FULL_MAX = 3000;

const PRIORITY = ["brent", "gold", "wti", "corn", "gbpusd", "wheat", "ttf", "nbp-mmbtu", "palm-bursa", "ftse", "nvda", "bp", "gbpeur", "gbpzar", "gbpsek", "gbpaed", "cocoa", "sugar", "whprem", "rapeseed", "robusta", "us-cocoa", "sugar-11", "eurusd", "ez-pmi", "uk-pmi"];

export interface SeriesRef {
  id: string;
  name: string;
  ticker: string;
  continuous: string | null;
  contractTicker: string | null;
  intradayOnly?: boolean;
}

export interface HistorySeries {
  marketId: string;
  ticker: string;
  mode: "contract" | "continuous" | "ig-archive";
  name: string;
}

export function seriesId(marketId: string, ticker: string): string {
  return `${marketId}~${ticker}`;
}

export function parseSeriesId(raw: string): { marketId: string; ticker: string } | null {
  const id = decodeURIComponent(raw).replace(/\.csv$/i, "");
  const cut = id.indexOf("~");
  if (cut <= 0 || cut === id.length - 1) return null;
  return { marketId: id.slice(0, cut), ticker: id.slice(cut + 1) };
}

export function dayStamp(unix: number): string {
  return new Date(unix * 1000).toISOString().slice(0, 10);
}

export function yearOf(unix: number): number {
  return new Date(unix * 1000).getUTCFullYear();
}

export function overlapFrom(lastUnix: number): number {
  return Math.max(0, lastUnix - OVERLAP_SEC);
}

/** First failure waits 30 minutes, then doubles, and stops at 24 hours. */
export function nextIceDelaySec(fails: number): number {
  const n = Math.max(1, Math.floor(fails));
  return Math.min(24 * 3600, 30 * 60 * 2 ** Math.min(n - 1, 10));
}

/**
 * Incoming days replace the same London day. Days the source did not return stay.
 * An empty or shorter payload cannot shrink the file.
 */
export function mergePermanent(stored: Bar[], incoming: Bar[]): { bars: Bar[]; changed: boolean } {
  if (!incoming.length) return { bars: stored, changed: false };
  const map = new Map<string, Bar>();
  for (const bar of stored) map.set(dayStamp(bar.time), bar);
  let changed = false;
  for (const bar of incoming) {
    const key = dayStamp(bar.time);
    const prev = map.get(key);
    const next = prev?.ohlcSource && barIsFlat(bar) ? retainSourcedRange(prev, bar) : bar;
    if (!prev || prev.time !== next.time || prev.open !== next.open || prev.high !== next.high || prev.low !== next.low || prev.close !== next.close || prev.volume !== next.volume || prev.ohlcSource !== next.ohlcSource) {
      map.set(key, next);
      changed = true;
    }
  }
  if (!changed) return { bars: stored, changed: false };
  const bars = [...map.values()].sort((a, b) => a.time - b.time);
  if (bars.length < stored.length) return { bars: stored, changed: false };
  return { bars, changed };
}

export function groupByYear(bars: Bar[]): Map<number, Bar[]> {
  const out = new Map<number, Bar[]>();
  for (const bar of bars) {
    const year = yearOf(bar.time);
    const list = out.get(year);
    if (list) list.push(bar);
    else out.set(year, [bar]);
  }
  return out;
}

export function yearFingerprint(bars: Bar[]): string {
  const first = bars[0];
  const last = bars[bars.length - 1];
  let sourced = 0;
  let mark = 0;
  for (const bar of bars) {
    if (!bar.ohlcSource) continue;
    sourced++;
    mark = (mark + Math.round(bar.open * 10) + Math.round(bar.high * 10)) % 1000003;
  }
  const base = `${bars.length}:${first?.time ?? 0}:${last?.time ?? 0}:${last?.open ?? 0}:${last?.close ?? 0}`;
  return sourced ? `${base}:${sourced}:${mark}` : base;
}

export function historySeries(markets: SeriesRef[]): HistorySeries[] {
  const ranked = markets.filter((market) => !market.intradayOnly && market.ticker);
  ranked.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
  const rows: HistorySeries[] = [];
  const seen = new Set<string>();
  const add = (marketId: string, ticker: string, mode: HistorySeries["mode"], name: string) => {
    if (!ticker || seen.has(seriesId(marketId, ticker))) return;
    seen.add(seriesId(marketId, ticker));
    rows.push({ marketId, ticker, mode, name });
  };
  for (const market of ranked) {
    const continuous = market.continuous && market.ticker === market.continuous;
    add(market.id, market.ticker, continuous ? "continuous" : "contract", continuous ? `${market.name} continuous` : market.name);
    if (market.contractTicker && market.contractTicker !== market.ticker) {
      add(market.id, market.contractTicker, "contract", market.name);
    }
    if (market.continuous && market.continuous !== market.ticker) {
      add(market.id, market.continuous, "continuous", `${market.name} continuous`);
    }
  }
  add("cocoa", "CC.D.LCC.USS.IP", "ig-archive", "London Cocoa IG archive");
  return rows;
}

function rank(id: string): number {
  const index = PRIORITY.indexOf(id);
  return index === -1 ? PRIORITY.length : index;
}

function csvCell(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/** Oldest first. Source and contract are labels, never credentials. */
export function barsToCsv(bars: Bar[], source: string, contract: string): string {
  const con = csvCell(contract);
  let out = "date,open,high,low,close,volume,source,contract\n";
  for (const bar of bars) {
    const srcForBar = csvCell(barSourceLabel(bar, source));
    out += `${dayStamp(bar.time)},${bar.open},${bar.high},${bar.low},${bar.close},${bar.volume},${srcForBar},${con}\n`;
  }
  return out;
}

export function barSourceLabel(bar: Bar, seriesSource: string): string {
  if (bar.ohlcSource === "ig") return "IG OHLC";
  if (bar.ohlcSource === "ice") return "ICE intraday";
  if (bar.ohlcSource === "snapshot") return "IG snapshot";
  if (bar.ohlcSource === "import") return "Imported CSV";
  return seriesSource;
}

/** A later close-only print keeps the sourced open, high and low, and adopts the new settlement close. */
function retainSourcedRange(prev: Bar, incoming: Bar): Bar {
  const open = prev.open;
  const close = incoming.close;
  return {
    ...prev,
    time: incoming.time,
    open,
    high: Math.max(prev.high, open, close),
    low: Math.min(prev.low, open, close),
    close,
    volume: incoming.volume,
    ohlcSource: prev.ohlcSource,
  };
}

export function compactBars(bars: Bar[]): number[][] {
  return bars.map((bar) => {
    const row = [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume];
    if (bar.ohlcSource === "ig") row.push(1);
    else if (bar.ohlcSource === "ice") row.push(2);
    else if (bar.ohlcSource === "snapshot") row.push(3);
    else if (bar.ohlcSource === "import") row.push(4);
    return row;
  });
}

export function expandBars(raw: unknown): Bar[] {
  if (!Array.isArray(raw)) return [];
  const bars: Bar[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const [time, open, high, low, close, volume] = row;
    if (typeof time !== "number" || typeof open !== "number" || typeof high !== "number" || typeof low !== "number" || typeof close !== "number") continue;
    const bar: Bar = { time, open, high, low, close, volume: typeof volume === "number" ? volume : 0 };
    if (row[6] === 1) bar.ohlcSource = "ig";
    else if (row[6] === 2) bar.ohlcSource = "ice";
    else if (row[6] === 3) bar.ohlcSource = "snapshot";
    else if (row[6] === 4) bar.ohlcSource = "import";
    bars.push(bar);
  }
  return bars;
}
