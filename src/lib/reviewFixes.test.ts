import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitiseBar } from "./bars";
import { patchReadyFreshness } from "./chartReady";
import { drawingsFit, parseDrawingFile } from "./drawings";
import { keepLastGood } from "./quoteKeep";
import type { Quote } from "./types";

test("a high below the close is lifted and a low above it is cut", () => {
  const bar = sanitiseBar({ time: 1, open: 283.85, high: 272.35, low: 290, close: 286, volume: 0 });
  assert.equal(bar.high, 290);
  assert.equal(bar.low, 272.35);
  assert.equal(bar.close, 286);
});

test("a stored chart is stale when the last bar is more than one session behind", () => {
  const text = `{"lastBarUnix":1764806400,"ageSeconds":10,"stale":false,"staleReason":null,"bars":[]}`;
  const patched = patchReadyFreshness(text, new Date("2026-12-08T12:00:00Z"));
  assert.match(patched, /"stale":true/);
  assert.match(patched, /Last bar is/);
});

test("a failed quote keeps the previous price and marks it stale", () => {
  const prior = { id: "wti", last: 82.4, stale: false, error: null, lastUpdatedLabel: "7 Dec 2026", change: 1, changePct: 1, changeBasis: "previous close" } as Quote;
  const fresh = { ...prior, last: null, error: "Yahoo Finance HTTP 503", change: null, changePct: null };
  const kept = keepLastGood(fresh, prior);
  assert.equal(kept.last, 82.4);
  assert.equal(kept.stale, true);
  assert.equal(kept.error, "Yahoo Finance HTTP 503");
});

test("drawings drawn in IG points do not fit a USD chart", () => {
  const file = parseDrawingFile(JSON.stringify({ unit: "IG points", source: "IG Markets", seriesKey: "brent~BZG27.NYM", drawings: [{ id: "h", type: "hline", price: 9000 }] }));
  assert.ok(file);
  assert.equal(drawingsFit(file!, "USD/bbl", "Yahoo Finance"), false);
  assert.equal(drawingsFit(file!, "IG points", "IG Markets"), true);
});
