import assert from "node:assert/strict";
import { test } from "node:test";
import { clampFxDailyWicks } from "./fxWick";
import type { Bar } from "./types";

function bar(time: number, open: number, high: number, low: number, close: number): Bar {
  return { time, open, high, low, close, volume: 0 };
}

function quiet(time: number, price: number): Bar {
  return bar(time, price, price + 0.002, price - 0.002, price);
}

test("the 23 Nov GBP/AED wick is pulled back to the surrounding range", () => {
  const bars: Bar[] = [];
  for (let i = 0; i < 10; i++) bars.push(quiet(i, 4.82));
  const open = 4.8141350746154785;
  const close = 4.820128917694092;
  bars.push(bar(10, open, close, 3.9050040245056152, close));
  for (let i = 11; i < 21; i++) bars.push(quiet(i, 4.81));
  const fixed = clampFxDailyWicks(bars)[10];
  assert.equal(fixed.open, open);
  assert.equal(fixed.close, close);
  assert.equal(fixed.high, close);
  assert.ok(fixed.low > 4.79 && fixed.low < 4.8);
  assert.ok(open - fixed.low < 0.03);
});

test("a real move under a tenth of the price is left alone", () => {
  const bars: Bar[] = [];
  for (let i = 0; i < 10; i++) bars.push(bar(i, 1.45, 1.458, 1.442, 1.45));
  const crash = bar(10, 1.45601, 1.46291, 1.32392, 1.45579);
  bars.push(crash);
  for (let i = 11; i < 21; i++) bars.push(bar(i, 1.32, 1.328, 1.312, 1.32));
  const fixed = clampFxDailyWicks(bars)[10];
  assert.equal(fixed.low, crash.low);
  assert.equal(fixed.high, crash.high);
});

test("a Tesco wick far above the neighbouring days is pulled back", () => {
  const bars: Bar[] = [];
  for (let i = 0; i < 10; i++) bars.push(bar(i, 530, 536, 526, 532));
  const bad = bar(10, 529, 622.5, 525, 533);
  bars.push(bad);
  for (let i = 11; i < 21; i++) bars.push(bar(i, 528, 537, 524, 530));
  const fixed = clampFxDailyWicks(bars)[10];
  assert.equal(fixed.open, bad.open);
  assert.equal(fixed.close, bad.close);
  assert.ok(fixed.high < bad.high);
  assert.ok(fixed.high > bad.close);
});

test("an ordinary wide day on a quiet pair is left alone", () => {
  const bars: Bar[] = [];
  for (let i = 0; i < 10; i++) bars.push(quiet(i, 4.85));
  const day = bar(10, 4.848625183105469, 4.849456787109375, 4.826000213623047, 4.849456787109375);
  bars.push(day);
  for (let i = 11; i < 21; i++) bars.push(quiet(i, 4.82));
  const fixed = clampFxDailyWicks(bars)[10];
  assert.equal(fixed.low, day.low);
  assert.equal(fixed.high, day.high);
});
