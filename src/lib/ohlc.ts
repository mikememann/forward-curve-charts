import "server-only";
import { DataError } from "@/lib/errors";
import { loadExternal } from "@/lib/sources";
import { delayNoteFor, findMarketByTicker, type MarketView } from "@/lib/marketModel";
import { bucket } from "@/lib/aggregate";
import { bucketBars } from "@/lib/bucket";
import { HISTORY_BARS_1D, HISTORY_BARS_1W, seriesIsCloseOnly, CLOSE_ONLY_NOTE } from "@/lib/history";
import { onCloudflare } from "@/lib/barStore";
import { buildDailyHistory } from "@/lib/longHistory";
import { rollLabel } from "@/lib/igEpic";
import { sanitiseBars } from "@/lib/bars";
import { currentAllowance, igConfigured } from "@/lib/ig";
import { readIgArchive } from "@/lib/igArchiveRun";
import { loadRolledIgBars } from "@/lib/igSeries";
import { loadIceSeries } from "@/lib/ice";
import { SERVER_ENRICH_LIMIT, enrich, lastSma } from "@/lib/indicators";
import { chooseFeed } from "@/lib/sourceChain";
import { formatLondon, isStaleQuote } from "@/lib/time";
import type { Bar, EnrichedBar, OhlcResponse, Timeframe } from "@/lib/types";
import { yahooChart, YahooError } from "@/lib/yahoo";

const RANGE: Record<Timeframe, string> = {
  "15m": "60d",
  "1h": "730d",
  "1d": "10y",
  "1w": "10y",
};

const INTERVAL: Record<Timeframe, string> = {
  "15m": "15m",
  "1h": "1h",
  "1d": "1d",
  "1w": "1wk",
};

const DEFAULT_BARS: Record<Timeframe, number> = {
  "15m": 1200,
  "1h": 1800,
  "1d": HISTORY_BARS_1D,
  "1w": HISTORY_BARS_1W,
};

export function defaultBars(tf: Timeframe): number {
  return DEFAULT_BARS[tf];
}

export function isTimeframe(v: string | null): v is Timeframe {
  return v === "15m" || v === "1h" || v === "1d" || v === "1w";
}

