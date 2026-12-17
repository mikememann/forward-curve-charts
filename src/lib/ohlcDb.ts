import "server-only";
import { listStoredKeys, readStoredJson, readStoredRaw, writeStoredJson, writeStoredRaw } from "@/lib/barStore";
import { sanitiseBar } from "@/lib/bars";
import { clampFxDailyWicks } from "@/lib/fxWick";
import { bucketWeekly, chartReadyJson, readyKey, sma200, weeklyReadyKey } from "@/lib/chartReady";
import { loadEuronextContracts, type EnxSymbol } from "@/lib/euronext";
import { CLOSE_ONLY_NOTE } from "@/lib/history";
import { historyStarts } from "@/lib/palmSnapshot";
import { delayNoteFor, findMarket } from "@/lib/marketModel";
import {
  compactBars,
  expandBars,
  groupByYear,
  kvWritesPaused,
  nextIceDelaySec,
  seriesId,
  yearFingerprint,
  yearOf,
  type HistorySeries,
} from "@/lib/ohlcStore";
import type { Bar } from "@/lib/types";

const META = (id: string) => `ohlc:v1:meta:${id}`;
const YEAR = (id: string, year: number) => `ohlc:v1:y:${id}:${year}`;
const INDEX = "ohlc:v1:index";
const CURSOR = "ohlc:v1:cursor";
const BACKOFF = "ohlc:v1:ice-backoff";

export interface OhlcMeta {
  id: string;
  marketId: string;
  name: string;
  ticker: string;
  source: string;
  contract: string | null;
  units: string | null;
  years: number[];
  counts: Record<string, number>;
  fps: Record<string, string>;
  first: number | null;
  last: number | null;
  updatedAt: number;
  bars: number;
}

export interface CatalogRow {
  id: string;
  marketId: string;
  name: string;
  ticker: string;
  source: string;
  contract: string | null;
  bars: number;
  first: number | null;
  last: number | null;
  updatedAt: number;
}

interface BackoffFile {
  [marketId: string]: { until: number; fails: number };
}

function asMeta(raw: unknown): OhlcMeta | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Partial<OhlcMeta>;
  if (typeof row.id !== "string" || !Array.isArray(row.years)) return null;
  return {
    id: row.id,
    marketId: typeof row.marketId === "string" ? row.marketId : "",
    name: typeof row.name === "string" ? row.name : row.id,
    ticker: typeof row.ticker === "string" ? row.ticker : "",
    source: typeof row.source === "string" ? row.source : "",
    contract: typeof row.contract === "string" ? row.contract : null,
    units: typeof row.units === "string" ? row.units : null,
    years: row.years.filter((year): year is number => typeof year === "number"),
    counts: row.counts && typeof row.counts === "object" ? row.counts : {},
    fps: row.fps && typeof row.fps === "object" ? row.fps : {},
    first: typeof row.first === "number" ? row.first : null,
    last: typeof row.last === "number" ? row.last : null,
    updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : 0,
    bars: typeof row.bars === "number" ? row.bars : 0,
  };
}

export async function readOhlcMeta(id: string): Promise<OhlcMeta | null> {
  return asMeta(await readStoredJson(META(id)));
}

export async function readOhlcYear(id: string, year: number): Promise<Bar[]> {
  return expandBars(await readStoredJson(YEAR(id, year)));
}

/** Rewrite bars whose close sits outside the high-low, then store the repaired file. */
export async function repairOhlcRange(marketId: string, ticker: string): Promise<{ id: string; fixed: number; wrote: boolean }> {
  const id = seriesId(marketId, ticker);
  const stored = await readOhlcBars(id);
  if (!stored.meta || !stored.bars.length) return { id, fixed: 0, wrote: false };
  let fixed = 0;
  const bars = stored.bars.map((bar) => {
    const next = sanitiseBar(bar);
    if (next.high !== bar.high || next.low !== bar.low) fixed += 1;
    return next;
  });
  if (!fixed) return { id, fixed: 0, wrote: false };
  const grouped = groupByYear(bars);
  for (const [year, rows] of grouped) {
    await writeStoredJson(YEAR(id, year), compactBars(rows));
  }
  await writeChartReady(stored.meta.marketId, stored.meta.ticker, compactBars(bars));
  return { id, fixed, wrote: true };
}

/**
 * One Yahoo FX file. Clamps a wick that is wildly outside the surrounding days
 * and rewrites only the years that changed, plus the chart body.
 */
