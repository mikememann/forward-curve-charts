import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CONTRACT_WRITES_PER_DAY,
  backfillRemaining,
  contractBackfillHour,
  emptyContractIndex,
  finishDay,
  mergeContractRows,
  pickContractStep,
  sortTargets,
  yahooTargets,
  type ContractTarget,
} from "./contractPlan";

const now = new Date("2026-12-09T12:00:00Z");

test("brent's front month is stored before a later market", () => {
  const yahoo = yahooTargets([
    { id: "corn", kind: "yahoo", count: 2, spec: { root: "ZC", venue: "CBT", months: "HKNUZ", expiryMonthOffset: 0, expiryDay: 14 } },
    { id: "brent", kind: "yahoo", count: 2, spec: { root: "BZ", venue: "NYM", months: "FGHJKMNQUVXZ", expiryMonthOffset: -2, expiryDay: 15 } },
  ], now);
  const step = pickContractStep(emptyContractIndex(now), yahoo, ["nbp"], now);
  assert.equal(step.type, "backfill");
  if (step.type === "backfill") assert.equal(step.target.marketId, "brent");
  const ordered = sortTargets(yahoo);
  assert.equal(ordered[0].marketId, "brent");
  assert.ok(ordered[0].month <= ordered[1].month);
});

test("a market that is not listed yet is discovered before its months are fetched", () => {
  const step = pickContractStep(emptyContractIndex(now), [], ["nbp", "sugar"], now);
  assert.deepEqual(step, { type: "discover", marketId: "nbp" });
});

test("curve-month backfill runs on even hours except 16:00 UTC", () => {
  assert.equal(contractBackfillHour(new Date("2026-12-17T14:15:00Z")), true);
  assert.equal(contractBackfillHour(new Date("2026-12-17T00:15:00Z")), true);
  assert.equal(contractBackfillHour(new Date("2026-12-17T16:15:00Z")), false);
  assert.equal(contractBackfillHour(new Date("2026-12-17T13:15:00Z")), false);
  assert.equal(contractBackfillHour(new Date("2026-12-17T15:15:00Z")), false);
});

test("the daily write budget stops the queue", () => {
  const index = { ...emptyContractIndex(now), writes: CONTRACT_WRITES_PER_DAY };
  assert.equal(pickContractStep(index, [], [], now).type, "budget");
  assert.equal(backfillRemaining(index, [], ["cocoa"]), 8);
  assert.equal(finishDay(24, 12, now), "2026-12-11");
  assert.equal(finishDay(0, 12, now), null);
});

test("a later bar replaces the same day and expired months stay in the file", () => {
  const merged = mergeContractRows(
    [[100, 1, 2, 1, 1.5, 0]],
    [[100, 1, 3, 1, 2, 4], [200, 2, 2, 2, 2, 0]],
  );
  assert.deepEqual(merged, [[100, 1, 3, 1, 2, 4], [200, 2, 2, 2, 2, 0]]);
});

test("refresh waits until the missing months are stored", () => {
  const target: ContractTarget = {
    marketId: "brent", month: "2027-02", label: "Feb 2027", ticker: "BZG27.NYM", expiry: "2026-12-15", kind: "yahoo", ref: null,
  };
  const index = emptyContractIndex(now);
  assert.equal(pickContractStep(index, [target], [], now, { refresh: true }).type, "backfill");
  index.stored.push({
    ...target, expired: false, bars: 10, first: 1, last: 2, updatedAt: 0,
  });
  const again = pickContractStep(index, [target], [], now, { refresh: true });
  assert.equal(again.type, "refresh");
});
