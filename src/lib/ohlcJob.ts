import "server-only";
import { readIgArchive } from "@/lib/igArchiveRun";
import { fillIgOhlcTail, type IgOhlcFillResult } from "@/lib/igOhlcFillRun";
import { decorateNbp } from "@/lib/nbpCandlesRun";
import { stepPalm } from "@/lib/palmBursa";
import { warmEuronext, type EnxSymbol } from "@/lib/euronext";
import { loadSourceBars } from "@/lib/longHistory";
import { settlementBars } from "@/lib/iceBars";
import { spreadLegs, whitePremium } from "@/lib/whprem";
import { yahooDaily } from "@/lib/yahoo";
import { findMarket, presentMarkets } from "@/lib/marketModel";
import { clearIceBackoff, iceRetryAt, noteIce429, readCatalog, readOhlcBars, saveOhlc } from "@/lib/ohlcDb";
import { historyCandidates, historySeries, mergePermanent, overlapFrom, seriesId, type HistorySeries } from "@/lib/ohlcStore";
import { readPrebuilt } from "@/lib/prebuiltHistory";
import type { Bar } from "@/lib/types";

const COCOA_ARCHIVE = "CC.D.LCC.USS.IP";

export interface OhlcRun {
  ok: boolean;
  id: string;
  name: string;
  ticker: string;
  fetched: string;
  windowFrom: string | null;
  incoming: number;
  bars: number;
  from: string | null;
  to: string | null;
  wrote: boolean;
  kvWrites: number;
  error?: string;
  retryAt?: string;
  igFilled?: string[];
  igMissed?: string[];
  igPoints?: number;
  igReverted?: string[];
  iceDay?: string | null;
  palmDay?: string | null;
  palmStatus?: string | null;
  palmOpen?: number | null;
  palmHigh?: number | null;
  palmLow?: number | null;
  palmClose?: number | null;
}

async function buildWhitePremium(): Promise<Bar[]> {
  const white = await readOhlcBars(seriesId("sugar", "ICE:W"));
  if (!white.bars.length) throw new Error("London No.5 is not in the daily store yet.");
  const from = white.bars[0].time;
  const to = white.bars[white.bars.length - 1].time + 86_400;
  const legs = spreadLegs(from, to);
  const raws = new Map<string, Bar[]>();
  for (const ticker of [...new Set(legs.map((leg) => leg.rawTicker))]) {
    try {
      raws.set(ticker, (await yahooDaily(ticker, from)).bars);
    } catch {
      raws.set(ticker, []);
    }
  }
  const fallback = [...legs].reverse().find((leg) => (raws.get(leg.rawTicker) ?? []).length)?.rawTicker;
  const bars: Bar[] = [];
  for (const leg of legs) {
    const own = raws.get(leg.rawTicker) ?? [];
    const used = own.length ? own : fallback ? raws.get(fallback) ?? [] : [];
    bars.push(...whitePremium(white.bars, used, leg.from, leg.to));
  }
  bars.sort((a, b) => a.time - b.time);
  if (!bars.length) throw new Error("No.5 and No.11 do not overlap, so the premium is empty.");
  return bars;
}

function since(bars: Bar[], fromUnix: number | null): Bar[] {
  if (fromUnix == null) return bars;
  const cut = fromUnix - 86_400;
  return bars.filter((bar) => bar.time >= cut);
}

function stamp(unix: number | null): string | null {
  return unix ? new Date(unix * 1000).toISOString().slice(0, 10) : null;
}

function isIce429(error: unknown): boolean {
  return error instanceof Error && error.message.includes("ICE HTTP 429");
}

/** Series this isolate already tried without storing a new bar. */
const passedWithoutData = new Set<string>();

