import { BLOOMBERG_RULES, marketNames, type MarketKeyword } from "@/lib/newsFeeds";
import { NEWS_KEEP_DAYS, NEWS_PER_MARKET, matchMarkets, type NewsItem } from "@/lib/newsParse";

export const X_INGEST_MAX = 300;

export interface XIncoming {
  id: string;
  url: string;
  author: string;
  authorName: string;
  text: string;
  createdAt: string;
  likes: number;
  reposts: number;
  query: string;
  markets: string[];
}

export interface IngestCounts {
  accepted: number;
  duplicate: number;
  rejected: number;
}

const KNOWN = new Set(marketNames().map((market) => market.id));

/** Extra phrases for X. The group's markets are still only candidates. */
const X_EXTRA: MarketKeyword[] = [
  { ids: [{ id: "gold", name: "Gold" }], terms: ["gold"] },
  { ids: [{ id: "soybeans", name: "CBOT Soybeans" }, { id: "soyoil", name: "CBOT Soyoil" }, { id: "cot-soy", name: "COT soybeans" }], terms: ["soybean", "soybeans", "soyoil", "soy oil"] },
  { ids: [{ id: "de-power", name: "DE day-ahead power" }, { id: "de-baseload", name: "DE baseload month" }], terms: ["german power", "german electricity", "germany power", "german baseload", "german day ahead"] },
  { ids: [{ id: "uk-power", name: "UK power spot" }], terms: ["uk power", "uk electricity", "uk baseload", "uk day ahead"] },
  { ids: [{ id: "gbpusd", name: "GBP/USD" }], terms: ["sterling", "pound dollar"] },
  { ids: [{ id: "gbpeur", name: "GBP/EUR" }], terms: ["pound euro"] },
  { ids: [{ id: "gbpzar", name: "GBP/ZAR" }], terms: ["pound rand"] },
  { ids: [{ id: "gbpsek", name: "GBP/SEK" }], terms: ["pound krona"] },
  { ids: [{ id: "gbpaed", name: "GBP/AED" }], terms: ["pound dirham", "gbp/aed"] },
  { ids: [{ id: "eurusd", name: "EUR/USD" }], terms: ["euro dollar"] },
  { ids: [{ id: "occ", name: "Recyclable paper PPI" }, { id: "pulp", name: "Wood pulp PPI" }], terms: ["pulp", "containerboard"] },
];

const OIL_CONTEXT = ["crude", "oil", "oils", "barrel", "barrels", "petroleum", "opec", "wti", "aramco", "refiner", "refiners", "refinery", "benchmark"];

export function mergeXItems(existing: NewsItem[], incoming: NewsItem[], nowSec: number): NewsItem[] {
  const byKey = new Map<string, NewsItem>();
  for (const item of [...incoming, ...existing]) {
    if (item.source !== "X") continue;
    const key = `${item.marketId}:${statusId(item.url) ?? item.url}`;
    const prev = byKey.get(key);
    if (!prev || item.time >= prev.time) byKey.set(key, item);
  }
  const cutoff = nowSec - NEWS_KEEP_DAYS * 86_400;
  const grouped = new Map<string, NewsItem[]>();
  for (const item of byKey.values()) {
    if (item.time < cutoff) continue;
    const list = grouped.get(item.marketId) ?? [];
    list.push(item);
    grouped.set(item.marketId, list);
  }
  const out: NewsItem[] = [];
  for (const list of grouped.values()) {
    list.sort((a, b) => b.time - a.time);
    out.push(...list.slice(0, NEWS_PER_MARKET));
  }
  out.sort((a, b) => b.time - a.time);
  return out;
}

/** Validate a POST body. Unknown markets fall through to the keyword list. */
export function acceptXItems(raw: unknown, existing: NewsItem[], nowSec: number): { items: NewsItem[]; counts: IngestCounts } {
  const counts: IngestCounts = { accepted: 0, duplicate: 0, rejected: 0 };
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as { items?: unknown } : null;
  const list = Array.isArray(body?.items) ? body.items : null;
  if (!list) return { items: existing.filter((item) => item.source === "X"), counts: { ...counts, rejected: 1 } };
  const rows = list.slice(0, X_INGEST_MAX);
  counts.rejected += Math.max(0, list.length - rows.length);
  const seen = new Set(existing.map((item) => statusId(item.url)).filter((id): id is string => Boolean(id)));
  const batch = new Set<string>();
  const fresh: NewsItem[] = [];
  for (const row of rows) {
    const parsed = parseIncoming(row, nowSec);
    if (!parsed) {
      counts.rejected += 1;
      continue;
    }
    if (seen.has(parsed.id) || batch.has(parsed.id)) {
      counts.duplicate += 1;
      continue;
    }
    const markets = fileXMarkets(parsed.text, parsed.markets);
    if (!markets.length) {
      counts.rejected += 1;
      continue;
    }
    batch.add(parsed.id);
    for (const marketId of markets) {
      fresh.push({
        marketId,
        title: parsed.text,
        source: "X",
        time: parsed.time,
        url: parsed.url,
        snippet: `@${parsed.author}`,
      });
    }
  }
  const items = mergeXItems(existing, fresh, nowSec);
  const kept = new Set(items.map((item) => statusId(item.url)).filter((id): id is string => Boolean(id)));
  for (const id of batch) {
    if (kept.has(id)) counts.accepted += 1;
    else counts.rejected += 1;
  }
  return { items, counts };
}