export async function repairFxWick(marketId: string, ticker: string): Promise<{
  id: string;
  fixed: number;
  wrote: boolean;
  kvWrites: number;
  bars: { time: number; open: number; high: number; low: number; close: number; prevHigh: number; prevLow: number }[];
}> {
  const id = seriesId(marketId, ticker);
  const stored = await readOhlcBars(id);
  if (!stored.bars.length) return { id, fixed: 0, wrote: false, kvWrites: 0, bars: [] };
  const next = clampFxDailyWicks(stored.bars);
  const changed = new Set<number>();
  const bars: { time: number; open: number; high: number; low: number; close: number; prevHigh: number; prevLow: number }[] = [];
  for (let i = 0; i < next.length; i++) {
    const before = stored.bars[i];
    const after = next[i];
    if (before.high === after.high && before.low === after.low) continue;
    changed.add(yearOf(before.time));
    bars.push({
      time: after.time,
      open: after.open,
      high: after.high,
      low: after.low,
      close: after.close,
      prevHigh: before.high,
      prevLow: before.low,
    });
  }
  if (!changed.size) return { id, fixed: 0, wrote: false, kvWrites: 0, bars: [] };
  let kvWrites = 0;
  const grouped = groupByYear(next);
  for (const year of changed) {
    await writeStoredJson(YEAR(id, year), compactBars(grouped.get(year) ?? []));
    kvWrites++;
  }
  if (await writeChartReady(marketId, ticker, compactBars(next))) kvWrites += 2;
  return { id, fixed: bars.length, wrote: true, kvWrites, bars };
}

export async function readOhlcBars(id: string): Promise<{ meta: OhlcMeta | null; bars: Bar[] }> {
  const meta = await readOhlcMeta(id);
  if (!meta?.years.length) return { meta, bars: [] };
  const parts = await Promise.all(meta.years.map((year) => readOhlcYear(id, year)));
  const bars = parts.flat().sort((a, b) => a.time - b.time);
  return { meta, bars };
}

let indexCache: { at: number; rows: CatalogRow[] } | null = null;

function rowFromMeta(meta: OhlcMeta): CatalogRow {
  return {
    id: meta.id,
    marketId: meta.marketId,
    name: meta.name,
    ticker: meta.ticker,
    source: meta.source,
    contract: meta.contract,
    bars: meta.bars,
    first: meta.first,
    last: meta.last,
    updatedAt: meta.updatedAt,
  };
}

function readIndex(raw: unknown): CatalogRow[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const series = (raw as { series?: unknown }).series;
  if (!Array.isArray(series)) return [];
  return series.filter((row): row is CatalogRow => !!row && typeof row === "object" && typeof (row as CatalogRow).id === "string");
}

/** One key. Requests do not list the namespace. */
export async function readCatalog(): Promise<CatalogRow[]> {
  if (indexCache && Date.now() - indexCache.at < 60_000) return indexCache.rows;
  const rows = readIndex(await readStoredJson(INDEX));
  indexCache = { at: Date.now(), rows };
  return rows;
}

/** One list, from the cron, to fill the index after the per-series files already exist. */
export async function rebuildOhlcIndex(): Promise<{ series: number; wrote: boolean }> {
  const keys = await listStoredKeys("ohlc:v1:meta:");
  const metas = await Promise.all(keys.map(async (key) => asMeta(await readStoredJson(key))));
  const series = metas.flatMap((meta) => (meta ? [rowFromMeta(meta)] : [])).sort((a, b) => a.id.localeCompare(b.id));
  const current = readIndex(await readStoredJson(INDEX));
  const same = current.length === series.length && current.every((row, i) => row.id === series[i]?.id && row.bars === series[i]?.bars && row.last === series[i]?.last);
  if (same) {
    indexCache = { at: Date.now(), rows: series };
    return { series: series.length, wrote: false };
  }
  await writeStoredJson(INDEX, { series });
  indexCache = { at: Date.now(), rows: series };
  return { series: series.length, wrote: true };
}

