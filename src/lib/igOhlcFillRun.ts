import "server-only";
import { readStoredJson } from "@/lib/barStore";
import { IG_ARCHIVE_RESERVE } from "@/lib/igArchive";
import { readIgArchive } from "@/lib/igArchiveRun";
import { currentAllowance, fetchIgDailyLimit, igConfigured } from "@/lib/ig";
import { fillFlatTail, igOhlcMarket, recentFlatIndexes, sessionDay } from "@/lib/igOhlcFill";
import { resolveLiveEpic } from "@/lib/igRoll";
import type { Bar } from "@/lib/types";

const COCOA_EPIC = "CC.D.LCC.USS.IP";
const WHEAT_LIVE = "CO.D.W.MonthZ.IP";

export interface IgOhlcFillResult {
  bars: Bar[];
  filled: string[];
  missed: string[];
  points: number;
  epic: string | null;
}

/**
 * Fill the trailing close-only days from IG for cocoa and Chicago wheat.
 * Stored archive bars are used first. A network read is one short page, and only when
 * the allowance is above the 3,000 reserve. The archive cursor is not moved.
 */
export async function fillIgOhlcTail(marketId: string, ticker: string, bars: Bar[]): Promise<IgOhlcFillResult> {
  const kind = igOhlcMarket(marketId, ticker);
  const empty = { bars, filled: [] as string[], missed: [] as string[], points: 0, epic: null as string | null };
  if (!kind) return empty;
  const indexes = recentFlatIndexes(bars);
  if (!indexes.length) return empty;
  const tail = indexes.map((index) => bars[index]);
  const epic = kind === "cocoa" ? COCOA_EPIC : await wheatEpic();
  let igBars: Bar[] = [];
  if (kind === "wheat") igBars = (await readIgArchive(epic)).bars;
  const missing = tail.filter((bar) => !igBars.some((ig) => sessionDay(ig.time) === sessionDay(bar.time)));
  let points = 0;
  if (missing.length && igConfigured()) {
    const remaining = currentAllowance()?.remainingAllowance ?? (await storedRemaining());
    const span = Math.max(1, Math.ceil((Date.now() / 1000 - tail[0].time) / 86_400) + 1);
    const max = Math.min(10, Math.max(missing.length, span));
    if (remaining != null && remaining > IG_ARCHIVE_RESERVE + max) {
      try {
        const before = remaining;
        const got = await fetchIgDailyLimit(epic, max);
        const after = got.allowance?.remainingAllowance ?? null;
        points = before != null && after != null ? Math.max(0, before - after) : got.bars.length;
        igBars = igBars.concat(got.bars);
      } catch {
        /* The exchange bars stay. A later run can try the missing days again. */
      }
    }
  }
  const filled = fillFlatTail(bars, igBars);
  return { bars: filled.bars, filled: filled.filled, missed: filled.missed, points, epic };
}

async function wheatEpic(): Promise<string> {
  try {
    const live = await resolveLiveEpic("CO.D.W.Month1.IP");
    if (live && live !== "CO.D.W.Month1.IP") return live;
  } catch {
    /* The named live contract is the fallback. */
  }
  return WHEAT_LIVE;
}

async function storedRemaining(): Promise<number | null> {
  const raw = await readStoredJson("ig:allowance:v1");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const remaining = (raw as { remaining?: unknown }).remaining;
  return typeof remaining === "number" ? remaining : null;
}
