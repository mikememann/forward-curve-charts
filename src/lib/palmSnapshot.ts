import { dayStamp, mergePermanent } from "@/lib/ohlcStore";
import type { Bar } from "@/lib/types";

/** Shown until the first Bursa session is stored. */
export const PALM_EMPTY_NOTE = "History starts 8 Dec 2026.";

/** Bursa Malaysia Derivatives. Morning 10:30, night session ends 23:30. No daylight-saving change. */
const BURSA_OPEN = 10 * 60 + 30;
const BURSA_CLOSE = 23 * 60 + 30;
const KL = "Asia/Kuala_Lumpur";

export interface PalmQuote {
  marketStatus: string;
  bid: number | null;
  offer: number | null;
  high: number | null;
  low: number | null;
  open: number | null;
}

export interface PalmDecision {
  bar: Bar | null;
  reason: string;
  day: string | null;
}

/** 16:15 UTC is 00:15 in Kuala Lumpur, after the 23:30 close and before the next open. */
export function palmScheduledHour(now: Date): boolean {
  return now.getUTCHours() === 16;
}

export function historyStarts(unix: number): string {
  const label = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(unix * 1000));
  return `History starts ${label}.`;
}

export function klYmd(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: KL, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function klMinutes(now: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: KL, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}

export function isWeekendYmd(ymd: string): boolean {
  const day = new Date(`${ymd}T12:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

export function previousWeekday(ymd: string): string {
  const cursor = new Date(`${ymd}T12:00:00Z`);
  do {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  } while (isWeekendYmd(cursor.toISOString().slice(0, 10)));
  return cursor.toISOString().slice(0, 10);
}

/**
 * The Bursa session the snapshot belongs to.
 * A weekday during 10:30–23:30 is still trading, so there is no completed day.
 * After the close the day is today. Before the open, and on a weekend, it is the previous weekday.
 */
export function candidateSessionDate(now: Date): string | null {
  const ymd = klYmd(now);
  const minutes = klMinutes(now);
  if (!isWeekendYmd(ymd) && minutes >= BURSA_OPEN && minutes <= BURSA_CLOSE) return null;
  if (isWeekendYmd(ymd) || minutes < BURSA_OPEN) return previousWeekday(ymd);
  return ymd;
}

function myr(value: number): number {
  return Math.round(value * 10) / 10;
}

function latest(quote: PalmQuote): number | null {
  if (quote.bid != null && quote.offer != null) return (quote.bid + quote.offer) / 2;
  return quote.bid ?? quote.offer;
}

/**
 * One daily bar from the live snapshot. Nothing is saved while Bursa is in session,
 * on a day already stored, or when high, low and the latest price are unchanged
 * (a weekend or holiday leaves the previous session on the quote).
 */
export function decidePalmSnapshot(quote: PalmQuote, now: Date, existing: Bar[]): PalmDecision {
  const day = candidateSessionDate(now);
  if (!day) return { bar: null, reason: "palm-open", day: null };
  if (existing.some((bar) => dayStamp(bar.time) === day)) return { bar: null, reason: "palm-held", day };
  const close = latest(quote);
  const high = quote.high ?? (quote.bid != null && quote.offer != null ? Math.max(quote.bid, quote.offer, close ?? quote.bid) : null);
  const low = quote.low ?? (quote.bid != null && quote.offer != null ? Math.min(quote.bid, quote.offer, close ?? quote.bid) : null);
  if (close == null || high == null || low == null) return { bar: null, reason: "palm-no-range", day };
  const open = quote.open ?? close;
  const bar: Bar = {
    time: Date.parse(`${day}T15:30:00Z`) / 1000,
    open: myr(open),
    high: myr(Math.max(high, open, close)),
    low: myr(Math.min(low, open, close)),
    close: myr(close),
    volume: 0,
    ohlcSource: "snapshot",
  };
  const last = existing[existing.length - 1];
  if (last && last.high === bar.high && last.low === bar.low && last.close === bar.close) {
    return { bar: null, reason: "palm-unchanged", day };
  }
  return { bar, reason: "palm-snapshot", day };
}

export function parsePalmCsv(text: string): Bar[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  if (!lines.length) return [];
  const header = lines[0].toLowerCase().split(",").map((cell) => cell.trim());
  const dateAt = header.indexOf("date");
  const openAt = header.indexOf("open");
  const highAt = header.indexOf("high");
  const lowAt = header.indexOf("low");
  const closeAt = header.indexOf("close");
  if (dateAt < 0 || openAt < 0 || highAt < 0 || lowAt < 0 || closeAt < 0) return [];
  const bars: Bar[] = [];
  for (const line of lines.slice(1)) {
    const cell = line.split(",").map((item) => item.trim());
    const date = cell[dateAt] ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isWeekendYmd(date)) continue;
    const open = Number(cell[openAt]);
    const high = Number(cell[highAt]);
    const low = Number(cell[lowAt]);
    const close = Number(cell[closeAt]);
    if (![open, high, low, close].every((n) => Number.isFinite(n))) continue;
    bars.push({
      time: Date.parse(`${date}T15:30:00Z`) / 1000,
      open: myr(open),
      high: myr(Math.max(high, open, close)),
      low: myr(Math.min(low, open, close)),
      close: myr(close),
      volume: 0,
      ohlcSource: "import",
    });
  }
  return bars;
}

/** Imported days fill gaps. A day already saved from the IG snapshot is left as stored. */
export function mergePalmBars(existing: Bar[], imported: Bar[], snapshot: Bar | null): { bars: Bar[]; addedImport: number; skippedSnapshot: number } {
  const protectedDays = new Set(existing.filter((bar) => bar.ohlcSource === "snapshot").map((bar) => dayStamp(bar.time)));
  const have = new Set(existing.map((bar) => dayStamp(bar.time)));
  let skippedSnapshot = 0;
  let addedImport = 0;
  const keep: Bar[] = [];
  for (const bar of imported) {
    const day = dayStamp(bar.time);
    if (protectedDays.has(day)) {
      skippedSnapshot++;
      continue;
    }
    if (!have.has(day)) addedImport++;
    keep.push(bar);
  }
  let bars = mergePermanent(existing, keep).bars;
  if (snapshot && !protectedDays.has(dayStamp(snapshot.time))) bars = mergePermanent(bars, [snapshot]).bars;
  return { bars, addedImport, skippedSnapshot };
}
