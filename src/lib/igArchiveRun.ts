import "server-only";
import { readStoredJson, writeStoredJson } from "@/lib/barStore";
import { currentAllowance, fetchIgDailyPage, igConfigured, readIgDepthCache } from "@/lib/ig";
import type { IgAllowance } from "@/lib/igParse";
import {
  allowanceDecision,
  archiveCursor,
  archivePageSize,
  archiveTargets,
  extendedEarlier,
  IG_ARCHIVE_RESERVE,
  isoDay,
  mergeArchive,
  preferEmptyArchive,
  rollPageSize,
  sortIgMarkets,
  sugarArchivePage,
  weeklyFromDaily,
  windowBefore,
} from "@/lib/igArchive";
import { catalog } from "@/lib/marketModel";
import type { Bar } from "@/lib/types";

const ARCHIVE = (epic: string) => `ig:archive:v1:${epic}`;
const ALLOWANCE_KEY = "ig:allowance:v1";

export interface StoredArchive {
  bars: Bar[];
  done: boolean;
  cursor: string | null;
  /** Consecutive backward windows that returned nothing. Resets when older bars arrive. */
  emptyWindows: number;
  updatedAt: number;
}

export interface ArchiveEpicStatus {
  epic: string;
  marketId: string;
  name: string;
  earliest: string | null;
  bars: number;
  weeks: number;
  done: boolean;
  pending: boolean;
  /** Current Month slot when the catalog epic has rolled. */
  liveEpic?: string;
}

export interface ArchiveRunResult {
  ok: boolean;
  error?: string;
  reserve: number;
  allowance: { remaining: number; total: number; updatedAt: number } | null;
  spent: number | null;
  stopped: "reserve" | "time" | "complete" | "error";
  touched: { epic: string; marketId: string; name: string; added: number; earliest: string | null; bars: number; done: boolean }[];
}

function emptyArchive(): StoredArchive {
  return { bars: [], done: false, cursor: null, emptyWindows: 0, updatedAt: 0 };
}

export function parseStoredArchive(raw: unknown): StoredArchive | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as { bars?: unknown; done?: unknown; cursor?: unknown; emptyWindows?: unknown; updatedAt?: unknown };
  if (!Array.isArray(row.bars)) return null;
  const bars: Bar[] = [];
  for (const item of row.bars) {
    if (!item || typeof item !== "object") return null;
    const bar = item as Bar;
    if (typeof bar.time !== "number" || typeof bar.open !== "number" || typeof bar.high !== "number" || typeof bar.low !== "number" || typeof bar.close !== "number") return null;
    bars.push({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: typeof bar.volume === "number" ? bar.volume : 0 });
  }
  bars.sort((a, b) => a.time - b.time);
  return {
    bars,
    done: row.done === true,
    cursor: typeof row.cursor === "string" ? row.cursor : null,
    emptyWindows: typeof row.emptyWindows === "number" ? row.emptyWindows : 0,
    updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : 0,
  };
}

export async function readIgArchive(epic: string): Promise<StoredArchive> {
  return parseStoredArchive(await readStoredJson(ARCHIVE(epic))) ?? emptyArchive();
}

async function writeArchive(epic: string, archive: StoredArchive): Promise<void> {
  archive.updatedAt = Math.floor(Date.now() / 1000);
  await writeStoredJson(ARCHIVE(epic), archive);
}

async function rememberAllowance(value: IgAllowance | null): Promise<void> {
  if (!value) return;
  await writeStoredJson(ALLOWANCE_KEY, {
    remaining: value.remainingAllowance,
    total: value.totalAllowance,
    updatedAt: Math.floor(Date.now() / 1000),
  });
}

async function storedAllowance(): Promise<ArchiveRunResult["allowance"]> {
  const raw = await readStoredJson(ALLOWANCE_KEY);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as { remaining?: unknown; total?: unknown; updatedAt?: unknown };
  if (typeof row.remaining !== "number" || typeof row.total !== "number") return null;
  return { remaining: row.remaining, total: row.total, updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : 0 };
}

export function igArchiveMarkets(): { id: string; name: string; epic: string }[] {
  const seen = new Set<string>();
  const rows: { id: string; name: string; epic: string }[] = [];
  for (const market of catalog()) {
    if (!market.igEpic || seen.has(market.igEpic)) continue;
    seen.add(market.igEpic);
    rows.push({ id: market.id, name: market.name, epic: market.igEpic });
  }
  return sortIgMarkets(rows);
}

