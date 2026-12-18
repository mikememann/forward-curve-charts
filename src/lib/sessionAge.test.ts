import assert from "node:assert/strict";
import { test } from "node:test";
import { contractNeedsRefresh } from "./sessionAge";

test("a settlement from 16 Dec is due again on the morning of 18 Dec", () => {
  const last = Date.parse("2026-12-16T00:00:00Z") / 1000;
  const now = Date.parse("2026-12-18T09:00:00Z");
  assert.equal(contractNeedsRefresh(last, now), true);
});

test("a settlement from yesterday evening is not fetched again the next morning", () => {
  const last = Date.parse("2026-12-17T18:00:00Z") / 1000;
  const now = Date.parse("2026-12-18T09:00:00Z");
  assert.equal(contractNeedsRefresh(last, now), false);
});
