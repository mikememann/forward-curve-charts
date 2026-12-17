import { curveContractList, type ContractInfo } from "@/lib/contracts";
import type { ContractSpec } from "@/config/markets";

/** Core energy and agriculture first. Everything else follows the curve list. */
export const CONTRACT_PRIORITY = [
  "brent",
  "wti",
  "nbp",
  "ttf",
  "wheat",
  "matif-wheat",
  "corn",
  "matif-corn",
  "soybeans",
] as const;

/** Contract file plus the progress index. Leaves the rest of the 700-write cap for quotes, news and alerts. */
export const CONTRACT_WRITES_PER_DAY = 36;

/** Hourly backfill stops at the write budget, which is about 18 contracts a day. */
export const CONTRACTS_PER_DAY = 18;

/**
 * Curve-month backfill only on even UTC hours, and never at 16:00.
 * 16:15 UTC is the palm snapshot. Every other hour updates one daily series.
 */
export function contractBackfillHour(now: Date): boolean {
  const hour = now.getUTCHours();
  return hour % 2 === 0 && hour !== 16;
}

export type ContractKind = "yahoo" | "ice" | "euronext";

export interface ContractTarget {
  marketId: string;
  month: string;
  label: string;
  ticker: string;
  expiry: string;
  kind: ContractKind;
  ref: string | null;
}

export interface StoredContract {
  marketId: string;
  month: string;
  label: string;
  ticker: string;
  expiry: string;
  kind: ContractKind;
  ref: string | null;
  expired: boolean;
  bars: number;
  first: number | null;
  last: number | null;
  updatedAt: number;
}

export interface ContractIndex {
  v: 1;
  updatedAt: number;
  day: string;
  writes: number;
  discovered: string[];
  listed: ContractTarget[];
  stored: StoredContract[];
}

export interface CurveInput {
  id: string;
  kind: ContractKind;
  count: number;
  spec: ContractSpec | null;
}

export function emptyContractIndex(now = new Date()): ContractIndex {
  return { v: 1, updatedAt: Math.floor(now.getTime() / 1000), day: utcDay(now), writes: 0, discovered: [], listed: [], stored: [] };
}

export function utcDay(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function contractKey(marketId: string, month: string): string {
  return `${marketId}:${month}`;
}

export function priorityRank(marketId: string): number {
  const at = CONTRACT_PRIORITY.indexOf(marketId as (typeof CONTRACT_PRIORITY)[number]);
  return at === -1 ? CONTRACT_PRIORITY.length : at;
}

export function yahooTargets(curves: CurveInput[], now = new Date()): ContractTarget[] {
  const out: ContractTarget[] = [];
  for (const curve of curves) {
    if (curve.kind !== "yahoo" || !curve.spec) continue;
    for (const contract of curveContractList(curve.spec, curve.count, now)) {
      out.push(targetFromYahoo(curve.id, contract));
    }
  }
  return out;
}

export function targetFromYahoo(marketId: string, contract: ContractInfo): ContractTarget {
  return {
    marketId,
    month: contract.monthKey,
    label: contract.label,
    ticker: contract.ticker,
    expiry: contract.expiry,
    kind: "yahoo",
    ref: null,
  };
}

export function sortTargets(targets: ContractTarget[]): ContractTarget[] {
  return [...targets].sort((a, b) => {
    const rank = priorityRank(a.marketId) - priorityRank(b.marketId);
    if (rank !== 0) return rank;
    if (a.marketId !== b.marketId) return a.marketId < b.marketId ? -1 : 1;
    return a.month < b.month ? -1 : a.month > b.month ? 1 : 0;
  });
}

export function monthExpired(month: string, now = new Date()): boolean {
  return month < utcDay(now).slice(0, 7);
}

export function mergeContractRows(existing: number[][], incoming: number[][]): number[][] {
  const byTime = new Map<number, number[]>();
  for (const row of existing) if (row.length >= 5) byTime.set(row[0], row);
  for (const row of incoming) if (row.length >= 5) byTime.set(row[0], row);
  return [...byTime.values()].sort((a, b) => a[0] - b[0]);
}

export type ContractStep =
  | { type: "budget" }
  | { type: "discover"; marketId: string }
  | { type: "backfill"; target: ContractTarget }
  | { type: "refresh"; stored: StoredContract }
  | { type: "idle" };

export function withToday(index: ContractIndex, now = new Date()): ContractIndex {
  const day = utcDay(now);
  if (index.day === day) return index;
  return { ...index, day, writes: 0 };
}

/** Backfill missing months first. A refresh runs only when the caller asks, and only for a live month not touched today. */
export function pickContractStep(
  index: ContractIndex,
  yahoo: ContractTarget[],
  discover: string[],
  now = new Date(),
  opts?: { refresh?: boolean; captureOnly?: boolean },
): ContractStep {
  const today = withToday(index, now);
  if (today.writes >= CONTRACT_WRITES_PER_DAY) return { type: "budget" };
  if (!opts?.captureOnly) {
    const have = new Set(today.stored.map((row) => contractKey(row.marketId, row.month)));
    const known = [...yahoo, ...today.listed];
    const ids = [...new Set([...known.map((target) => target.marketId), ...discover])];
    ids.sort((a, b) => priorityRank(a) - priorityRank(b) || (a < b ? -1 : 1));
    for (const id of ids) {
      if (discover.includes(id) && !today.discovered.includes(id)) return { type: "discover", marketId: id };
      const missing = sortTargets(known.filter((target) => target.marketId === id && !have.has(contractKey(target.marketId, target.month))));
      if (missing.length) return { type: "backfill", target: missing[0] };
    }
  }
  if (!opts?.refresh && !opts?.captureOnly) return { type: "idle" };
  const start = Date.parse(`${utcDay(now)}T00:00:00Z`) / 1000;
  const stale = today.stored
    .filter((row) => !row.expired && row.updatedAt < start)
    .sort((a, b) => priorityRank(a.marketId) - priorityRank(b.marketId) || a.updatedAt - b.updatedAt);
  if (!stale.length) return { type: "idle" };
  return { type: "refresh", stored: stale[0] };
}

export function backfillRemaining(index: ContractIndex, yahoo: ContractTarget[], discover: string[]): number {
  const have = new Set(index.stored.map((row) => contractKey(row.marketId, row.month)));
  const known = [...yahoo, ...index.listed].filter((target) => !have.has(contractKey(target.marketId, target.month))).length;
  const unseen = discover.filter((id) => !index.discovered.includes(id)).length;
  return known + unseen * 8;
}

export function finishDay(remaining: number, perDay = CONTRACTS_PER_DAY, now = new Date()): string | null {
  if (remaining <= 0) return null;
  const days = Math.ceil(remaining / perDay);
  return new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}
