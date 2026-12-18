import "server-only";
import { onCloudflare, readStoredBars, readStoredRaw, writeStoredBars, writeStoredRaw } from "@/lib/barStore";
import { chartReadyJson, contractReadyKey, readyCovers, sma200 } from "@/lib/chartReady";
import { curveSpreads, trimCurve } from "@/lib/curveMath";
import { DataError } from "@/lib/errors";
import { findMarket } from "@/lib/marketModel";
import { contractNeedsRefresh } from "@/lib/sessionAge";
import { seriesId } from "@/lib/ohlcStore";
import type { Bar, CurveResponse } from "@/lib/types";

/**
 * Euronext commodity futures. Free to view for personal analysis, not for redistribution.
 * Live contracts only: expired months return an empty settlement table.
 */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type EnxSymbol = "EBM" | "EMA" | "ECO";

const backoffUntil = new Map<string, number>();
const backoffFails = new Map<string, number>();

export interface EnxContract {
  md: string;
  label: string;
  delivery: number;
  settlement: number | null;
}

export async function loadEuronextContinuous(symbol: EnxSymbol, maxContracts?: number): Promise<{ bars: Bar[]; rolls: string[] }> {
  const loadedContracts = await loadEuronextContracts(symbol);
  const cap = maxContracts ?? (onCloudflare() ? 4 : loadedContracts.length);
  const contracts = loadedContracts.slice(0, cap);
  const histories: { contract: EnxContract; bars: Bar[] }[] = [];
  for (const contract of contracts) {
    const bars = await loadEuronextHistory(symbol, contract.md);
    if (bars.length) histories.push({ contract, bars });
    if (!onCloudflare()) await new Promise((resolve) => setTimeout(resolve, 400));
  }
  if (!histories.length) throw new DataError(`Euronext returned no ${symbol} settlements`, symbol);
  const byTime = new Map<number, { md: string; bar: Bar }>();
  const ordered = [...histories].sort((a, b) => a.contract.delivery - b.contract.delivery);
  for (const { contract, bars } of ordered) {
    for (const bar of bars) {
      if (contract.delivery <= bar.time) continue;
      if (!byTime.has(bar.time)) byTime.set(bar.time, { md: contract.md, bar });
    }
  }
  const rows = [...byTime.entries()].sort((a, b) => a[0] - b[0]);
  const rolls: string[] = [];
  let prev = "";
  for (const [, row] of rows) {
    if (prev && row.md !== prev) rolls.push(`${ymd(row.bar.time)}: rolled from ${prev} to ${row.md}`);
    prev = row.md;
  }
  return { bars: rows.map(([, row]) => row.bar), rolls };
}

export async function loadEuronextCurve(symbol: EnxSymbol, name: string): Promise<CurveResponse> {
  const contracts = await loadEuronextContracts(symbol);
  const points = contracts.map((c) => ({
    ticker: c.md,
    contract: c.label,
    month: c.md,
    price: c.settlement,
    priceTimeUnix: c.settlement == null ? null : Math.floor(Date.now() / 1000),
    week: null,
    weekTimeUnix: null,
    monthAgo: null,
    monthAgoTimeUnix: null,
  }));
  return {
    id: symbol === "EBM" ? "matif-wheat" : symbol === "EMA" ? "matif-corn" : "rapeseed",
    name,
    units: "EUR/t",
    decimals: 2,
    source: "Euronext",
    delayNote: "Euronext settlement. Free to view for personal analysis, not for redistribution.",
    fetchedAt: new Date().toISOString(),
    note: "Live Euronext contracts only. Expired months are absent. Week and month changes are not fetched.",
    points: trimCurve(points),
    gaps: points.filter((p) => p.price == null).map((p) => `${p.contract}: no settlement`),
    spreads: curveSpreads(points),
  };
}

