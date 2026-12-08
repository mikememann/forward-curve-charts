import { readStoredJson } from "@/lib/barStore";
import { FIRED_KEY, type FiredAlert } from "@/lib/alerts";
import { ingestKeyOk } from "@/lib/ingestAuth";
import { json } from "@/lib/http";
import { hydrateCloudflareSecrets } from "@/lib/runtimeEnv";

export const dynamic = "force-dynamic";

/** Fired alerts for the Chief of Staff poll. Same key as the X ingest. */
export async function GET(req: Request) {
  await hydrateCloudflareSecrets();
  if (!(await ingestKeyOk(req.headers.get("x-ingest-key")))) return json({ ok: false, error: "unauthorized" }, 401);
  const since = new URL(req.url).searchParams.get("since") ?? "";
  const sinceMs = Date.parse(since);
  const raw = await readStoredJson(FIRED_KEY);
  const fired = Array.isArray(raw) ? raw as FiredAlert[] : [];
  const alerts = fired.filter((row) => !Number.isFinite(sinceMs) || Date.parse(row.time) > sinceMs);
  return json({
    ok: true,
    alerts: alerts.map((row) => ({
      market: row.market,
      marketId: row.marketId,
      level: row.level,
      direction: row.direction,
      price: row.price,
      time: row.time,
      kind: row.kind,
    })),
  });
}
