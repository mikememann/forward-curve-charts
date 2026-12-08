import "server-only";
import { bucket } from "@/lib/aggregate";
import { onCloudflare, readStoredJson, writeStoredJson } from "@/lib/barStore";
import { discontinuedOn } from "@/lib/discontinued";
import { DataError } from "@/lib/errors";
import {
  CLOSE_ONLY_NOTE,
  historyFromCache,
  IG_TAIL_BARS,
  inferScale,
  recentScale,
  scaleBars,
  seriesIsCloseOnly,
  stitchByDay,
  yearsBack,
  type CachedHistory,
} from "@/lib/history";
import { rollLabel } from "@/lib/igEpic";
import { currentAllowance, igConfigured } from "@/lib/ig";
import { loadRolledIgBars } from "@/lib/igSeries";
import { IG_LOW_ALLOWANCE, IG_MAX_BARS } from "@/lib/sourceChain";
import { loadContracts, loadIceSeries, pickContract } from "@/lib/ice";
import type { MarketView } from "@/lib/marketModel";
import { loadEuronextContinuous, loadEuronextHistory, type EnxSymbol } from "@/lib/euronext";
import { loadExtra } from "@/lib/extraSeries";
import { loadSplice } from "@/lib/spliceSeries";
import { loadElexonDaily, loadEnergyDaily, loadExternal } from "@/lib/sources";
import { yahooDaily } from "@/lib/yahoo";
import type { Bar, SpliceInfo } from "@/lib/types";
import { yahooChart } from "@/lib/yahoo";
import { readOhlcBars } from "@/lib/ohlcDb";
import { OVERLAP_SEC, overlapFrom, seriesId } from "@/lib/ohlcStore";
import { depthNote, readPrebuilt, type PrebuiltSeries } from "@/lib/prebuiltHistory";

const FRESH_SEC = 45 * 60;

/** Daily history must use period1. range=max is monthly for some of these futures. */
const YAHOO_PERIOD1: Record<string, number> = {
  "CPO=F": Date.parse("2010-05-25T00:00:00Z") / 1000,
  "UFV=F": Date.parse("2020-02-01T00:00:00Z") / 1000,
  "UME=F": Date.parse("2017-06-01T00:00:00Z") / 1000,
  DBA: Date.parse("2007-01-01T00:00:00Z") / 1000,
  DBE: Date.parse("2007-01-01T00:00:00Z") / 1000,
};

export interface IceListItem {
  marketId: number;
  strip: string;
  label: string;
  nearExpiry: boolean;
}

export interface BuiltDaily {
  bars: Bar[];
  warnings: string[];
  sourceLabel: string;
  units: string | null;
  quoteTime: number | null;
  shortName: string | null;
  exchangeName: string | null;
  regularMarketPrice: number | null;
  currency: string | null;
  contractLabel: string | null;
  iceContracts: IceListItem[] | null;
  iceStrip: string | null;
  closeOnly: boolean;
  infoNote: string | null;
  splice: SpliceInfo | null;
}

/**
 * Daily bars back to about 10 years, where a free source has them.
 * IG contributes only a short recent tail, rescaled into the free unit when
 * the ratio is a stable power of ten. The joined series is cached in KV.
 */