export async function loadOhlc(opts: {
  ticker: string;
  timeframe: Timeframe;
  bars?: number;
  market?: MarketView | null;
  /** "auto" follows the market's source chain. */
  source?: "auto" | "ig" | "free";
  /** ICE delivery strip, e.g. "Dec26" or "Dec 2026". Empty uses the front contract. */
  strip?: string | null;
}): Promise<OhlcResponse> {
  let { ticker, timeframe } = opts;
  const market = opts.market === undefined ? findMarketByTicker(ticker) : opts.market;
  const deepDaily = market?.id === "dated-brent" || market?.id === "uk-1y" || market?.ticker === "CPO=F" || market?.ticker === "DBA" || market?.ticker === "DBE";
  const want = deepDaily && !onCloudflare() ? 15_000 : clamp(opts.bars ?? defaultBars(timeframe), 20, onCloudflare() ? 6_000 : 15_000);
  const warnings: string[] = [];
  if (timeframe === "1d" || timeframe === "1w" || market?.sourceKind === "splice") {
    if (market?.sourceKind === "splice" && (timeframe === "15m" || timeframe === "1h")) {
      warnings.push("No intraday prints for this series. Showing the monthly steps and the later weekly or daily bars.");
    }
    let dailySource = opts.source ?? "auto";
    if ((timeframe === "1d" || timeframe === "1w") && market?.id === "sugar" && market.igEpic && dailySource !== "free") {
      const ig = await sugarIgChart(market, timeframe, want);
      if (ig) return ig;
    }
    if ((timeframe === "1d" || timeframe === "1w") && dailySource === "ig" && market?.igEpic) {
      const ig = await explicitIgDaily(market, timeframe);
      if (ig.body) return ig.body;
      warnings.push(ig.failure);
      dailySource = "free";
    }
    const built = await buildDailyHistory({
      market,
      ticker,
      source: dailySource === "ig" ? "free" : dailySource,
      strip: opts.strip ?? null,
    });
    if (!built.bars.length) throw new DataError(`No daily bars for ${ticker || market?.name || "this market"}`, ticker);
    const series = timeframe === "1w" && market?.sourceKind !== "splice" ? bucket(built.bars, "1w") : built.bars;
    const sma200Daily = lastSma(built.bars.map((b) => b.close), 200);
    if (sma200Daily == null) warnings.push(`200-day SMA unavailable: ${built.bars.length} daily bars (200 required).`);
    const body = pack(series.slice(-want), {
      currency: built.currency,
      shortName: built.shortName,
      exchangeName: built.exchangeName,
      instrumentType: null,
      regularMarketPrice: built.regularMarketPrice,
    }, {
      ticker,
      timeframe,
      market,
      sma200Daily,
      warnings: [...built.warnings, ...warnings],
      quoteTime: built.quoteTime,
      sourceLabel: built.sourceLabel,
      units: built.units ?? undefined,
      priceSource: "free",
      contractLabel: built.contractLabel,
      infoNote: built.infoNote ?? undefined,
    });
    if (built.splice) body.splice = built.splice;
    if (built.iceContracts) {
      body.iceContracts = built.iceContracts;
      body.iceStrip = built.iceStrip;
    }
    return body;
  }
  if (market?.igEpic || market?.sourceChain) {
    const requested = opts.bars ?? (timeframe === "1h" ? 120 : 64);
    const choice = chooseFeed({
      chain: market.sourceChain,
      timeframe,
      requestedBars: requested,
      epic: market.igEpic,
      configured: igConfigured(),
      allowanceRemaining: currentAllowance()?.remainingAllowance ?? null,
      override: opts.source ?? "auto",
    });
    if (choice.reason) warnings.push(choice.reason);
    if (choice.feed === "ig" && market.igEpic && (timeframe === "15m" || timeframe === "1h" || timeframe === "1d")) {
      try {
        const loaded = await loadRolledIgBars(market.igEpic, timeframe, choice.igBars);
        if (loaded.rollUnix && loaded.previousEpic) warnings.push(rollLabel(loaded.previousEpic, loaded.epic, loaded.rollUnix));
        if (loaded.bars.length) {
          const sma200Daily = null;
          const body = pack(loaded.bars, {
            currency: null,
            shortName: loaded.epic,
            exchangeName: "IG",
            instrumentType: null,
            regularMarketPrice: loaded.bars.at(-1)?.close ?? null,
          }, {
            ticker: loaded.epic,
            timeframe,
            market,
            sma200Daily,
            warnings,
            quoteTime: loaded.bars.at(-1)?.time ?? null,
            sourceLabel: "IG Markets",
            units: "IG points",
            infoNote: "IG price (IG points). This is how the spread-bet market is quoted. It is not a conversion of the free-data chart, and the two are not stitched together.",
            delayNote: "IG historical prices from a spread-bet account. Read-only.",
            priceSource: "ig",
          });
          body.priceSource = "ig";
          body.igAllowance = loaded.allowance
            ? { remaining: loaded.allowance.remainingAllowance, total: loaded.allowance.totalAllowance, expirySeconds: loaded.allowance.allowanceExpiry }
            : null;
          return body;
        }
        warnings.push("IG returned no prices. Showing the free series.");
      } catch (e) {
        warnings.push(`IG did not load (${e instanceof Error ? e.message : "request failed"}). Showing the free series.`);
      }
    }
  }
  if (market?.sourceKind === "ice" && market.ice) {
    try {
      return await loadIceOhlc(market, timeframe, want, opts.strip ?? null);
    } catch (e) {
      const message = e instanceof Error ? e.message : "ICE request failed";
      throw new DataError(`${market.name} did not load (${message}). Another market is not substituted.`, market.id);
    }
  }
  if (market?.requiresEnv && !process.env[market.requiresEnv]) {
    throw new DataError(
      `${market.name} is off until ${market.requiresEnv} is set. No figure is shown without that key.`,
      market.seriesId ?? market.id,
    );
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
      timeframe,
    );
    warnings.push(...loaded.warnings);
    return pack(loaded.bars.slice(-want), {
      currency: loaded.currency,
      shortName: loaded.instrumentName,
      exchangeName: null,
      instrumentType: null,
      regularMarketPrice: null,
    }, {
      ticker: market.seriesId ?? market.ticker,
      timeframe,
      market,
      sma200Daily: null,
      warnings: [...warnings, "sma200 on these bars is 200 observations of this series, not a 200-day average."],
      quoteTime: loaded.quoteTime,
      sourceLabel: loaded.sourceLabel,
    });
  }
  if (market?.dailyOnly && (timeframe === "15m" || timeframe === "1h")) {
    warnings.push("No intraday bars for this symbol. Showing the daily series instead of inventing them.");
    timeframe = "1d";
  }

  let chart;
  try {
    chart = await yahooChart(ticker, INTERVAL[timeframe], RANGE[timeframe]);
  } catch (e) {
    const message = e instanceof YahooError ? e.message : "Yahoo Finance request failed";
    const fallback = market?.continuous && ticker.toUpperCase() !== market.continuous.toUpperCase() && (timeframe === "1h" || timeframe === "15m") && message.includes("422");
    if (!fallback || !market?.continuous) throw new YahooError(message, ticker);
    warnings.push(`${ticker} has no ${timeframe} history on Yahoo (HTTP 422). Showing ${market.continuous} instead.`);
    chart = await yahooChart(market.continuous, INTERVAL[timeframe], RANGE[timeframe]);
    ticker = market.continuous;
  }

  const bucketed = bucketBars(chart.bars, timeframe);
  if (!bucketed.length) {
    throw new YahooError(`Yahoo Finance returned no bars for ${ticker}`, ticker);
  }

  let sma200Daily: number | null = null;
  if (timeframe === "1d") {
    sma200Daily = lastSma(bucketed.map((b) => b.close), 200);
    if (sma200Daily == null) warnings.push(`200-day SMA unavailable: ${bucketed.length} daily bars (200 required).`);
    return pack(bucketed.slice(-want), chart.meta, { ticker, timeframe, market, sma200Daily, warnings, quoteTime: chart.meta.regularMarketTime });
  }

  const dailyPromise = yahooChart(ticker, "1d", "2y").catch(() => null);
  const sliced = bucketed.slice(-want);
  const daily = await dailyPromise;
  if (daily && daily.bars.length) {
    const closes = bucketBars(daily.bars, "1d").map((b) => b.close);
    sma200Daily = lastSma(closes, 200);
    if (sma200Daily == null) warnings.push(`200-day SMA unavailable: ${closes.length} daily bars (200 required).`);
  } else {
    warnings.push("200-day SMA unavailable: daily history could not be loaded.");
  }
  if ((timeframe === "15m" || timeframe === "1h") && sliced.length < 200) {
    warnings.push(`SMA200 of this timeframe is n/a: fewer than 200 ${timeframe} bars were available.`);
  }
  return pack(sliced, chart.meta, { ticker, timeframe, market, sma200Daily, warnings, quoteTime: chart.meta.regularMarketTime });
}

