import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bar } from "@/lib/types";
import { applyIceNbpDay, fillNbpFromIg, igPthermScale, pthermToUsd } from "./nbpCandles";

function flat(day: string, close: number): Bar {
  const time = Date.parse(`${day}T00:00:00Z`) / 1000;
  return { time, open: close, high: close, low: close, close, volume: 0 };
}

test("217 p/therm at 1.31 GBPUSD is about 28.4 USD/MMBtu", () => {
  const usd = pthermToUsd(217, 1.31);
  assert.ok(Math.abs(usd - 28.427) < 0.001);
});

test("IG p/therm scale snaps to 1 and rejects a noisy ratio", () => {
  assert.equal(igPthermScale([1.02, 0.98, 1.01, 0.99, 1.0, 1.03]), 1);
  assert.equal(igPthermScale([1, 1, 4, 0.2, 9]), null);
});

test("a close-only NBP day keeps the Yahoo settlement and marks IG", () => {
  const yahoo = flat("2026-12-04", 25.84);
  const ig: Bar = { ...flat("2026-12-04", 200), open: 198, high: 210, low: 190, close: 200, volume: 3 };
  const gbp = new Map([["2026-12-04", 1.31]]);
  const result = fillNbpFromIg([yahoo], [ig], gbp, 1);
  assert.deepEqual(result.filled, ["2026-12-04"]);
  const bar = result.bars[0];
  assert.equal(bar.close, 25.84);
  assert.equal(bar.ohlcSource, "ig");
  assert.ok(bar.high >= Math.max(bar.open, bar.close));
  assert.ok(bar.low <= Math.min(bar.open, bar.close));
  const shift = 25.84 - pthermToUsd(200, 1.31);
  assert.ok(Math.abs(bar.open - (pthermToUsd(198, 1.31) + shift)) < 1e-9);
  assert.ok(bar.high - bar.low < 4);
});

test("today's ICE range replaces the open high and low and is labelled ice", () => {
  const bars = [flat("2026-12-07", 26.1)];
  const result = applyIceNbpDay(bars, "2026-12-07", { open: 200, high: 214, low: 196, close: 205 }, 1.3);
  assert.equal(result.applied, true);
  assert.equal(result.bars[0].close, 26.1);
  assert.equal(result.bars[0].ohlcSource, "ice");
  assert.ok(result.bars[0].high > result.bars[0].low);
});
