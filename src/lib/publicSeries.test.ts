import assert from "node:assert/strict";
import { test } from "node:test";
import { eiaSerialToUnix, parseBlsSeries, parseEcbCsv, parseTreasuryYields } from "./publicSeries";

test("an EIA serial for 15 Dec 2026 is that UTC day", () => {
  assert.equal(new Date(eiaSerialToUnix(46371) * 1000).toISOString().slice(0, 10), "2026-12-15");
});

test("treasury yields read the named column", () => {
  const csv = `Date,"1 Yr","5 Yr","10 Yr"\n12/17/2026,4.73,4.82,4.90\n12/16/2026,4.70,4.80,4.88\n`;
  const bars = parseTreasuryYields(csv, "1 Yr");
  assert.equal(bars.length, 2);
  assert.equal(bars[1].close, 4.73);
  assert.equal(new Date(bars[1].time * 1000).toISOString().slice(0, 10), "2026-12-17");
});

test("an ECB csvdata row keeps the observation", () => {
  const csv = "KEY,TIME_PERIOD,OBS_VALUE\nFM.D,2026-12-10,2.15\n";
  const bars = parseEcbCsv(csv);
  assert.equal(bars.length, 1);
  assert.equal(bars[0].close, 2.15);
});

test("a BLS month becomes the first of that month", () => {
  const bars = parseBlsSeries({ Results: { series: [{ data: [{ year: "2026", period: "M11", value: "201.2" }] }] } });
  assert.equal(bars.length, 1);
  assert.equal(bars[0].close, 201.2);
  assert.equal(new Date(bars[0].time * 1000).toISOString().slice(0, 10), "2026-11-01");
});
