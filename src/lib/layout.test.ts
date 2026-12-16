import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeLayout, encodeLayout, layoutSkippingHidden, presetLayout, setLayoutCount, singleLayout } from "./layout";

test("4-pane and 6-pane presets use the requested markets on the daily timeframe", () => {
  const four = presetLayout(4);
  assert.deepEqual(four.panes.map((p) => p.marketId), ["brent", "gbpusd", "gold", "ftse"]);
  assert.ok(four.panes.every((p) => p.timeframe === "1d"));
  assert.equal(four.panes[2].seriesMode, "continuous");
  const six = presetLayout(6);
  assert.deepEqual(six.panes.map((p) => p.marketId), ["brent", "gbpusd", "gold", "ftse", "wheat", "cocoa"]);
});

test("layout round-trips through the query string", () => {
  const desk = presetLayout(4);
  desk.syncCrosshair = true;
  desk.active = 2;
  desk.panes[1].view = "curve";
  desk.panes[1].timeframe = "1h";
  const again = decodeLayout(encodeLayout(desk));
  assert.ok(again);
  assert.equal(again?.layout, 4);
  assert.equal(again?.active, 2);
  assert.equal(again?.syncCrosshair, true);
  assert.equal(again?.panes[1].view, "curve");
  assert.equal(again?.panes[1].timeframe, "1h");
  assert.equal(again?.panes[1].marketId, "gbpusd");
  assert.equal(again?.panes[2].seriesMode, "continuous");
});

test("a view range survives the query string and older panes stay unset", () => {
  const desk = singleLayout("cocoa", "1d");
  desk.panes[0].range = "1Y";
  const again = decodeLayout(encodeLayout(desk));
  assert.equal(again?.panes[0].range, "1Y");
  const legacy = decodeLayout("?layout=1&i=0&panes=brent.1d.c.h.k.0.7f.front.a");
  assert.equal(legacy?.panes[0].range, null);
  assert.equal(legacy?.panes[0].marketId, "brent");
});

test("a fresh four-chart preset skips a hidden market and keeps a chart already open", () => {
  const one = singleLayout("nvda", "1h");
  const four = setLayoutCount(one, 4);
  const catalog = ["brent", "gbpusd", "gold", "ftse", "wheat", "cocoa", "nvda"];
  const skipped = layoutSkippingHidden(one, four, ["brent", "gold"], catalog);
  assert.deepEqual(skipped.panes.map((pane) => pane.marketId), ["wheat", "gbpusd", "cocoa", "ftse"]);
  const kept = layoutSkippingHidden(four, setLayoutCount(four, 6), ["brent"], catalog);
  assert.equal(kept.panes[0].marketId, "brent");
  assert.equal(kept.panes[4].marketId, "wheat");
});

test("growing from one chart applies the preset; shrinking keeps the panes", () => {
  const one = singleLayout("nvda", "15m");
  const four = setLayoutCount(one, 4);
  assert.deepEqual(four.panes.map((p) => p.marketId), ["brent", "gbpusd", "gold", "ftse"]);
  const back = setLayoutCount(four, 1);
  assert.equal(back.layout, 1);
  assert.equal(back.panes.length, 4);
  const six = setLayoutCount(back, 6);
  assert.equal(six.layout, 6);
  assert.equal(six.panes[0].marketId, "brent");
  assert.equal(six.panes[4].marketId, "wheat");
  assert.equal(six.panes[5].marketId, "cocoa");
});
