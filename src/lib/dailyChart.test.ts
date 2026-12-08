import assert from "node:assert/strict";
import { test } from "node:test";
import { needsDailyChart } from "./dailyChart";

test("euronext, daily-only, and ICE daily markets without IG open on 1d", () => {
  assert.equal(needsDailyChart({ sourceKind: "euronext", nativeFrequency: "1d" }), true);
  assert.equal(needsDailyChart({ dailyOnly: true, sourceKind: "fred" }), true);
  assert.equal(needsDailyChart({ sourceKind: "ice", nativeFrequency: "1d", igEpic: null }), true);
  assert.equal(needsDailyChart({ sourceKind: "ice", nativeFrequency: "1d", igEpic: "CC.D.LCC.USS.IP" }), false);
  assert.equal(needsDailyChart({ sourceKind: "yahoo", nativeFrequency: "1d", igEpic: "CC.D.LCO.USS.IP" }), false);
});
