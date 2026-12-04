import "server-only";
import { listStoredKeys, readStoredJson, writeStoredJson } from "@/lib/barStore";
import {
  compactBars,
  expandBars,
  groupByYear,
  nextIceDelaySec,
  kvWritesPaused,
  yearFingerprint,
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
  return writes;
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
