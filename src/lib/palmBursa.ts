import "server-only";
import { PALM_IG_EPIC } from "@/config/approvedIg";
import { PALM_BACKFILL_CSV } from "@/data/palmBursaBackfill";
import { igConfigured, readIgMarketSnapshot } from "@/lib/ig";
import { readOhlcBars, saveOhlc } from "@/lib/ohlcDb";
import { seriesId } from "@/lib/ohlcStore";
import { decidePalmSnapshot, mergePalmBars, parsePalmCsv } from "@/lib/palmSnapshot";
import type { Bar } from "@/lib/types";

const PALM_ID = "palm-bursa";

export interface PalmStep {
  bars: Bar[];
  fetched: string;
  day: string | null;
  marketStatus: string | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  addedImport: number;
  skippedSnapshot: number;
}

/**
 * One Bursa session from the live IG market snapshot. No /prices request, so the
 * history allowance stays put. A committed CSV is merged first and cannot replace a snapshot day.
 */
export async function stepPalm(existing: Bar[], now = new Date()): Promise<PalmStep> {
  const imported = parsePalmCsv(PALM_BACKFILL_CSV);
  if (!PALM_IG_EPIC || !igConfigured()) {
    const merged = mergePalmBars(existing, imported, null);
    return pack(merged.bars, "palm-skipped", null, null, merged.addedImport, merged.skippedSnapshot);
  }
  let shot;
  try {
    shot = await readIgMarketSnapshot(PALM_IG_EPIC);
  } catch {
    const merged = mergePalmBars(existing, imported, null);
    return pack(merged.bars, "palm-skipped", null, null, merged.addedImport, merged.skippedSnapshot);
  }
  const decision = decidePalmSnapshot(shot, now, existing);
  const merged = mergePalmBars(existing, imported, decision.bar);
  const fetched = decision.bar ? "palm-snapshot" : merged.addedImport ? "palm-import" : decision.reason;
  return pack(merged.bars, fetched, decision.day, shot.marketStatus, merged.addedImport, merged.skippedSnapshot, decision.bar);
}

export async function importPalmCsv(text: string): Promise<{ added: number; skippedSnapshot: number; bars: number; from: string | null; to: string | null; wrote: boolean }> {
  const id = seriesId(PALM_ID, PALM_IG_EPIC);
  const stored = await readOhlcBars(id);
  const imported = parsePalmCsv(text);
  const merged = mergePalmBars(stored.bars, imported, null);
  const wrote = merged.addedImport > 0
    ? (await saveOhlc({
        id,
        marketId: PALM_ID,
        name: "Bursa palm oil",
        ticker: PALM_IG_EPIC,
        source: stored.bars.some((bar) => bar.ohlcSource === "snapshot") ? "IG snapshot" : "Imported CSV",
        contract: PALM_IG_EPIC,
        units: "MYR/t",
      }, merged.bars)) > 0
    : false;
  const first = merged.bars[0]?.time ?? null;
  const last = merged.bars[merged.bars.length - 1]?.time ?? null;
  return {
    added: merged.addedImport,
    skippedSnapshot: merged.skippedSnapshot,
    bars: merged.bars.length,
    from: first ? new Date(first * 1000).toISOString().slice(0, 10) : null,
    to: last ? new Date(last * 1000).toISOString().slice(0, 10) : null,
    wrote,
  };
}

function pack(bars: Bar[], fetched: string, day: string | null, marketStatus: string | null, addedImport: number, skippedSnapshot: number, snapshot: Bar | null = null): PalmStep {
  return {
    bars,
    fetched,
    day,
    marketStatus,
    open: snapshot?.open ?? null,
    high: snapshot?.high ?? null,
    low: snapshot?.low ?? null,
    close: snapshot?.close ?? null,
    addedImport,
    skippedSnapshot,
  };
}
