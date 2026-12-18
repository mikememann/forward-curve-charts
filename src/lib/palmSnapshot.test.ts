import assert from "node:assert/strict";
import { test } from "node:test";
import { barsToCsv, dayStamp } from "@/lib/ohlcStore";
import type { Bar } from "@/lib/types";
import {
  candidateSessionDate,
  decidePalmSnapshot,
  historyStarts,
  mergePalmBars,
  palmScheduledHour,
  parsePalmCsv,
  PALM_EMPTY_NOTE,
  type PalmQuote,
} from "./palmSnapshot";

function quote(partial: Partial<PalmQuote> = {}): PalmQuote {
  return { marketStatus: "CLOSED", bid: 4100, offer: 4102, high: 4150, low: 4080, open: 4090, ...partial };
}

function stored(day: string, close: number, source: Bar["ohlcSource"] = "snapshot"): Bar {
  return {
    time: Date.parse(`${day}T15:30:00Z`) / 1000,
    open: close,
    high: close + 10,
    low: close - 10,
    close,
    volume: 0,
    ohlcSource: source,
  };
}

test("the snapshot hour is 16:15 UTC, after the Kuala Lumpur close", () => {
  assert.equal(palmScheduledHour(new Date("2026-12-07T16:15:00Z")), true);
  assert.equal(palmScheduledHour(new Date("2026-12-07T15:15:00Z")), false);
  assert.equal(candidateSessionDate(new Date("2026-12-07T16:15:00Z")), "2026-12-07");
  assert.equal(candidateSessionDate(new Date("2026-12-07T22:30:00Z")), "2026-12-07");
  assert.equal(candidateSessionDate(new Date("2026-12-08T04:00:00Z")), null);
  assert.equal(candidateSessionDate(new Date("2026-12-12T03:00:00Z")), "2026-12-11");
});

test("a closed session becomes one snapshot bar and a repeat does not", () => {
  const now = new Date("2026-12-07T22:30:00Z");
  const first = decidePalmSnapshot(quote(), now, []);
  assert.equal(first.reason, "palm-snapshot");
  assert.equal(first.day, "2026-12-07");
  assert.equal(first.bar && dayStamp(first.bar.time), "2026-12-07");
  assert.equal(first.bar?.open, 4090);
  assert.equal(first.bar?.high, 4150);
  assert.equal(first.bar?.low, 4080);
  assert.equal(first.bar?.close, 4101);
  assert.equal(first.bar?.ohlcSource, "snapshot");
  const again = decidePalmSnapshot(quote(), now, [first.bar!]);
  assert.equal(again.reason, "palm-held");
  assert.equal(again.bar, null);
});

test("a bid and offer without a high or low still store the session", () => {
  const decided = decidePalmSnapshot(quote({ high: null, low: null, open: null }), new Date("2026-12-07T22:30:00Z"), []);
  assert.equal(decided.reason, "palm-snapshot");
  assert.equal(decided.bar?.close, 4101);
  assert.equal(decided.bar?.high, 4102);
  assert.equal(decided.bar?.low, 4100);
});

test("an open session, a missing open, and an unchanged holiday are not new days", () => {
  const during = decidePalmSnapshot(quote({ marketStatus: "TRADEABLE" }), new Date("2026-12-08T04:00:00Z"), []);
  assert.equal(during.reason, "palm-open");
  const noOpen = decidePalmSnapshot(quote({ open: null }), new Date("2026-12-07T22:30:00Z"), []);
  assert.equal(noOpen.bar?.open, noOpen.bar?.close);
  const holiday = decidePalmSnapshot(quote({ bid: 4110, offer: 4110, high: 4120, low: 4100, open: 4110 }), new Date("2026-12-08T16:15:00Z"), [stored("2026-12-07", 4110)]);
  assert.equal(holiday.day, "2026-12-08");
  assert.equal(holiday.reason, "palm-unchanged");
  assert.equal(holiday.bar, null);
});

test("a CSV back-history fills gaps and leaves snapshot days alone", () => {
  const imported = parsePalmCsv("date,open,high,low,close\n2026-12-04,4000,4050,3990,4020\n2026-12-07,4090,4150,4080,4101\n2026-12-06,1,2,3,nope\n");
  assert.equal(imported.length, 2);
  const merged = mergePalmBars([stored("2026-12-07", 4101)], imported, null);
  assert.equal(merged.skippedSnapshot, 1);
  assert.equal(merged.addedImport, 1);
  assert.equal(merged.bars.map((bar) => dayStamp(bar.time)).join(","), "2026-12-04,2026-12-07");
  assert.equal(merged.bars[1].ohlcSource, "snapshot");
  assert.equal(merged.bars[1].close, 4101);
  const csv = barsToCsv(merged.bars, "IG snapshot", "CC.D.FCPO.USS.IP");
  assert.equal(csv.includes("IG snapshot"), true);
  assert.equal(csv.includes("Imported CSV"), true);
  assert.equal(PALM_EMPTY_NOTE, "History starts 8 Dec 2026.");
  assert.equal(historyStarts(Date.parse("2026-12-07T15:30:00Z") / 1000), "History starts 7 Dec 2026.");
});