export async function buildDailyHistory(opts: {
  market: MarketView | null;
  ticker: string;
  source: "auto" | "ig" | "free";
  strip: string | null;
  /** "full" rebuilds about 10 years. Chart requests use the prebuilt file. */
  depth?: "full" | "serve";
}): Promise<BuiltDaily> {
  const market = opts.market;
  if (market?.intradayOnly) {
    throw new DataError(
      `${market.name} has no daily history on Yahoo (only a few days of intraday bars). Open 15m or 1h. Nothing has been backfilled.`,
      market.ticker,
    );
  }
  if (market?.requiresEnv && !process.env[market.requiresEnv]) {
    throw new DataError(
      `${market.name} is off until ${market.requiresEnv} is set. No figure is shown without that key.`,
      market.seriesId ?? market.id,
    );
  }

  const full = opts.depth === "full" || !onCloudflare();
  if (!full && market?.sourceKind === "euronext" && (market.seriesId === "EBM" || market.seriesId === "EMA" || market.seriesId === "ECO") && opts.strip && opts.strip !== "front") {
    const bars = await loadEuronextHistory(market.seriesId, opts.strip);
    if (!bars.length) throw new DataError(`Euronext returned no ${market.seriesId} settlements for ${opts.strip}`, opts.strip);
    const last = bars[bars.length - 1];
    return {
      bars,
      warnings: [`One ${market.seriesId} contract (${opts.strip}), not the continuous series.`],
      sourceLabel: `Euronext ${market.seriesId}`,
      units: market.units,
      quoteTime: last?.time ?? null,
      shortName: market.seriesId,
      exchangeName: "Euronext",
      regularMarketPrice: last?.close ?? null,
      currency: "EUR",
      contractLabel: opts.strip,
      iceContracts: null,
      iceStrip: opts.strip,
      closeOnly: seriesIsCloseOnly(bars),
      infoNote: market.infoNote,
      splice: null,
    };
  }
  if (!full && market) {
    const stored = await readOhlcBars(seriesId(market.id, opts.ticker));
    if (stored.bars.length) return serveStored(opts, stored.bars, stored.meta?.source ?? "Stored", stored.meta?.contract ?? null);
    const pre = await readPrebuilt(market.id, opts.ticker, opts.strip || "front");
    if (pre) return servePrebuilt(opts, pre);
    const ended = discontinuedOn(market.id);
    throw new DataError(
      market.id === "palm-bursa"
        ? "History starts 8 Dec 2026."
        : ended
          ? `${market.name} is discontinued. Last published ${ended}.`
          : `${market.name} daily history is filled by the hourly job and is not stored yet. This request does not download a full history.`,
      opts.ticker,
    );
  }

  // Free bars only. The IG tail is applied after the read, so Auto, Free and IG do not share one baked series.
  const key = `hist:4:${market?.id ?? opts.ticker}:${opts.strip || "front"}:${opts.ticker}:1d`;
  const now = Math.floor(Date.now() / 1000);
  const cached = historyFromCache(await readStoredJson(key));
  let bars: Bar[];
  let warnings: string[];
  let freeLabel: string;
  let sourceLabel: string;
  let exchangeName: string | null = cached?.exchangeName ?? null;
  let currency: string | null = cached?.currency ?? null;
  let shortName: string | null = cached?.shortName ?? null;
  let infoNote: string | null = cached?.infoNote ?? null;
  let splice: SpliceInfo | null = cached?.splice ?? null;
  let continuousNote = cached?.continuousNote ?? null;

  if (cached && now - cached.savedAt < FRESH_SEC) {
    bars = cached.bars;
    warnings = [...cached.warnings];
    freeLabel = cached.freeLabel;
    sourceLabel = cached.sourceLabel;
  } else {
    const free = await loadFree(opts, full || !cached, full);
    warnings = [...free.warnings];
    if (continuousNote) warnings.push(continuousNote);
    bars = cached ? stitchByDay(cached.bars, free.bars) : free.bars;
    if (!cached) {
      const extended = await maybeContinuous(opts, bars, warnings, full);
      bars = extended.bars;
      continuousNote = extended.note;
    }
    freeLabel = free.label;
    sourceLabel = freeLabel;
    exchangeName = free.exchangeName ?? exchangeName;
    currency = free.currency ?? currency;
    shortName = free.shortName ?? shortName;
    infoNote = free.infoNote ?? infoNote;
    splice = free.splice ?? splice;
    const note = depthNote(bars, now);
    if (note && !warnings.includes(note)) warnings.push(note);
    const blob: CachedHistory = {
      bars,
      freeLabel,
      sourceLabel,
      warnings,
      units: market?.units ?? null,
      continuousNote,
      exchangeName,
      currency,
      shortName,
      savedAt: now,
      infoNote,
      splice,
    };
    if (bars.length && opts.depth !== "full") await writeStoredJson(key, blob);
  }

  if (opts.source !== "free") {
    const joined = await maybeIg(opts, bars, warnings, freeLabel);
    bars = joined.bars;
    if (joined.usedIg) sourceLabel = `${freeLabel} + IG`;
  }
  const closeOnly = seriesIsCloseOnly(bars);
  if (closeOnly && !warnings.includes(CLOSE_ONLY_NOTE)) warnings.push(CLOSE_ONLY_NOTE);

  const ice = await iceMeta(market, opts.strip);
  const last = bars[bars.length - 1];
  return {
    bars,
    warnings,
    sourceLabel,
    units: market?.units ?? null,
    quoteTime: last?.time ?? null,
    shortName: ice?.shortName ?? shortName ?? opts.ticker,
    exchangeName: market?.sourceKind === "ice" ? "ICE Futures Europe" : exchangeName,
    regularMarketPrice: last?.close ?? null,
    currency,
    contractLabel: ice?.contractLabel ?? null,
    iceContracts: ice?.contracts ?? null,
    iceStrip: ice?.strip ?? null,
    closeOnly,
    infoNote,
    splice,
  };
}

