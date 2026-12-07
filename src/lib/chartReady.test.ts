import assert from "node:assert/strict";
import { test } from "node:test";
import { chartReadyJson, contractReadyKey, readyCovers, sma200 } from "./chartReady";

test("a ready chart body is valid JSON and keeps every bar", () => {
  const rows = [
    [1, 1, 2, 0.5, 1.5, 10],
    [2, 1.5, 2, 1, 1.8, 0],
  ];
  const text = chartReadyJson({
    ticker: "GBPEUR=X",
    marketId: "gbpeur",
    name: "GBP/EUR",
    currency: null,
    units: "EUR",
    pence: false,
    instrumentName: null,
    exchange: null,
    contractLabel: "GBPEUR=X",
    continuous: false,
    proxyNote: null,
    infoNote: null,
    exactness: "exact",
    licence: null,
    attribution: null,
    source: "Yahoo Finance",
    delayNote: "Quote time is the Yahoo Finance timestamp.",
    warnings: [],
    sma200Daily: sma200(rows),
    fetchedAt: "2026-12-04T00:00:00.000Z",
  }, rows);
  const body = JSON.parse(text) as { bars: { close: number }[]; clientEnrich: boolean; timeframe: string };
  assert.equal(body.timeframe, "1d");
  assert.equal(body.clientEnrich, true);
  assert.equal(body.bars.length, 2);
  assert.equal(body.bars[1].close, 1.8);
  assert.equal(sma200(rows), null);
  assert.equal(readyCovers(text, rows), true);
  assert.equal(readyCovers(text, rows.slice(0, 1)), false);
  assert.equal(contractReadyKey("rapeseed~ECO-DPAR", "01-05-2027"), "ohlc:v1:ready:rapeseed~ECO-DPAR:01-05-2027");
});