/** Writes a year shard only when its fingerprint changed, and never replaces a year with fewer bars. */
export async function saveOhlc(meta: Omit<OhlcMeta, "years" | "counts" | "fps" | "first" | "last" | "updatedAt" | "bars">, bars: Bar[]): Promise<number> {
  if (kvWritesPaused()) return 0;
  const prev = await readOhlcMeta(meta.id);
  const grouped = groupByYear(bars);
  const years = [...grouped.keys()].sort((a, b) => a - b);
  const counts: Record<string, number> = {};
  const fps: Record<string, string> = {};
  let writes = 0;
  for (const year of years) {
    const rows = grouped.get(year) ?? [];
    const key = String(year);
    const prevN = prev?.counts?.[key] ?? 0;
    const fp = yearFingerprint(rows);
    if (rows.length < prevN) {
      counts[key] = prevN;
      fps[key] = prev?.fps?.[key] ?? fp;
      continue;
    }
    counts[key] = rows.length;
    fps[key] = fp;
    if (prev?.fps?.[key] === fp) continue;
    await writeStoredJson(YEAR(meta.id, year), compactBars(rows));
    writes++;
  }
  const storedBars = Object.values(counts).reduce((sum, n) => sum + n, 0);
  if (prev && storedBars < prev.bars) return writes;
  const next: OhlcMeta = {
    ...meta,
    years: years.filter((year) => (counts[String(year)] ?? 0) > 0),
    counts,
    fps,
    first: bars[0]?.time ?? prev?.first ?? null,
    last: bars[bars.length - 1]?.time ?? prev?.last ?? null,
    updatedAt: Math.floor(Date.now() / 1000),
    bars: storedBars,
  };
  if (writes === 0 && prev && prev.bars === next.bars && prev.first === next.first && prev.last === next.last && prev.source === next.source) {
    return 0;
  }
  await writeStoredJson(META(meta.id), next);
  writes++;
  writes += await upsertIndex(next);
  if (await writeChartReady(next.marketId, next.ticker, compactBars(bars))) writes++;
  return writes;
}

/** One KV string for the daily chart. Skips the write when that string is already stored. */
export async function writeChartReady(marketId: string, ticker: string, rows?: number[][]): Promise<boolean> {
  const id = seriesId(marketId, ticker);
  const key = readyKey(id);
  const compact = rows ?? await loadCompact(id);
  if (!compact.length) return false;
  if (rows == null && await readStoredRaw(key)) return false;
  const meta = await readOhlcMeta(id);
  const market = findMarket(marketId);
  const first = compact[0][0];
  const years = first ? (Date.now() / 1000 - first) / (365.25 * 86400) : 0;
  const warnings: string[] = [];
  if (marketId === "palm-bursa" && first) warnings.push(historyStarts(first));
  else if (years < 9 && first) {
    warnings.push(`This daily history starts ${new Date(first * 1000).toISOString().slice(0, 10)} (${years.toFixed(1)} years). A full file is about 10 years where the source has it.`);
  }
  let flat = 0;
  for (const row of compact) if (row[1] === row[2] && row[2] === row[3] && row[3] === row[4]) flat += 1;
  if (flat === compact.length) warnings.push(CLOSE_ONLY_NOTE);
  else if (flat > compact.length * 0.5) {
    const ranged = compact.length - flat;
    warnings.push(
      ranged >= 200
        ? `${flat} of ${compact.length} daily bars are a close with no range. Moving averages skip those bars.`
        : `${flat} of ${compact.length} daily bars are a close with no range. Only ${ranged} have a high and low, so the 200-day average still includes the flat closes. The continuous series is the one with a real range.`,
    );
  }
  let iceContracts: { marketId: number; strip: string; label: string; nearExpiry?: boolean }[] | undefined;
  if (market?.sourceKind === "euronext" && (market.seriesId === "EBM" || market.seriesId === "EMA" || market.seriesId === "ECO")) {
    try {
      const listed = await loadEuronextContracts(market.seriesId as EnxSymbol);
      iceContracts = listed.slice(0, 12).map((contract, index) => ({
        marketId: index + 1,
        strip: contract.md,
        label: contract.label,
        nearExpiry: index === 0,
      }));
    } catch {
      iceContracts = undefined;
    }
  }
  const text = chartReadyJson({
    ticker,
    marketId,
    name: market?.name ?? marketId,
    currency: null,
    units: market?.units ?? null,
    pence: Boolean(market?.pence),
    instrumentName: market?.contractLabel ?? ticker,
    exchange: market?.sourceKind === "ice" ? "ICE Futures Europe" : null,
    contractLabel: market?.continuous && market.continuous.toUpperCase() === ticker.toUpperCase() ? null : market?.contractLabel ?? ticker,
    continuous: Boolean(market?.continuous && market.continuous.toUpperCase() === ticker.toUpperCase()),
    proxyNote: market?.proxyNote ?? null,
    infoNote: market?.infoNote ?? null,
    exactness: market?.exactness ?? null,
    licence: market?.licence ?? null,
    attribution: market?.attribution ?? null,
    source: meta?.source || (market?.sourceKind === "fred" ? "FRED" : market?.sourceKind === "ice" ? "ICE" : "Yahoo Finance"),
    delayNote: delayNoteFor(market?.assetClass ?? null, Boolean(market?.fxClose22)),
    warnings,
    sma200Daily: sma200(compact),
    fetchedAt: new Date().toISOString(),
    iceContracts,
    iceStrip: "front",
  }, compact);
  await writeStoredRaw(key, text);
  const weeklyHeader = {
    ticker,
    marketId,
    name: market?.name ?? marketId,
    currency: null,
    units: market?.units ?? null,
    pence: Boolean(market?.pence),
    instrumentName: market?.contractLabel ?? ticker,
    exchange: market?.sourceKind === "ice" ? "ICE Futures Europe" : null,
    contractLabel: market?.continuous && market.continuous.toUpperCase() === ticker.toUpperCase() ? null : market?.contractLabel ?? ticker,
    continuous: Boolean(market?.continuous && market.continuous.toUpperCase() === ticker.toUpperCase()),
    proxyNote: market?.proxyNote ?? null,
    infoNote: market?.infoNote ?? null,
    exactness: market?.exactness ?? null,
    licence: market?.licence ?? null,
    attribution: market?.attribution ?? null,
    source: meta?.source || (market?.sourceKind === "fred" ? "FRED" : market?.sourceKind === "ice" ? "ICE" : "Yahoo Finance"),
    delayNote: delayNoteFor(market?.assetClass ?? null, Boolean(market?.fxClose22)),
    warnings,
    sma200Daily: sma200(compact),
    fetchedAt: new Date().toISOString(),
    iceContracts,
    iceStrip: "front",
  };
  await writeStoredRaw(weeklyReadyKey(id), chartReadyJson(weeklyHeader, bucketWeekly(compact), "1w"));
  return true;
}

