import assert from "node:assert/strict";
import { test } from "node:test";
import { addAlert, checkAlerts, type PriceAlert } from "./alerts";

test("the public list stops at fifty alerts", () => {
  let alerts: PriceAlert[] = [];
  for (let i = 0; i < 50; i++) {
    const added = addAlert(alerts, { id: String(i), marketId: "brent", market: "Brent", direction: "above", level: i, createdAt: "2026-12-08T00:00:00Z" });
    alerts = added.alerts;
  }
  const full = addAlert(alerts, { id: "x", marketId: "brent", market: "Brent", direction: "above", level: 1, createdAt: "2026-12-08T00:00:00Z" });
  assert.match(full.error ?? "", /full/);
  assert.equal(full.alerts.length, 50);
});

test("a price alert fires once and a stale core market fires once that day", () => {
  const active: PriceAlert[] = [{ id: "1", marketId: "brent", market: "Brent", direction: "above", level: 90, createdAt: "2026-12-08T00:00:00Z" }];
  const first = checkAlerts(active, [], [
    { id: "brent", name: "Brent", last: 91, stale: true },
    { id: "wti", name: "WTI", last: 80, stale: false },
  ], "2026-12-08T15:15:00Z");
  assert.equal(first.changed, true);
  assert.equal(first.active.length, 0);
  assert.equal(first.fired.filter((row) => row.kind === "price").length, 1);
  assert.equal(first.fired.filter((row) => row.kind === "stale" && row.marketId === "brent").length, 1);
  const second = checkAlerts(first.active, first.fired, [
    { id: "brent", name: "Brent", last: 92, stale: true },
  ], "2026-12-08T16:15:00Z");
  assert.equal(second.changed, false);
});
