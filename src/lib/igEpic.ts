import type { Bar } from "@/lib/types";

/** IG future epics encode the contract slot as MonthN or MonthZ. The catalog stores one slot; the watchlist rolls. */
const SLOT = /\.Month[A-Za-z0-9]+\.IP$/i;

export function isRollingSlot(epic: string): boolean {
  return SLOT.test(epic);
}

export function epicFamily(epic: string): string {
  return epic.replace(SLOT, ".IP");
}

export function searchTermFor(epic: string): string | null {
  const root = epic.split(".")[2] ?? "";
  return root.length >= 4 ? root : null;
}

const MONTHS: Record<string, number> = {
  JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
  JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11,
};

/** "JAN-27" is the middle of that month, in seconds. DFB and other labels are not expiries. */
export function expiryUnix(expiry: string | null): number | null {
  if (!expiry) return null;
  const match = /^([A-Z]{3})-(\d{2})$/.exec(expiry.trim().toUpperCase());
  if (!match || MONTHS[match[1]] == null) return null;
  return Math.floor(Date.UTC(2000 + Number(match[2]), MONTHS[match[1]], 15) / 1000);
}

export interface EpicChoice {
  epic: string;
  expiry: string | null;
}

function chooseFront(rows: EpicChoice[], nowSec: number): string {
  const dated = rows.flatMap((row) => {
    const expiry = expiryUnix(row.expiry);
    return expiry == null ? [] : [{ epic: row.epic, expiry }];
  });
  if (dated.length) {
    const live = dated.filter((row) => row.expiry >= nowSec - 25 * 86_400).sort((a, b) => a.expiry - b.expiry);
    if (live.length) return live[0].epic;
    return dated.sort((a, b) => b.expiry - a.expiry)[0].epic;
  }
  return rows[0].epic;
}

/** Watchlist first, then market search. A DFB epic is returned unchanged. */
export function pickLiveEpic(catalogEpic: string, watchlist: EpicChoice[], searched: EpicChoice[], nowSec: number): string {
  if (!isRollingSlot(catalogEpic)) return catalogEpic;
  const family = epicFamily(catalogEpic);
  const listed = watchlist.filter((row) => epicFamily(row.epic) === family);
  if (listed.length) return chooseFront(listed, nowSec);
  const found = searched.filter((row) => epicFamily(row.epic) === family);
  if (found.length) return chooseFront(found, nowSec);
  return catalogEpic;
}

/** Old-contract bars stay up to the first bar of the new contract. The new contract wins on a shared timestamp. */
export function joinRoll(previous: Bar[], next: Bar[]): { bars: Bar[]; rollUnix: number | null } {
  const incoming = [...next].sort((a, b) => a.time - b.time);
  if (!incoming.length) return { bars: previous, rollUnix: null };
  if (!previous.length) return { bars: incoming, rollUnix: null };
  const start = incoming[0].time;
  const kept = previous.filter((bar) => bar.time < start);
  const byTime = new Map<number, Bar>();
  for (const bar of kept) byTime.set(bar.time, bar);
  for (const bar of incoming) byTime.set(bar.time, bar);
  return {
    bars: [...byTime.values()].sort((a, b) => a.time - b.time),
    rollUnix: kept.length ? start : null,
  };
}

export function rollLabel(previousEpic: string, nextEpic: string, rollUnix: number): string {
  const day = new Date(rollUnix * 1000).toISOString().slice(0, 10);
  return `Rolled ${day} from ${previousEpic} to ${nextEpic}. Bars before that day stay on the previous contract and are not back-adjusted.`;
}

export function marketIdForEpic(
  epic: string,
  markets: { id: string; igEpic?: string | null; igEpicAlt?: string | null }[],
): string | null {
  const exact = markets.find((market) => market.igEpic === epic || market.igEpicAlt === epic);
  if (exact) return exact.id;
  const family = epicFamily(epic);
  if (family === epic) return null;
  const hits = markets.filter((market) =>
    (market.igEpic != null && epicFamily(market.igEpic) === family)
    || (market.igEpicAlt != null && epicFamily(market.igEpicAlt) === family),
  );
  return hits.length === 1 ? hits[0].id : null;
}
