import "server-only";
import { igCall } from "@/lib/igAllow";
import { dailyRangeQuery, extraPageNumbers, mergeBars, pageQuery, parseIgPrices, planIgFetch, priceQuery, barsFromCache, decodeKv, type IgAllowance, type IgPageData, type IgPricesBody } from "@/lib/igParse";
import { readStoredJson, writeStoredJson } from "@/lib/barStore";
import type { Bar, Timeframe } from "@/lib/types";

/**
 * Read-only IG REST session.
 * Credentials stay in IG_API_KEY, IG_USERNAME and IG_PASSWORD.
 * IG_ACC_TYPE=DEMO uses the demo host. Anything else is the live host.
 * The account is a spread-betting account. This module never places a trade.
 */

const LIVE = "https://api.ig.com/gateway/deal";
const DEMO = "https://demo-api.ig.com/gateway/deal";
export const MM_WATCHLIST_ID = "6bbb7b9a-3290-4e30-8907-a710fffc2034";

const RESOLUTION: Record<"15m" | "1h" | "1d", string> = {
  "15m": "MINUTE_15",
  "1h": "HOUR",
  "1d": "DAY",
};

// Session and the weekly allowance live in this process only. They are not read from KV.
// A KV payload for either one would go through sessionFromCache / allowanceFromCache,
// which accept a JSON string or an already-parsed object and reject anything else.
let session: { cst: string; token: string } | null = null;
let allowance: IgAllowance | null = null;
let allowanceWrittenAt = 0;

export function igConfigured(): boolean {
  return Boolean(igEnv("IG_API_KEY") && igEnv("IG_USERNAME") && igEnv("IG_PASSWORD"));
}

export function currentAllowance(): IgAllowance | null {
  return allowance;
}

function igEnv(name: string): string {
  let value = (process.env[name] ?? "").trim().replace(/^\uFEFF/, "");
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

/** Counts only. The identifier itself is never included. */
function identifierShape(value: string): string {
  const other = value.replace(/[A-Za-z0-9._@+-]/g, "").length;
  return `len=${value.length} at=${value.includes("@") ? 1 : 0} space=${/\s/.test(value) ? 1 : 0} other=${other}`;
}

let activeHost = LIVE;

function host(): string {
  return activeHost;
}

function preferredHost(): string {
  return igEnv("IG_ACC_TYPE") === "DEMO" ? DEMO : LIVE;
}

function igFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = typeof input === "string" ? input : input instanceof URL ? `${input.pathname}${input.search}` : input.url;
  return fetch(`${host()}${path}`, init);
}

async function igFailure(res: Response): Promise<string> {
  const text = (await res.text()).trim();
  if (/^error\.[a-z0-9.-]+$/i.test(text)) return `${res.status} ${text}`;
  try {
    const body = JSON.parse(text) as { errorCode?: unknown };
    if (typeof body.errorCode === "string" && /^[a-z0-9._-]{1,80}$/i.test(body.errorCode)) return `${res.status} ${body.errorCode}`;
    const keys = Object.keys(body as object).filter((key) => /^[a-z0-9_-]{1,40}$/i.test(key)).slice(0, 6);
    return keys.length ? `${res.status} keys=${keys.join(",")}` : String(res.status);
  } catch {
    return String(res.status);
  }
}

async function openSession(base: string): Promise<string | null> {
  activeHost = base;
  const res = await igCall("POST", "/session", igFetch, {
    headers: {
      "X-IG-API-KEY": igEnv("IG_API_KEY"),
      VERSION: "2",
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": "MMCharts/1.0",
    },
    body: JSON.stringify({
      identifier: igEnv("IG_USERNAME"),
      password: igEnv("IG_PASSWORD"),
    }),
  });
  if (!res.ok) return igFailure(res);
  const cst = res.headers.get("CST");
  const token = res.headers.get("X-SECURITY-TOKEN");
  if (!cst || !token) return `${res.status} no-tokens`;
  session = { cst, token };
  return null;
}

async function login(): Promise<void> {
  activeHost = preferredHost();
  const failure = await openSession(activeHost);
  if (!failure) return;
  session = null;
  const shape = identifierShape(igEnv("IG_USERNAME"));
  throw new Error(`IG login failed (${failure}; identifier ${shape}). Check the server credentials.`);
}