/** `fromUnix` limits Yahoo to the overlap. Other sources have no date window; pass null to read their current file. */
export async function loadSourceBars(
  opts: { market: MarketView | null; ticker: string; strip: string | null },
  fromUnix: number | null,
): Promise<{ bars: Bar[]; label: string }> {
  const market = opts.market;
  if (market?.sourceKind === "ice" && market.ice) {
    const loaded = await loadIceSeries(market.ice, "1d", opts.strip);
    const bars = fromUnix == null ? loaded.bars : loaded.bars.filter((bar) => bar.time >= fromUnix - 86_400);
    return { bars, label: "ICE" };
  }
  const yahoo = !market || market.sourceKind === "yahoo";
  if (yahoo) {
    const now = Math.floor(Date.now() / 1000);
    const start = fromUnix ?? YAHOO_PERIOD1[opts.ticker.toUpperCase()] ?? now - Math.floor(10 * 365.25 * 86400);
    const chart = await yahooDaily(opts.ticker, start);
    return { bars: bucket(chart.bars, "1d"), label: "Yahoo Finance" };
  }
  if (fromUnix != null) return { bars: [], label: market.attribution ?? market.sourceKind };
  const free = await loadFree(opts, true, true);
  return { bars: free.bars, label: free.label };
}

async function loadFree(
  opts: { market: MarketView | null; ticker: string; strip: string | null },
  wide: boolean,
  tenYear: boolean,
): Promise<{ bars: Bar[]; label: string; warnings: string[]; exchangeName: string | null; currency: string | null; shortName: string | null; infoNote: string | null; splice: SpliceInfo | null }> {
  const market = opts.market;
  if (market?.sourceKind === "splice" && market.seriesId) {
    const loaded = await loadSplice(market.seriesId);
    return {
      bars: loaded.bars,
      label: loaded.sourceLabel,
      warnings: loaded.warnings,
      exchangeName: null,
      currency: "USD",
      shortName: loaded.shortName,
      infoNote: loaded.infoNote,
      splice: loaded.splice,
    };
  }
  if (market?.sourceKind === "euronext" && (market.seriesId === "EBM" || market.seriesId === "EMA" || market.seriesId === "ECO")) {
    const symbol = market.seriesId as EnxSymbol;
    if (opts.strip && opts.strip !== "front") {
      const bars = await loadEuronextHistory(symbol, opts.strip);
      return {
        bars,
        label: `Euronext ${symbol} ${opts.strip}`,
        warnings: [],
        exchangeName: "Euronext",
        currency: "EUR",
        shortName: symbol,
        infoNote: "One listed contract. Not the continuous series, and not back-adjusted.",
        splice: null,
      };
    }
    const loaded = await loadEuronextContinuous(symbol);
    const rolls = loaded.rolls.slice(-6);
    return {
      bars: loaded.bars,
      label: `Euronext ${market.seriesId} front month`,
      warnings: rolls.length ? [`Front-month rolls: ${rolls.join("; ")}`] : [],
      exchangeName: "Euronext",
      currency: "EUR",
      shortName: market.seriesId,
      infoNote: "EUR per tonne. Live contracts only, chained into a front-month series. Expired months return nothing, so this is about two to three years. Free to view for personal analysis, not for redistribution.",
      splice: null,
    };
  }
  if (market?.sourceKind === "special" && market.seriesId) {
    const loaded = await loadExtra(market.seriesId);
    return {
      bars: loaded.bars,
      label: loaded.label,
      warnings: loaded.warnings,
      exchangeName: null,
      currency: null,
      shortName: loaded.shortName,
      infoNote: loaded.infoNote,
      splice: loaded.splice,
    };
  }
  if (market?.sourceKind === "ice" && market.ice) {
    const loaded = await loadIceSeries(market.ice, "1d", opts.strip);
    return { bars: loaded.bars, label: "ICE", warnings: [...loaded.warnings], exchangeName: "ICE Futures Europe", currency: null, shortName: null, infoNote: null, splice: null };
  }
  if (market?.sourceKind === "energycharts") {
    return {
      bars: await loadEnergyDaily(),
      label: "Energy-Charts",
      warnings: ["Daily bars are the high and low of the day-ahead auction intervals, not a baseload settlement."],
      exchangeName: null,
      currency: "EUR",
      shortName: "DE-LU",
      infoNote: null,
      splice: null,
    };
  }
  if (market?.sourceKind === "elexon") {
    return {
      bars: await loadElexonDaily(),
      label: "Elexon",
      warnings: ["Daily bars are the high and low of the half-hourly APX index, not a baseload settlement."],
      exchangeName: null,
      currency: "GBP",
      shortName: "APXMIDP",
      infoNote: null,
      splice: null,
    };
  }
  if (market && market.sourceKind !== "yahoo") {
    const loaded = await loadExternal(
      {
        source: market.sourceKind,
        seriesId: market.seriesId ?? undefined,
        ticker: market.ticker,
        name: market.name,
        nativeFrequency: market.nativeFrequency ?? undefined,
        requiresEnv: market.requiresEnv ?? undefined,
      },
      "1d",
    );
    return { bars: loaded.bars, label: loaded.sourceLabel, warnings: [...loaded.warnings], exchangeName: null, currency: loaded.currency, shortName: loaded.instrumentName, infoNote: null, splice: null };
  }
  const span = YAHOO_PERIOD1[opts.ticker.toUpperCase()];
  const nowSec = Math.floor(Date.now() / 1000);
  const tenAgo = nowSec - Math.floor(10 * 365.25 * 86400);
  const fiveYears = nowSec - 5 * 365 * 86400;
  const chart = tenYear
    ? await yahooDaily(opts.ticker, wide ? (span ?? tenAgo) : nowSec - 200 * 86400)
    : span
      ? await yahooDaily(opts.ticker, Math.max(span, fiveYears))
      : await yahooChart(opts.ticker, "1d", "5y");
  return {
    bars: bucket(chart.bars, "1d"),
    label: "Yahoo Finance",
    warnings: [],
    exchangeName: chart.meta.exchangeName,
    currency: chart.meta.currency,
    shortName: chart.meta.shortName,
    infoNote: null,
    splice: null,
  };
}

