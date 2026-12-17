import { allowKvWrites, onCloudflare, readStoredRaw, writeStoredRaw } from "@/lib/barStore";
import { cacheControl, ohlcCacheKind } from "@/lib/cachePolicy";
import { contractReadyKey, patchReadyFreshness, readyKey, weeklyReadyKey } from "@/lib/chartReady";
import { hydrateCloudflareSecrets } from "@/lib/runtimeEnv";
import { findMarket } from "@/lib/marketModel";
import { seriesId } from "@/lib/ohlcStore";
import { bad, json, TICKER_RE } from "@/lib/http";
import { isTimeframe, loadOhlc, ohlcToCsv } from "@/lib/ohlc";
import { DataError } from "@/lib/errors";
import { loadFormula } from "@/lib/formula";
import { YahooError } from "@/lib/yahoo";
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  await hydrateCloudflareSecrets();
  const ticker = req.nextUrl.searchParams.get("ticker")?.trim() ?? "";
  const formula = req.nextUrl.searchParams.get("formula")?.trim() ?? "";
  const timeframe = req.nextUrl.searchParams.get("timeframe") ?? "1d";
  const format = req.nextUrl.searchParams.get("format") ?? "json";
  const marketId = req.nextUrl.searchParams.get("market");
  const sourceRaw = req.nextUrl.searchParams.get("source");
  const source = sourceRaw === "ig" || sourceRaw === "free" ? sourceRaw : "auto";
  const strip = req.nextUrl.searchParams.get("strip");
  const barsRaw = req.nextUrl.searchParams.get("bars");
  if (!isTimeframe(timeframe)) return bad("timeframe must be one of 15m, 1h, 1d, 1w");
  const bars = barsRaw == null ? undefined : Number(barsRaw);
  if (barsRaw != null && !Number.isFinite(bars)) return bad("bars must be a number");
  if (formula) {
    try {
      const payload = await loadFormula(formula, timeframe, bars);
      if (format === "csv") {
        return new Response(ohlcToCsv(payload), {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Cache-Control": cacheControl(ohlcCacheKind(timeframe)),
            "Access-Control-Allow-Origin": "*",
          },
        });
      }
      return json(payload, 200, ohlcCacheKind(timeframe));
    } catch (e) {
      const message = e instanceof Error ? e.message : "Couldn't evaluate the formula";
      return json({ error: message, formula, timeframe }, 400);
    }
  }
  const market = marketId ? findMarket(marketId) : undefined;
  if (onCloudflare() && timeframe === "1d" && format !== "csv" && !formula && market?.sourceKind === "euronext" && strip && strip !== "front") {
    const symbol = ticker || market.ticker;
    const stored = await readStoredRaw(contractReadyKey(seriesId(market.id, symbol), strip));
    if (stored && stored.startsWith("{")) {
      return new Response(patchReadyFreshness(stored), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": cacheControl("daily"),
          "Access-Control-Allow-Origin": "*",
        },
      });
    }
  }
  const sugarIg = market?.id === "sugar" && source !== "free" && (timeframe === "1d" || timeframe === "1w");
  if (onCloudflare() && timeframe === "1w" && format !== "csv" && !formula && market && source !== "ig" && !sugarIg && (!strip || strip === "front")) {
    const symbols = [ticker, market.ticker, market.continuous ?? ""].filter((symbol, index, all) => symbol && all.indexOf(symbol) === index);
    for (const symbol of symbols) {
      const stored = await readStoredRaw(weeklyReadyKey(seriesId(market.id, symbol)));
      if (stored && stored.startsWith("{")) {
        return new Response(patchReadyFreshness(stored), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": cacheControl("daily"),
            "Access-Control-Allow-Origin": "*",
          },
        });
      }
    }
  }
  if (onCloudflare() && timeframe === "1d" && format !== "csv" && !formula && market && source !== "ig" && !sugarIg && (!strip || strip === "front")) {
    const symbol = ticker || market.ticker;
    const stored = await readStoredRaw(readyKey(seriesId(market.id, symbol)));
    if (stored && stored.startsWith("{")) {
      return new Response(patchReadyFreshness(stored), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": cacheControl("daily"),
          "Access-Control-Allow-Origin": "*",
        },
      });
    }
  }
  if (market?.sourceKind === "euronext" && (timeframe === "15m" || timeframe === "1h")) {
    return json({ error: `${market.name} publishes a daily settlement. Open it on 1d.`, ticker, timeframe, marketId: market.id }, 400);
  }
  const yahooTicker = !market || market.sourceKind === "yahoo";
  if (yahooTicker && (!ticker || !TICKER_RE.test(ticker))) return bad("ticker is required (Yahoo symbol, e.g. BZG27.NYM or GBPUSD=X), or pass formula");
  if (!yahooTicker && !market) return bad("unknown market");
  try {
    const payload = await loadOhlc({ ticker, timeframe, bars, market, source, strip });
    if (onCloudflare() && timeframe === "1w" && format !== "csv" && market) {
      allowKvWrites(true);
      const symbol = ticker || market.ticker;
      await writeStoredRaw(weeklyReadyKey(seriesId(market.id, symbol)), JSON.stringify(payload));
    }
    if (format === "csv") {
      return new Response(ohlcToCsv(payload), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `inline; filename="${ticker}-${timeframe}.csv"`,
          "Cache-Control": cacheControl(ohlcCacheKind(timeframe)),
          "Access-Control-Allow-Origin": "*",
        },
      });
    }
    return json(payload, 200, ohlcCacheKind(timeframe));
  } catch (e) {
    const message = e instanceof Error ? e.message : "Couldn't load OHLC";
    return json({ error: message, ticker, timeframe }, 502);
  }
}
