import assert from "node:assert/strict";
import { test } from "node:test";
import {
  channelOffset,
  drawingStorageKey,
  fibLevels,
  magnetToBar,
  moveDrawing,
  sanitizeDrawings,
  type Point,
} from "./drawings";

const times = [0, 86_400, 172_800];

test("fib levels keep the seven ratios and land on the two anchors", () => {
  const levels = fibLevels(110, 100);
  assert.deepEqual(levels.map((level) => level.ratio), [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]);
  assert.equal(levels[0].price, 100);
  assert.equal(levels[levels.length - 1].price, 110);
  assert.equal(levels.find((level) => level.ratio === 0.5)?.price, 105);
});

test("magnet snaps to the nearest open, high, low or close", () => {
  const bar = { open: 80, high: 90, low: 70, close: 84 };
  assert.equal(magnetToBar(83, bar), 84);
  assert.equal(magnetToBar(89, bar), 90);
  assert.equal(magnetToBar(71, bar), 70);
  assert.equal(magnetToBar(80.2, bar), 80);
});

test("channel width is the price gap from the base line, and a handle moves only that anchor", () => {
  const a: Point = { time: 0, price: 100 };
  const b: Point = { time: 172_800, price: 110 };
  const cursor: Point = { time: 86_400, price: 120 };
  const offset = channelOffset(a, b, cursor, times);
  assert.equal(offset, 15);
  const moved = moveDrawing({ id: "c", type: "channel", a, b, offset }, "a", { time: 0, price: 90 }, times);
  assert.equal(moved.type === "channel" && moved.a.price, 90);
  assert.equal(moved.type === "channel" && moved.b.price, 110);
  assert.equal(moved.type === "channel" && moved.offset, 15);
});

test("drawings are stored per pane and per series, and broken rows are dropped", () => {
  assert.equal(drawingStorageKey("1", "brent~BZ=F"), "mm-charts:drawings:v2:1:brent~BZ=F");
  assert.notEqual(drawingStorageKey("0", "brent~BZ=F"), drawingStorageKey("1", "brent~BZ=F"));
  const kept = sanitizeDrawings([
    { id: "h", type: "hline", price: 70 },
    { id: "bad", type: "trend" },
    { id: "nope", type: "widget" },
    null,
  ]);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].type, "hline");
});