async function authed(path: string, version: string, retry = true): Promise<Response> {
  if (!session) await login();
  const current = session;
  if (!current) throw new Error("IG session was not created.");
  const res = await igCall("GET", path, igFetch, {
    headers: {
      "X-IG-API-KEY": igEnv("IG_API_KEY"),
      "User-Agent": "MMCharts/1.0",
      CST: current.cst,
      "X-SECURITY-TOKEN": current.token,
      VERSION: version,
      Accept: "application/json",
    },
  });
  if (res.status === 401 && retry) {
    session = null;
    await login();
    return authed(path, version, false);
  }
  return res;
}

function storeKey(epic: string, resolution: string): string {
  return `ig:${epic}:${resolution}`;
}

function readDepth(raw: unknown): { bars: Bar[]; probed: boolean } {
  const value = decodeKv(raw);
  if (Array.isArray(value)) return { bars: barsFromCache(value) ?? [], probed: false };
  if (!value || typeof value !== "object" || !Array.isArray((value as { bars?: unknown }).bars)) {
    return { bars: [], probed: false };
  }
  const row = value as { bars: unknown; probed?: unknown };
  return { bars: barsFromCache(row.bars) ?? [], probed: row.probed === true };
}

/**
 * IG prices for one epic. The maximum window is requested once and stored.
 * A later call refreshes only the recent tail. `allowDeep: false` never starts
 * that first full window (used when the weekly allowance is already low).
 * `deep` is true when the returned bars are that cached full window.
 */
export async function loadIgBars(
  epic: string,
  timeframe: "15m" | "1h" | "1d",
  want: number,
  opts?: { allowDeep?: boolean; cacheOnly?: boolean },
): Promise<{ bars: Bar[]; allowance: IgAllowance | null; deep: boolean }> {
  const resolution = RESOLUTION[timeframe];
  const key = storeKey(epic, resolution);
  const stored = readDepth(await readStoredJson(key));
  if (opts?.cacheOnly) return { bars: stored.bars, allowance, deep: stored.probed };
  const period = timeframe === "15m" ? 900 : timeframe === "1h" ? 3600 : 86_400;
  const newest = stored.bars.at(-1)?.time ?? 0;
  const fresh = stored.bars.length > 0 && newest > Math.floor(Date.now() / 1000) - period * 2;
  const plan = planIgFetch({
    timeframe,
    want,
    allowDeep: opts?.allowDeep ?? true,
    probed: stored.probed,
    cached: stored.bars.length,
    fresh,
  });
  if (plan.fetch == null) return { bars: stored.bars, allowance, deep: stored.probed };
  const got = await fetchPriceWindow(epic, resolution, plan.fetch);
  if (got.allowance) allowance = got.allowance;
  const bars = mergeBars(stored.bars, got.bars);
  const probed = plan.markProbed && (stored.probed || got.bars.length > 0);
  if (bars.length) await writeStoredJson(key, { bars, probed, savedAt: Math.floor(Date.now() / 1000) });
  return { bars, allowance, deep: probed };
}

/**
 * The newest daily bars only, one request, no further pages.
 * `max` is capped at 10 so a fill of a few close-only days cannot walk the archive.
 */
export async function fetchIgDailyLimit(epic: string, max: number, cap = 10): Promise<{ bars: Bar[]; allowance: IgAllowance | null }> {
  const capped = Math.max(1, Math.min(cap, Math.floor(max)));
  const first = await readPricePage(epic, dailyRangeQuery({ max: capped }));
  if (first.bars.length) return { bars: first.bars, allowance: first.allowance };
  const params = dailyRangeQuery({ max: capped });
  params.set("pageSize", String(capped));
  const second = await readPricePage(epic, params);
  return { bars: second.bars, allowance: second.allowance ?? first.allowance };
}

/** One dated daily window. Used when a market ignores the open-ended max request. */
export async function fetchIgDailyBetween(epic: string, max: number, from: string, to: string): Promise<{ bars: Bar[]; allowance: IgAllowance | null }> {
  const capped = Math.max(1, Math.min(250, Math.floor(max)));
  const params = dailyRangeQuery({ max: capped, from, to });
  const page = await readPricePage(epic, params);
  return { bars: page.bars, allowance: page.allowance };
}

