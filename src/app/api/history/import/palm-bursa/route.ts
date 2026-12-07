import { allowKvWrites, onCloudflare } from "@/lib/barStore";
import { cronShouldRun } from "@/lib/cachePolicy";
import { json } from "@/lib/http";
import { importPalmCsv } from "@/lib/palmBursa";
import { hydrateCloudflareSecrets } from "@/lib/runtimeEnv";

export const dynamic = "force-dynamic";

/**
 * Append Bursa palm daily bars from a CSV: date,open,high,low,close (MYR/t).
 * Days already stored from the IG snapshot are skipped.
 * POST the file with header x-cf-cron: 1. The same columns can be committed in src/data/palmBursaBackfill.ts.
 */
export async function POST(req: Request) {
  await hydrateCloudflareSecrets();
  if (onCloudflare() && req.headers.get("x-cf-cron") !== "1") return json({ ok: false, error: "unauthorized" }, 401);
  if (!cronShouldRun(process.env.VERCEL_ENV)) return json({ ok: true, skipped: "not-production" });
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) return json({ ok: false, error: "unauthorized" }, 401);
  allowKvWrites(true);
  const text = await req.text();
  if (text.length > 1_000_000) return json({ ok: false, error: "CSV is too large" }, 413);
  const result = await importPalmCsv(text);
  return json({ ok: true, ...result });
}
