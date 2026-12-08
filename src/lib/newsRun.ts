import "server-only";
import { readStoredJson, writeStoredJson } from "@/lib/barStore";
import { BLOOMBERG_RULES, feedsForShard, NEWS_SHARDS, type NewsFeed } from "@/lib/newsFeeds";
import { dedupeNews, matchMarkets, parseRss, sameNews, type NewsItem, type RssItem } from "@/lib/newsParse";
import { mergeXItems } from "@/lib/xIngest";
import { probeIgNews } from "@/lib/ig";

const KEY = (shard: number) => `news:v1:shard:${shard}`;
const X_KEY = "news:v1:x";
const IG_AGAIN_SEC = 14 * 86_400;

export interface NewsShardFile {
  at: number;
  items: NewsItem[];
  ig?: { status: number; note: string; at: number };
}

export interface NewsShardResult {
  shard: number;
  feeds: number;
  fetched: number;
  items: number;
  wrote: boolean;
  parseMs: number;
  subrequests: number;
  ig: { status: number; note: string } | null;
  fails: string[];
  jsonMs: number;
  bytes: number;
}

export async function runNewsShard(shard: number, now = new Date()): Promise<NewsShardResult> {
  const feeds = feedsForShard(shard);
  const previous = await readShard(shard);
  let subrequests = 1;
  let parseMs = 0;
  const fresh: NewsItem[] = [];
  const failed = new Set<string>();
  const fails: string[] = [];
  let fetched = 0;
  const pages = await Promise.all(feeds.map(async (feed) => {
    try {
      return { feed, got: await fetchRss(feed), ok: true as const, error: "" };
    } catch (error) {
      const message = error instanceof Error ? error.message : "rss failed";
      return { feed, got: null, ok: false as const, error: message.slice(0, 40) };
    }
  }));
  subrequests += feeds.length;
  for (const page of pages) {
    if (!page.ok || !page.got) {
      fails.push(`${page.feed.id}:${page.error}`);
      for (const market of page.feed.markets) failed.add(market.id);
      continue;
    }
    parseMs += page.got.parseMs;
    fetched += 1;
    fresh.push(...assignFeed(page.feed, page.got.items));
  }
  let ig = previous.ig ?? null;
  if (shard === 0 && (!ig || now.getTime() / 1000 - ig.at > IG_AGAIN_SEC)) {
    subrequests += 1;
    const probe = await probeIgNews();
    ig = { status: probe.status, note: probe.note, at: Math.floor(now.getTime() / 1000) };
  }
  const carried = previous.items.filter((item) => failed.has(item.marketId));
  const items = dedupeNews([...fresh, ...carried], Math.floor(now.getTime() / 1000));
  const changed = !sameNews(items, previous.items) || (shard === 0 && ig?.at !== previous.ig?.at);
  const file: NewsShardFile = { at: Math.floor(now.getTime() / 1000), items, ...(ig ? { ig } : {}) };
  const jsonStarted = Date.now();
  const payload = JSON.stringify(file);
  const jsonMs = Date.now() - jsonStarted;
  if (changed) {
    await writeStoredJson(KEY(shard), file);
    subrequests += 1;
  }
  return {
    shard,
    feeds: feeds.length,
    fetched,
    items: items.length,
    wrote: changed,
    parseMs,
    subrequests,
    ig: ig ? { status: ig.status, note: ig.note } : null,
    fails,
    jsonMs,
    bytes: payload.length,
  };
}

export async function readNews(): Promise<{ refreshedAt: number | null; ig: { status: number; note: string } | null; items: NewsItem[] }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const [files, xFile] = await Promise.all([
    Promise.all(Array.from({ length: NEWS_SHARDS }, (_, shard) => readShard(shard))),
    readX(),
  ]);
  const items = [
    ...dedupeNews(files.flatMap((file) => file.items), nowSec),
    ...mergeXItems(xFile.items, [], nowSec),
  ].sort((a, b) => b.time - a.time);
  const refreshedAt = Math.max(files.reduce((max, file) => Math.max(max, file.at), 0), xFile.at) || null;
  const igFile = files.find((file) => file.ig);
  return { refreshedAt, ig: igFile?.ig ? { status: igFile.ig.status, note: igFile.ig.note } : null, items };
}

export async function readX(): Promise<NewsShardFile> {
  const raw = await readStoredJson(X_KEY);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { at: 0, items: [] };
  const file = raw as Partial<NewsShardFile>;
  return { at: typeof file.at === "number" ? file.at : 0, items: Array.isArray(file.items) ? file.items.filter(isItem) : [] };
}

export async function writeX(items: NewsItem[], nowSec: number): Promise<boolean> {
  const previous = await readX();
  if (sameNews(items, previous.items)) return false;
  await writeStoredJson(X_KEY, { at: nowSec, items });
  return true;
}

async function readShard(shard: number): Promise<NewsShardFile> {
  const raw = await readStoredJson(KEY(shard));
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { at: 0, items: [] };
  const file = raw as Partial<NewsShardFile>;
  const items = Array.isArray(file.items) ? file.items.filter(isItem) : [];
  const ig = file.ig && typeof file.ig.status === "number" && typeof file.ig.note === "string" && typeof file.ig.at === "number" ? file.ig : undefined;
  return { at: typeof file.at === "number" ? file.at : 0, items, ...(ig ? { ig } : {}) };
}

async function fetchRss(feed: NewsFeed): Promise<{ items: RssItem[]; parseMs: number }> {
  const url = feed.url
    ? feed.url
    : `https://news.google.com/rss/search?q=${encodeURIComponent(`${feed.query} when:14d`)}&hl=en-GB&gl=GB&ceid=GB:en`;
  const res = await fetch(url, {
    headers: {
      Accept: "application/rss+xml, application/xml, text/xml",
      "User-Agent": "Mozilla/5.0 (compatible; MMCharts/1.0; personal feed reader)",
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`rss ${res.status}`);
  const xml = (await res.text()).slice(0, 80_000);
  const started = Date.now();
  const items = parseRss(xml, feed.bloomberg ? 30 : 20).map((item) => (
    /bloomberg/i.test(item.source) || feed.bloomberg ? { ...item, source: "Bloomberg" } : item
  ));
  return { items, parseMs: Date.now() - started };
}

function assignFeed(feed: NewsFeed, items: RssItem[]): NewsItem[] {
  const out: NewsItem[] = [];
  if (feed.bloomberg) {
    for (const item of items) {
      const markets = matchMarkets(`${item.title} ${item.snippet}`, BLOOMBERG_RULES);
      for (const market of markets) out.push({ marketId: market.id, ...item, source: "Bloomberg" });
    }
    return out;
  }
  for (const market of feed.markets) {
    for (const item of items) out.push({ marketId: market.id, ...item });
  }
  return out;
}

function isItem(value: unknown): value is NewsItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<NewsItem>;
  return typeof item.marketId === "string" && typeof item.title === "string" && typeof item.source === "string" && typeof item.time === "number" && typeof item.url === "string" && typeof item.snippet === "string";
}