/** Latest daily page, or one date window when walking backwards. Read-only. */
export async function fetchIgDailyPage(epic: string, opts: { from?: string | null; to?: string | null; max: number }): Promise<{ bars: Bar[]; allowance: IgAllowance | null }> {
  const first = await readPricePage(epic, dailyRangeQuery(opts));
  let bars = first.bars;
  let pageAllowance = first.allowance;
  const pageSize = first.page?.pageSize && first.page.pageSize > 0 ? first.page.pageSize : 20;
  for (const pageNumber of extraPageNumbers(first.page)) {
    const params = dailyRangeQuery(opts);
    params.set("pageSize", String(pageSize));
    params.set("pageNumber", String(pageNumber));
    const next = await readPricePage(epic, params);
    if (next.allowance) pageAllowance = next.allowance;
    bars = mergeBars(bars, next.bars);
  }
  return { bars, allowance: pageAllowance };
}

/** One navigation node. Names and epics only. */
export async function browseIgNavigation(nodeId: string | null): Promise<{
  nodes: { id: string; name: string }[];
  markets: { epic: string; name: string; expiry: string | null }[];
}> {
  const path = nodeId ? `/marketnavigation/${encodeURIComponent(nodeId)}` : "/marketnavigation";
  const res = await authed(path, "1");
  if (!res.ok) return { nodes: [], markets: [] };
  const body = (await res.json()) as {
    nodes?: { id?: string; name?: string }[];
    markets?: { epic?: string; instrumentName?: string; expiry?: string | null }[];
  };
  return {
    nodes: (body.nodes ?? []).filter((row) => row.id).map((row) => ({ id: String(row.id), name: row.name || "" })),
    markets: (body.markets ?? []).filter((row) => row.epic).map((row) => ({
      epic: row.epic as string,
      name: row.instrumentName || "",
      expiry: row.expiry ?? null,
    })),
  };
}

/**
 * Shape of one daily price response. Counts and field types only, so a market
 * with no history can be told apart from a market whose quotes are strings.
 * One point at most. No quote values.
 */
export async function probeIgDaily(epic: string): Promise<{
  epic: string;
  marketStatus: number;
  name: string;
  expiry: string | null;
  type: string | null;
  related: string[];
  quoted: boolean;
  priceStatus: number;
  priceCount: number;
  quoteTypes: Record<string, string>;
  allowanceRemaining: number | null;
}> {
  const market = await authed(`/markets/${encodeURIComponent(epic)}`, "3");
  const marketBody = market.ok ? ((await market.json()) as { instrument?: Record<string, unknown>; snapshot?: Record<string, unknown> }) : null;
  const instrument = marketBody?.instrument ?? {};
  const snapshot = marketBody?.snapshot ?? {};
  const related = epicStrings(instrument).filter((item) => item !== epic).slice(0, 8);
  const res = await authed(`/prices/${encodeURIComponent(epic)}?resolution=DAY&max=1&pageSize=1`, "3");
  let priceCount = 0;
  const quoteTypes: Record<string, string> = {};
  let allowanceRemaining: number | null = null;
  if (res.ok) {
    const body = (await res.json()) as IgPricesBody;
    priceCount = body.prices?.length ?? 0;
    const close = body.prices?.[0]?.closePrice;
    if (close && typeof close === "object") {
      for (const [key, value] of Object.entries(close)) quoteTypes[key] = value == null ? "null" : typeof value;
    }
    const remaining = body.metadata?.allowance?.remainingAllowance;
    allowanceRemaining = typeof remaining === "number" ? remaining : null;
  }
  return {
    epic,
    marketStatus: market.status,
    name: typeof instrument.name === "string" ? instrument.name : "",
    expiry: typeof instrument.expiry === "string" ? instrument.expiry : null,
    type: typeof instrument.type === "string" ? instrument.type : null,
    related,
    quoted: typeof snapshot.bid === "number" || typeof snapshot.offer === "number",
    priceStatus: res.status,
    priceCount,
    quoteTypes,
    allowanceRemaining,
  };
}

