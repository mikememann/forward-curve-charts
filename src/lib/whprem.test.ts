import assert from "node:assert/strict";
import { test } from "node:test";
import { pairForWhite, spreadLegs, whitePremium } from "./whprem";
import type { Bar } from "./types";

test("August white sugar pairs with July raw, and the pair rolls on the earlier expiry", () => {
  assert.equal(pairForWhite("Q").code, "N");
  assert.equal(pairForWhite("H").label.includes("Mar"), true);
  const day = Date.parse("2026-12-07T12:00:00Z") / 1000;
  const legs = spreadLegs(Date.parse("2024-12-05T00:00:00Z") / 1000, day);
  const current = legs[legs.length - 1];
  assert.equal(current.rawTicker, "SBH27.NYB");
  assert.match(current.label, /Mar/);
});

test("the premium subtracts converted No.11 closes and does not invent a range", () => {
  const white: Bar[] = [{ time: Date.parse("2026-01-05T12:00:00Z") / 1000, open: 500, high: 510, low: 490, close: 500, volume: 1 }];
  const raw: Bar[] = [{ time: white[0].time, open: 20, high: 21, low: 19, close: 20, volume: 1 }];
  const from = white[0].time - 10;
  const to = white[0].time + 10;
  const spread = whitePremium(white, raw, from, to);
  assert.equal(spread.length, 1);
  assert.equal(spread[0].close, Math.round((500 - 20 * 22.0462) * 100) / 100);
  assert.equal(spread[0].high, spread[0].close);
  assert.equal(spread[0].low, spread[0].close);
});