async function loadIceOhlc(market: MarketView, timeframe: Timeframe, want: number, strip: string | null): Promise<OhlcResponse> {
  const loaded = await loadIceSeries(market.ice!, timeframe, strip);
  const warnings = [...loaded.warnings];
  const dailyCloses = loaded.dailyCloses.map((b) => b.close);
  const sma200Daily = lastSma(dailyCloses, 200);
  if (sma200Daily == null) warnings.push(`200-day SMA unavailable: ${dailyCloses.length} daily closes (200 required).`);
  if (timeframe !== "1d" && loaded.bars.length < 200) {
    warnings.push(`SMA200 of this timeframe is n/a: fewer than 200 ${timeframe} bars were available.`);
  }
  const currency = market.units.startsWith("GBP") ? "GBP" : market.units.startsWith("USD") ? "USD" : null;
  const body = pack(loaded.bars.slice(-want), {
    currency,
    shortName: `${loaded.contract.label} · ${loaded.contract.marketId}`,
    exchangeName: "ICE Futures Europe",
    instrumentType: "FUTURE",
    regularMarketPrice: loaded.contract.lastPrice,
  }, {
    ticker: market.ticker,
    timeframe,
    market,
    sma200Daily,
    warnings,
    quoteTime: loaded.quoteTime,
    sourceLabel: "ICE",
    contractLabel: loaded.contract.label,
  });
  body.iceContracts = loaded.contracts.map((c) => ({ marketId: c.marketId, strip: c.strip, label: c.label, nearExpiry: c.nearExpiry }));
  body.iceStrip = loaded.rolled ? "front" : loaded.contract.strip;
  return body;
}

