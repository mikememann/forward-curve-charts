import { json } from "@/lib/http";
import { catalogPublic, readCatalog } from "@/lib/ohlcDb";

export const dynamic = "force-dynamic";

/** Read-only list of the permanent daily files. */
export async function GET() {
  const series = catalogPublic(await readCatalog());
  return json({ series }, 200, "catalog");
}
