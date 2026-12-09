import "server-only";
import { kvBudgetBlocks, readStoredJson, writeStoredJson } from "@/lib/barStore";
import {
  CONTRACT_WRITES_PER_DAY,
  CONTRACTS_PER_DAY,
  backfillRemaining,
  contractKey,
  emptyContractIndex,
  finishDay,
  mergeContractRows,
  monthExpired,
  pickContractStep,
  sortTargets,
  utcDay,
  withToday,
  yahooTargets,
  type ContractIndex,
  type ContractKind,
  type ContractTarget,
  type CurveInput,
  type StoredContract,
} from "@/lib/contractPlan";
import { closeBar, stripLabel, stripMonthKey } from "@/lib/iceBars";
import { daily, loadContracts } from "@/lib/ice";
import { loadEuronextContracts, loadEuronextHistory } from "@/lib/euronext";
import { allCurves, catalog, findMarket } from "@/lib/marketModel";
import { bucketBars } from "@/lib/bucket";
import { yahooChart } from "@/lib/yahoo";
import type { Bar } from "@/lib/types";

const INDEX_KEY = "ct:v1:index";

interface ContractFile {
  marketId: string;
  month: string;
  label: string;
  ticker: string;
  expiry: string;
  kind: ContractKind;
  ref: string | null;
  expired: boolean;
  updatedAt: number;
  bars: number[][];
}

function fileKey(marketId: string, month: string): string {
  return `ct:v1:${marketId}:${month}`;
}

function curves(): CurveInput[] {
  const inputs: CurveInput[] = allCurves().map((curve) => ({
    id: curve.id,
    kind: curve.ice ? "ice" : curve.euronext ? "euronext" : "yahoo",
    count: curve.count,
    spec: curve.spec,
  }));
  if (!inputs.some((curve) => curve.id === "soybeans")) {
    const soybeans = catalog().find((market) => market.id === "soybeans");
    if (soybeans?.contract) inputs.push({ id: "soybeans", kind: "yahoo", count: 8, spec: soybeans.contract });
  }
  return inputs;
}

function discoverIds(): string[] {
  return curves().filter((curve) => curve.kind !== "yahoo").map((curve) => curve.id);
}

export async function readContractIndex(): Promise<ContractIndex> {
  const raw = await readStoredJson(INDEX_KEY);
  if (!raw || typeof raw !== "object") return emptyContractIndex();
  const index = raw as Partial<ContractIndex>;
  if (index.v !== 1 || !Array.isArray(index.stored) || !Array.isArray(index.listed)) return emptyContractIndex();
  return {
    v: 1,
    updatedAt: index.updatedAt ?? 0,
    day: index.day ?? utcDay(),
    writes: index.writes ?? 0,
    discovered: Array.isArray(index.discovered) ? index.discovered : [],
    listed: index.listed,
    stored: index.stored,
  };
}

async function saveIndex(index: ContractIndex): Promise<void> {
  index.updatedAt = Math.floor(Date.now() / 1000);
  index.writes += 1;
  await writeStoredJson(INDEX_KEY, index);
}

export async function readContractBars(marketId: string, month: string): Promise<{ time: number; close: number }[]> {
  const file = await readStoredJson(fileKey(marketId, month)) as ContractFile | null;
  if (!file || !Array.isArray(file.bars)) return [];
  return file.bars.filter((row) => row.length >= 5).map((row) => ({ time: row[0], close: row[4] }));
}

function rowsFromBars(bars: Bar[]): number[][] {
  return bars
    .filter((bar) => Number.isFinite(bar.time) && Number.isFinite(bar.close))
    .map((bar) => [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume ?? 0]);
}

async function fetchRows(target: Pick<ContractTarget, "kind" | "ticker" | "ref" | "marketId">, refresh: boolean): Promise<number[][]> {
  if (target.kind === "yahoo") {
    const chart = await yahooChart(target.ticker, "1d", refresh ? "10d" : "2y");
    return rowsFromBars(bucketBars(chart.bars, "1d"));
  }
  if (target.kind === "ice") {
    const prints = await daily(Number(target.ref), refresh ? 1 : 3);
    return rowsFromBars(prints.map((print) => closeBar(print.time, print.price)));
  }
  const curve = allCurves().find((item) => item.id === target.marketId);
  if (!curve?.euronext || !target.ref) return [];
  const bars = await loadEuronextHistory(curve.euronext, target.ref);
  return rowsFromBars(bars);
}