export async function runOhlcUpdate(spec?: { marketId: string; mode?: string | null; ticker?: string | null; dry?: boolean }): Promise<OhlcRun> {
  const list = historySeries(presentMarkets().map((market) => ({
    id: market.id,
    name: market.name,
    ticker: market.ticker,
    continuous: market.continuous,
    contractTicker: market.contractTicker,
    intradayOnly: market.intradayOnly,
  })));
  let row: HistorySeries | undefined;
  if (spec?.marketId) {
    row = list.find((item) => item.marketId === spec.marketId && (spec.ticker ? item.ticker === spec.ticker : spec.mode ? item.mode === spec.mode : item.mode !== "ig-archive"));
  } else {
    const catalog = await readCatalog();
    const lastOf = new Map(catalog.map((entry) => [entry.id, entry.last ?? 0]));
    const candidates = historyCandidates(
      list.map((item) => {
        const id = seriesId(item.marketId, item.ticker);
        return { id, marketId: item.marketId, last: lastOf.get(id) ?? 0 };
      }),
      passedWithoutData,
    );
    let result: OhlcRun | null = null;
    for (const chosen of candidates.slice(0, 3)) {
      const next = list.find((item) => seriesId(item.marketId, item.ticker) === chosen);
      if (!next) continue;
      result = await updateOne(next, false);
      if (result.wrote) return result;
      if (result.id) passedWithoutData.add(result.id);
    }
    if (result) return result;
    row = undefined;
  }
  if (!row) {
    return { ok: false, id: spec?.marketId ?? "", name: "", ticker: spec?.ticker ?? "", fetched: "none", windowFrom: null, incoming: 0, bars: 0, from: null, to: null, wrote: false, kvWrites: 0, error: "unknown series" };
  }
  return updateOne(row, spec?.dry === true);
}

