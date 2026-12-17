import { allowKvWrites, onCloudflare, readStoredRaw } from "@/lib/barStore";
import { bad, json, TICKER_RE } from "@/lib/http";
import { freshenQuoteFlags } from "@/lib/quoteRotation";
import { QUOTE_SNAPSHOT, loadQuotes, refreshQuoteIds, refreshQuoteSnapshot } from "@/lib/quotes";
import { hydrateCloudflareSecrets } from "@/lib/runtimeEnv";
import type { Quote } from "@/lib/types";
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "public, max-age=60, s-maxage=600, stale-while-revalidate=600",
  "Access-Control-Allow-Origin": "*",
};

/** One watchlist payload. A cron fill adds a single symbol; the page does not fan out. */
export async function GET(req: NextRequest) {
  await hydrateCloudflareSecrets();
  if (req.nextUrl.searchParams.get("fill") === "1") {
    if (onCloudflare() && req.headers.get("x-cf-cron") !== "1") return json({ ok: false, error: "unauthorized" }, 401);
    allowKvWrites(true);
    const id = req.nextUrl.searchParams.get("id")?.trim() ?? "";
    if (id) {
      const ids = id.split(",").map((item) => item.trim()).filter(Boolean).slice(0, 8);
      const result = await refreshQuoteIds(ids);
      return json({ ok: true, ...result });
    }
    const result = await refreshQuoteSnapshot();
    return json({ ok: true, ...result });
  }
  const extraRaw = req.nextUrl.searchParams.get("extra") ?? "";
  const extra = extraRaw.split(",").map((s) => s.trim()).filter(Boolean);
  if (extra.some((ticker) => !TICKER_RE.test(ticker))) return bad("extra tickers must be Yahoo symbols");
  if (!extra.length) {
    const stored = await readStoredRaw(QUOTE_SNAPSHOT);
    if (stored && stored.startsWith("{")) {
      try {
        const parsed = JSON.parse(stored) as { quotes?: Quote[] };
        if (Array.isArray(parsed.quotes)) {
          parsed.quotes = freshenQuoteFlags(parsed.quotes);
          return new Response(JSON.stringify(parsed), { headers: HEADERS });
        }
      } catch {
        /* Serve the stored body when it is not the snapshot shape. */
      }
      return new Response(stored, { headers: HEADERS });
    }
    return json({ source: "Yahoo Finance", fetchedAt: new Date().toISOString(), quotes: [], total: 0, more: false, pending: true }, 200, "quote");
  }
  const page = await loadQuotes(extra.slice(0, 4), { offset: 0, limit: 4 });
  return json({ source: "Yahoo Finance", fetchedAt: new Date().toISOString(), ...page, more: false }, 200, "quote");
}
