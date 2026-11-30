import assert from "node:assert/strict";
import { test } from "node:test";
import { logicalWindow, rangeStart, timeframeForRange } from "./range";

test("range windows are calendar spans ending at the last bar", () => {
  const end = Date.parse("2026-11-30T00:00:00Z") / 1000;
  assert.equal(new Date(rangeStart(end, "3M") * 1000).toISOString().slice(0, 10), "2026-08-30");
  assert.equal(new Date(rangeStart(end, "6M") * 1000).toISOString().slice(0, 10), "2026-05-30");
  assert.equal(new Date(rangeStart(end, "1Y") * 1000).toISOString().slice(0, 10), "2025-11-30");
  assert.equal(new Date(rangeStart(end, "2Y") * 1000).toISOString().slice(0, 10), "2024-11-30");
});

test("intraday charts step up to daily; daily and weekly stay", () => {
  assert.equal(timeframeForRange("15m"), "1d");
  assert.equal(timeframeForRange("1h"), "1d");
  assert.equal(timeframeForRange("1d"), "1d");
  assert.equal(timeframeForRange("1w"), "1w");
});

test("a short series shows every bar instead of failing", () => {
  const day = 86_400;
  const times = [1, 2, 3].map((i) => i * day);
  const window = logicalWindow(times, 365 * day);
  assert.deepEqual(window, { from: 0, to: 7 });
  const recent = logicalWindow(times, day);
  assert.equal(recent?.from, 1);
});