function epicStrings(value: unknown, depth = 0): string[] {
  if (depth > 4 || value == null) return [];
  if (typeof value === "string") return /\.IP$/.test(value) ? [value] : [];
  if (typeof value !== "object") return [];
  const out: string[] = [];
  for (const item of Object.values(value)) out.push(...epicStrings(item, depth + 1));
  return [...new Set(out)];
}

export interface IgDaySnapshot {
  status: number;
  name: string;
  marketStatus: string;
  bid: number | null;
  offer: number | null;
  high: number | null;
  low: number | null;
  open: number | null;
}

function asNum(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function quoteMid(value: unknown): number | null {
  if (!value || typeof value !== "object") return asNum(value);
  const row = value as { bid?: unknown; offer?: unknown; ask?: unknown; lastTraded?: unknown };
  const bid = asNum(row.bid);
  const offer = asNum(row.offer ?? row.ask);
  if (bid != null && offer != null) return (bid + offer) / 2;
  return asNum(row.lastTraded) ?? bid ?? offer;
}

/**
 * Live market snapshot. GET /markets only, so the historical-data allowance is not used.
 * Open is included when IG sends it.
 */
export interface IgTtfReading {
  status: number;
  bid: number | null;
  offer: number | null;
  lastDealing: string | null;
  netChange: number | null;
  percentageChange: number | null;
}

/**
 * One ICE Endex TTF month. GET /markets only, so the historical allowance is not used.
 * Offline months still return a bid and an offer.
 */
export async function readIgTtfSlot(epic: string): Promise<IgTtfReading> {
  const res = await authed(`/markets/${encodeURIComponent(epic)}`, "3");
  if (!res.ok) return { status: res.status, bid: null, offer: null, lastDealing: null, netChange: null, percentageChange: null };
  const body = (await res.json()) as {
    instrument?: { expiryDetails?: { lastDealingDate?: unknown } };
    snapshot?: Record<string, unknown>;
  };
  const dealing = body.instrument?.expiryDetails?.lastDealingDate;
  const snapshot = body.snapshot ?? {};
  return {
    status: res.status,
    bid: asNum(snapshot.bid),
    offer: asNum(snapshot.offer),
    lastDealing: typeof dealing === "string" ? dealing : null,
    netChange: asNum(snapshot.netChange),
    percentageChange: asNum(snapshot.percentageChange),
  };
}

export async function readIgMarketSnapshot(epic: string): Promise<IgDaySnapshot> {
  const res = await authed(`/markets/${encodeURIComponent(epic)}`, "3");
  if (!res.ok) return { status: res.status, name: "", marketStatus: "", bid: null, offer: null, high: null, low: null, open: null };
  const body = (await res.json()) as { instrument?: Record<string, unknown>; snapshot?: Record<string, unknown> };
  const instrument = body.instrument ?? {};
  const snapshot = body.snapshot ?? {};
  return {
    status: res.status,
    name: typeof instrument.name === "string" ? instrument.name : "",
    marketStatus: typeof snapshot.marketStatus === "string" ? snapshot.marketStatus : "",
    bid: asNum(snapshot.bid),
    offer: asNum(snapshot.offer),
    high: asNum(snapshot.high),
    low: asNum(snapshot.low),
    open: quoteMid(snapshot.openPrice) ?? asNum(snapshot.open) ?? quoteMid(instrument.opening),
  };
}

/**
 * One read of IG's news route. The body is not stored: only the status, so a
 * missing route can be reported without keeping whatever IG sent back.
 */
export async function probeIgNews(): Promise<{ status: number; note: string }> {
  try {
    const res = await authed("/news", "1");
    if (res.status === 404) return { status: 404, note: "IG REST has no /news route" };
    if (!res.ok) return { status: res.status, note: `IG /news returned HTTP ${res.status}` };
    return { status: res.status, note: "IG /news answered, without a headline feed this app can store" };
  } catch {
    return { status: 0, note: "IG news probe did not complete" };
  }
}

/** Instrument name only. This is not a price history request. */
export async function lookupIgMarket(epic: string): Promise<{ epic: string; name: string; expiry: string | null; status: number }> {
  const res = await authed(`/markets/${encodeURIComponent(epic)}`, "3");
  if (!res.ok) return { epic, name: "", expiry: null, status: res.status };
  const body = (await res.json()) as { instrument?: { name?: string; expiry?: string | null } };
  return {
    epic,
    name: body.instrument?.name || "",
    expiry: body.instrument?.expiry ?? null,
    status: res.status,
  };
}

/** Market search. Used to find the current Month slot when the watchlist does not list that family. */
export async function searchIgMarkets(term: string): Promise<{ epic: string; name: string; expiry: string | null }[]> {
  const res = await authed(`/markets?searchTerm=${encodeURIComponent(term)}`, "1");
  if (!res.ok) return [];
  const body = (await res.json()) as { markets?: { epic?: string; instrumentName?: string; expiry?: string | null }[] };
  return (body.markets ?? [])
    .filter((row) => row.epic)
    .map((row) => ({
      epic: row.epic as string,
      name: row.instrumentName || "",
      expiry: row.expiry ?? null,
    }));
}

export async function readIgDepthCache(epic: string): Promise<Bar[]> {
  return readDepth(await readStoredJson(`ig:${epic}:DAY`)).bars;
}

async function fetchPriceWindow(epic: string, resolution: string, max: number): Promise<{ bars: Bar[]; allowance: IgAllowance | null }> {
  const first = await readPricePage(epic, priceQuery(resolution, max));
  let bars = first.bars;
  let pageAllowance = first.allowance;
  const pageSize = first.page?.pageSize && first.page.pageSize > 0 ? first.page.pageSize : 20;
  for (const pageNumber of extraPageNumbers(first.page)) {
    const next = await readPricePage(epic, pageQuery(resolution, max, pageNumber, pageSize));
    if (next.allowance) pageAllowance = next.allowance;
    bars = mergeBars(bars, next.bars);
  }
  return { bars, allowance: pageAllowance };
}

async function readPricePage(epic: string, params: URLSearchParams): Promise<{ bars: Bar[]; allowance: IgAllowance | null; page: IgPageData | undefined }> {
  const res = await authed(`/prices/${encodeURIComponent(epic)}?${params}`, "3");
  if (!res.ok) throw new Error(`IG prices failed (${res.status}) for ${epic}.`);
  const body = (await res.json()) as IgPricesBody;
  const parsed = parseIgPrices(body);
  if (parsed.allowance) {
    allowance = parsed.allowance;
    const now = Date.now();
    if (now - allowanceWrittenAt > 60 * 60_000) {
      allowanceWrittenAt = now;
      await writeStoredJson("ig:allowance:v1", {
        remaining: parsed.allowance.remainingAllowance,
        total: parsed.allowance.totalAllowance,
        updatedAt: Math.floor(now / 1000),
      });
    }
  }
  return { bars: parsed.bars, allowance: parsed.allowance, page: body.metadata?.pageData };
}

export interface IgWatchlistMarket {
  epic: string;
  name: string;
  expiry: string | null;
  bid: number | null;
  offer: number | null;
}

export async function loadMmWatchlist(): Promise<{ id: string; name: string; markets: IgWatchlistMarket[] }> {
  const listed = await authed("/watchlists", "1");
  if (!listed.ok) throw new Error(`IG watchlists failed (${listed.status}).`);
  const body = (await listed.json()) as { watchlists?: { id?: string; name?: string }[] };
  const match = (body.watchlists ?? []).find((row) => row.name === "MM");
  const id = match?.id || MM_WATCHLIST_ID;
  const detail = await authed(`/watchlists/${id}`, "1");
  if (!detail.ok) throw new Error(`IG watchlist ${id} failed (${detail.status}).`);
  const raw = (await detail.json()) as {
    markets?: { epic?: string; instrumentName?: string; expiry?: string; bid?: number; offer?: number }[];
  };
  return {
    id,
    name: match?.name || "MM",
    markets: (raw.markets ?? [])
      .filter((row) => row.epic)
      .map((row) => ({
        epic: row.epic as string,
        name: row.instrumentName || row.epic || "",
        expiry: row.expiry ?? null,
        bid: typeof row.bid === "number" ? row.bid : null,
        offer: typeof row.offer === "number" ? row.offer : null,
      })),
  };
}

export function resolutionFor(timeframe: Timeframe): string | null {
  if (timeframe === "15m" || timeframe === "1h" || timeframe === "1d") return RESOLUTION[timeframe];
  return null;
}
