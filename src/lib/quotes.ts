import "server-only";
import { DataError } from "@/lib/errors";
import { quote as iceFrontQuote } from "@/lib/ice";
import { loadEuronextContinuous } from "@/lib/euronext";
import { loadExtra } from "@/lib/extraSeries";
import { readOhlcMeta, readOhlcYear } from "@/lib/ohlcDb";
import { seriesId } from "@/lib/ohlcStore";
import { loadSplice } from "@/lib/spliceSeries";
import { loadExternal } from "@/lib/sources";
import { bucketBars } from "@/lib/bucket";
import { delayNoteFor, presentMarkets, type MarketView } from "@/lib/marketModel";
import { resolveContract } from "@/lib/contracts";
import { formatLondon, fxSessionReference, isStaleQuote } from "@/lib/time";
import type { Quote } from "@/lib/types";
import { readStoredRaw, writeStoredRaw } from "@/lib/barStore";
import { discontinuedOn } from "@/lib/discontinued";
import { sessionMove } from "@/lib/quoteChange";
import { keepLastGood } from "@/lib/quoteKeep";
import { quoteFillIndex, staleQuoteIndex, withAttempt } from "@/lib/quoteRotation";
import { ttfQuoteFields } from "@/lib/ttfBoard";
import { loadTtfBoard } from "@/lib/ttfIg";
import { yahooChart, YahooError } from "@/lib/yahoo";

export const QUOTE_SNAPSHOT = "quotes:v1";

export async function loadQuotes(extraTickers: string[] = [], page?: { offset: number; limit: number }): Promise<{ quotes: Quote[]; total: number; more: boolean }> {
  const views = presentMarkets();
  const offset = Math.max(0, page?.offset ?? 0);
  const limit = Math.min(4, Math.max(1, page?.limit ?? 4));
  const slice = views.slice(offset, offset + limit);
  const main = await mapPool(slice, 4, (view) => quoteForView(view));
  const extras = offset === 0
    ? extraTickers.filter((t) => !views.some((v) => v.ticker.toUpperCase() === t.toUpperCase() || v.continuous?.toUpperCase() === t.toUpperCase() || v.contractTicker?.toUpperCase() === t.toUpperCase()))
    : [];
  const custom = await mapPool(extras.slice(0, 4), 4, (ticker) => quoteForCustom(ticker));
  return { quotes: [...main, ...custom], total: views.length, more: offset + limit < views.length };
}

async function quoteForView(view: MarketView): Promise<Quote> {
  try {
    const ticker = view.quoteTicker || view.ticker;
    const quoting = view.quoteTicker ? { ...view, ticker, units: view.quoteUnits || view.units } : view;
    const quote = await buildQuote(ticker, quoting);
    if (view.quoteTicker) {
      quote.ticker = view.quoteTicker;
      quote.units = view.quoteUnits || quote.units;
    }
    return quote;
  } catch (e) {
    return blank(view, e instanceof Error ? e.message : "Couldn't load");
  }
}

async function quoteForCustom(ticker: string): Promise<Quote> {
  const stub: MarketView = {
    id: `custom:${ticker}`,
    name: ticker,
    group: "Custom",
    units: "",
    assetClass: "equity",
    ticker,
    quoteTicker: null,
    quoteUnits: null,
    contractTicker: null,
    contractLabel: null,
    contract: null,
    continuous: null,
    preferContinuous: false,
    proxyNote: null,
    pence: false,
    fxClose22: false,
    hideStale: false,
    decimals: 2,
    curveId: null,
    alsoIn: null,
    sourceKind: "yahoo",
    seriesId: null,
    licence: null,
    attribution: null,
    exactness: null,
    ric: null,
    infoNote: null,
    dailyOnly: false,
    intradayOnly: false,
    nativeFrequency: null,
    requiresEnv: null,
    delayNote: null,
    igEpic: null,
    igEpicAlt: null,
    sourceChain: null,
    ice: null,
    iceFallback: null,
  };
  try {
    const q = await buildQuote(ticker, stub);
    q.name = q.currency ? ticker : ticker;
    return q;
  } catch (e) {
    return blank(stub, e instanceof Error ? e.message : "Couldn't load");
  }
}

