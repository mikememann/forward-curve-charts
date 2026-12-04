import { json } from "@/lib/http";
import { readCatalog } from "@/lib/ohlcDb";

export const dynamic = "force-dynamic";

/** Series ids, names and bar counts for a backup. No prices and no credentials. */
export async function GET() {
  const series = (await readCatalog()).map((row) => ({ id: row.id, name: row.name, bars: row.bars }));
  return json({ series }, 200, "catalog");
}
