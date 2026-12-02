import "server-only";
import { readStoredJson, writeStoredJson } from "@/lib/barStore";
import { epicFamily, isRollingSlot, pickLiveEpic, searchTermFor, type EpicChoice } from "@/lib/igEpic";
import { igConfigured, loadMmWatchlist, searchIgMarkets } from "@/lib/ig";

const TTL_SEC = 12 * 3600;
const KEY = (family: string) => `ig:live-epic:v1:${family}`;

interface CachedEpic {
  epic: string;
  resolvedAt: number;
}

function readCache(raw: unknown, family: string, nowSec: number): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as { epic?: unknown; resolvedAt?: unknown };
  if (typeof row.epic !== "string" || typeof row.resolvedAt !== "number") return null;
  if (nowSec - row.resolvedAt >= TTL_SEC) return null;
  if (epicFamily(row.epic) !== family) return null;
  return row.epic;
}

/** Current Month slot for a catalog epic. Watchlist first, then market search. Cached for 12 hours. */
export async function resolveLiveEpic(catalogEpic: string, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  if (!isRollingSlot(catalogEpic) || !igConfigured()) return catalogEpic;
  const family = epicFamily(catalogEpic);
  const cached = readCache(await readStoredJson(KEY(family)), family, nowSec);
  if (cached) return cached;
  let watchlist: EpicChoice[] = [];
  try {
    const loaded = await loadMmWatchlist();
    watchlist = loaded.markets.map((row) => ({ epic: row.epic, expiry: row.expiry }));
  } catch {
    return catalogEpic;
  }
  let searched: EpicChoice[] = [];
  if (!watchlist.some((row) => epicFamily(row.epic) === family)) {
    const term = searchTermFor(catalogEpic);
    if (term) {
      try {
        searched = await searchIgMarkets(term);
      } catch {
        searched = [];
      }
    }
  }
  const epic = pickLiveEpic(catalogEpic, watchlist, searched, nowSec);
  const saved: CachedEpic = { epic, resolvedAt: nowSec };
  await writeStoredJson(KEY(family), saved);
  return epic;
}