function lastQuote(view: MarketView, source: string, bars: { time: number; close: number }[], basis: string): Quote {
  const lastBar = bars.at(-1);
  const prev = bars.at(-2);
  const base = shell(view, source);
  base.last = lastBar?.close ?? null;
  base.asOfUnix = lastBar?.time ?? null;
  base.lastUpdatedLabel = lastBar ? formatLondon(lastBar.time, "date") : null;
  const move = sessionMove(lastBar, prev, basis);
  base.change = move.change;
  base.changePct = move.changePct;
  base.changeBasis = move.changeBasis;
  return markDiscontinued(base);
}

async function buildQuote(ticker: string, view: MarketView): Promise<Quote> {
  if (view.requiresEnv && !process.env[view.requiresEnv]) {
    return blank(view, `Off until ${view.requiresEnv} is set. No figure is shown without it.`);
  }
  if (view.id === "ttf") {
    const igQuote = await ttfIgQuote(view);
    if (igQuote) return igQuote;
  }
  if (view.sourceKind === "ice" && view.ice) {
    try {
      return await iceQuote(view);
    } catch (e) {
      const standIn = await yahooIceStandIn(view);
      if (standIn) return standIn;
      const message = e instanceof Error ? e.message : "ICE request failed";
      return blank(view, `ICE did not load (${message}). Another market is not substituted.`);
    }
  }
  if ((view.sourceKind === "euronext" || view.id === "whprem" || view.id === "palm-bursa") && view.ticker) {
    const meta = await readOhlcMeta(seriesId(view.id, view.ticker));
    const year = meta?.years.at(-1);
    if (year) {
      const bars = await readOhlcYear(seriesId(view.id, view.ticker), year);
      if (bars.length) {
        const label = view.id === "palm-bursa" ? "IG snapshot" : view.sourceKind === "euronext" ? "Euronext" : "White premium";
        return lastQuote(view, label, bars, "previous session");
      }
    }
    if (view.id === "palm-bursa") return blank(view, "History starts 8 Dec 2026.");
  }
  if (view.sourceKind === "euronext" && (view.seriesId === "EBM" || view.seriesId === "EMA" || view.seriesId === "ECO")) {
    try {
      const loaded = await loadEuronextContinuous(view.seriesId);
      return lastQuote(view, `Euronext ${view.seriesId}`, loaded.bars, "previous session");
    } catch (e) {
      return blank(view, e instanceof Error ? e.message : "Couldn't load");
    }
  }
  if (view.id === "urea") {
    try {
      const loaded = await loadExternal(
        { source: "worldbank", seriesId: "Urea", name: view.name, ticker: view.ticker, nativeFrequency: "1mo" },
        "1d",
      );
      const quote = lastQuote(view, "World Bank", loaded.bars, "previous month");
      quote.contractLabel = "World Bank month";
      quote.delayNote = "Monthly. UME=F last printed 30 Jul 2026.";
      quote.changeBasis = quote.changeBasis ? `monthly · ${quote.changeBasis}` : "monthly";
      return quote;
    } catch (e) {
      return blank(view, e instanceof Error ? e.message : "World Bank urea did not load");
    }
  }
  if (view.sourceKind === "special" && view.seriesId) {
    try {
      const loaded = await loadExtra(view.seriesId);
      return lastQuote(view, loaded.label, loaded.bars, "previous observation");
    } catch (e) {
      return blank(view, e instanceof Error ? e.message : "Couldn't load");
    }
  }
  if (view.sourceKind === "splice" && view.seriesId) {
    try {
      const loaded = await loadSplice(view.seriesId);
      const bars = loaded.bars;
      const lastBar = bars.at(-1);
      const prev = bars.at(-2);
      const base = shell(view, loaded.sourceLabel);
      base.last = lastBar?.close ?? null;
      base.asOfUnix = lastBar?.time ?? null;
      base.lastUpdatedLabel = lastBar ? formatLondon(lastBar.time, "date") : null;
      const move = sessionMove(lastBar, prev, "previous observation");
      base.change = move.change;
      base.changePct = move.changePct;
      base.changeBasis = move.changeBasis;
      return markDiscontinued(base);
    } catch (e) {
      return blank(view, e instanceof DataError ? e.message : e instanceof Error ? e.message : "Couldn't load");
    }
  }
  if (view.sourceKind === "fred" && view.nativeFrequency === "1mo" && view.ticker) {
    const id = seriesId(view.id, view.ticker);
    const meta = await readOhlcMeta(id);
    const year = meta?.years.at(-1);
    if (!year) return discontinuedBlank(view) ?? blank(view, `${view.name} is filled by the hourly job and is not stored yet.`);
    const bars = await readOhlcYear(id, year);
    if (!bars.length) return discontinuedBlank(view) ?? blank(view, `${view.name} is filled by the hourly job and is not stored yet.`);
    return lastQuote(view, "FRED", bars, "previous month");
  }
  if (view.sourceKind !== "yahoo") {
    try {
      const loaded = await loadExternal(
        {
          source: view.sourceKind,
          seriesId: view.seriesId ?? undefined,
          ticker: view.ticker,
          name: view.name,
          nativeFrequency: view.nativeFrequency ?? undefined,
          requiresEnv: view.requiresEnv ?? undefined,
        },
        "1d",
      );
      const bars = loaded.bars;
      const lastBar = bars.at(-1);
      const prev = bars.at(-2);
      const base = shell(view, loaded.sourceLabel);
      base.last = lastBar?.close ?? null;
      base.asOfUnix = lastBar?.time ?? null;
      base.lastUpdatedLabel = lastBar ? formatLondon(lastBar.time, "date") : null;
      const basis = view.nativeFrequency === "1mo" ? "previous month" : view.nativeFrequency === "1w" ? "previous week" : "previous observation";
      const move = sessionMove(lastBar, prev, basis);
      base.change = move.change;
      base.changePct = move.changePct;
      base.changeBasis = move.changeBasis;
      return markDiscontinued(base);
    } catch (e) {
      return blank(view, e instanceof DataError ? e.message : e instanceof Error ? e.message : "Couldn't load");
    }
  }
  const interval = view.fxClose22 ? "1h" : "1d";
  const chart = await yahooChart(ticker, interval, "10d");
  const bars = bucketBars(chart.bars, view.fxClose22 ? "1h" : "1d");
  if (!bars.length && chart.meta.regularMarketPrice == null) {
    throw new YahooError(`No quote for ${ticker}`, ticker);
  }
  const lastBar = bars[bars.length - 1] ?? null;
  const metaTime = chart.meta.regularMarketTime;
  const metaFresh = metaTime != null && lastBar != null && lastBar.time - metaTime < 5 * 86_400;
  const asOfUnix = (metaFresh ? metaTime : lastBar?.time) ?? metaTime ?? null;
  const stale = isStaleQuote(lastBar?.time ?? asOfUnix);
  const currency = view.pence ? "GBp" : chart.meta.currency;
  const base = shell(view, "Yahoo Finance");
  base.ticker = ticker;
  base.name = chart.meta.shortName && view.group === "Custom" ? chart.meta.shortName : view.name;
  base.units = view.units || (view.pence ? "p" : currency || "");
  base.currency = currency;
  base.asOfUnix = asOfUnix;
  base.lastUpdatedLabel = lastBar ? formatLondon(lastBar.time, "date") : null;
  base.stale = stale;
  base.delayNote = view.delayNote ?? delayNoteFor(view.assetClass, view.fxClose22);
  const last = lastBar?.close ?? chart.meta.regularMarketPrice ?? null;
  if (view.fxClose22) {
    const ref = fxSessionReference(bars.map((b) => ({ time: b.time, close: b.close })));
    base.last = last;
    if (ref && last != null && ref.close !== 0) {
      base.change = last - ref.close;
      base.changePct = (base.change / ref.close) * 100;
      base.changeBasis = "22:00 UK";
      base.referenceTimeUnix = ref.time;
    } else {
      base.change = null;
      base.changePct = null;
      base.changeBasis = "22:00 UK unavailable";
    }
    return base;
  }
  let prev: number | null = bars.length >= 2 ? bars[bars.length - 2].close : null;
  if (prev == null && chart.meta.previousClose != null) prev = chart.meta.previousClose;
  base.last = last;
  const previousBar = bars.length >= 2 ? bars[bars.length - 2] : null;
  const move = sessionMove(
    lastBar && last != null ? { time: lastBar.time, close: last } : undefined,
    previousBar ? { time: previousBar.time, close: previousBar.close } : undefined,
    "previous close",
  );
  if (move.changeBasis) {
    base.change = move.change;
    base.changePct = move.changePct;
    base.changeBasis = move.changeBasis;
  } else if (last != null && prev != null && prev !== 0) {
    base.change = last - prev;
    base.changePct = (base.change / prev) * 100;
    base.changeBasis = "previous close";
  }
  if (base.last != null && base.change == null && !base.changeBasis) base.changeBasis = "—";
  if (view.pence) base.units = "p";
  if (!base.lastUpdatedLabel && asOfUnix) base.lastUpdatedLabel = formatLondon(asOfUnix, "date");
  if (view.id === "ttf") {
    base.proxy = true;
    base.contractLabel = "CME continuous";
    base.proxyNote = `Yahoo TTF=F fallback. ICE Endex via IG was unavailable${base.lastUpdatedLabel ? `. Yahoo as of ${base.lastUpdatedLabel}` : ""}. This is not the ICE front-month screen price.`;
    base.changeBasis = base.changeBasis ? `${base.changeBasis} · Yahoo fallback` : "Yahoo fallback";
  }
  return markDiscontinued(base);
}