export async function loadEuronextContracts(symbol: EnxSymbol): Promise<EnxContract[]> {
  const html = await enx(`https://live.euronext.com/en/ajax/getPricesFutures/commodities-futures/${symbol}/DPAR`, `https://live.euronext.com/en/product/commodities-futures/${symbol}-DPAR`);
  const contracts: EnxContract[] = [];
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/g;
  let row: RegExpExecArray | null;
  while ((row = rowRe.exec(html))) {
    const md = /md=(\d{2}-\d{2}-\d{4})/.exec(row[1]);
    if (!md) continue;
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((m) => textOf(m[1]));
    const label = cells[0] || md[1];
    const settlement = num(cells[10]) ?? num(cells[3]);
    contracts.push({ md: md[1], label, delivery: parseMd(md[1]), settlement });
  }
  if (!contracts.length) throw new DataError(`Euronext listed no ${symbol} contracts`, symbol);
  return contracts;
}

export async function loadEuronextHistory(symbol: EnxSymbol, md: string): Promise<Bar[]> {
  const key = `enx:${symbol}:${md}`;
  const cached = priced(await readStoredBars(key));
  const fresh = cached.length > 0 && !contractNeedsRefresh(cached[cached.length - 1].time, Date.now());
  if (fresh) return cached;
  const url = `https://live.euronext.com/en/ajax/settlements/getHistoricalPricePopup/${symbol}-DPAR?fOrO=F&md=${md}&cOrP=&sp=&startdate=2010-01-01&enddate=${new Date().toISOString().slice(0, 10)}&adjusted=N&nbSession=6000`;
  const html = await enx(url, `https://live.euronext.com/en/product/commodities-futures/${symbol}-DPAR`);
  const bars: Bar[] = [];
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/g;
  let row: RegExpExecArray | null;
  while ((row = rowRe.exec(html))) {
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((m) => textOf(m[1]));
    if (cells.length < 5) continue;
    const time = parseDmy(cells[0]);
    const open = num(cells[1]);
    const high = num(cells[2]);
    const low = num(cells[3]);
    const close = num(cells[4]);
    if (time == null || close == null || open == null || high == null || low == null) continue;
    if (open <= 0 || high <= 0 || low <= 0 || close <= 0) continue;
    bars.push({ time, open, high, low, close, volume: num(cells[5]) ?? 0 });
  }
  bars.sort((a, b) => a.time - b.time);
  if (bars.length) await writeStoredBars(key, bars);
  return bars.length ? bars : cached;
}

/**
 * One missing contract chart per call, then the stitched front series once each
 * listed contract has a pre-serialised body. The picker reads that body in one KV get.
 */
export async function warmEuronext(symbol: EnxSymbol): Promise<{ pending: string | null; bars: Bar[]; rolls: string[]; contracts: EnxContract[] }> {
  const listed = await loadEuronextContracts(symbol);
  const nearest = listed.slice(0, 4);
  const wanted = listed.slice(0, 12);
  const markerKey = `enx:${symbol}:readies:v2`;
  const have = parseReadyMarker(await readStoredRaw(markerKey));
  const save = () => writeStoredRaw(markerKey, [...have].map(([md, last]) => `${md}@${last}`).join(","));
  for (const contract of wanted) {
    if (have.has(contract.md)) continue;
    const bars = await loadEuronextHistory(symbol, contract.md);
    const last = bars[bars.length - 1]?.time ?? 0;
    if (bars.length) await publishContractReady(symbol, contract, bars, wanted);
    have.set(contract.md, last);
    await save();
    return { pending: contract.md, bars: [], rolls: [], contracts: nearest };
  }
  for (const contract of nearest) {
    const last = have.get(contract.md) ?? 0;
    if (!contractNeedsRefresh(last, Date.now())) continue;
    const bars = await loadEuronextHistory(symbol, contract.md);
    if (!bars.length) break;
    const wrote = await publishContractReady(symbol, contract, bars, wanted);
    have.set(contract.md, bars[bars.length - 1].time);
    await save();
    if (wrote) return { pending: contract.md, bars: [], rolls: [], contracts: nearest };
    break;
  }
  const stitched = await loadEuronextContinuous(symbol, 4);
  return { pending: null, bars: stitched.bars, rolls: stitched.rolls, contracts: nearest };
}

function parseReadyMarker(raw: string | null): Map<string, number> {
  const have = new Map<string, number>();
  for (const part of (raw ?? "").split(",")) {
    if (!part) continue;
    const [md, last] = part.split("@");
    if (md) have.set(md, Number(last) || 0);
  }
  return have;
}

