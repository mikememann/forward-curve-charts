import "server-only";
import { joinRoll } from "@/lib/igEpic";
import { currentAllowance, loadIgBars } from "@/lib/ig";
import { readIgArchive } from "@/lib/igArchiveRun";
import { resolveLiveEpic } from "@/lib/igRoll";
import type { IgAllowance } from "@/lib/igParse";
import type { Bar } from "@/lib/types";

export interface RolledIg {
  bars: Bar[];
  epic: string;
  previousEpic: string | null;
  rollUnix: number | null;
  allowance: IgAllowance | null;
  fromArchive: boolean;
  deep: boolean;
}

/**
 * Daily history keeps the archived previous contract, then the live contract.
 * Intraday uses a cached old series when one exists and does not fetch it again.
 */
export async function loadRolledIgBars(
  catalogEpic: string,
  timeframe: "15m" | "1h" | "1d",
  want: number,
  opts?: { allowDeep?: boolean; archiveOnly?: boolean },
): Promise<RolledIg> {
  const epic = await resolveLiveEpic(catalogEpic);
  const previousEpic = epic === catalogEpic ? null : catalogEpic;
  let oldBars: Bar[] = [];
  if (previousEpic) {
    oldBars = timeframe === "1d"
      ? (await readIgArchive(previousEpic)).bars
      : (await loadIgBars(previousEpic, timeframe, want, { cacheOnly: true })).bars;
  }
  const archived = timeframe === "1d" ? await readIgArchive(epic) : null;
  let next = archived?.bars ?? [];
  let fromArchive = next.length > 0;
  let deep = fromArchive;
  let allowance = currentAllowance();
  if (!next.length && !opts?.archiveOnly) {
    const loaded = await loadIgBars(epic, timeframe, want, { allowDeep: opts?.allowDeep ?? true });
    next = loaded.bars;
    allowance = loaded.allowance ?? allowance;
    fromArchive = false;
    deep = loaded.deep;
  }
  const joined = joinRoll(oldBars, next);
  if (joined.rollUnix != null) deep = true;
  return { bars: joined.bars, epic, previousEpic, rollUnix: joined.rollUnix, allowance, fromArchive, deep };
}