async function updateOne(row: HistorySeries, dry = false): Promise<OhlcRun> {
  const id = seriesId(row.marketId, row.ticker);
  const stored = await readOhlcBars(id);
  let incoming: Bar[] = [];
  let fetched = "none";
  let windowFrom: number | null = null;
  let palm: { day: string | null; marketStatus: string | null; open: number | null; high: number | null; low: number | null; close: number | null } | null = null;
  const market = findMarket(row.marketId);
  const base = {
    id,
    marketId: row.marketId,
    name: row.name,
    ticker: row.ticker,
    source: stored.meta?.source || "Stored",
    contract: stored.meta?.contract ?? row.ticker,
    units: market?.units ?? stored.meta?.units ?? null,
  };

  if (row.mode === "ig-archive") {
    incoming = (await readIgArchive(COCOA_ARCHIVE)).bars;
    fetched = "ig-archive";
    base.source = "IG archive";
    base.contract = COCOA_ARCHIVE;
  } else if (!stored.bars.length) {
    const seeded = await readPrebuilt(row.marketId, row.ticker, "front");
    if (seeded?.bars.length) {
      incoming = seeded.bars;
      fetched = "seed-prebuild";
      base.source = seeded.sourceLabel || base.source;
    }
  }

  const last = incoming[incoming.length - 1]?.time ?? stored.bars[stored.bars.length - 1]?.time ?? null;
  const yahoo = !market || market.sourceKind === "yahoo";
  const ice = market?.sourceKind === "ice" && row.mode !== "ig-archive";
  let retryAt: string | undefined;
  try {
    if (ice) {
      const wait = await iceRetryAt(row.marketId);
      if (wait) {
        fetched = "skipped-backoff";
        retryAt = new Date(wait * 1000).toISOString();
      } else {
        windowFrom = last == null ? null : overlapFrom(last);
        const loaded = await loadSourceBars({ market, ticker: row.ticker, strip: "front" }, null);
        const settlements = settlementBars(since(loaded.bars, windowFrom));
        incoming = mergePermanent(incoming, settlements).bars;
        fetched = fetched === "seed-prebuild" ? "seed-prebuild+ice" : windowFrom == null ? "ice" : "ice-tail";
        base.source = loaded.label;
        await clearIceBackoff(row.marketId);
      }
    } else if (row.marketId === "whprem") {
      const built = await buildWhitePremium();
      incoming = mergePermanent(incoming, built).bars;
      fetched = "whprem";
      base.source = "ICE No.5 − No.11";
    } else if (row.marketId === "palm-bursa") {
      const step = await stepPalm(stored.bars);
      incoming = step.bars;
      fetched = dry ? `dry:${step.fetched}` : step.fetched;
      base.source = "IG snapshot";
      palm = step;
    } else if (market?.sourceKind === "euronext" && (market.seriesId === "EBM" || market.seriesId === "EMA" || market.seriesId === "ECO")) {
      const step = await warmEuronext(market.seriesId as EnxSymbol);
      if (step.pending) return finish(row, stored.bars, [], `enx:${step.pending}`, null, 0);
      incoming = step.bars;
      fetched = "enx";
      base.source = `Euronext ${market.seriesId}`;
    } else if (yahoo && row.mode !== "ig-archive") {
      windowFrom = last == null ? null : overlapFrom(last);
      const loaded = await loadSourceBars({ market, ticker: row.ticker, strip: "front" }, windowFrom);
      incoming = mergePermanent(incoming, since(loaded.bars, windowFrom)).bars;
      fetched = fetched === "seed-prebuild" ? "seed-prebuild+tail" : windowFrom == null ? "full" : "tail";
      base.source = loaded.label || base.source;
    } else if (row.mode !== "ig-archive" && stored.bars.length && stored.meta && Math.floor(Date.now() / 1000) - stored.meta.updatedAt < 86_400) {
      fetched = "held";
    } else if (row.mode !== "ig-archive" && (last == null || Math.floor(Date.now() / 1000) - last > 3 * 86400)) {
      const loaded = await loadSourceBars({ market, ticker: row.ticker, strip: "front" }, null);
      incoming = mergePermanent(incoming, loaded.bars).bars;
      fetched = last == null ? "full" : "refresh";
      base.source = loaded.label || base.source;
    } else if (fetched === "none") {
      fetched = "held";
    }
  } catch (error) {
    if (ice && isIce429(error)) {
      const until = await noteIce429(row.marketId);
      retryAt = new Date(until * 1000).toISOString();
      if (!incoming.length && !stored.bars.length) {
        return finish(row, stored.bars, [], "ice-429", null, 0, "ICE HTTP 429", retryAt);
      }
      fetched = `${fetched}+ice-429`;
    } else if (!incoming.length && !stored.bars.length) {
      return finish(row, [], [], fetched, windowFrom, 0, error instanceof Error ? error.message : "build failed");
    }
  }

  const merged = mergePermanent(stored.bars, incoming);
  let bars = merged.bars;
  let changed = merged.changed;
  let igFill: IgOhlcFillResult | null = null;
  if (row.mode !== "ig-archive") {
    try {
      igFill = await fillIgOhlcTail(row.marketId, row.ticker, bars);
      bars = igFill.bars;
      if (igFill.filled.length || igFill.reverted.length) changed = true;
    } catch {
      igFill = null;
    }
  }
  let iceDay: string | null = null;
  if (row.marketId === "nbp-mmbtu" && row.ticker === "NBP=F") {
    try {
      const nbp = await decorateNbp(bars);
      bars = nbp.bars;
      if (nbp.changed) changed = true;
      iceDay = nbp.iceDay;
      if (nbp.igFilled.length || nbp.igMissed.length || nbp.igPoints) {
        igFill = { bars, filled: nbp.igFilled, missed: nbp.igMissed, reverted: [], points: nbp.igPoints, epic: null };
      }
    } catch {
      iceDay = null;
    }
  }
  const kvWrites = changed && !dry ? await saveOhlc(base, bars) : 0;
  const run = finish(row, bars, incoming, fetched, windowFrom, kvWrites, undefined, retryAt);
  if (igFill && (igFill.filled.length || igFill.missed.length || igFill.points)) {
    run.igFilled = igFill.filled;
    run.igMissed = igFill.missed;
    run.igPoints = igFill.points;
    if (igFill.reverted.length) run.igReverted = igFill.reverted;
  }
  if (iceDay) run.iceDay = iceDay;
  if (palm) {
    run.palmDay = palm.day;
    run.palmStatus = palm.marketStatus;
    run.palmOpen = palm.open;
    run.palmHigh = palm.high;
    run.palmLow = palm.low;
    run.palmClose = palm.close;
  }
  return run;
}

function finish(row: HistorySeries, bars: Bar[], incoming: Bar[], fetched: string, windowFrom: number | null, kvWrites: number, error?: string, retryAt?: string): OhlcRun {
  const first = bars[0]?.time ?? null;
  const last = bars[bars.length - 1]?.time ?? null;
  return {
    ok: !error,
    id: seriesId(row.marketId, row.ticker),
    name: row.name,
    ticker: row.ticker,
    fetched,
    windowFrom: stamp(windowFrom),
    incoming: incoming.length,
    bars: bars.length,
    from: stamp(first),
    to: stamp(last),
    wrote: kvWrites > 0,
    kvWrites,
    error,
    retryAt,
  };
}
