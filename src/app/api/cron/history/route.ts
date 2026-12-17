import { allowKvWrites, kvBudgetBlocks, onCloudflare } from "@/lib/barStore";
import { runContractCron } from "@/lib/contractArchive";
import { contractBackfillHour } from "@/lib/contractPlan";
import { cronShouldRun } from "@/lib/cachePolicy";
import { PALM_IG_EPIC } from "@/config/approvedIg";
import { backfillSugarEpic } from "@/lib/igArchiveRun";
import { browseIgNavigation, lookupIgMarket, probeIgDaily, searchIgMarkets } from "@/lib/ig";
import { json } from "@/lib/http";
import { rebuildOhlcIndex, repairFxWick, repairOhlcRange, writeChartReady } from "@/lib/ohlcDb";
import { runOhlcUpdate } from "@/lib/ohlcJob";
import { palmScheduledHour } from "@/lib/palmSnapshot";
import { kvWritesPaused } from "@/lib/ohlcStore";
import { hydrateCloudflareSecrets } from "@/lib/runtimeEnv";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

/**
 * One series per run, at minute 15. Copies a prebuilt file once, then fetches
 * only the days after the last stored bar. A shorter source cannot shrink the file.
 * 16:15 UTC is 00:15 in Kuala Lumpur, after the Bursa close, so that hour saves the palm snapshot.
 */
export async function GET(req: Request) {
  await hydrateCloudflareSecrets();
  if (onCloudflare() && req.headers.get("x-cf-cron") !== "1") return json({ ok: true, skipped: "not-scheduled" });
  if (!cronShouldRun(process.env.VERCEL_ENV)) return json({ ok: true, skipped: "not-production" });
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) return json({ ok: false, error: "unauthorized" }, 401);
  allowKvWrites(true);
  const url = new URL(req.url);
  if (url.searchParams.get("igsugar") === "1") {
    const filled = await backfillSugarEpic({ maxPages: 4 });
    return json({ ok: filled.ok, sugar: filled });
  }
  const igprobe = url.searchParams.get("igprobe");
  if (igprobe != null) {
    const epic = igprobe.trim().slice(0, 40);
    if (!epic) return json({ ok: false, error: "epic is required" }, 400);
    const shape = await probeIgDaily(epic);
    return json({ ok: true, ...shape });
  }
  const iglookup = url.searchParams.get("iglookup");
  if (iglookup != null) {
    const epics = iglookup.split(",").map((item) => item.trim()).filter(Boolean).slice(0, 8);
    const markets = [];
    for (const epic of epics) markets.push(await lookupIgMarket(epic));
    return json({ ok: true, markets });
  }
  const ignav = url.searchParams.get("ignav");
  if (ignav != null) {
    try {
      const tree = await browseIgNavigation(ignav === "root" ? null : ignav.slice(0, 40));
      return json({ ok: true, nodes: tree.nodes.slice(0, 40), markets: tree.markets.slice(0, 40) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "navigation failed";
      return json({ ok: false, error: message.slice(0, 180) }, 502);
    }
  }
  const igSearch = url.searchParams.get("igsearch")?.trim() ?? "";
  if (igSearch) {
    const markets = await searchIgMarkets(igSearch.slice(0, 40));
    return json({
      ok: true,
      markets: markets.slice(0, 20).map((row) => ({ epic: row.epic, name: row.name, expiry: row.expiry })),
    });
  }
  if (
    (url.searchParams.get("index") === "1" || url.searchParams.get("repair") === "1" || url.searchParams.get("fxwick") === "1" || url.searchParams.get("ready"))
    && await kvBudgetBlocks()
  ) {
    return json({ ok: true, skipped: "kv-write-budget", cap: 700 });
  }
  if (url.searchParams.get("index") === "1") {
    const index = await rebuildOhlcIndex();
    return json({ ok: true, index });
  }
  if (url.searchParams.get("repair") === "1") {
    const repairId = url.searchParams.get("id");
    const repairTicker = url.searchParams.get("ticker");
    if (!repairId || !repairTicker) return json({ ok: false, error: "id and ticker are required" }, 400);
    const repaired = await repairOhlcRange(repairId, repairTicker);
    return json({ ok: true, ...repaired });
  }
  if (url.searchParams.get("fxwick") === "1") {
    const repairId = url.searchParams.get("id");
    const repairTicker = url.searchParams.get("ticker");
    if (repairId !== "gbpaed" || repairTicker !== "GBPAED=X") return json({ ok: false, error: "id and ticker must be gbpaed" }, 400);
    const repaired = await repairFxWick(repairId, repairTicker);
    return json({ ok: true, ...repaired });
  }
  const readyId = url.searchParams.get("ready");
  if (readyId) {
    const ticker = url.searchParams.get("ticker");
    if (!ticker) return json({ ok: false, error: "ticker is required" }, 400);
    const wrote = await writeChartReady(readyId, ticker);
    return json({ ok: true, ready: readyId, ticker, wrote });
  }
  if (kvWritesPaused()) return json({ ok: true, skipped: "kv-write-pause", until: "2026-12-05T00:00:00Z" });
  if (await kvBudgetBlocks()) return json({ ok: true, skipped: "kv-write-budget", cap: 700 });
  if (!url.searchParams.get("id") && contractBackfillHour(new Date())) {
    const step = await runContractCron("backfill");
    if (step.action === "discover" || step.action === "backfill") return json({ ok: true, contracts: step });
  }
  const id = url.searchParams.get("id");
  const dry = url.searchParams.get("dry") === "1";
  const palmHour = !id && palmScheduledHour(new Date());
  const result = await runOhlcUpdate(
    id || palmHour
      ? { marketId: palmHour ? "palm-bursa" : id!, mode: url.searchParams.get("mode"), ticker: palmHour ? PALM_IG_EPIC : url.searchParams.get("ticker"), dry }
      : undefined,
  );
  return json(result, result.ok ? 200 : 500);
}
