import { allowKvWrites, onCloudflare } from "@/lib/barStore";
import { cronShouldRun } from "@/lib/cachePolicy";
import { json } from "@/lib/http";
import { NEWS_SHARDS } from "@/lib/newsFeeds";
import { newsShard } from "@/lib/newsParse";
import { runNewsShard } from "@/lib/newsRun";
import { hydrateCloudflareSecrets } from "@/lib/runtimeEnv";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

/**
 * One shard of headline RSS. The schedule fires on both sides of BST, and
 * this route runs only when London local time is 08, 12 or 16.
 * `?shard=0&force=1` with the cron header runs one shard immediately.
 */
export async function GET(req: Request) {
  await hydrateCloudflareSecrets();
  if (onCloudflare() && req.headers.get("x-cf-cron") !== "1") return json({ ok: true, skipped: "not-scheduled" });
  if (!cronShouldRun(process.env.VERCEL_ENV)) return json({ ok: true, skipped: "not-production" });
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) return json({ ok: false, error: "unauthorized" }, 401);
  allowKvWrites(true);
  const url = new URL(req.url);
  const force = url.searchParams.get("force") === "1";
  const requested = url.searchParams.get("shard");
  const now = new Date();
  const scheduled = newsShard(now);
  const shard = requested == null ? scheduled : Number(requested);
  if (!force && scheduled == null) {
    return json({ ok: true, skipped: "not-london-hour", utc: now.toISOString() });
  }
  if (requested != null && scheduled != null && shard !== scheduled && !force) {
    return json({ ok: true, skipped: "other-shard", shard: scheduled });
  }
  if (shard == null || !Number.isInteger(shard) || shard < 0 || shard >= NEWS_SHARDS) {
    return json({ ok: false, error: "shard must be 0 to 5" }, 400);
  }
  const result = await runNewsShard(shard, now);
  return json({ ok: true, ...result });
}
