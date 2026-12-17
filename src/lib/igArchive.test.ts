import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bar } from "./types";
import { allowanceDecision, archiveCursor, archivePageSize, archiveTargets, extendedEarlier, mergeArchive, preferEmptyArchive, rollPageSize, sortIgMarkets, sugarArchivePage, weeklyFromDaily, windowBefore } from "./igArchive";

function bar(day: string, close: number): Bar {
  return { time: Date.parse(`${day}T12:00:00Z`) / 1000, open: close, high: close + 2, low: close - 1, close, volume: 1 };
}

test("a fresh allowance under the reserve does not call IG again", () => {
  const now = 1_700_000_000;
  assert.equal(allowanceDecision(1428, now - 60, now), "stop");
  assert.equal(allowanceDecision(1428, now - 21 * 3600, now), "probe");
  assert.equal(allowanceDecision(8000, now - 60, now), "run");
  assert.equal(allowanceDecision(null, 0, now), "probe");
});

test("the one daily page looks at an empty archive before the long cocoa file", () => {
  const ordered = preferEmptyArchive(
    [{ epic: "CC.D.LCC.USS.IP" }, { epic: "CC.D.LSU.USS.IP" }, { epic: "CC.D.LCO.USS.IP" }],
    "CC.D.LCC.USS.IP",
  );
  assert.equal(ordered[0].epic, "CC.D.LSU.USS.IP");
  assert.equal(ordered.at(-1)?.epic, "CC.D.LCC.USS.IP");
});

test("sugar backfill stops at 4,500 points left", () => {
  assert.equal(sugarArchivePage(5471), 200);
  assert.equal(sugarArchivePage(4600), 100);
  assert.equal(sugarArchivePage(4500), 0);
  assert.equal(sugarArchivePage(3000), 0);
});

test("archive budget keeps the 3000-point reserve", () => {
  assert.equal(archivePageSize(5000), 200);
  assert.equal(archivePageSize(3100), 100);
  assert.equal(archivePageSize(3000), 0);
  assert.equal(archivePageSize(2000), 0);
  assert.equal(archivePageSize(null), 0);
});

test("backfill merges by day and only moves the cursor when history gets older", () => {
  const recent = [bar("2025-09-24", 4200), bar("2025-09-25", 4210)];
  const older = [bar("2024-01-02", 3000), bar("2025-09-24", 4190)];
  const merged = mergeArchive(recent, older);
  assert.deepEqual(merged.map((b) => b.close), [3000, 4190, 4210]);
  assert.equal(extendedEarlier(recent, merged), true);
  assert.equal(extendedEarlier(merged, mergeArchive(merged, [bar("2025-09-26", 4220)])), false);
  assert.equal(archiveCursor(merged[0].time), "2024-01-01T00:00:00");
  assert.equal(windowBefore("2025-09-23T00:00:00", 150).to, "2025-09-23T00:00:00");
  assert.equal(windowBefore("2025-09-23T00:00:00", 150).from, "2025-04-26T00:00:00");
});

test("weekly bars are derived from the daily archive", () => {
  const days = ["2025-09-22", "2025-09-23", "2025-09-24", "2025-09-25", "2025-09-26"].map((d, i) => bar(d, 100 + i));
  const weeks = weeklyFromDaily(days);
  assert.equal(weeks.length, 1);
  assert.equal(weeks[0].open, 100);
  assert.equal(weeks[0].high, 106);
  assert.equal(weeks[0].low, 99);
  assert.equal(weeks[0].close, 104);
});

test("a rolled contract is a short recent fetch ahead of the deep backfill", () => {
  assert.equal(rollPageSize(6700), 20);
  assert.equal(rollPageSize(3010), 10);
  assert.equal(rollPageSize(3000), 0);
  const rows = archiveTargets(
    [
      { id: "cocoa", epic: "CC.D.LCC.USS.IP" },
      { id: "ttf", epic: "EN.D.ICETTF.Month3.IP" },
    ],
    [{ id: "ttf", epic: "EN.D.ICETTF.Month4.IP" }],
  );
  assert.deepEqual(rows.map((row) => [row.epic, row.recentOnly]), [
    ["EN.D.ICETTF.Month4.IP", true],
    ["CC.D.LCC.USS.IP", false],
    ["EN.D.ICETTF.Month3.IP", false],
  ]);
});

test("commodities are backfilled before FX and equities", () => {
  const rows = sortIgMarkets([
    { id: "nvda", epic: "UC" },
    { id: "gold", epic: "GC" },
    { id: "cocoa", epic: "LCC" },
    { id: "gbpusd", epic: "GBP" },
    { id: "brent", epic: "LCO" },
  ]);
  assert.deepEqual(rows.map((r) => r.id), ["cocoa", "brent", "gold", "gbpusd", "nvda"]);
});
