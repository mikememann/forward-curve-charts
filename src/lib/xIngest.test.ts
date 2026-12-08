import assert from "node:assert/strict";
import { test } from "node:test";
import { catalog } from "./marketModel";
import { X_QUERY_GROUPS } from "./xQueries";
import { acceptXItems, dedupeXForAllMarkets, mergeXItems, refileXPosts } from "./xIngest";
import type { NewsItem } from "./newsParse";

const NOW = Date.parse("2026-12-08T10:00:00Z") / 1000;

function post(id: string, text: string, markets: string[]): unknown {
  return {
    id,
    url: `https://x.com/Reuters/status/${id}`,
    author: "@Reuters",
    authorName: "Reuters",
    text,
    createdAt: "2026-12-08T09:00:00Z",
    likes: 1,
    reposts: 0,
    query: "crude",
    markets,
  };
}

test("a valid post is stored once, a repeat is a duplicate, and a bad row is rejected", () => {
  const first = acceptXItems({ items: [post("100", "Brent crude jumps", ["brent"]), { id: "nope" }] }, [], NOW);
  assert.deepEqual(first.counts, { accepted: 1, duplicate: 0, rejected: 1 });
  assert.equal(first.items[0].source, "X");
  assert.equal(first.items[0].snippet, "@Reuters");
  assert.equal(first.items[0].marketId, "brent");
  const second = acceptXItems({ items: [post("100", "Brent crude jumps", ["brent"])] }, first.items, NOW);
  assert.equal(second.counts.duplicate, 1);
  assert.equal(second.counts.accepted, 0);
});

test("an empty market list uses the keyword list", () => {
  const result = acceptXItems({ items: [post("101", "Cocoa futures rally in London", [])] }, [], NOW);
  assert.equal(result.counts.accepted, 1);
  assert.ok(result.items.some((item) => item.marketId === "cocoa"));
});

test("X posts keep twenty per market and drop a repeat id", () => {
  const existing: NewsItem[] = Array.from({ length: 20 }, (_, i) => ({
    marketId: "brent",
    title: `old ${i}`,
    source: "X",
    time: NOW - (i + 2) * 3600,
    url: `https://x.com/Reuters/status/${i + 1}`,
    snippet: "@Reuters",
  }));
  const incoming: NewsItem[] = [{
    marketId: "brent",
    title: "newest",
    source: "X",
    time: NOW,
    url: "https://x.com/Reuters/status/999",
    snippet: "@Reuters",
  }];
  const merged = mergeXItems(existing, incoming, NOW);
  assert.equal(merged.length, 20);
  assert.equal(merged[0].title, "newest");
});

test("a post is filed only on the candidate markets named in the text", () => {
  const equities = ["ftse", "nvda", "bp", "tesco", "vrtx", "dji", "lseg"];
  const nvidia = acceptXItems({ items: [post("200", "Nvidia lawyer testifies on chip sales", equities)] }, [], NOW);
  assert.deepEqual(nvidia.items.map((item) => item.marketId), ["nvda"]);
  const fed = acceptXItems({ items: [post("201", "Federal Reserve officials are set to raise interest rates", ["boe-rate", "uk-10y", "ecb-rate", "fed-upper", "us-10y", "de-10y"])] }, [], NOW);
  assert.deepEqual(fed.items.map((item) => item.marketId), ["fed-upper"]);
  const lewin = acceptXItems({ items: [post("202", "Photo: Brent Lewin/Bloomberg", ["brent", "dated-brent", "wti", "dubai"])] }, [], NOW);
  assert.equal(lewin.counts.rejected, 1);
  assert.equal(lewin.items.length, 0);
  const dubai = acceptXItems({ items: [post("203", "A law firm is opening an office in Dubai", ["brent", "wti", "dubai"])] }, [], NOW);
  assert.equal(dubai.counts.rejected, 1);
  const oman = acceptXItems({ items: [post("204", "Aramco will sell Arab Light crude at a discount to the Dubai/Oman benchmark", ["brent", "wti", "dubai"])] }, [], NOW);
  assert.deepEqual(oman.items.map((item) => item.marketId), ["dubai"]);
});

test("stored posts are re-filed by keyword and HTML entities are decoded", () => {
  const stored: NewsItem[] = ["brent", "dated-brent", "wti", "dubai"].map((marketId) => ({
    marketId,
    title: "TTF drops &gt;25% and Brent crude holds",
    source: "X",
    time: NOW - 60,
    url: "https://x.com/Reuters/status/300",
    snippet: "@Reuters",
  }));
  const filed = refileXPosts(stored, NOW);
  assert.equal(filed[0].title, "TTF drops >25% and Brent crude holds");
  assert.deepEqual(filed.map((item) => item.marketId).sort(), ["brent", "dated-brent"]);
  const all = dedupeXForAllMarkets(filed, true);
  assert.equal(all.length, 1);
  assert.equal(dedupeXForAllMarkets(filed, false).length, filed.length);
});

test("query groups cover the catalogue and stay within the search length", () => {
  const covered = new Set(X_QUERY_GROUPS.flatMap((group) => group.markets));
  const missing = catalog().map((market) => market.id).filter((id) => !covered.has(id));
  assert.deepEqual(missing, []);
  assert.ok(X_QUERY_GROUPS.length >= 12 && X_QUERY_GROUPS.length <= 15);
  for (const group of X_QUERY_GROUPS) {
    assert.ok(group.query.length <= 512, group.key);
    assert.ok(group.query.includes("lang:en"));
    assert.ok(group.query.includes("-is:retweet"));
    assert.ok(group.query.includes("-is:reply"));
  }
});
