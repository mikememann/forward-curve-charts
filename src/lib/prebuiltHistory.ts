import "server-only";
import { readStoredJson, writeStoredJson } from "@/lib/barStore";
import { historyFromCache, yearsBack, type CachedHistory } from "@/lib/history";
import { findMarket } from "@/lib/marketModel";
import type { Bar } from "@/lib/types";

/**
 * One series per hourly run. The catalog and the main watchlist come first.
 * Contract and continuous are separate files because they are different tickers.
 */
export const HISTORY_JOBS: { id: string; mode: "contract" | "continuous" }[] = [
  { id: "brent", mode: "continuous" },
  { id: "brent", mode: "contract" },
  { id: "cocoa", mode: "contract" },
  { id: "ttf", mode: "contract" },
  { id: "wheat", mode: "continuous" },
  { id: "wheat", mode: "contract" },
  { id: "sugar", mode: "contract" },
  { id: "gold", mode: "continuous" },
  { id: "gbpusd", mode: "contract" },
  { id: "corn", mode: "continuous" },
  { id: "corn", mode: "contract" },
  { id: "wti", mode: "continuous" },
  { id: "wti", mode: "contract" },
  { id: "ftse", mode: "contract" },
  { id: "nvda", mode: "contract" },
  { id: "bp", mode: "contract" },
  { id: "gbpeur", mode: "contract" },
  { id: "gbpzar", mode: "contract" },
  { id: "us-cocoa", mode: "continuous" },
  { id: "sugar-11", mode: "continuous" },
  { id: "robusta", mode: "contract" },
  { id: "eurusd", mode: "contract" },
];

const CURSOR = "pre:v1:cursor";

export function prebuiltKey(id: string, ticker: string, strip: string): string {
  return `pre:v1:${id}:${strip || "front"}:${ticker}`;
}

export function historyFingerprint(bars: Bar[]): string {
  const first = bars[0];
  const last = bars[bars.length - 1];
  return `${bars.length}:${first?.time ?? 0}:${last?.time ?? 0}:${last?.close ?? 0}`;
}

export interface PrebuiltSeries extends CachedHistory {
  contractLabel: string | null;
  fp: string;
}

export async function readPrebuilt(id: string, ticker: string, strip: string): Promise<PrebuiltSeries | null> {
  const raw = await readStoredJson(prebuiltKey(id, ticker, strip));
  const hist = historyFromCache(raw);
  if (!hist) return null;
  const row = raw as { contractLabel?: unknown; fp?: unknown };
  return {
    ...hist,
    contractLabel: typeof row.contractLabel === "string" ? row.contractLabel : null,
    fp: typeof row.fp === "string" ? row.fp : historyFingerprint(hist.bars),
  };
}

/** Returns false when the stored series already matches, so the daily write budget is kept. */
export async function savePrebuilt(
  id: string,
  ticker: string,
  strip: string,
  series: CachedHistory & { contractLabel: string | null },
): Promise<boolean> {
  const fp = historyFingerprint(series.bars);
  const current = await readPrebuilt(id, ticker, strip);
  if (current && current.fp === fp) return false;
  await writeStoredJson(prebuiltKey(id, ticker, strip), { ...series, fp });
  return true;
}

export async function takeHistoryJob(): Promise<{ id: string; mode: "contract" | "continuous"; index: number; ticker: string } | null> {
  const raw = await readStoredJson(CURSOR);
  const index = raw && typeof raw === "object" && !Array.isArray(raw) && typeof (raw as { index?: unknown }).index === "number"
    ? (raw as { index: number }).index
    : 0;
  const job = HISTORY_JOBS[index % HISTORY_JOBS.length];
  const market = findMarket(job.id);
  if (!market) {
    await writeStoredJson(CURSOR, { index: index + 1 });
    return null;
  }
  const ticker = job.mode === "continuous" && market.continuous ? market.continuous : market.ticker;
  return { ...job, index, ticker };
}

export async function advanceHistoryCursor(index: number): Promise<void> {
  await writeStoredJson(CURSOR, { index: index + 1 });
}

export function depthNote(bars: Bar[], now = Math.floor(Date.now() / 1000)): string | null {
  if (!bars.length) return null;
  const years = yearsBack(bars, now);
  if (years >= 9) return null;
  const start = new Date(bars[0].time * 1000).toISOString().slice(0, 10);
  return `This daily history starts ${start} (${years.toFixed(1)} years). A full file is about 10 years where the source has it.`;
}
