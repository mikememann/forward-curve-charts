import { contractBackfillStatus } from "@/lib/contractArchive";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";

/** How far the per-contract daily history has got. Reads one index key. */
export async function GET() {
  const status = await contractBackfillStatus();
  return json(status);
}
