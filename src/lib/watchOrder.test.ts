import assert from "node:assert/strict";
import { test } from "node:test";
import { moveBy, orderByKey, orderedIds, readWatchOrder, reorderList } from "./watchOrder";

test("new markets are appended after the saved order", () => {
  assert.deepEqual(orderedIds(["brent", "gold", "cocoa"], ["gold", "brent"]), ["gold", "brent", "cocoa"]);
  assert.deepEqual(orderedIds(["brent", "gold"], undefined), ["brent", "gold"]);
  assert.deepEqual(orderedIds(["brent"], ["gone", "brent"]), ["brent"]);
});

test("reorder and step stay inside the list", () => {
  assert.deepEqual(reorderList(["a", "b", "c"], "c", "a"), ["c", "a", "b"]);
  assert.deepEqual(moveBy(["a", "b", "c"], "b", -1), ["b", "a", "c"]);
  assert.deepEqual(moveBy(["a", "b", "c"], "a", -1), ["a", "b", "c"]);
  assert.deepEqual(reorderList(["a"], "a", "missing"), ["a"]);
});

test("an IG override is keyed by epic", () => {
  const rows = [
    { epic: "CC.D.LCC.USS.IP", name: "Cocoa" },
    { epic: "CS.D.GBPUSD.TODAY.IP", name: "Cable" },
    { epic: "IX.D.FTSE.DAILY.IP", name: "FTSE" },
  ];
  const saved = ["IX.D.FTSE.DAILY.IP", "CC.D.LCC.USS.IP", "KA.D.BP.DAILY.IP"];
  const withNew = [...rows, { epic: "UC.D.NVDA.DAILY.IP", name: "NVIDIA" }];
  assert.deepEqual(
    orderByKey(withNew, (row) => row.epic, saved).map((row) => row.epic),
    ["IX.D.FTSE.DAILY.IP", "CC.D.LCC.USS.IP", "CS.D.GBPUSD.TODAY.IP", "UC.D.NVDA.DAILY.IP"],
  );
  assert.deepEqual(orderByKey(rows, (row) => row.epic, undefined).map((row) => row.name), ["Cocoa", "Cable", "FTSE"]);
});

test("a bad saved order is ignored", () => {
  assert.equal(readWatchOrder("not json"), null);
  assert.deepEqual(readWatchOrder(JSON.stringify({ groups: ["FX", 1], items: { FX: ["gbp", 2] } })), {
    groups: ["FX"],
    items: { FX: ["gbp"] },
  });
});