function statusOf(market: { id: string; name: string; epic: string }, archive: StoredArchive): ArchiveEpicStatus {
  const earliest = archive.bars[0]?.time;
  return {
    epic: market.epic,
    marketId: market.id,
    name: market.name,
    earliest: earliest ? isoDay(earliest) : null,
    bars: archive.bars.length,
    weeks: weeklyCount(archive.bars),
    done: archive.done,
    pending: !archive.done,
  };
}

function weeklyCount(bars: Bar[]): number {
  return weeklyFromDaily(bars).length;
}

export async function igArchiveStatus(): Promise<{ reserve: number; allowance: ArchiveRunResult["allowance"]; epics: ArchiveEpicStatus[] }> {
  const epics: ArchiveEpicStatus[] = [];
  for (const market of igArchiveMarkets()) {
    epics.push(statusOf(market, await readIgArchive(market.epic)));
  }
  const { igConfigured } = await import("@/lib/ig");
  if (igConfigured()) {
    const { isRollingSlot } = await import("@/lib/igEpic");
    const { resolveLiveEpic } = await import("@/lib/igRoll");
    for (const row of epics) {
      if (!isRollingSlot(row.epic)) continue;
      try {
        const live = await resolveLiveEpic(row.epic);
        if (live !== row.epic) {
          row.liveEpic = live;
          const stored = await readIgArchive(live);
          if (stored.bars.length > row.bars) {
            const earliest = stored.bars[0]?.time;
            row.earliest = earliest ? isoDay(earliest) : row.earliest;
            row.bars = stored.bars.length;
            row.weeks = weeklyCount(stored.bars);
            row.done = stored.done;
            row.pending = !stored.done;
          }
        }
      } catch {
        /* Keep the catalog epic when the watchlist cannot be read. */
      }
    }
  }
  return { reserve: IG_ARCHIVE_RESERVE, allowance: await storedAllowance(), epics };
}

const SUGAR_EPIC = "CC.D.LSU.USS.IP";

/** Walk London sugar backwards a few pages, stopping at the sugar allowance floor. */
export async function backfillSugarEpic(opts?: { maxPages?: number }): Promise<{
  ok: boolean;
  bars: number;
  added: number;
  earliest: string | null;
  latest: string | null;
  pages: number;
  remaining: number | null;
  stopped: "floor" | "complete" | "pages" | "error";
}> {
  const maxPages = Math.max(1, Math.min(6, opts?.maxPages ?? 4));
  const archive = await readIgArchive(SUGAR_EPIC);
  const before = archive.bars.length;
  const target = Math.floor(Date.now() / 1000) - 2 * 365 * 86_400;
  let pages = 0;
  let stopped: "floor" | "complete" | "pages" | "error" = "pages";
  const known = await storedAllowance();
  let remaining = currentAllowance()?.remainingAllowance ?? known?.remaining ?? null;
  const tailSize = sugarArchivePage(remaining);
  if (tailSize > 0) {
    try {
      const recent = await fetchIgDailyPage(SUGAR_EPIC, { max: Math.min(20, tailSize) });
      await rememberAllowance(recent.allowance);
      remaining = recent.allowance?.remainingAllowance ?? currentAllowance()?.remainingAllowance ?? remaining;
      archive.bars = mergeArchive(archive.bars, recent.bars);
    } catch {
      stopped = "error";
    }
  }
  if (!archive.cursor && archive.bars[0]) archive.cursor = archiveCursor(archive.bars[0].time);
  while (pages < maxPages && !archive.done && (archive.bars[0]?.time ?? Infinity) > target && stopped !== "error") {
    const size = sugarArchivePage(remaining);
    if (size <= 0) {
      stopped = "floor";
      break;
    }
    const window = archive.cursor ? windowBefore(archive.cursor) : null;
    let got;
    try {
      got = await fetchIgDailyPage(SUGAR_EPIC, window ? { from: window.from, to: window.to, max: size } : { max: size });
    } catch {
      stopped = "error";
      break;
    }
    pages += 1;
    await rememberAllowance(got.allowance);
    remaining = got.allowance?.remainingAllowance ?? currentAllowance()?.remainingAllowance ?? remaining;
    const merged = mergeArchive(archive.bars, got.bars);
    const grew = extendedEarlier(archive.bars, merged);
    archive.bars = merged;
    if (!got.bars.length) {
      archive.emptyWindows += 1;
      if (!window?.from || archive.emptyWindows >= 3) {
        archive.done = true;
        archive.cursor = null;
        stopped = "complete";
      } else {
        archive.cursor = window.from;
      }
    } else if (!grew) {
      archive.done = true;
      archive.cursor = null;
      archive.emptyWindows = 0;
      stopped = "complete";
    } else {
      archive.emptyWindows = 0;
      archive.done = false;
      archive.cursor = archive.bars[0] ? archiveCursor(archive.bars[0].time) : null;
    }
    await writeArchive(SUGAR_EPIC, archive);
  }
  if (archive.bars.length !== before && pages === 0) await writeArchive(SUGAR_EPIC, archive);
  const first = archive.bars[0];
  const last = archive.bars.at(-1);
  return {
    ok: stopped !== "error",
    bars: archive.bars.length,
    added: Math.max(0, archive.bars.length - before),
    earliest: first ? isoDay(first.time) : null,
    latest: last ? isoDay(last.time) : null,
    pages,
    remaining,
    stopped,
  };
}

