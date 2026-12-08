import { onCloudflare, readStoredJson, readStoredRaw, writeStoredJson } from "@/lib/barStore";
import { ACTIVE_KEY, FIRED_KEY, checkAlerts, type FiredAlert, type PriceAlert, type QuoteSnap } from "@/lib/alerts";
import { json } from "@/lib/http";
import { QUOTE_SNAPSHOT } from "@/lib/quotes";

export const dynamic = "force-dynamic";

/** Hourly check from the existing 15 * * * * cron. Writes only when something fires. */
export async function GET(req: Request) {
  if (onCloudflare() && req.headers.get("x-cf-cron") !== "1") return json({ ok: true, skipped: "not-scheduled" });
  const activeRaw = await readStoredJson(ACTIVE_KEY);
  const firedRaw = await readStoredJson(FIRED_KEY);
  const snap = await readStoredRaw(QUOTE_SNAPSHOT);
  const active = Array.isArray(activeRaw) ? activeRaw as PriceAlert[] : [];
  const fired = Array.isArray(firedRaw) ? firedRaw as FiredAlert[] : [];
  let quotes: QuoteSnap[] = [];
  if (snap && snap.startsWith("{")) {
    try {
      const parsed = JSON.parse(snap) as { quotes?: QuoteSnap[] };
      quotes = Array.isArray(parsed.quotes) ? parsed.quotes : [];
    } catch {
      quotes = [];
    }
  }
  const result = checkAlerts(active, fired, quotes, new Date().toISOString());
  if (result.changed) {
    await writeStoredJson(ACTIVE_KEY, result.active);
    await writeStoredJson(FIRED_KEY, result.fired);
  }
  return json({ ok: true, wrote: result.changed, fired: result.fired.length });
}
