import { runIgArchive } from "@/lib/igArchiveRun";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 06:00 UTC, early morning in the UK. Walks IG daily history backwards until each epic is archived. */
export async function GET() {
  const result = await runIgArchive();
  return json(result, result.ok ? 200 : 500);
}