async function loadCompact(id: string): Promise<number[][]> {
  const meta = await readOhlcMeta(id);
  if (!meta?.years.length) return [];
  const parts = await Promise.all(meta.years.map((year) => readStoredJson(YEAR(id, year))));
  const rows: number[][] = [];
  for (const part of parts) {
    if (!Array.isArray(part)) continue;
    for (const row of part) {
      if (Array.isArray(row) && typeof row[0] === "number") rows.push(row as number[]);
    }
  }
  return rows;
}

async function upsertIndex(meta: OhlcMeta): Promise<number> {
  const series = readIndex(await readStoredJson(INDEX));
  const row = rowFromMeta(meta);
  const index = series.findIndex((item) => item.id === row.id);
  const prev = index === -1 ? null : series[index];
  if (prev && prev.bars === row.bars && prev.first === row.first && prev.last === row.last && prev.source === row.source && prev.name === row.name) {
    return 0;
  }
  if (index === -1) series.push(row);
  else series[index] = row;
  series.sort((a, b) => a.id.localeCompare(b.id));
  await writeStoredJson(INDEX, { series });
  indexCache = { at: Date.now(), rows: series };
  return 1;
}

export async function readCursor(): Promise<number> {
  const raw = await readStoredJson(CURSOR);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return 0;
  const index = (raw as { index?: unknown }).index;
  return typeof index === "number" ? index : 0;
}

export async function writeCursor(index: number): Promise<void> {
  await writeStoredJson(CURSOR, { index });
}

export async function iceRetryAt(marketId: string, now = Math.floor(Date.now() / 1000)): Promise<number | null> {
  const file = await readBackoff();
  const row = file[marketId];
  if (!row || row.until <= now) return null;
  return row.until;
}

export async function noteIce429(marketId: string, now = Math.floor(Date.now() / 1000)): Promise<number> {
  const file = await readBackoff();
  const fails = (file[marketId]?.fails ?? 0) + 1;
  const until = now + nextIceDelaySec(fails);
  file[marketId] = { fails, until };
  await writeStoredJson(BACKOFF, file);
  return until;
}

export async function clearIceBackoff(marketId: string): Promise<void> {
  const file = await readBackoff();
  if (!file[marketId]) return;
  delete file[marketId];
  await writeStoredJson(BACKOFF, file);
}

async function readBackoff(): Promise<BackoffFile> {
  const raw = await readStoredJson(BACKOFF);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as BackoffFile;
}

export function catalogPublic(rows: CatalogRow[]): { id: string; name: string; bars: number; from: string | null; to: string | null; updatedAt: number; source: string; contract: string | null; ticker: string }[] {
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    bars: row.bars,
    from: row.first ? new Date(row.first * 1000).toISOString().slice(0, 10) : null,
    to: row.last ? new Date(row.last * 1000).toISOString().slice(0, 10) : null,
    updatedAt: row.updatedAt,
    source: row.source,
    contract: row.contract,
    ticker: row.ticker,
  }));
}

export type { HistorySeries };