const IG_POINTS_NOTE = "IG price (IG points). This is how the spread-bet market is quoted. It is not a conversion of the free-data chart, and the two are not stitched together.";

const SUGAR_IG_NOTE = "Daily candles are IG's open, high and low for CC.D.LSU.USS.IP, with IG's close, in dollars per tonne. Older ICE settlement closes are not mixed in. The white premium still uses the ICE settlement.";

/** London sugar's daily chart is the IG archive, not the ICE settlement line. */
async function sugarIgChart(market: MarketView, timeframe: Timeframe, want: number): Promise<OhlcResponse | null> {
  if (!market.igEpic) return null;
  const archived = await readIgArchive(market.igEpic);
  if (!archived.bars.length) return null;
  const daily = archived.bars;
  const series = timeframe === "1w" ? bucket(daily, "1w") : daily;
  const from = new Date(daily[0].time * 1000).toISOString().slice(0, 10);
  const sma200Daily = lastSma(daily.map((bar) => bar.close), 200);
  const warnings = [
    `IG daily candles from ${from} (${daily.length} sessions). Older settlement closes are not on this chart.`,
  ];
  if (timeframe === "1w") warnings.push("Each week is the open, high, low and close of those IG daily bars.");
  if (sma200Daily == null) warnings.push(`200-day SMA unavailable: ${daily.length} IG daily bars (200 required).`);
  return pack(series.slice(-want), {
    currency: "USD",
    shortName: market.igEpic,
    exchangeName: "IG",
    instrumentType: null,
    regularMarketPrice: daily.at(-1)?.close ?? null,
  }, {
    ticker: market.igEpic,
    timeframe,
    market,
    sma200Daily,
    warnings,
    quoteTime: daily.at(-1)?.time ?? null,
    sourceLabel: "IG Markets",
    units: "USD/t",
    infoNote: SUGAR_IG_NOTE,
    delayNote: "IG historical prices from a spread-bet account. Read-only.",
    priceSource: "ig",
    contractLabel: "IG daily",
  });
}

