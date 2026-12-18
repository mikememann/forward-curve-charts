import assert from "node:assert/strict";
import { test } from "node:test";
import { energySeriesResult } from "./energyCache";

test("new day-ahead bars are stored", () => {
  assert.equal(energySeriesResult(12, 400, false), "write");
});

test("a rate limit keeps the stored series and does not count as a fresh quote", () => {
  assert.equal(energySeriesResult(0, 400, true), "limit");
});

test("an empty reply with a stored series does not rewrite it", () => {
  assert.equal(energySeriesResult(0, 400, false), "keep");
});

test("nothing stored and nothing returned is empty", () => {
  assert.equal(energySeriesResult(0, 0, true), "empty");
});
