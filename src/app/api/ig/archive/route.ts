import { igArchiveStatus } from "@/lib/igArchiveRun";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Per-epic archive progress. No credentials. */
export async function GET() {
  return json(await igArchiveStatus(), 200, "intraday");
}
