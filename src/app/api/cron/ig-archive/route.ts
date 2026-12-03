import { json } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 5;

/** Kept so an old schedule cannot start a backfill. The daily cron owns this work. */
export async function GET() {
  return json({ ok: true, skipped: "moved to /api/cron/daily" });
}
