import { json } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 5;

/** Kept so an old schedule cannot fetch COT. The Friday daily cron owns this work. */
export async function GET() {
  return json({ ok: true, skipped: "moved to /api/cron/daily" });
}
