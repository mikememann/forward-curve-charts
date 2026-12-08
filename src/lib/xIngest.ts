import { BLOOMBERG_RULES, marketNames } from "@/lib/newsFeeds";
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
    const markets = resolveMarkets(parsed);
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

function resolveMarkets(item: XIncoming & { time: number }): string[] {
  const named = item.markets.filter((id) => KNOWN.has(id));
  if (item.markets.length && named.length) return [...new Set(named)];
  return matchMarkets(item.text, BLOOMBERG_RULES).map((market) => market.id);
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
    text: item.text.trim().slice(0, 280),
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
