import assert from "node:assert/strict";
import { test } from "node:test";
import { closeOnlyRuns, isFlatBar } from "./closeBars";

const ohlc = (time: number, close: number) => ({ time, open: close - 2, high: close + 3, low: close - 4, close, volume: 1 });
const flat = (time: number, close: number) => ({ time, open: close, high: close, low: close, close, volume: 0 });

test("a close-only tail stays joined to the last real candle and does not bridge earlier candles", () => {
  const bars = [
    ohlc(1, 10),
    flat(2, 11),
    ohlc(3, 12),
    ohlc(4, 13),
    flat(5, 9),
    flat(6, 14),
  ];
  assert.equal(isFlatBar(bars[4]), true);
  assert.equal(isFlatBar(bars[3]), false);
  const runs = closeOnlyRuns(bars);
  assert.equal(runs.length, 2);
  assert.deepEqual(runs[0].map((b) => b.time), [1, 2]);
  assert.deepEqual(runs[1].map((b) => b.time), [4, 5, 6]);
  assert.equal(runs[1][runs[1].length - 1].close, 14);
});
