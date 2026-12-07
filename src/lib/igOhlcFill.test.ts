import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bar } from "@/lib/types";
import { applyIgRange, fillFlatTail, igOhlcMarket } from "./igOhlcFill";

function day(ymd: string, close: number, range = 0): Bar {
  const time = Date.parse(`${ymd}T00:00:00Z`) / 1000;
  return range
    ? { time, open: close - range, high: close + range, low: close - range, close, volume: 1 }
    : { time, open: close, high: close, low: close, close, volume: 0 };
}

test("only London cocoa and the two Chicago wheat files take IG ranges", () => {
  assert.equal(igOhlcMarket("cocoa", "ICE:C"), "cocoa");
  assert.equal(igOhlcMarket("wheat", "ZW=F"), "wheat");
  assert.equal(igOhlcMarket("wheat", "ZWZ26.CBT"), "wheat");
  assert.equal(igOhlcMarket("cocoa", "CC.D.LCC.USS.IP"), null);
  assert.equal(igOhlcMarket("wheat", "ZWH27.CBT"), null);
  assert.equal(igOhlcMarket("cpo", "CPO=F"), null);
});

test("the exchange close stays, and the IG range is widened to hold it", () => {
  const exchange = day("2026-11-30", 4108);
  const ig = day("2026-11-30", 4223, 0);
  ig.open = 4263.8;
  ig.high = 4274.7;
  ig.low = 4214.05;
  ig.close = 4223.2;
  const filled = applyIgRange(exchange, ig);
  assert.equal(filled.close, 4108);
  assert.equal(filled.open, 4263.8);
  assert.equal(filled.high, 4274.7);
  assert.equal(filled.low, 4108);
  assert.equal(filled.ohlcSource, "ig");
  assert.ok(filled.high >= Math.max(filled.open, filled.close));
  assert.ok(filled.low <= Math.min(filled.open, filled.close));
});

test("only the close-only tail is filled, and a day IG does not have is left flat", () => {
  const bars = [day("2026-11-27", 4269, 20), day("2026-11-30", 4108), day("2026-12-01", 4155), day("2026-12-07", 4458, 10)];
  const ig = [day("2026-11-30", 4223, 30)];
  const result = fillFlatTail(bars, ig);
  assert.deepEqual(result.filled, ["2026-11-30"]);
  assert.deepEqual(result.missed, ["2026-12-01"]);
  assert.equal(result.bars[0].open, 4269 - 20);
  assert.equal(result.bars[0].ohlcSource, undefined);
  assert.equal(result.bars[1].ohlcSource, "ig");
  assert.equal(result.bars[1].close, 4108);
  assert.equal(result.bars[2].open, 4155);
  assert.equal(result.bars[3].ohlcSource, undefined);
  assert.equal(result.bars[3].high, 4458 + 10);
});
