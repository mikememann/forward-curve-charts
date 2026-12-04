import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { readOhlcBars, readOhlcMeta, readOhlcYear } from "@/lib/ohlcDb";
import { barsToCsv, CSV_FULL_MAX, parseSeriesId } from "@/lib/ohlcStore";

export const dynamic = "force-dynamic";

/**
 * CSV of one stored series, oldest first.
 * A long file asks for ?year= so the response is one shard.
 */
export async function GET(req: Request, ctx: { params: Promise<{ series: string }> }) {
  const { series } = await ctx.params;
  const parsed = parseSeriesId(series);
  if (!parsed) return json({ error: "Unknown series. Use the id from /api/history/export/index." }, 404);
  const id = `${parsed.marketId}~${parsed.ticker}`;
  const yearRaw = new URL(req.url).searchParams.get("year");
  const year = yearRaw ? Number(yearRaw) : null;
  if (yearRaw && !Number.isInteger(year)) return json({ error: "year must be a number" }, 400);

  const meta = await readOhlcMeta(id);
  if (!meta) return json({ error: "This series is not stored yet.", id }, 404);
  if (year == null && meta.bars > CSV_FULL_MAX) {
    const origin = new URL(req.url).origin;
    return json({
      error: "This file is stored by year. Ask for one year.",
      id,
      years: meta.years,
      urls: meta.years.map((item) => `${origin}/api/history/export/${encodeURIComponent(id)}.csv?year=${item}`),
    }, 400);
  }
  const bars = year == null ? (await readOhlcBars(id)).bars : await readOhlcYear(id, year);
  const csv = barsToCsv(bars, meta.source, meta.contract ?? meta.ticker);
  const filename = year == null ? `${id}.csv` : `${id}-${year}.csv`;
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename.replace(/"/g, "")}"`,
      "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
