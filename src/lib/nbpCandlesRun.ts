import "server-only";
import { NBP_IG_EPIC } from "@/config/approvedIg";

const NBP_IG_EPICS = [NBP_IG_EPIC, "EN.D.ICENG.Month2.IP", "EN.D.ICENG.Month3.IP"].filter(Boolean);
import { readStoredJson } from "@/lib/barStore";
import { IG_ARCHIVE_RESERVE } from "@/lib/igArchive";
import { currentAllowance, fetchIgDailyLimit, igConfigured } from "@/lib/ig";
import { fetchIceTodayPrints, front, loadContracts } from "@/lib/ice";
import { approxOhlc } from "@/lib/iceBars";
import { findMarket } from "@/lib/marketModel";
import {
  applyIceNbpDay,
  fillNbpFromIg,
  gbpOnDay,
  igPthermScale,
  NBP_IG_BARS,
  sessionDay,
} from "@/lib/nbpCandles";
import { readOhlcYear } from "@/lib/ohlcDb";
import { seriesId } from "@/lib/ohlcStore";
import type { Bar } from "@/lib/types";

export interface NbpDecorateResult {
  bars: Bar[];
  changed: boolean;
  igFilled: string[];
  igMissed: string[];
  igPoints: number;
  iceDay: string | null;
}

/** Cron-only. Chart requests read the stored bars and do not call ICE or IG. */
export async function decorateNbp(bars: Bar[]): Promise<NbpDecorateResult> {
  const base: NbpDecorateResult = { bars, changed: false, igFilled: [], igMissed: [], igPoints: 0, iceDay: null };
  if (!bars.length) return base;
  const years = new Set<number>();
  for (const bar of bars.slice(-NBP_IG_BARS)) years.add(new Date(bar.time * 1000).getUTCFullYear());
  const gbpByDay = await gbpCloses([...years]);
  let next = bars;
  let changed = false;
  const ig = await igRanges(next, gbpByDay);
  if (ig.filled.length) {
    next = ig.bars;
    changed = true;
  }
  const ice = await iceToday(next, gbpByDay);
  if (ice.applied) {
    next = ice.bars;
    changed = true;
  }
  return {
    bars: next,
    changed,
    igFilled: ig.filled,
    igMissed: ig.missed,
    igPoints: ig.points,
    iceDay: ice.day,
  };
}

async function gbpCloses(years: number[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const id = seriesId("gbpusd", "GBPUSD=X");
  for (const year of years) {
    const rows = await readOhlcYear(id, year);
    for (const bar of rows) map.set(sessionDay(bar.time), bar.close);
  }
  return map;
}

async function igRanges(bars: Bar[], gbpByDay: Map<string, number>): Promise<{ bars: Bar[]; filled: string[]; missed: string[]; points: number }> {
  const empty = { bars, filled: [] as string[], missed: [] as string[], points: 0 };
  if (!NBP_IG_EPICS.length || !igConfigured()) return empty;
  const pending = bars.slice(-NBP_IG_BARS).filter((bar) => bar.open === bar.high && bar.high === bar.low && bar.low === bar.close && !bar.ohlcSource);
  if (!pending.length) return empty;
  let remaining = currentAllowance()?.remainingAllowance ?? (await storedRemaining());
  let igBars: Bar[] = [];
  let points = 0;
  const still = () => pending.filter((bar) => !igBars.some((ig) => sessionDay(ig.time) === sessionDay(bar.time)));
  for (const epic of NBP_IG_EPICS) {
    const missing = still();
    if (!missing.length) break;
    const max = Math.min(40, missing.length);
    if (remaining == null || remaining <= IG_ARCHIVE_RESERVE + max) break;
    try {
      const before = remaining;
      const got = await fetchIgDailyLimit(epic, max, 40);
      const after = got.allowance?.remainingAllowance ?? null;
      points += after == null ? got.bars.length : Math.max(0, before - after);
      if (after != null) remaining = after;
      igBars = igBars.concat(got.bars);
    } catch {
      break;
    }
  }
  const ratios: number[] = [];
  const igByDay = new Map(igBars.map((bar) => [sessionDay(bar.time), bar]));
  for (const bar of pending) {
    const day = sessionDay(bar.time);
    const ig = igByDay.get(day);
    const gbp = gbpOnDay(day, gbpByDay);
    if (!ig || gbp == null || bar.close === 0) continue;
    ratios.push(ig.close / (bar.close / (0.1 * gbp)));
  }
  const scale = igPthermScale(ratios);
  if (scale == null) return { bars, filled: [], missed: pending.map((bar) => sessionDay(bar.time)), points };
  const filled = fillNbpFromIg(bars, igBars, gbpByDay, scale);
  return { ...filled, points };
}

async function iceToday(bars: Bar[], gbpByDay: Map<string, number>): Promise<{ bars: Bar[]; applied: boolean; day: string | null }> {
  const market = findMarket("nbp");
  if (!market?.ice) return { bars, applied: false, day: null };
  try {
    const { list } = await loadContracts(market.ice);
    const contract = front(list);
    if (!contract) return { bars, applied: false, day: null };
    const prints = await fetchIceTodayPrints(contract.marketId);
    const daily = approxOhlc(prints, "day");
    const candle = daily.at(-1);
    if (!candle) return { bars, applied: false, day: null };
    const day = sessionDay(candle.time);
    const gbp = gbpOnDay(day, gbpByDay);
    if (gbp == null) return { bars, applied: false, day: null };
    const applied = applyIceNbpDay(bars, day, candle, gbp);
    return { bars: applied.bars, applied: applied.applied, day: applied.applied ? day : null };
  } catch {
    return { bars, applied: false, day: null };
  }
}

async function storedRemaining(): Promise<number | null> {
  const raw = await readStoredJson("ig:allowance:v1");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const remaining = (raw as { remaining?: unknown }).remaining;
  return typeof remaining === "number" ? remaining : null;
}