export async function runIgArchive(opts?: { timeBudgetMs?: number; maxPages?: number }): Promise<ArchiveRunResult> {
  const markets = igArchiveMarkets();
  const base = {
    reserve: IG_ARCHIVE_RESERVE,
    allowance: await storedAllowance(),
    spent: null as number | null,
    touched: [] as ArchiveRunResult["touched"],
  };
  let failure: string | undefined;
  if (!igConfigured()) return { ok: false, error: "IG is not configured.", stopped: "error", ...base };
  if (!markets.length) return { ok: true, stopped: "complete", ...base };

  const started = Date.now();
  const budgetMs = opts?.timeBudgetMs ?? 45_000;
  let stopped: ArchiveRunResult["stopped"] = "complete";

  const known = await storedAllowance();
  const decision = allowanceDecision(known?.remaining ?? null, known?.updatedAt ?? 0, Math.floor(Date.now() / 1000));
  if (decision === "stop") {
    return { ok: true, reserve: IG_ARCHIVE_RESERVE, allowance: known, spent: 0, stopped: "reserve", touched: [] };
  }

  if (decision === "probe" || !currentAllowance()) {
    try {
      const probe = await fetchIgDailyPage(markets[0].epic, { to: null, max: 1 });
      await rememberAllowance(probe.allowance);
      if (probe.bars.length) {
        const archive = await readIgArchive(markets[0].epic);
        if (!archive.bars.length) {
          const seeded = await readIgDepthCache(markets[0].epic);
          archive.bars = mergeArchive(seeded, probe.bars);
          archive.cursor = archive.bars[0] ? archiveCursor(archive.bars[0].time) : null;
          await writeArchive(markets[0].epic, archive);
        }
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "IG request failed", stopped: "error", allowance: await storedAllowance(), reserve: IG_ARCHIVE_RESERVE, spent: null, touched: [] };
    }
  }

  const opening = currentAllowance()?.remainingAllowance ?? (await storedAllowance())?.remaining ?? null;
  const { isRollingSlot } = await import("@/lib/igEpic");
  const { resolveLiveEpic } = await import("@/lib/igRoll");
  const live: { id: string; name: string; epic: string }[] = [];
  for (const market of markets) {
    if (!isRollingSlot(market.epic)) continue;
    try {
      const epic = await resolveLiveEpic(market.epic);
      if (epic !== market.epic) live.push({ id: market.id, name: market.name, epic });
    } catch {
      /* The catalog epic stays on the backfill list. */
    }
  }
  const targets = archiveTargets(markets, live);

  const pageTargets = opts?.maxPages === 1 ? preferEmptyArchive(targets, "CC.D.LCC.USS.IP") : targets;
  for (const market of pageTargets) {
    if (Date.now() - started > budgetMs) {
      stopped = "time";
      break;
    }
    const archive = await readIgArchive(market.epic);
    if (opts?.maxPages === 1 && archive.bars.length > 0) continue;
    if (!archive.bars.length) {
      const seeded = await readIgDepthCache(market.epic);
      if (seeded.length) {
        archive.bars = seeded;
        archive.cursor = market.recentOnly ? null : archiveCursor(seeded[0].time);
        if (market.recentOnly) archive.done = true;
        await writeArchive(market.epic, archive);
      }
    }
    const before = archive.bars.length;
    if (opts?.maxPages === 1) {
      const size = Math.min(20, archivePageSize(currentAllowance()?.remainingAllowance ?? null));
      if (size <= 0) {
        stopped = "reserve";
      } else {
        try {
          const got = await fetchIgDailyPage(market.epic, { to: null, max: size });
          await rememberAllowance(got.allowance);
          const beforeFp = `${before}:${archive.bars.at(-1)?.time ?? 0}:${archive.bars.at(-1)?.close ?? 0}`;
          archive.bars = mergeArchive(archive.bars, got.bars);
          const afterFp = `${archive.bars.length}:${archive.bars.at(-1)?.time ?? 0}:${archive.bars.at(-1)?.close ?? 0}`;
          if (afterFp !== beforeFp) await writeArchive(market.epic, archive);
        } catch {
          stopped = "error";
          failure = "IG request failed while reading one archive page.";
        }
      }
      base.touched.push({
        epic: market.epic,
        marketId: market.id,
        name: market.name,
        added: Math.max(0, archive.bars.length - before),
        earliest: archive.bars[0] ? isoDay(archive.bars[0].time) : null,
        bars: archive.bars.length,
        done: archive.done,
      });
      if (stopped !== "error" && stopped !== "reserve") stopped = "time";
      break;
    }
    if (market.recentOnly && !archive.bars.length) {
      const size = rollPageSize(currentAllowance()?.remainingAllowance ?? null);
      if (size <= 0) {
        stopped = "reserve";
        break;
      }
      try {
        const got = await fetchIgDailyPage(market.epic, { to: null, max: size });
        await rememberAllowance(got.allowance);
        archive.bars = mergeArchive(archive.bars, got.bars);
        archive.done = true;
        archive.cursor = null;
        await writeArchive(market.epic, archive);
      } catch {
        stopped = "error";
        failure = "IG request failed while reading the rolled contract.";
      }
    } else if (archive.done) {
      const topped = await topUp(market.epic, archive);
      if (topped === "reserve") stopped = "reserve";
      if (topped === "error") {
        stopped = "error";
        failure = "IG request failed while topping up.";
      }
    } else {
      const walked = await walkBack(market.epic, archive, started, budgetMs);
      stopped = walked;
      if (walked === "error") failure = "IG request failed while walking backwards.";
    }
    base.touched.push({
      epic: market.epic,
      marketId: market.id,
      name: market.name,
      added: Math.max(0, archive.bars.length - before),
      earliest: archive.bars[0] ? isoDay(archive.bars[0].time) : null,
      bars: archive.bars.length,
      done: archive.done,
    });
    if (stopped === "reserve" || stopped === "error" || stopped === "time") break;
  }

  if (stopped === "complete") {
    const all = await igArchiveStatus();
    if (!all.epics.every((row) => row.done)) stopped = "time";
  }
  const closing = currentAllowance()?.remainingAllowance ?? null;
  return {
    ok: stopped !== "error",
    error: failure,
    reserve: IG_ARCHIVE_RESERVE,
    allowance: await storedAllowance(),
    spent: opening != null && closing != null ? Math.max(0, opening - closing) : null,
    stopped,
    touched: base.touched,
  };
}

