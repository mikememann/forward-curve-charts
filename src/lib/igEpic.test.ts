import assert from "node:assert/strict";
import { test } from "node:test";
import { joinRoll, marketIdForEpic, pickLiveEpic } from "./igEpic";
import type { Bar } from "./types";

const markets = [
  { id: "ttf", igEpic: "EN.D.ICETTF.Month3.IP", igEpicAlt: null },
  { id: "brent", igEpic: "CC.D.LCO.USS.IP", igEpicAlt: null },
  { id: "wheat", igEpic: "CO.D.W.Month1.IP", igEpicAlt: null },
];

test("the rolled TTF epic still opens the TTF chart", () => {
  assert.equal(marketIdForEpic("EN.D.ICETTF.Month4.IP", markets), "ttf");
  assert.equal(marketIdForEpic("EN.D.ICETTF.Month3.IP", markets), "ttf");
  const id = marketIdForEpic("EN.D.ICETTF.Month4.IP", markets);
  assert.equal(id?.includes("."), false);
});

test("the live contract is the nearest unexpired month on the watchlist", () => {
  const now = Date.parse("2026-12-02T12:00:00Z") / 1000;
  assert.equal(pickLiveEpic("EN.D.ICETTF.Month3.IP", [
    { epic: "EN.D.ICETTF.Month4.IP", expiry: "JAN-27" },
  ], [], now), "EN.D.ICETTF.Month4.IP");
  assert.equal(pickLiveEpic("CO.D.W.Month1.IP", [
    { epic: "CO.D.W.MonthZ.IP", expiry: "MAR-27" },
  ], [], now), "CO.D.W.MonthZ.IP");
  assert.equal(pickLiveEpic("EN.D.ICETTF.Month3.IP", [], [
    { epic: "EN.D.ICETTF.Month6.IP", expiry: "MAR-27" },
    { epic: "EN.D.ICETTF.Month4.IP", expiry: "JAN-27" },
    { epic: "EN.D.ICETTF.Month5.IP", expiry: "FEB-27" },
  ], now), "EN.D.ICETTF.Month4.IP");
  assert.equal(pickLiveEpic("CC.D.LCO.USS.IP", [
    { epic: "CC.D.LCO.USS.IP", expiry: "DFB" },
  ], [], now), "CC.D.LCO.USS.IP");
});

test("a roll keeps the old contract and lets the new one take over", () => {
  const bar = (day: string, close: number): Bar => ({
    time: Date.parse(`${day}T12:00:00Z`) / 1000,
    open: close, high: close, low: close, close, volume: 1,
  });
  const joined = joinRoll(
    [bar("2026-11-25", 80), bar("2026-11-26", 81), bar("2026-11-27", 1)],
    [bar("2026-11-27", 90), bar("2026-12-01", 91)],
  );
  assert.deepEqual(joined.bars.map((row) => row.close), [80, 81, 90, 91]);
  assert.equal(new Date(joined.rollUnix! * 1000).toISOString().slice(0, 10), "2026-11-27");
});

test("an exact epic wins, and an unknown epic does not open a chart", () => {
  assert.equal(marketIdForEpic("CC.D.LCO.USS.IP", markets), "brent");
  assert.equal(marketIdForEpic("XX.D.UNKNOWN.IP", markets), null);
  assert.equal(marketIdForEpic("CO.D.W.Month2.IP", markets), "wheat");
  assert.equal(marketIdForEpic("CO.D.W.MonthZ.IP", markets), "wheat");
});
