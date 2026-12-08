import { NEWS_SHARDS, type MarketKeyword } from "@/lib/newsFeeds";

/** Minutes past the hour, in both GMT and BST, when a shard may run. */
export const NEWS_MINUTES = [20, 25, 30, 35, 40, 45, 50] as const;
export const NEWS_HOURS = [8, 12, 16] as const;

export const NEWS_KEEP_DAYS = 21;
export const NEWS_PER_MARKET = 20;
const BODY_CAP = 80_000;
const SNIPPET_CAP = 140;
const TITLE_CAP = 180;

export interface NewsItem {
  marketId: string;
  title: string;
  source: string;
  time: number;
  url: string;
  snippet: string;
}

export interface RssItem {
  title: string;
  source: string;
  time: number;
  url: string;
  snippet: string;
}

export function londonHour(now: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  return Number(parts.find((part) => part.type === "hour")?.value ?? "0");
}

/**
 * Shard index when this instant is one of the six slots inside 08:00, 12:00
 * or 16:00 London. Null at every other time, including the other UTC hour
 * that the trigger also fires in the opposite season.
 */
export function newsShard(now: Date): number | null {
  const minute = now.getUTCMinutes();
  const index = NEWS_MINUTES.indexOf(minute as (typeof NEWS_MINUTES)[number]);
  if (index < 0 || index >= NEWS_SHARDS) return null;
  const hour = londonHour(now);
  if (!NEWS_HOURS.includes(hour as (typeof NEWS_HOURS)[number])) return null;
  return index;
}

/** Pull the first few items out of an RSS document without building a DOM. */
export function parseRss(xml: string, limit = 6): RssItem[] {
  const sourceText = xml.length > BODY_CAP ? xml.slice(0, BODY_CAP) : xml;
  const items: RssItem[] = [];
  let from = 0;
  while (items.length < limit) {
    const start = sourceText.indexOf("<item", from);
    if (start < 0) break;
    const end = sourceText.indexOf("</item>", start);
    if (end < 0) break;
    from = end + 7;
    const block = sourceText.slice(start, end);
    const title = clip(strip(decode(tagText(block, "title"))), TITLE_CAP);
    const url = clip(decode(tagText(block, "link")), 400);
    const published = Date.parse(tagText(block, "pubDate"));
    if (!title || !url.startsWith("http") || !Number.isFinite(published)) continue;
    const named = strip(decode(tagText(block, "source"))).trim();
    const split = splitTitle(title);
    const source = clip(named || split.source || "Google News", 60);
    const headline = split.source ? split.title : title;
    const rawSnippet = strip(decode(tagText(block, "description")));
    const snippet = clip(rawSnippet.toLowerCase() === headline.toLowerCase() ? "" : rawSnippet, SNIPPET_CAP);
    items.push({ title: headline, source, time: Math.round(published / 1000), url, snippet });
  }
  return items;
}

/** Markets whose phrases appear in a Bloomberg headline. */
export function matchMarkets(text: string, rules: MarketKeyword[]): { id: string; name: string }[] {
  const hay = ` ${text.toLowerCase().replace(/[^a-z0-9/]+/g, " ").replace(/ +/g, " ")} `;
  const seen = new Set<string>();
  const found: { id: string; name: string }[] = [];
  for (const rule of rules) {
    if (!rule.terms.some((term) => hay.includes(` ${term.trim()} `))) continue;
    for (const market of rule.ids) {
      if (seen.has(market.id)) continue;
      seen.add(market.id);
      found.push(market);
    }
  }
  return found;
}

export function dedupeNews(items: NewsItem[], nowSec: number): NewsItem[] {
  const cutoff = nowSec - NEWS_KEEP_DAYS * 86_400;
  const seen = new Set<string>();
  const kept: NewsItem[] = [];
  const sorted = [...items].sort((a, b) => b.time - a.time);
  for (const item of sorted) {
    if (item.time < cutoff) continue;
    const key = `${item.marketId}:${norm(item.title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(item);
  }
  const perMarket = new Map<string, number>();
  return kept.filter((item) => {
    const n = perMarket.get(item.marketId) ?? 0;
    if (n >= NEWS_PER_MARKET) return false;
    perMarket.set(item.marketId, n + 1);
    return true;
  });
}

const JUNK_HOST = /(^|\.)(coinmarketcap|coingecko|gofundme|justgiving|coinbase|binance)\./i;
const JUNK_TEXT = /crypto converter|currency converter|charity appeal|donate now|gofundme|justgiving/i;

/** Converter pages and charity appeals that the review found under FX and Tesco. */
export function newsJunk(item: { title: string; url: string; snippet?: string }): boolean {
  if (JUNK_TEXT.test(`${item.title} ${item.snippet ?? ""}`)) return true;
  try {
    return JUNK_HOST.test(new URL(item.url).hostname);
  } catch {
    return false;
  }
}

/** One row per link and per headline. Junk is dropped. Newest copy wins. */
export function presentNews(items: NewsItem[]): NewsItem[] {
  const seenUrl = new Set<string>();
  const seenTitle = new Set<string>();
  const out: NewsItem[] = [];
  for (const item of [...items].sort((a, b) => b.time - a.time)) {
    if (newsJunk(item)) continue;
    let url = item.url;
    try {
      const parsed = new URL(item.url);
      url = `${parsed.origin}${parsed.pathname}`;
    } catch {
      /* Keep the raw string. */
    }
    const title = norm(item.title);
    if (seenUrl.has(url) || (title && seenTitle.has(title))) continue;
    seenUrl.add(url);
    if (title) seenTitle.add(title);
    out.push(item);
  }
  return out;
}

export function sameNews(a: NewsItem[], b: NewsItem[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].marketId !== b[i].marketId || a[i].url !== b[i].url || a[i].title !== b[i].title) return false;
  }
  return true;
}

function tagText(block: string, tag: string): string {
  const open = block.indexOf(`<${tag}`);
  if (open < 0) return "";
  const start = block.indexOf(">", open);
  if (start < 0) return "";
  const close = block.indexOf(`</${tag}>`, start);
  if (close < 0) return "";
  return block.slice(start + 1, close).replace(/^<!\[CDATA\[/, "").replace(/\]\]>$/, "").trim();
}

function strip(value: string): string {
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function decode(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function clip(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trim()}…`;
}

function splitTitle(title: string): { title: string; source: string } {
  const at = title.lastIndexOf(" - ");
  if (at < 8) return { title, source: "" };
  return { title: title.slice(0, at).trim(), source: title.slice(at + 3).trim() };
}

function norm(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 80);
}
