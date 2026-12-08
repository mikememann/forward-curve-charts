import assert from "node:assert/strict";
import { test } from "node:test";
import { monthPercentile, sessionStats, worstFill, worstReward, zScore } from "./deskStats";

test("a long worst fill is the top of the zone and a short is the bottom", () => {
  assert.equal(worstFill("long", 88, 90), 90);
  assert.equal(worstFill("short", 88, 90), 88);
  const long = worstReward({ direction: "long", entryLow: 88, entryHigh: 90, stop: 86, t1: 94, t2: null });
  assert.equal(long?.fill, 90);
  assert.equal(long?.risk, 4);
  assert.equal(long?.rr1, 1);
});

test("z-score and the same-month range use the loaded closes", () => {
  const flat = Array.from({ length: 20 }, () => 10);
  assert.equal(zScore(flat), 0);
  const bars = [];
  for (let i = 0; i < 30; i++) bars.push({ time: Date.parse(`2020-01-${String((i % 28) + 1).padStart(2, "0")}T00:00:00Z`) / 1000, close: 50 });
  for (let year = 2022; year <= 2026; year++) {
    bars.push({ time: Date.parse(`${year}-12-01T00:00:00Z`) / 1000, close: 80 + year - 2022 });
  }
  const band = monthPercentile(bars);
  assert.ok(band);
  assert.equal(band?.samples, 4);
  assert.equal(band?.percentile, 100);
});

test("session stats keep the previous close and skip VWAP when volume is zero", () => {
  const stats = sessionStats([
    { time: 1_700_000_000, high: 12, low: 9, close: 10, volume: 0 },
    { time: 1_700_086_400, high: 14, low: 11, close: 13, volume: 0 },
  ]);
  assert.equal(stats?.previous, 10);
  assert.equal(stats?.high, 14);
  assert.equal(stats?.low, 11);
  assert.equal(stats?.vwap, null);
});
