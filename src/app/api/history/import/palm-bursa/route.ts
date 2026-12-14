import { allowKvWrites } from "@/lib/barStore";
import { cronShouldRun } from "@/lib/cachePolicy";
import { json } from "@/lib/http";
import { palmImportKeyOk } from "@/lib/ingestAuth";
import { importPalmCsv } from "@/lib/palmBursa";
import { hydrateCloudflareSecrets } from "@/lib/runtimeEnv";

export const dynamic = "force-dynamic";

/**
 * Append Bursa palm daily bars from a CSV: date,open,high,low,close (MYR/t).
 * Days already stored from the IG snapshot are skipped.
 * POST the file with header x-palm-import-key set to the PALM_IMPORT_KEY Worker secret.
 * A copied x-cf-cron header is not accepted. The same columns can be committed in src/data/palmBursaBackfill.ts.
 */
export async function POST(req: Request) {
  await hydrateCloudflareSecrets();
  if (!(await palmImportKeyOk(req.headers.get("x-palm-import-key")))) return json({ ok: false, error: "unauthorized" }, 401);
  if (!cronShouldRun(process.env.VERCEL_ENV)) return json({ ok: true, skipped: "not-production" });
  allowKvWrites(true);
  const text = await req.text();
  if (text.length > 1_000_000) return json({ ok: false, error: "CSV is too large" }, 413);
  const result = await importPalmCsv(text);
  return json({ ok: true, ...result });
}