async function maybeContinuous(
  opts: { market: MarketView | null; ticker: string },
  bars: Bar[],
  warnings: string[],
  tenYear: boolean,
): Promise<{ bars: Bar[]; note: string | null }> {
  const continuous = opts.market?.continuous;
  if (!continuous || continuous.toUpperCase() === opts.ticker.toUpperCase()) return { bars, note: null };
  if (yearsBack(bars, Math.floor(Date.now() / 1000)) >= (tenYear ? 9 : 2) || (!tenYear && bars.length >= 500)) return { bars, note: null };
  try {
    const olderStart = Math.floor(Date.now() / 1000) - Math.floor((tenYear ? 10 : 5) * 365.25 * 86400);
    const chart = await yahooDaily(continuous, olderStart);
    const older = bucket(chart.bars, "1d");
    if (recentScale(bars, older) !== 1) {
      warnings.push(`${continuous} was not joined: its prices do not match ${opts.ticker} on the overlap.`);
      return { bars, note: null };
    }
    const firstContract = bars[0]?.time;
    const note = firstContract
      ? `Bars before ${new Date(firstContract * 1000).toISOString().slice(0, 10)} are ${continuous}, Yahoo's back-adjusted continuous contract. ${opts.ticker} does not list that far. The overlap stays on ${opts.ticker}.`
      : null;
    if (note) warnings.push(note);
    return { bars: stitchByDay(older, bars), note };
  } catch {
    warnings.push(`Could not load ${continuous} for the older history.`);
    return { bars, note: null };
  }
}