async function yahooIceStandIn(view: MarketView): Promise<Quote | null> {
  const fallback = view.iceFallback;
  if (!fallback || fallback.kind !== "yahoo") return null;
  const ticker = fallback.ticker ?? resolveContract(fallback.contract).ticker;
  try {
    const chart = await yahooChart(ticker, "1d", "10d");
    const bars = bucketBars(chart.bars, "1d");
    const quote = lastQuote(view, "Yahoo Finance", bars, "previous close");
    quote.ticker = ticker;
    quote.proxy = true;
    quote.proxyNote = fallback.note;
    quote.changeBasis = quote.changeBasis ? `${quote.changeBasis} · Yahoo fallback` : "Yahoo fallback";
    return quote;
  } catch {
    return null;
  }
}

async function ttfIgQuote(view: MarketView): Promise<Quote | null> {
  try {
    const board = await loadTtfBoard();
    const fields = ttfQuoteFields(board, Math.floor(Date.now() / 1000));
    if (!fields) return null;
    const base = shell(view, "IG");
    base.ticker = fields.epic;
    base.contractLabel = fields.label;
    base.proxy = false;
    base.proxyNote = null;
    base.last = fields.price;
    base.change = fields.change;
    base.changePct = fields.changePct;
    base.changeBasis = "bid/offer mid";
    base.currency = "EUR";
    base.asOfUnix = fields.asOfUnix;
    base.lastUpdatedLabel = formatLondon(fields.asOfUnix, "date");
    base.stale = false;
    base.delayNote = "IG bid/offer. Divided by 100 to EUR/MWh.";
    return markDiscontinued(base);
  } catch {
    return null;
  }
}

