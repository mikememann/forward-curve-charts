import { curveSpreads } from "@/lib/curveMath";
import type { CurvePoint, CurveResponse } from "@/lib/types";

/** Month0 is September. The slot number is reused each year. */
const SLOT_MONTH = [8, 9, 10, 11, 0, 1, 2, 3, 4, 5, 6, 7];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const TTF_SLOT_COUNT = 12;
export const TTF_BOARD_KEY = "ttf:ig:v1";
/** One board covers the quote card and the curve, so a quote fill does not call IG twelve times. */
export const TTF_BOARD_MAX_AGE_MS = 6 * 60 * 60 * 1000;

export interface TtfSlot {
  slot: number;
  epic: string;
  bid: number | null;
  offer: number | null;
  /** EUR/MWh. IG quotes these epics in points. */
  price: number | null;
  dealing: number | null;
  label: string;
  month: string;
  /** Session move in EUR/MWh, when IG sent netChange. */
  change: number | null;
  changePct: number | null;
}

export interface TtfBoard {
  fetchedAt: number;
  slots: TtfSlot[];
}

export interface TtfQuoteFields {
  epic: string;
  label: string;
  price: number;
  change: number | null;
  changePct: number | null;
  asOfUnix: number;
}

export function ttfEpic(slot: number): string {
  return `EN.D.ICETTF.Month${slot}.IP`;
}

export function ttfBoardDue(fetchedAtMs: number | null, nowMs: number): boolean {
  if (fetchedAtMs == null) return true;
  return nowMs - fetchedAtMs >= TTF_BOARD_MAX_AGE_MS;
}

/** Midpoint of bid and offer, then divide by 100. One side is used when the other is missing. */
export function ttfPrice(bid: number | null, offer: number | null): number | null {
  if (bid != null && offer != null) return (bid + offer) / 2 / 100;
  const one = bid ?? offer;
  return one == null ? null : one / 100;
}

/** IG sends `2026-12-28T21:00:00` or a slash date. The calendar day is read as UTC. */
export function parseDealingDate(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const text = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(text);
  if (iso) {
    return Math.floor(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), Number(iso[4] ?? 0), Number(iso[5] ?? 0), Number(iso[6] ?? 0)) / 1000);
  }
  const ymd = /^(\d{4})\/(\d{2})\/(\d{2})/.exec(text);
  if (ymd) return Math.floor(Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])) / 1000);
  const dmy = /^(\d{2})\/(\d{2})\/(\d{2,4})/.exec(text);
  if (dmy) {
    const year = dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    return Math.floor(Date.UTC(year, Number(dmy[2]) - 1, Number(dmy[1])) / 1000);
  }
  return null;
}

export function ttfContract(slot: number, dealing: number | null): { label: string; month: string } {
  const month = SLOT_MONTH[slot] ?? 0;
  const name = MONTH_NAMES[month] ?? "Jan";
  if (dealing == null) return { label: name, month: `slot-${String(slot).padStart(2, "0")}` };
  const when = new Date(dealing * 1000);
  const year = when.getUTCFullYear();
  const contractYear = month <= when.getUTCMonth() ? year + 1 : year;
  return {
    label: `${name} ${contractYear}`,
    month: `${contractYear}-${String(month + 1).padStart(2, "0")}`,
  };
}

export function buildTtfSlot(input: {
  slot: number;
  bid: number | null;
  offer: number | null;
  lastDealing: string | null;
  netChange: number | null;
  percentageChange: number | null;
}): TtfSlot {
  const dealing = parseDealingDate(input.lastDealing);
  const contract = ttfContract(input.slot, dealing);
  return {
    slot: input.slot,
    epic: ttfEpic(input.slot),
    bid: input.bid,
    offer: input.offer,
    price: ttfPrice(input.bid, input.offer),
    dealing,
    label: contract.label,
    month: contract.month,
    change: input.netChange == null ? null : input.netChange / 100,
    changePct: input.percentageChange,
  };
}

export function orderTtfSlots(slots: TtfSlot[]): TtfSlot[] {
  return [...slots].sort((a, b) => {
    if (a.dealing == null && b.dealing == null) return a.slot - b.slot;
    if (a.dealing == null) return 1;
    if (b.dealing == null) return -1;
    return a.dealing - b.dealing || a.slot - b.slot;
  });
}

/** Nearest last dealing day that has not already passed. */
export function frontTtf(slots: TtfSlot[], nowSec: number): TtfSlot | null {
  const ordered = orderTtfSlots(slots).filter((slot) => slot.price != null);
  const live = ordered.find((slot) => slot.dealing != null && slot.dealing >= nowSec - 86_400);
  return live ?? ordered.at(-1) ?? null;
}

export function ttfQuoteFields(board: TtfBoard, nowSec: number): TtfQuoteFields | null {
  const front = frontTtf(board.slots, nowSec);
  if (!front || front.price == null) return null;
  return {
    epic: front.epic,
    label: front.label,
    price: front.price,
    change: front.change,
    changePct: front.changePct,
    asOfUnix: Math.floor(board.fetchedAt / 1000),
  };
}

export function ttfCurveFromBoard(board: TtfBoard): CurveResponse | null {
  const priced = board.slots.filter((slot) => slot.price != null);
  if (priced.length < 4) return null;
  const time = Math.floor(board.fetchedAt / 1000);
  const points: CurvePoint[] = orderTtfSlots(board.slots).map((slot) => ({
    ticker: slot.epic,
    contract: slot.label,
    month: slot.month,
    price: slot.price,
    priceTimeUnix: slot.price == null ? null : time,
    week: null,
    weekTimeUnix: null,
    monthAgo: null,
    monthAgoTimeUnix: null,
  }));
  return {
    id: "ttf",
    name: "EU TTF",
    units: "EUR/MWh",
    decimals: 3,
    source: "IG",
    delayNote: "IG bid/offer midpoints for the twelve ICE Endex month slots, divided by 100. Week and month changes are not on this strip.",
    fetchedAt: new Date(board.fetchedAt).toISOString(),
    note: "ICE Endex Dutch TTF via IG, sorted by last dealing day. Yahoo's TTF months are used only when IG returns fewer than four priced slots.",
    points,
    gaps: board.slots.filter((slot) => slot.price == null).map((slot) => `${slot.epic}: no bid or offer`),
    spreads: curveSpreads(points),
  };
}
