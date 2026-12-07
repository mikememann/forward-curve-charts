import "server-only";
import { PALM_IG_EPIC } from "@/config/approvedIg";
import { readStoredJson } from "@/lib/barStore";
import { IG_ARCHIVE_RESERVE } from "@/lib/igArchive";
import { currentAllowance, fetchIgDailyBetween, fetchIgDailyLimit, igConfigured } from "@/lib/ig";
import { mergePermanent } from "@/lib/ohlcStore";
import type { Bar } from "@/lib/types";

/** First seed. One page, no follow-on pages, and never through the 06:00 archive rotation. */
export const PALM_SEED_POINTS = 200;
const PALM_TAIL_POINTS = 5;

export async function stepPalm(existing: Bar[]): Promise<{ bars: Bar[]; fetched: string; points: number }> {
  if (!PALM_IG_EPIC || !igConfigured()) {
    return { bars: existing, fetched: "palm-skipped", points: 0 };
  }
  const max = existing.length ? PALM_TAIL_POINTS : PALM_SEED_POINTS;
  const remaining = currentAllowance()?.remainingAllowance ?? (await storedRemaining());
  if (remaining == null || remaining <= IG_ARCHIVE_RESERVE + max) {
    return { bars: existing, fetched: "palm-reserve", points: 0 };
  }
  let got = await fetchIgDailyLimit(PALM_IG_EPIC, max, PALM_SEED_POINTS);
  if (!got.bars.length && !existing.length && remaining > IG_ARCHIVE_RESERVE + max) {
    const dated = await fetchIgDailyBetween(PALM_IG_EPIC, max, "2024-01-01T00:00:00", new Date().toISOString().slice(0, 19));
    if (dated.bars.length) got = dated;
  }
  const after = got.allowance?.remainingAllowance ?? null;
  const points = after == null ? got.bars.length : Math.max(0, remaining - after);
  const merged = mergePermanent(existing, got.bars);
  return { bars: merged.bars, fetched: existing.length ? "palm-tail" : "palm-seed", points };
}

async function storedRemaining(): Promise<number | null> {
  const raw = await readStoredJson("ig:allowance:v1");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const remaining = (raw as { remaining?: unknown }).remaining;
  return typeof remaining === "number" ? remaining : null;
}
