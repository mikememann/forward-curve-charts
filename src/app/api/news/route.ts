import { marketNames } from "@/lib/newsFeeds";
import { readNews } from "@/lib/newsRun";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Headlines already stored. This route does not fetch. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const market = url.searchParams.get("market")?.slice(0, 40) ?? "";
  const source = url.searchParams.get("source")?.slice(0, 60).toLowerCase() ?? "";
  const q = url.searchParams.get("q")?.slice(0, 60).toLowerCase() ?? "";
  const file = await readNews();
  const items = file.items.filter((item) => {
    if (market && item.marketId !== market) return false;
    if (source && item.source.toLowerCase() !== source) return false;
    if (q && !`${item.title} ${item.snippet} ${item.source}`.toLowerCase().includes(q)) return false;
    return true;
  });
  const counts: Record<string, number> = {};
  for (const item of file.items) counts[item.marketId] = (counts[item.marketId] ?? 0) + 1;
  return NextResponse.json(
    {
      refreshedAt: file.refreshedAt,
      ig: file.ig,
      markets: marketNames().map((marketRow) => ({ ...marketRow, count: counts[marketRow.id] ?? 0 })),
      items,
    },
    {
      headers: {
        "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
        "Access-Control-Allow-Origin": "*",
      },
    },
  );
}
