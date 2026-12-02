import assert from "node:assert/strict";
import { test } from "node:test";
import { marketIdForEpic } from "./igEpic";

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

test("an exact epic wins, and an unknown epic does not open a chart", () => {
  assert.equal(marketIdForEpic("CC.D.LCO.USS.IP", markets), "brent");
  assert.equal(marketIdForEpic("XX.D.UNKNOWN.IP", markets), null);
  assert.equal(marketIdForEpic("CO.D.W.Month2.IP", markets), "wheat");
});