async function topUp(epic: string, archive: StoredArchive): Promise<"ok" | "reserve" | "error"> {
  const size = archivePageSize(currentAllowance()?.remainingAllowance ?? null);
  if (size <= 0) return "reserve";
  try {
    const got = await fetchIgDailyPage(epic, { to: null, max: Math.min(8, size) });
    await rememberAllowance(got.allowance);
    archive.bars = mergeArchive(archive.bars, got.bars);
    await writeArchive(epic, archive);
    return "ok";
  } catch {
    return "error";
  }
}

async function walkBack(epic: string, archive: StoredArchive, started: number, budgetMs: number): Promise<ArchiveRunResult["stopped"]> {
  let pages = 0;
  while (pages < 40) {
    if (Date.now() - started > budgetMs) return "time";
    const size = archivePageSize(currentAllowance()?.remainingAllowance ?? null);
    if (size <= 0) return "reserve";
    const firstPage = !archive.bars.length;
    const window = archive.cursor ? windowBefore(archive.cursor) : null;
    let got;
    try {
      got = await fetchIgDailyPage(epic, window ? { from: window.from, to: window.to, max: size } : { max: size });
    } catch {
      return "error";
    }
    await rememberAllowance(got.allowance);
    const merged = mergeArchive(archive.bars, got.bars);
    const grew = extendedEarlier(archive.bars, merged);
    archive.bars = merged;
    if (!got.bars.length) {
      archive.emptyWindows += 1;
      const next = window?.from ?? null;
      if (!next || archive.emptyWindows >= 8 || next < "2000-01-01T00:00:00") {
        archive.done = true;
        archive.cursor = null;
      } else {
        archive.cursor = next;
      }
    } else if (!grew && !firstPage) {
      archive.done = true;
      archive.cursor = null;
      archive.emptyWindows = 0;
    } else {
      archive.emptyWindows = 0;
      archive.done = false;
      archive.cursor = archive.bars[0] ? archiveCursor(archive.bars[0].time) : null;
    }
    await writeArchive(epic, archive);
    pages += 1;
    if (archive.done) return "complete";
  }
  return "time";
}
