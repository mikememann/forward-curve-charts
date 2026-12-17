import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bar } from "@/lib/types";
import { barsToCsv, historySeries, kvWritesPaused, mergePermanent, nextIceDelaySec, parseSeriesId, pickHistoryTarget, rotationIndex, seriesId } from "@/lib/ohlcStore";

function bar(day: string, close: number): Bar {
  const time = Date.parse(`${day}T00:00:00Z`) / 1000;
  return { time, open: close, high: close + 1, low: close - 1, close, volume: 10 };
}

test("a shorter source cannot drop stored days", () => {
  const stored = [bar("2016-01-04", 50), bar("2026-12-01", 90), bar("2026-12-02", 91)];
  const incoming = [bar("2026-12-02", 92), bar("2026-12-03", 93)];
  const merged = mergePermanent(stored, incoming);
  assert.equal(merged.changed, true);
  assert.deepEqual(merged.bars.map((row) => row.close), [50, 90, 92, 93]);
  assert.equal(mergePermanent(merged.bars, incoming).changed, false);
  assert.equal(mergePermanent(stored, []).changed, false);
});

test("the same overlap is not a change", () => {
  const stored = [bar("2026-12-01", 90), bar("2026-12-02", 91)];
  assert.equal(mergePermanent(stored, [bar("2026-12-02", 91)]).changed, false);
});

test("a discontinued series is skipped and a no-op advances to the next", () => {
  const rows = [
    { id: "ez-pmi~x", marketId: "ez-pmi", last: 0 },
    { id: "rapeseed~ECO-DPAR", marketId: "rapeseed", last: 50 },
    { id: "matif-wheat~EBM-DPAR", marketId: "matif-wheat", last: 100 },
  ];
  const now = Date.parse("2026-12-17T13:15:00Z");
  const first = pickHistoryTarget(rows, new Set(), now);
  const ordered = ["rapeseed~ECO-DPAR", "matif-wheat~EBM-DPAR"];
  const start = rotationIndex(ordered.length, now);
  assert.equal(first, ordered[start]);
  assert.notEqual(first, "ez-pmi~x");
  const second = pickHistoryTarget(rows, new Set([first!]), now);
  assert.equal(second, ordered[(start + 1) % ordered.length]);
  assert.notEqual(second, first);
});

test("the write pause lasts one UTC day and the hour picks the series", () => {
  assert.equal(kvWritesPaused(new Date("2026-12-04T14:40:00Z")), true);
  assert.equal(kvWritesPaused(new Date("2026-12-05T00:00:00Z")), false);
  assert.equal(kvWritesPaused(new Date("2026-12-07T11:00:00Z")), false);
  assert.equal(rotationIndex(10, Date.parse("2026-12-05T15:00:00Z")), Date.parse("2026-12-05T15:00:00Z") / 3_600_000 % 10);
});

test("ice backoff doubles from 30 minutes and stops at a day", () => {
  assert.equal(nextIceDelaySec(1), 30 * 60);
  assert.equal(nextIceDelaySec(2), 60 * 60);
  assert.equal(nextIceDelaySec(8), 24 * 3600);
});

test("csv is oldest first and does not invent columns", () => {
  const ig = { ...bar("2026-12-01", 1), ohlcSource: "ig" as const };
  const csv = barsToCsv([bar("2026-12-02", 2), ig].sort((a, b) => a.time - b.time), "Yahoo Finance", "BZ=F");
  const lines = csv.trim().split("\n");
  assert.equal(lines[0], "date,open,high,low,close,volume,source,contract");
  assert.equal(lines[1].includes(",IG OHLC,"), true);
  assert.equal(lines[2].includes(",Yahoo Finance,"), true);
  assert.equal(csv.includes("password"), false);
  assert.equal(parseSeriesId("brent~BZ=F.csv")?.ticker, "BZ=F");
  assert.equal(seriesId("brent", "BZ=F"), "brent~BZ=F");
});

test("a flat reprint keeps an IG range and takes the new exchange close", () => {
  const stored = [{ ...bar("2026-12-03", 560), open: 570, high: 575, low: 555, ohlcSource: "ig" as const }];
  const incoming = [{ ...bar("2026-12-03", 561.5), open: 561.5, high: 561.5, low: 561.5, volume: 0 }];
  const merged = mergePermanent(stored, incoming);
  assert.equal(merged.changed, true);
  assert.equal(merged.bars[0].open, 570);
  assert.equal(merged.bars[0].close, 561.5);
  assert.equal(merged.bars[0].high, 575);
  assert.equal(merged.bars[0].low, 555);
  assert.equal(merged.bars[0].ohlcSource, "ig");
});

test("contract files stay separate from the continuous file", () => {
  const rows = historySeries([
    { id: "wheat", name: "Chicago Wheat", ticker: "ZWZ26.CBT", continuous: "ZW=F", contractTicker: "ZWZ26.CBT" },
    { id: "ttf", name: "EU TTF", ticker: "TTF=F", continuous: null, contractTicker: null },
    { id: "brent", name: "Brent", ticker: "BZG27.NYM", continuous: "BZ=F", contractTicker: "BZG27.NYM" },
  ]);
  assert.deepEqual(rows.map((row) => row.ticker), ["BZG27.NYM", "BZ=F", "ZWZ26.CBT", "ZW=F", "TTF=F", "CC.D.LCC.USS.IP"]);
  assert.equal(rows.find((row) => row.ticker === "ZW=F")?.mode, "continuous");
  assert.equal(rows.at(-1)?.mode, "ig-archive");
});