const ENX_MARKET: Record<EnxSymbol, string> = { EBM: "matif-wheat", EMA: "matif-corn", ECO: "rapeseed" };

/** Writes the contract chart body when the stored string does not already hold these bars. */
async function publishContractReady(symbol: EnxSymbol, contract: EnxContract, bars: Bar[], listed: EnxContract[]): Promise<boolean> {
  const market = findMarket(ENX_MARKET[symbol]);
  const ticker = market?.ticker ?? `${symbol}-DPAR`;
  const rows = bars.map((bar) => [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume ?? 0]);
  const key = contractReadyKey(seriesId(ENX_MARKET[symbol], ticker), contract.md);
  const existing = await readStoredRaw(key);
  if (existing && readyCovers(existing, rows)) return false;
  const iceContracts = listed.slice(0, 12).map((row, index) => ({
    marketId: index + 1,
    strip: row.md,
    label: row.label,
    nearExpiry: index === 0,
  }));
  const text = chartReadyJson({
    ticker,
    marketId: ENX_MARKET[symbol],
    name: market?.name ?? symbol,
    currency: "EUR",
    units: market?.units ?? "EUR/t",
    pence: false,
    instrumentName: contract.label,
    exchange: "Euronext",
    contractLabel: contract.label,
    continuous: false,
    proxyNote: null,
    infoNote: `Euronext ${symbol} ${contract.label} only. Not the continuous series, and not back-adjusted. ${market?.infoNote ?? "Personal use only."}`,
    exactness: market?.exactness ?? "exact",
    licence: market?.licence ?? "Euronext: free to view for personal analysis, not for redistribution",
    attribution: "Euronext",
    source: `Euronext ${symbol}`,
    delayNote: "Daily open, high, low and settlement. This is one listed contract.",
    warnings: [`One ${symbol} contract (${contract.label}), not the continuous series.`],
    sma200Daily: sma200(rows),
    fetchedAt: new Date().toISOString(),
    iceContracts,
    iceStrip: contract.md,
  }, rows);
  await writeStoredRaw(key, text);
  return true;
}

async function enx(url: string, referer: string): Promise<string> {
  const match = /([A-Z]{3})-DPAR|commodities-futures\/([A-Z]{3})/.exec(url);
  const symbol = match?.[1] || match?.[2] || "ENX";
  const until = backoffUntil.get(symbol) ?? 0;
  if (Date.now() < until) throw new DataError(`Euronext ${symbol} is paused after an error`, symbol);
  const res = await fetch(url, {
    headers: {
      "User-Agent": UA,
      Accept: "text/html,application/json;q=0.9,*/*;q=0.8",
      "X-Requested-With": "XMLHttpRequest",
      Referer: referer,
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const fails = (backoffFails.get(symbol) ?? 0) + 1;
    backoffFails.set(symbol, fails);
    backoffUntil.set(symbol, Date.now() + Math.min(6 * 3_600_000, 30 * 60_000 * 2 ** (fails - 1)));
    throw new DataError(`Euronext HTTP ${res.status}`, url);
  }
  backoffFails.set(symbol, 0);
  return res.text();
}

function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

function num(value: string | undefined): number | null {
  if (!value || value === "-") return null;
  const n = Number(value.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function parseDmy(value: string): number | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!m) return null;
  const t = Date.parse(`${m[3]}-${m[2]}-${m[1]}T12:00:00Z`);
  return Number.isFinite(t) ? t / 1000 : null;
}

/** A zero settlement is an unpublished session, not a price. */
function priced(bars: Bar[]): Bar[] {
  return bars.filter((bar) => bar.open > 0 && bar.high > 0 && bar.low > 0 && bar.close > 0);
}

function parseMd(md: string): number {
  const [dd, mm, yyyy] = md.split("-");
  return Date.parse(`${yyyy}-${mm}-${dd}T00:00:00Z`) / 1000;
}

function ymd(unix: number): string {
  return new Date(unix * 1000).toISOString().slice(0, 10);
}