async function maybeIg(
  opts: { market: MarketView | null; source: "auto" | "ig" | "free" },
  bars: Bar[],
  warnings: string[],
  freeLabel: string,
): Promise<{ bars: Bar[]; usedIg: boolean }> {
  const market = opts.market;
  if (!market?.igEpic || opts.source === "free" || !bars.length) return { bars, usedIg: false };
  if (!igConfigured()) {
    warnings.push("IG is not configured on the server, so the free series is shown.");
    return { bars, usedIg: false };
  }
  const remaining = currentAllowance()?.remainingAllowance ?? null;
  const low = remaining != null && remaining < IG_LOW_ALLOWANCE;
  try {
    const short = low || onCloudflare();
    const rolled = await loadRolledIgBars(market.igEpic, "1d", short ? IG_TAIL_BARS : IG_MAX_BARS["1d"], { allowDeep: !short });
    const loaded = { bars: rolled.bars, deep: rolled.deep };
    if (rolled.rollUnix && rolled.previousEpic) warnings.push(rollLabel(rolled.previousEpic, rolled.epic, rolled.rollUnix));
    if (!loaded.bars.length) {
      warnings.push("IG returned no prices. The history is the free series.");
      return { bars, usedIg: false };
    }
    const scale = recentScale(loaded.bars, bars) ?? inferScale(loaded.bars, bars);
    if (scale == null) {
      warnings.push(`IG points are not a stable multiple of ${market.units}, so they are not joined. This history stays on ${freeLabel}.`);
      return { bars, usedIg: false };
    }
    const first = loaded.bars[0]?.time;
    const from = first ? new Date(first * 1000).toISOString().slice(0, 10) : "the first IG bar";
    const scaled = scale === 1 ? "" : `, divided by ${scale} to match ${market.units}`;
    if (onCloudflare()) {
      warnings.push(`IG OHLC covers the last ${loaded.bars.length} sessions${scaled}. Earlier bars are ${freeLabel} closes.`);
    } else if (loaded.deep) {
      warnings.push(`IG OHLC covers ${loaded.bars.length} sessions from ${from}${scaled}. Earlier bars are ${freeLabel} closes.`);
    } else {
      warnings.push(`IG allowance is low${remaining == null ? "" : ` (${remaining} left)`}, so only the last ${loaded.bars.length} IG sessions are joined${scaled}. Earlier bars stay on ${freeLabel}.`);
    }
    return { bars: stitchByDay(bars, scaleBars(loaded.bars, scale)), usedIg: true };
  } catch (e) {
    warnings.push(`IG tail did not load (${e instanceof Error ? e.message : "request failed"}). Showing ${freeLabel}.`);
    return { bars, usedIg: false };
  }
}

/** Join the KV archive only. Does not call IG. */
export async function mergeStoredIgArchive(market: MarketView | null, bars: Bar[], warnings: string[], freeLabel: string): Promise<Bar[]> {
  if (!market?.igEpic || !bars.length) return bars;
  const rolled = await loadRolledIgBars(market.igEpic, "1d", IG_TAIL_BARS, { allowDeep: false, archiveOnly: true });
  if (!rolled.bars.length) return bars;
  const scale = recentScale(rolled.bars, bars) ?? inferScale(rolled.bars, bars);
  if (scale == null) {
    warnings.push(`The IG archive was not joined onto ${freeLabel}: it is not a stable multiple of ${market.units}.`);
    return bars;
  }
  const from = rolled.bars[0] ? new Date(rolled.bars[0].time * 1000).toISOString().slice(0, 10) : "the first bar";
  const scaled = scale === 1 ? "" : `, divided by ${scale} to match ${market.units}`;
  warnings.push(`IG archive covers ${rolled.bars.length} sessions from ${from}${scaled}.`);
  return stitchByDay(bars, scaleBars(rolled.bars, scale));
}