/** Explicit IG daily history. Weekly bars are aggregated from those daily OHLC prints. */
async function explicitIgDaily(market: MarketView, timeframe: Timeframe): Promise<{ body: OhlcResponse } | { body: null; failure: string }> {
  const choice = chooseFeed({
    chain: market.sourceChain,
    timeframe: "1d",
    requestedBars: 300,
    epic: market.igEpic,
    configured: igConfigured(),
    allowanceRemaining: currentAllowance()?.remainingAllowance ?? null,
    override: "ig",
  });
  if (choice.feed !== "ig") {
    return { body: null, failure: choice.reason ?? "IG was not used. Showing the free series instead." };
  }
  try {
    const loaded = await loadRolledIgBars(market.igEpic!, "1d", choice.igBars);
    if (!loaded.bars.length) return { body: null, failure: "IG returned no prices. Showing the free series instead." };
    const series = timeframe === "1w" ? bucket(loaded.bars, "1w") : loaded.bars;
    const from = loaded.bars[0] ? new Date(loaded.bars[0].time * 1000).toISOString().slice(0, 10) : "the first IG bar";
    const igWarnings = [
      loaded.fromArchive
        ? `IG daily archive: ${loaded.bars.length} sessions from ${from}.`
        : `IG daily history is the last ${loaded.bars.length} sessions, capped at ${choice.igBars}. The long free file is not attached.`,
    ];
    if (loaded.rollUnix && loaded.previousEpic) igWarnings.push(rollLabel(loaded.previousEpic, loaded.epic, loaded.rollUnix));
    if (timeframe === "1w") igWarnings.push("Each week is the open, high, low and close of those IG daily bars.");
    const sma200Daily = lastSma(loaded.bars.map((b) => b.close), 200);
    if (sma200Daily == null) igWarnings.push(`200-day SMA unavailable: ${loaded.bars.length} IG daily bars (200 required).`);
    const body = pack(series, {
      currency: null,
      shortName: loaded.epic,
      exchangeName: "IG",
      instrumentType: null,
      regularMarketPrice: series.at(-1)?.close ?? null,
    }, {
      ticker: loaded.epic,
      timeframe,
      market,
      sma200Daily,
      warnings: igWarnings,
      quoteTime: series.at(-1)?.time ?? null,
      sourceLabel: "IG Markets",
      units: "IG points",
      infoNote: IG_POINTS_NOTE,
      delayNote: "IG historical prices from a spread-bet account. Read-only.",
      priceSource: "ig",
    });
    body.igAllowance = loaded.allowance
      ? { remaining: loaded.allowance.remainingAllowance, total: loaded.allowance.totalAllowance, expirySeconds: loaded.allowance.allowanceExpiry }
      : null;
    return { body };
  } catch (e) {
    const message = e instanceof Error ? e.message : "request failed";
    return { body: null, failure: `IG did not load (${message}). Showing the free series instead.` };
  }
}

function pack(
  rawBars: Bar[],
  meta: { currency: string | null; shortName: string | null; exchangeName: string | null; instrumentType: string | null; regularMarketPrice: number | null },
  ctx: {
    ticker: string;
    timeframe: Timeframe;
    market: MarketView | null;
    sma200Daily: number | null;
    warnings: string[];
    quoteTime: number | null;
    sourceLabel?: string;
    units?: string;
    infoNote?: string;
    delayNote?: string;
    priceSource?: "ig" | "free";
    contractLabel?: string | null;
  },
): OhlcResponse {
  const clean = sanitiseBars(rawBars);
  const clientEnrich = clean.length > SERVER_ENRICH_LIMIT;
  const bars: EnrichedBar[] = clientEnrich ? (clean as EnrichedBar[]) : enrich(clean, { closeOnly: seriesIsCloseOnly(clean) });
  if (seriesIsCloseOnly(bars) && !ctx.warnings.includes(CLOSE_ONLY_NOTE)) ctx.warnings.push(CLOSE_ONLY_NOTE);
  const last = bars[bars.length - 1];
  const lastBarUnix = last?.time ?? null;
  const stale = ctx.priceSource !== "ig" && isStaleQuote(lastBarUnix);
  const now = Date.now();
  const quoteStamp = ctx.quoteTime;
  const metaFresh = quoteStamp != null && lastBarUnix != null && lastBarUnix - quoteStamp < 5 * 86_400;
  const quoteTimeUnix = metaFresh ? quoteStamp : lastBarUnix ?? quoteStamp;
  const ageBasis = quoteTimeUnix ?? lastBarUnix;
  const continuous = Boolean(ctx.market?.continuous && ctx.market.continuous.toUpperCase() === ctx.ticker.toUpperCase());
  let lastPrice: number | null = (metaFresh ? meta.regularMarketPrice : null) ?? last?.close ?? null;
  let staleReason: string | null = null;
  if (stale) {
    staleReason = lastBarUnix
      ? `Last bar ${formatLondon(lastBarUnix, "date")} is behind the latest session. The close is still shown, and it is not a current price.`
      : "No fresh quote.";
  }
  const asset = ctx.market?.assetClass ?? (meta.instrumentType === "FUTURE" ? "future" : meta.instrumentType === "CURRENCY" ? "fx" : null);
  return {
    ticker: ctx.ticker,
    marketId: ctx.market?.id ?? null,
    name: ctx.market?.name ?? null,
    timeframe: ctx.timeframe,
    currency: ctx.priceSource === "ig" ? null : ctx.market?.pence ? "GBp" : meta.currency,
    units: ctx.units ?? ctx.market?.units ?? null,
    pence: ctx.priceSource === "ig" ? false : Boolean(ctx.market?.pence),
    instrumentName: meta.shortName,
    exchange: meta.exchangeName,
    contractLabel: continuous ? null : ctx.contractLabel ?? ctx.market?.contractLabel ?? null,
    continuous,
    proxyNote: ctx.market?.proxyNote ?? null,
    infoNote: ctx.infoNote ?? ctx.market?.infoNote ?? null,
    exactness: ctx.market?.exactness ?? null,
    licence: ctx.market?.licence ?? null,
    attribution: ctx.market?.attribution ?? null,
    source: ctx.sourceLabel ?? "Yahoo Finance",
    delayNote: ctx.delayNote ?? ctx.market?.delayNote ?? delayNoteFor(asset, Boolean(ctx.market?.fxClose22)),
    priceSource: ctx.priceSource ?? "free",
    times: "Europe/London",
    fetchedAt: new Date(now).toISOString(),
    lastBarUnix,
    quoteTimeUnix,
    ageSeconds: ageBasis == null ? null : Math.max(0, Math.round(now / 1000 - ageBasis)),
    lastPrice,
    stale,
    staleReason,
    sma200Daily: ctx.sma200Daily,
    warnings: ctx.warnings,
    bars,
    clientEnrich,
  };
}

