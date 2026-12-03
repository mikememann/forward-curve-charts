import assert from "node:assert/strict";
import { test } from "node:test";
import { cacheControl, cronShouldRun, ohlcCacheKind } from "./cachePolicy";

test("daily history stays on the CDN for hours and intraday for minutes", () => {
  assert.match(cacheControl("daily"), /s-maxage=21600/);
  assert.match(cacheControl("daily"), /stale-while-revalidate=86400/);
  assert.match(cacheControl("intraday"), /s-maxage=600/);
  assert.equal(ohlcCacheKind("1d"), "daily");
  assert.equal(ohlcCacheKind("1w"), "daily");
  assert.equal(ohlcCacheKind("1h"), "intraday");
  assert.equal(ohlcCacheKind("15m"), "intraday");
});

test("errors are not cached and preview crons do not run", () => {
  assert.equal(cacheControl("none"), "private, no-store");
  assert.equal(cronShouldRun("preview"), false);
  assert.equal(cronShouldRun("production"), true);
  assert.equal(cronShouldRun(undefined), true);
});