async function writeContract(target: ContractTarget, incoming: number[][], now: number): Promise<StoredContract> {
  const key = fileKey(target.marketId, target.month);
  const previous = await readStoredJson(key) as ContractFile | null;
  const bars = mergeContractRows(previous?.bars ?? [], incoming);
  const expired = monthExpired(target.month) || target.expiry < utcDay();
  const file: ContractFile = {
    marketId: target.marketId,
    month: target.month,
    label: target.label,
    ticker: target.ticker,
    expiry: target.expiry,
    kind: target.kind,
    ref: target.ref,
    expired,
    updatedAt: now,
    bars,
  };
  await writeStoredJson(key, file);
  return {
    marketId: target.marketId,
    month: target.month,
    label: target.label,
    ticker: target.ticker,
    expiry: target.expiry,
    kind: target.kind,
    ref: target.ref,
    expired,
    bars: bars.length,
    first: bars[0]?.[0] ?? null,
    last: bars[bars.length - 1]?.[0] ?? null,
    updatedAt: now,
  };
}

function remember(index: ContractIndex, row: StoredContract): void {
  const key = contractKey(row.marketId, row.month);
  const at = index.stored.findIndex((item) => contractKey(item.marketId, item.month) === key);
  if (at === -1) index.stored.push(row);
  else index.stored[at] = row;
}

async function discoverMarket(marketId: string): Promise<ContractTarget[]> {
  const curve = allCurves().find((item) => item.id === marketId);
  if (!curve) return [];
  if (curve.ice) {
    const market = curve.marketId ? findMarket(curve.marketId) : null;
    if (!market?.ice) return [];
    const { list } = await loadContracts(market.ice);
    return list.map((contract) => ({
      marketId,
      month: stripMonthKey(contract.strip),
      label: stripLabel(contract.strip),
      ticker: String(contract.marketId),
      expiry: `${stripMonthKey(contract.strip)}-01`,
      kind: "ice" as const,
      ref: String(contract.marketId),
    })).filter((target) => /^\d{4}-\d{2}$/.test(target.month));
  }
  if (curve.euronext) {
    const listed = await loadEuronextContracts(curve.euronext);
    return listed.map((contract) => {
      const [day, month, year] = contract.md.split("-");
      return {
        marketId,
        month: `${year}-${month}`,
        label: contract.label,
        ticker: contract.md,
        expiry: `${year}-${month}-${day}`,
        kind: "euronext" as const,
        ref: contract.md,
      };
    });
  }
  return [];
}

export async function runContractCron(mode: "backfill" | "capture"): Promise<{
  action: string;
  marketId?: string;
  month?: string;
  bars?: number;
  remaining: number;
}> {
  if (await kvBudgetBlocks()) return { action: "kv-write-budget", remaining: 0 };
  const now = new Date();
  const index = withToday(await readContractIndex(), now);
  const yahoo = yahooTargets(curves(), now);
  const discover = discoverIds();
  const step = pickContractStep(index, yahoo, discover, now, { refresh: mode === "capture", captureOnly: mode === "capture" });
  const remaining = () => backfillRemaining(index, yahoo, discover);
  if (step.type === "budget" || step.type === "idle") return { action: step.type, remaining: remaining() };
  if (step.type === "discover") {
    const listed = await discoverMarket(step.marketId);
    index.listed = [...index.listed.filter((item) => item.marketId !== step.marketId), ...listed];
    if (!index.discovered.includes(step.marketId)) index.discovered.push(step.marketId);
    await saveIndex(index);
    return { action: "discover", marketId: step.marketId, bars: listed.length, remaining: remaining() };
  }
  const target = step.type === "backfill"
    ? step.target
    : {
      marketId: step.stored.marketId,
      month: step.stored.month,
      label: step.stored.label,
      ticker: step.stored.ticker,
      expiry: step.stored.expiry,
      kind: step.stored.kind,
      ref: step.stored.ref,
    };
  let incoming: number[][] = [];
  try {
    incoming = await fetchRows(target, step.type === "refresh");
  } catch {
    incoming = [];
  }
  const saved = await writeContract(target, incoming, Math.floor(now.getTime() / 1000));
  index.writes += 1;
  remember(index, saved);
  await saveIndex(index);
  return { action: step.type, marketId: saved.marketId, month: saved.month, bars: saved.bars, remaining: remaining() };
}

export async function contractBackfillStatus(now = new Date()) {
  const index = withToday(await readContractIndex(), now);
  const yahoo = yahooTargets(curves(), now);
  const discover = discoverIds();
  const remaining = backfillRemaining(index, yahoo, discover);
  const storedByKey = new Map(index.stored.map((row) => [contractKey(row.marketId, row.month), row]));
  const months = sortTargets([...yahoo, ...index.listed]).map((target) => {
    const row = storedByKey.get(contractKey(target.marketId, target.month));
    return {
      marketId: target.marketId,
      month: target.month,
      label: target.label,
      bars: row?.bars ?? 0,
      first: row?.first ?? null,
      last: row?.last ?? null,
      expired: row?.expired ?? monthExpired(target.month, now),
    };
  });
  return {
    tracked: index.stored.length,
    listed: months.length,
    remaining,
    writesToday: index.writes,
    writeBudget: CONTRACT_WRITES_PER_DAY,
    perDay: CONTRACTS_PER_DAY,
    finish: finishDay(remaining, CONTRACTS_PER_DAY, now),
    contracts: months,
  };
}