function markDiscontinued(base: Quote): Quote {
  const ended = discontinuedOn(base.id);
  if (!ended) return base;
  base.stale = true;
  base.error = `Discontinued. Last published ${base.lastUpdatedLabel ?? ended}.`;
  base.changeBasis = `discontinued · last ${base.lastUpdatedLabel ?? ended}`;
  return base;
}

function discontinuedBlank(view: MarketView): Quote | null {
  const ended = discontinuedOn(view.id);
  if (!ended) return null;
  const base = blank(view, `${view.name} is discontinued. Last published ${ended}.`);
  base.stale = true;
  base.error = `Discontinued. Last published ${ended}.`;
  base.changeBasis = `discontinued · last ${ended}`;
  return base;
}

function shell(view: MarketView, sourceName: string): Quote {
  return {
    id: view.id,
    ticker: view.ticker,
    name: view.name,
    group: view.group,
    units: view.units,
    contractLabel: view.preferContinuous ? null : view.contractLabel,
    proxy: view.exactness === "proxy" || Boolean(view.proxyNote),
    proxyNote: view.proxyNote,
    exactness: view.exactness,
    sourceName,
    licence: view.licence,
    pence: view.pence,
    decimals: view.decimals,
    last: null,
    change: null,
    changePct: null,
    changeBasis: null,
    referenceTimeUnix: null,
    currency: null,
    asOfUnix: null,
    lastUpdatedLabel: null,
    stale: false,
    delayNote: view.delayNote ?? delayNoteFor(view.assetClass, view.fxClose22),
    hasCurve: Boolean(view.curveId),
    error: null,
  };
}

async function iceQuote(view: MarketView): Promise<Quote> {
  const contract = await iceFrontQuote(view.ice!);
  if (!contract || contract.lastPrice == null) return blank(view, "ICE returned no last price");
  const base = shell(view, "ICE");
  base.ticker = String(contract.marketId);
  base.contractLabel = contract.label;
  base.last = contract.lastPrice;
  base.asOfUnix = contract.lastTimeUnix;
  base.lastUpdatedLabel = contract.lastTimeUnix ? formatLondon(contract.lastTimeUnix) : null;
  base.delayNote = view.delayNote ?? "Delayed. Close-only.";
  base.currency = view.units.startsWith("GBP") ? "GBP" : view.units.startsWith("USD") ? "USD" : null;
  if (contract.changePct != null && contract.lastPrice !== 0) {
    const prev = contract.lastPrice / (1 + contract.changePct / 100);
    base.change = contract.lastPrice - prev;
    base.changePct = contract.changePct;
    base.changeBasis = "previous close";
  }
  return markDiscontinued(base);
}