async function serveStored(
  opts: { market: MarketView | null; ticker: string; source: "auto" | "ig" | "free"; strip: string | null },
  barsIn: Bar[],
  sourceLabelIn: string,
  contract: string | null,
): Promise<BuiltDaily> {
  const market = opts.market;
  let bars = barsIn;
  const now = Math.floor(Date.now() / 1000);
  const lastTime = bars[bars.length - 1]?.time ?? 0;
  if ((!market || market.sourceKind === "yahoo") && now - lastTime > OVERLAP_SEC) {
    try {
      const chart = await yahooDaily(opts.ticker, overlapFrom(lastTime));
      bars = stitchByDay(bars, bucket(chart.bars, "1d"));
    } catch {
      /* The stored file still answers. */
    }
  }
  const warnings: string[] = [];
  const note = depthNote(bars, now);
  if (note) warnings.push(note);
  let sourceLabel = sourceLabelIn;
  if (opts.source !== "free") {
    const joined = await maybeIg(opts, bars, warnings, sourceLabelIn);
    bars = joined.bars;
    if (joined.usedIg) sourceLabel = `${sourceLabelIn} + IG`;
  }
  const closeOnly = seriesIsCloseOnly(bars);
  if (closeOnly && !warnings.includes(CLOSE_ONLY_NOTE)) warnings.push(CLOSE_ONLY_NOTE);
  const last = bars[bars.length - 1];
  return {
    bars,
    warnings,
    sourceLabel,
    units: market?.units ?? null,
    quoteTime: last?.time ?? null,
    shortName: contract ?? opts.ticker,
    exchangeName: market?.sourceKind === "ice" ? "ICE Futures Europe" : null,
    regularMarketPrice: last?.close ?? null,
    currency: null,
    contractLabel: contract,
    iceContracts: null,
    iceStrip: null,
    closeOnly,
    infoNote: market?.infoNote ?? null,
    splice: null,
  };
}

async function servePrebuilt(
  opts: { market: MarketView | null; ticker: string; source: "auto" | "ig" | "free"; strip: string | null },
  pre: PrebuiltSeries,
): Promise<BuiltDaily> {
  const market = opts.market;
  let bars = pre.bars;
  const now = Math.floor(Date.now() / 1000);
  const lastTime = bars[bars.length - 1]?.time ?? 0;
  if ((!market || market.sourceKind === "yahoo" || market.sourceKind == null) && now - lastTime > 3 * 86_400) {
    try {
      const chart = await yahooChart(opts.ticker, "1d", "1mo");
      bars = stitchByDay(bars, bucket(chart.bars, "1d"));
    } catch {
      /* The stored file still answers. */
    }
  }
  const warnings = [...pre.warnings];
  const note = depthNote(bars, now);
  if (note && !warnings.some((line) => line.startsWith("This daily history starts"))) warnings.push(note);
  let sourceLabel = pre.sourceLabel;
  const archiveJoined = pre.warnings.some((line) => line.startsWith("IG archive covers"));
  if (opts.source !== "free" && !archiveJoined) {
    const joined = await maybeIg(opts, bars, warnings, pre.freeLabel);
    bars = joined.bars;
    if (joined.usedIg) sourceLabel = `${pre.freeLabel} + IG`;
  }
  const closeOnly = seriesIsCloseOnly(bars);
  if (closeOnly && !warnings.includes(CLOSE_ONLY_NOTE)) warnings.push(CLOSE_ONLY_NOTE);
  const ice = market?.sourceKind === "ice" ? await iceMeta(market, opts.strip) : null;
  const last = bars[bars.length - 1];
  return {
    bars,
    warnings,
    sourceLabel,
    units: market?.units ?? pre.units,
    quoteTime: last?.time ?? null,
    shortName: ice?.shortName ?? pre.shortName ?? opts.ticker,
    exchangeName: market?.sourceKind === "ice" ? "ICE Futures Europe" : pre.exchangeName,
    regularMarketPrice: last?.close ?? null,
    currency: pre.currency,
    contractLabel: ice?.contractLabel ?? pre.contractLabel,
    iceContracts: ice?.contracts ?? null,
    iceStrip: ice?.strip ?? null,
    closeOnly,
    infoNote: pre.infoNote,
    splice: pre.splice,
  };
}

async function iceMeta(market: MarketView | null, strip: string | null): Promise<{ contracts: IceListItem[]; contractLabel: string | null; strip: string; shortName: string | null } | null> {
  if (!market?.ice) return null;
  try {
    const { list } = await loadContracts(market.ice);
    const contract = pickContract(list, strip);
    const usingFront = !strip || strip.trim().toLowerCase() === "front";
    return {
      contracts: list.map((c) => ({ marketId: c.marketId, strip: c.strip, label: c.label, nearExpiry: c.nearExpiry })),
      contractLabel: contract?.label ?? null,
      strip: usingFront ? "front" : contract?.strip ?? strip ?? "front",
      shortName: contract ? `${contract.label} · ${contract.marketId}` : null,
    };
  } catch {
    return null;
  }
}