/**
 * File a post only under candidate markets whose keywords are in the text.
 * An empty candidate list searches every market. No match drops the post.
 * Brent and Dubai need oil context, so a photo credit or a city name does not qualify.
 */
export function fileXMarkets(text: string, candidates: string[]): string[] {
  const decoded = decodeXText(text);
  const matched = new Set(matchMarkets(decoded, BLOOMBERG_RULES).map((market) => market.id));
  const known = [...new Set(candidates.filter((id) => KNOWN.has(id)))];
  if (known.length) {
    for (const market of matchMarkets(decoded, X_EXTRA)) {
      if (known.includes(market.id)) matched.add(market.id);
    }
  }
  const hay = haystack(decoded);
  const brentOk = hasWord(hay, "brent") && (hay.includes(" dated brent ") || oilContext(hay));
  if (!brentOk) {
    matched.delete("brent");
    matched.delete("dated-brent");
  }
  const dubaiOk = (hasWord(hay, "dubai") || hasWord(hay, "oman")) && oilContext(hay);
  if (!dubaiOk) matched.delete("dubai");
  else if (!known.length || known.includes("dubai")) matched.add("dubai");
  if (known.length) return [...matched].filter((id) => known.includes(id));
  if (candidates.length) return [];
  return [...matched];
}

/** Group rows are the candidates. Keyword matching decides where each post stays. */
export function refileXPosts(items: NewsItem[], nowSec: number): NewsItem[] {
  const groups = new Map<string, NewsItem[]>();
  for (const item of items) {
    if (item.source !== "X") continue;
    const id = statusId(item.url) ?? item.url;
    const list = groups.get(id) ?? [];
    list.push(item);
    groups.set(id, list);
  }
  const fresh: NewsItem[] = [];
  for (const group of groups.values()) {
    const title = decodeXText(group[0].title).slice(0, 280);
    const markets = fileXMarkets(title, group.map((item) => item.marketId));
    for (const marketId of markets) fresh.push({ ...group[0], marketId, title });
  }
  return mergeXItems([], fresh, nowSec);
}

/** One row per X post when the news view is not filtered to a market. */
export function dedupeXForAllMarkets<T extends { source: string; url: string }>(items: T[], allMarkets: boolean): T[] {
  if (!allMarkets) return items;
  const seen = new Set<string>();
  return items.filter((item) => {
    if (item.source !== "X") return true;
    const id = statusId(item.url) ?? item.url;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function decodeXText(value: string): string {
  let current = value;
  for (let pass = 0; pass < 2; pass += 1) {
    const next = current
      .replace(/&gt;/g, ">")
      .replace(/&lt;/g, "<")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&amp;/g, "&");
    if (next === current) break;
    current = next;
  }
  return current.replace(/\s+/g, " ").trim();
}

function haystack(text: string): string {
  return ` ${text.toLowerCase().replace(/[^a-z0-9/]+/g, " ").replace(/ +/g, " ")} `;
}

function hasWord(hay: string, word: string): boolean {
  return hay.includes(` ${word} `) || hay.includes(` ${word}/`) || hay.includes(`/${word} `) || hay.includes(`/${word}/`);
}

function oilContext(hay: string): boolean {
  return OIL_CONTEXT.some((word) => hasWord(hay, word));
}

function parseIncoming(row: unknown, nowSec: number): (XIncoming & { time: number }) | null {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const item = row as Partial<XIncoming>;
  if (typeof item.id !== "string" || !/^[A-Za-z0-9_]{1,30}$/.test(item.id)) return null;
  if (typeof item.url !== "string" || !postUrl(item.url, item.id)) return null;
  if (typeof item.author !== "string") return null;
  const author = item.author.replace(/^@/, "").trim();
  if (!/^[A-Za-z0-9_]{1,20}$/.test(author)) return null;
  if (typeof item.authorName !== "string" || item.authorName.length > 80) return null;
  if (typeof item.text !== "string" || !item.text.trim()) return null;
  if (typeof item.createdAt !== "string") return null;
  const ms = Date.parse(item.createdAt);
  if (!Number.isFinite(ms)) return null;
  const time = Math.round(ms / 1000);
  if (time > nowSec + 86_400 || time < nowSec - NEWS_KEEP_DAYS * 86_400) return null;
  if (!countOk(item.likes) || !countOk(item.reposts)) return null;
  if (typeof item.query !== "string" || item.query.length > 40) return null;
  if (!Array.isArray(item.markets) || item.markets.some((id) => typeof id !== "string" || id.length > 40)) return null;
  return {
    id: item.id,
    url: item.url,
    author,
    authorName: item.authorName,
    text: decodeXText(item.text).slice(0, 280),
    createdAt: item.createdAt,
    likes: item.likes as number,
    reposts: item.reposts as number,
    query: item.query,
    markets: item.markets as string[],
    time,
  };
}

function countOk(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 1e12;
}

function postUrl(url: string, id: string): boolean {
  return /^https:\/\/(x|twitter)\.com\/[A-Za-z0-9_]{1,20}\/status\/[A-Za-z0-9_]+$/.test(url) && url.endsWith(`/status/${id}`);
}

export function statusId(url: string): string | null {
  const match = url.match(/\/status\/([A-Za-z0-9_]+)$/);
  return match ? match[1] : null;
}