function clamp(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

export function ohlcToCsv(payload: OhlcResponse): string {
  const lines: string[] = [];
  lines.push(`# source,${payload.source}`);
  if (payload.licence) lines.push(`# licence,${payload.licence.replaceAll(",", ";")}`);
  if (payload.attribution) lines.push(`# attribution,${payload.attribution.replaceAll(",", ";")}`);
  lines.push(`# ticker,${payload.ticker}`);
  lines.push(`# timeframe,${payload.timeframe}`);
  lines.push(`# currency,${payload.currency ?? ""}`);
  lines.push(`# units,${payload.units ?? ""}`);
  lines.push(`# fetched_at,${payload.fetchedAt}`);
  lines.push(`# sma200_daily,${payload.sma200Daily ?? ""}`);
  lines.push(`# sma200_column,200-period SMA of this timeframe; sma200_daily is the 200-day SMA`);
  lines.push(`# delay,${payload.delayNote}`);
  lines.push(`# stale,${payload.stale}`);
  if (payload.staleReason) lines.push(`# stale_reason,${payload.staleReason}`);
  for (const w of payload.warnings) lines.push(`# warning,${w.replaceAll(",", ";")}`);
  const header = [
    "time_utc",
    "open",
    "high",
    "low",
    "close",
    "volume",
    "sma20",
    "sma50",
    "sma200",
    "sma200_daily",
    "bb_mid",
    "bb_upper",
    "bb_lower",
    "rsi14",
    "stoch_k",
    "stoch_d",
    "atr14",
    "macd",
    "macd_signal",
    "macd_hist",
  ];
  lines.push(header.join(","));
  for (const b of payload.bars) {
    const row = [
      new Date(b.time * 1000).toISOString(),
      b.open,
      b.high,
      b.low,
      b.close,
      b.volume,
      b.sma20,
      b.sma50,
      b.sma200,
      payload.sma200Daily,
      b.bbMid,
      b.bbUpper,
      b.bbLower,
      b.rsi14,
      b.stochK,
      b.stochD,
      b.atr14,
      b.macd,
      b.macdSignal,
      b.macdHist,
    ];
    lines.push(row.map((v) => {
      if (v == null) return "";
      if (typeof v !== "number") return String(v);
      if (!Number.isFinite(v)) return "";
      return String(Math.round(v * 1e6) / 1e6);
    }).join(","));
  }
  return lines.join("\n") + "\n";
}
