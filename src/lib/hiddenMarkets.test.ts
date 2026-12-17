import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultMarketId, hideMarket, initialHidden, readHidden, showMarket } from "./hiddenMarkets";

test("hidden ids are a list of strings and a bad save is empty", () => {
  assert.deepEqual(readHidden(null), []);
  assert.deepEqual(readHidden("nope"), []);
  assert.deepEqual(readHidden(JSON.stringify(["brent", 1, "", "brent", "gold"])), ["brent", "gold"]);
  assert.deepEqual(initialHidden(null), ["ez-pmi", "uk-pmi"]);
  assert.deepEqual(initialHidden("[]"), []);
  assert.deepEqual(initialHidden(null, JSON.stringify(["gold"])), ["ez-pmi", "uk-pmi", "gold"]);
});

test("hide and restore do not invent a second copy", () => {
  assert.deepEqual(hideMarket(["brent"], "gold"), ["brent", "gold"]);
  assert.deepEqual(hideMarket(["gold"], "gold"), ["gold"]);
  assert.deepEqual(showMarket(["brent", "gold"], "brent"), ["gold"]);
});

test("a hidden preference is not the default chart, and a named id still is", () => {
  const catalog = ["brent", "ttf", "gbpusd"];
  assert.equal(defaultMarketId("brent", ["brent"], catalog), "ttf");
  assert.equal(defaultMarketId("gbpusd", ["brent"], catalog), "gbpusd");
  assert.equal(defaultMarketId(null, ["brent", "ttf", "gbpusd"], catalog), "brent");
});
