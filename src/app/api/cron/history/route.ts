import { allowKvWrites, onCloudflare } from "@/lib/barStore";
import { cronShouldRun } from "@/lib/cachePolicy";
import { json } from "@/lib/http";
import { buildDailyHistory, mergeStoredIgArchive } from "@/lib/longHistory";
import { findMarket } from "@/lib/marketModel";
import { advanceHistoryCursor, savePrebuilt, takeHistoryJob } from "@/lib/prebuiltHistory";
import { yearsBack } from "@/lib/history";
import { hydrateCloudflareSecrets } from "@/lib/runtimeEnv";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

/**
 * One series per run, hourly. The free file and the stored IG archive are joined.
 * No IG price request is made here.
 */
export async function GET(req: Request) {
  await hydrateCloudflareSecrets();
  const cloudflare = onCloudflare();
  if (cloudflare && req.headers.get("x-cf-cron") !== "1") return json({ ok: true, skipped: "not-scheduled" });
  if (!cronShouldRun(process.env.VERCEL_ENV)) return json({ ok: true, skipped: "not-production" });
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) return json({ ok: false, error: "unauthorized" }, 401);
  allowKvWrites(true);
  const url = new URL(req.url);
  const only = url.searchParams.get("id");
  const mode = url.searchParams.get("mode") === "continuous" ? "continuous" : "contract";
  const job = only
    ? { id: only, mode: mode as "contract" | "continuous", index: -1, ticker: "" }
    : await takeHistoryJob();
  if (!job) return json({ ok: true, skipped: "no-market" });
  if (only) {
    const named = findMarket(only);
    if (!named) return json({ ok: false, error: "unknown market", id: only }, 404);
    job.ticker = mode === "continuous" && named.continuous ? named.continuous : named.ticker;
  }
  const market = findMarket(job.id);
  if (!market) {
    await advanceHistoryCursor(job.index);
    return json({ ok: false, error: "unknown market", id: job.id });
  }
  try {
    const built = await buildDailyHistory({ market, ticker: job.ticker, source: "free", strip: "front", depth: "full" });
    const warnings = [...built.warnings];
    const bars = await mergeStoredIgArchive(market, built.bars, warnings, built.sourceLabel);
    const wrote = await savePrebuilt(job.id, job.ticker, "front", {
      bars,
      freeLabel: built.sourceLabel,
      sourceLabel: built.sourceLabel,
      warnings,
      units: built.units,
      continuousNote: warnings.find((line) => line.includes("back-adjusted")) ?? null,
      exchangeName: built.exchangeName,
      currency: built.currency,
      shortName: built.shortName,
      savedAt: Math.floor(Date.now() / 1000),
      infoNote: built.infoNote,
      splice: built.splice,
      contractLabel: built.contractLabel,
    });
    if (!only) await advanceHistoryCursor(job.index);
    const first = bars[0]?.time ?? null;
    const last = bars[bars.length - 1]?.time ?? null;
    return json({
      ok: true,
      id: job.id,
      mode: job.mode,
      ticker: job.ticker,
      bars: bars.length,
      from: first ? new Date(first * 1000).toISOString().slice(0, 10) : null,
      to: last ? new Date(last * 1000).toISOString().slice(0, 10) : null,
      years: Number(yearsBack(bars, Math.floor(Date.now() / 1000)).toFixed(1)),
      wrote,
    });
  } catch (e) {
    if (!only) await advanceHistoryCursor(job.index);
    return json({ ok: false, id: job.id, ticker: job.ticker, error: e instanceof Error ? e.message : "build failed" }, 500);
  }
}
