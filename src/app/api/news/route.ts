import { marketNames } from "@/lib/newsFeeds";
import { presentNews } from "@/lib/newsParse";
import { readNewsMarket, readNewsPage } from "@/lib/newsRun";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
  "Access-Control-Allow-Origin": "*",
};

/** One market, or one page of the short feed. This does not parse every shard. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const market = url.searchParams.get("market")?.slice(0, 40) ?? "";
  const source = url.searchParams.get("source")?.slice(0, 60).toLowerCase() ?? "";
  const q = url.searchParams.get("q")?.slice(0, 60).toLowerCase() ?? "";
  const page = Math.max(0, Number(url.searchParams.get("page") ?? "0") || 0);
  const limit = Math.min(80, Math.max(1, Number(url.searchParams.get("limit") ?? "40") || 40));
  const file = market ? await readNewsMarket(market) : await readNewsPage(page, limit);
  const items = presentNews(file.items.filter((item) => {
    if (source && item.source.toLowerCase() !== source) return false;
    if (q && !`${item.title} ${item.snippet} ${item.source}`.toLowerCase().includes(q)) return false;
    return true;
  }));
  const counts: Record<string, number> = "counts" in file ? file.counts as Record<string, number> : { [market]: items.length };
  return NextResponse.json(
    {
      refreshedAt: file.refreshedAt,
      ig: null,
      more: "more" in file ? file.more : false,
      markets: marketNames().map((marketRow) => ({ ...marketRow, count: counts[marketRow.id] ?? 0 })),
      items,
    },
    { headers: HEADERS },
  );
}
