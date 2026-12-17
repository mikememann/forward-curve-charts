import { bucket } from "@/lib/aggregate";
import { stitchByDay } from "@/lib/history";
import type { Bar } from "@/lib/types";

/** Leave this many weekly points for ordinary chart loads. */
export const IG_ARCHIVE_RESERVE = 3000;
/** Points asked from IG in one backwards page. */
export const IG_ARCHIVE_PAGE = 200;
/** London sugar backfill stops here so a chart fill cannot spend the rest of the week. */
export const SUGAR_IG_FLOOR = 4500;
/** Recent bars for a contract that has just rolled. Not a historical backfill. */
export const IG_ROLL_PAGE = 20;

const PRIORITY = ["cocoa", "sugar", "brent", "wti", "ttf", "hh", "wheat", "corn", "robusta", "gold"];

export interface IgMarketRef {
  id: string;
  name: string;
  epic: string;
}

/** Don't probe IG again when a fresh reading is already under the reserve. Re-check after 20 hours in case the week reset. */
export function allowanceDecision(remaining: number | null, updatedAt: number, nowSec: number): "stop" | "probe" | "run" {
  if (remaining == null) return "probe";
  const fresh = nowSec - updatedAt < 20 * 3600;
  if (remaining <= IG_ARCHIVE_RESERVE && fresh) return "stop";
  if (!fresh) return "probe";
  return "run";
}

export function archivePageSize(remaining: number | null, reserve = IG_ARCHIVE_RESERVE, page = IG_ARCHIVE_PAGE): number {
  if (remaining == null || remaining <= reserve) return 0;
  return Math.min(page, remaining - reserve);
}

export function rollPageSize(remaining: number | null): number {
  return Math.min(IG_ROLL_PAGE, archivePageSize(remaining));
}

/** One sugar page, or zero once the remaining allowance is at the sugar floor. */
export function sugarArchivePage(remaining: number | null, floor = SUGAR_IG_FLOOR, page = IG_ARCHIVE_PAGE): number {
  return archivePageSize(remaining, floor, page);
}

/**
 * The one daily page should fill an archive that has no bars before it
 * rewrites a file that already has them. A known large file can be deferred.
 */
export function preferEmptyArchive<T extends { epic: string }>(targets: T[], deferEpic?: string): T[] {
  if (!deferEpic) return targets;
  return [...targets.filter((row) => row.epic !== deferEpic), ...targets.filter((row) => row.epic === deferEpic)];
}

/** Live roll epics are fetched first, and only for a short recent window. */
export function archiveTargets<T extends { id: string; epic: string }>(
  catalog: T[],
  live: T[],
): (T & { recentOnly: boolean })[] {
  const rows = catalog.map((row) => ({ ...row, recentOnly: false }));
  const seen = new Set(rows.map((row) => row.epic));
  for (const row of live) {
    if (!row.epic || seen.has(row.epic)) continue;
    seen.add(row.epic);
    rows.push({ ...row, recentOnly: true });
  }
  const rank = (id: string) => {
    const index = PRIORITY.indexOf(id);
    return index === -1 ? PRIORITY.length : index;
  };
  return rows.sort((a, b) => Number(b.recentOnly) - Number(a.recentOnly) || rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
}

export function sortIgMarkets<T extends { id: string }>(rows: T[]): T[] {
  const rank = (id: string) => {
    const index = PRIORITY.indexOf(id);
    return index === -1 ? PRIORITY.length : index;
  };
  return [...rows].sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
}

export function formatIgStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T00:00:00`;
}

/** IG `to` timestamp: the UTC day before the earliest bar already kept. */
export function archiveCursor(earliestUnix: number): string {
  const d = new Date(earliestUnix * 1000);
  d.setUTCDate(d.getUTCDate() - 1);
  d.setUTCHours(0, 0, 0, 0);
  return formatIgStamp(d);
}

/** About 150 calendar days, so a daily bar every day stays inside one allowance page. */
export function windowBefore(cursor: string, days = 150): { from: string; to: string } {
  const to = new Date(`${cursor}Z`);
  const from = new Date(to.getTime() - days * 86_400_000);
  return { from: formatIgStamp(from), to: cursor };
}

export function isoDay(unix: number): string {
  return new Date(unix * 1000).toISOString().slice(0, 10);
}

/** Incoming bars replace the same London day. Nothing already stored is dropped. */
export function mergeArchive(existing: Bar[], incoming: Bar[]): Bar[] {
  return stitchByDay(existing, incoming);
}

export function extendedEarlier(before: Bar[], after: Bar[]): boolean {
  const next = after[0]?.time;
  if (next == null) return false;
  const prev = before[0]?.time;
  if (prev == null) return true;
  return next < prev - 12 * 3600;
}

export function weeklyFromDaily(bars: Bar[]): Bar[] {
  return bucket(bars, "1w");
}
