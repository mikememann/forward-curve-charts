import assert from "node:assert/strict";
import { test } from "node:test";
import { KV_WRITE_CAP, essentialKvKey, kvWriteAllowed } from "./kvBudget";

test("the write cap is 70% of the free-tier 1,000 puts", () => {
  assert.equal(KV_WRITE_CAP, 700);
});

test("quotes, news and alerts stay writable after the cap", () => {
  assert.equal(essentialKvKey("quotes:v1"), true);
  assert.equal(essentialKvKey("news:v1:shard:0"), true);
  assert.equal(essentialKvKey("alerts:v1:fired"), true);
  assert.equal(essentialKvKey("ig:allowance:v1"), true);
  assert.equal(essentialKvKey("ttf:ig:v1"), true);
  assert.equal(kvWriteAllowed("ohlc:v1:y:brent~BZ=F:2026", 700), false);
  assert.equal(kvWriteAllowed("ohlc:v1:ready:brent~BZ=F", 699), true);
  assert.equal(kvWriteAllowed("curve:v2:brent:0:4", 700), false);
  assert.equal(kvWriteAllowed("ig:CC.D.LCO.USS.IP:DAY", 700), false);
  assert.equal(kvWriteAllowed("quotes:v1", 900), true);
  assert.equal(kvWriteAllowed("news:v1:brief", 900), true);
  assert.equal(kvWriteAllowed("alerts:v1:active", 900), true);
});
