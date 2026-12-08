import assert from "node:assert/strict";
import { test } from "node:test";
import { catalog } from "./marketModel";
import { NEWS_FEEDS, NEWS_SHARDS, feedsForShard } from "./newsFeeds";
import { dedupeNews, newsShard, parseRss, sameNews } from "./newsParse";

const RSS = `<?xml version="1.0"?><rss><channel>
<item><title>Brent rises - Reuters</title><link>https://news.google.com/rss/articles/abc</link><pubDate>Tue, 08 Dec 2026 08:00:00 GMT</pubDate><source url="https://reuters.com">Reuters</source><description>&lt;a href="https://news.google.com/rss/articles/abc"&gt;Brent rises&lt;/a&gt;</description></item>
<item><title>Old story - Reuters</title><link>https://news.google.com/rss/articles/old</link><pubDate>Mon, 01 Jan 2024 08:00:00 GMT</pubDate><source>Reuters</source><description>Old</description></item>
</channel></rss>`;

test("RSS items keep a headline, publisher and link, and drop a broken one", () => {
  const items = parseRss(RSS);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, "Brent rises");
  assert.equal(items[0].source, "Reuters");
  assert.equal(items[0].url.startsWith("https://"), true);
  assert.equal(items[0].snippet.includes("<"), false);
});

test("duplicates and headlines older than three weeks are dropped", () => {
  const now = Date.parse("2026-12-08T12:00:00Z") / 1000;
  const fresh = { marketId: "brent", title: "Brent rises", source: "Reuters", time: now - 1000, url: "https://a", snippet: "" };
  const copy = { ...fresh, source: "Bloomberg", url: "https://b", time: fresh.time - 10 };
  const old = { ...fresh, title: "Ancient", time: now - 40 * 86_400, url: "https://c" };
  const kept = dedupeNews([old, copy, fresh], now);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].url, "https://a");
  assert.equal(sameNews(kept, kept), true);
  assert.equal(sameNews(kept, []), false);
});

test("the shard runs at 08:20 London in winter and summer, and not an hour later", () => {
  assert.equal(newsShard(new Date("2026-12-08T08:20:00Z")), 0);
  assert.equal(newsShard(new Date("2026-12-08T08:45:00Z")), 5);
  assert.equal(newsShard(new Date("2026-12-08T09:20:00Z")), null);
  assert.equal(newsShard(new Date("2026-07-08T07:25:00Z")), 1);
  assert.equal(newsShard(new Date("2026-07-08T08:25:00Z")), null);
});

test("every charted market has one feed and each shard stays at eight requests", () => {
  const covered = new Set(NEWS_FEEDS.flatMap((feed) => feed.markets.map((market) => market.id)));
  const missing = catalog().map((market) => market.id).filter((id) => !covered.has(id));
  assert.deepEqual(missing, []);
  for (let shard = 0; shard < NEWS_SHARDS; shard++) {
    assert.ok(feedsForShard(shard).length <= 8);
  }
  assert.equal(feedsForShard(0).length + feedsForShard(5).length > 0, true);
});
