import { bad, json, TICKER_RE } from "@/lib/http";
import { loadQuotes } from "@/lib/quotes";
import { hydrateCloudflareSecrets } from "@/lib/runtimeEnv";
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

export async function GET(req: NextRequest) {
  await hydrateCloudflareSecrets();
  const extraRaw = req.nextUrl.searchParams.get("extra") ?? "";
  const extra = extraRaw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (extra.some((t) => !TICKER_RE.test(t))) return bad("extra tickers must be Yahoo symbols");
  const offset = Math.max(0, Number(req.nextUrl.searchParams.get("offset") ?? "0") || 0);
  const limit = Math.min(12, Math.max(1, Number(req.nextUrl.searchParams.get("limit") ?? "12") || 12));
  const page = await loadQuotes(extra.slice(0, 4), { offset, limit });
  return json({ source: "Yahoo Finance", fetchedAt: new Date().toISOString(), ...page }, 200, "quote");
}
