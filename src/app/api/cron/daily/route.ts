import { cronShouldRun } from "@/lib/cachePolicy";
import { refreshTtfCot } from "@/lib/cot";
import { json } from "@/lib/http";
import { runIgArchive } from "@/lib/igArchiveRun";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

/**
 * One production job, 06:00 UTC. Archive gets at most 15s.
 * Friday also stores the new TTF COT week. Preview deployments do nothing.
 */
export async function GET(req: Request) {
  if (!cronShouldRun(process.env.VERCEL_ENV)) {
    return json({ ok: true, skipped: "not-production" });
  }
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }
  const archive = await runIgArchive({ timeBudgetMs: 15_000 });
  let cot: { weeks: number; latest: number | null } | null = null;
  if (new Date().getUTCDay() === 5) {
    const bars = await refreshTtfCot();
    cot = { weeks: bars.length, latest: bars.at(-1)?.time ?? null };
  }
  return json({ ok: archive.ok, archive, cot });
}