/**
 * One symbol per call. The index is the `next` field on the snapshot, not the
 * wall-clock minute: crons only run at a few minutes past the hour, so a
 * minute-based slot left Brent and other markets unvisited for days.
 */
/** Replace named rows in the snapshot and leave the rotation cursor where it is. */
export async function refreshQuoteIds(ids: string[]): Promise<{ ids: string[]; stored: number }> {
  const wanted = new Set(ids);
  const views = presentMarkets().filter((view) => wanted.has(view.id));
  const previous = await readStoredRaw(QUOTE_SNAPSHOT);
  let quotes: Quote[] = [];
  let cursor: unknown = 0;
  if (previous && previous.startsWith("{")) {
    try {
      const parsed = JSON.parse(previous) as { quotes?: Quote[]; next?: unknown };
      if (Array.isArray(parsed.quotes)) quotes = parsed.quotes;
      cursor = parsed.next;
    } catch {
      quotes = [];
    }
  }
  for (const view of views) {
    const fresh = await quoteForView(view);
    const prior = quotes.find((row) => row.id === fresh.id);
    quotes = quotes.filter((row) => row.id !== fresh.id);
    quotes.push(keepLastGood(fresh, prior));
  }
  const body = {
    source: "Yahoo Finance",
    fetchedAt: new Date().toISOString(),
    quotes,
    total: presentMarkets().length,
    more: false,
    next: cursor,
  };
  await writeStoredRaw(QUOTE_SNAPSHOT, JSON.stringify(body));
  return { ids: views.map((view) => view.id), stored: quotes.length };
}

export async function refreshQuoteSnapshot(): Promise<{ step: number; id: string; stored: number; total: number }> {
  const views = presentMarkets();
  const previous = await readStoredRaw(QUOTE_SNAPSHOT);
  let quotes: Quote[] = [];
  let cursor: unknown = 0;
  if (previous && previous.startsWith("{")) {
    try {
      const parsed = JSON.parse(previous) as { quotes?: Quote[]; next?: unknown };
      if (Array.isArray(parsed.quotes)) quotes = parsed.quotes;
      cursor = parsed.next;
    } catch {
      quotes = [];
    }
  }
  const ids = views.map((view) => view.id);
  const fill = quoteFillIndex(cursor, ids, quotes.map((row) => row.id));
  const staleAt = staleQuoteIndex(ids, quotes, new Date());
  const chosen = quotes.find((row) => row.id === ids[fill.index]);
  const chosenStale = !chosen || chosen.last == null || chosen.asOfUnix == null || chosen.stale || isStaleQuote(chosen.asOfUnix);
  const index = !chosenStale && staleAt != null ? staleAt : fill.index;
  const view = views[index];
  if (!view) return { step: 0, id: "", stored: 0, total: 0 };
  const fresh = await quoteForView(view);
  const prior = quotes.find((row) => row.id === fresh.id);
  quotes = quotes.filter((row) => row.id !== fresh.id);
  const attemptedAt = Date.now();
  const quote = withAttempt(keepLastGood(fresh, prior), attemptedAt);
  quotes.push(quote);
  if (view.id !== "ttf") {
    const ttfView = views.find((row) => row.id === "ttf");
    if (ttfView) {
      const igQuote = await ttfIgQuote(ttfView);
      if (igQuote) {
        quotes = quotes.filter((row) => row.id !== "ttf");
        quotes.push(withAttempt(igQuote, attemptedAt));
      }
    }
  }
  const body = {
    source: "Yahoo Finance",
    fetchedAt: new Date().toISOString(),
    quotes,
    total: views.length,
    more: false,
    next: fill.next,
  };
  await writeStoredRaw(QUOTE_SNAPSHOT, JSON.stringify(body));
  return { step: index, id: quote.id, stored: quotes.length, total: views.length };
}

function blank(view: MarketView, error: string): Quote {
  const quote = shell(view, view.sourceKind === "yahoo" ? "Yahoo Finance" : view.sourceKind);
  quote.error = error;
  return quote;
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }
  const n = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: n }, () => worker()));
  return out;
}
