import assert from "node:assert/strict";
import { test } from "node:test";
import { freshenQuoteFlags, quoteCursor, quoteFillIndex, staleQuoteIndex, withAttempt } from "./quoteRotation";
import type { Quote } from "./types";

function quote(partial: Pick<Quote, "id" | "last" | "asOfUnix" | "stale"> & { triedUnix?: number | null }): Quote {
  return {
    ticker: "",
    name: partial.id,
    group: "",
    units: "",
    contractLabel: null,
    proxy: false,
    proxyNote: null,
    exactness: null,
    sourceName: "Yahoo Finance",
    licence: null,
    pence: false,
    decimals: 2,
    change: null,
    changePct: null,
    changeBasis: null,
    referenceTimeUnix: null,
    currency: null,
    lastUpdatedLabel: null,
    delayNote: "",
    hasCurve: false,
    error: null,
    ...partial,
  };
}

test("the first fill starts at Brent and each later fill takes the next market", () => {
  assert.equal(quoteCursor(undefined, 84), 0);
  assert.equal(quoteCursor(1, 84), 1);
  assert.equal(quoteCursor(84, 84), 0);
  assert.equal(quoteCursor(-1, 84), 83);
});

test("a new market is filled once and the cursor stays put", () => {
  const ids = ["gbpusd", "gbpeur", "gbpsek", "gbpaed", "gold"];
  const first = quoteFillIndex(2, ids, ["gbpusd", "gbpeur", "gbpsek", "gold"]);
  assert.deepEqual(first, { index: 3, next: 2 });
  const resume = quoteFillIndex(first.next, ids, ["gbpusd", "gbpeur", "gbpsek", "gbpaed", "gold"]);
  assert.deepEqual(resume, { index: 2, next: 3 });
});

test("a stale card is chosen ahead of a current one", () => {
  const ids = ["gbpusd", "ftse", "nvda"];
  const quotes = [
    quote({ id: "gbpusd", last: 1.27, asOfUnix: Date.parse("2026-12-18T16:00:00Z") / 1000, stale: false }),
    quote({ id: "ftse", last: 10496, asOfUnix: Date.parse("2026-12-16T16:00:00Z") / 1000, stale: true }),
    quote({ id: "nvda", last: 123, asOfUnix: Date.parse("2026-12-15T21:00:00Z") / 1000, stale: true }),
  ];
  assert.equal(staleQuoteIndex(ids, quotes, new Date("2026-12-18T09:00:00Z")), 2);
});

test("discontinued cards are not chosen while a newer stale card is waiting", () => {
  const ids = ["ez-pmi", "uk-pmi", "ftse", "nvda"];
  const quotes = [
    quote({ id: "ez-pmi", last: 99.13, asOfUnix: Date.parse("2024-01-01T12:00:00Z") / 1000, stale: true }),
    quote({ id: "uk-pmi", last: 99.08, asOfUnix: Date.parse("2024-01-01T12:00:00Z") / 1000, stale: true }),
    quote({ id: "ftse", last: 10496, asOfUnix: Date.parse("2026-12-16T16:00:00Z") / 1000, stale: true }),
    quote({ id: "nvda", last: 123, asOfUnix: Date.parse("2026-12-15T21:00:00Z") / 1000, stale: true }),
  ];
  assert.equal(staleQuoteIndex(ids, quotes, new Date("2026-12-18T09:00:00Z")), 3);
});

test("a card tried recently yields to a stale card that has waited longer", () => {
  const now = new Date("2026-12-18T10:15:00Z");
  const tried = Math.floor(now.getTime() / 1000);
  const ids = ["fed-upper", "palm-bursa", "ftse"];
  const fed = quote({ id: "fed-upper", last: null, asOfUnix: null, stale: true, triedUnix: tried });
  const palm = quote({ id: "palm-bursa", last: 4016.1, asOfUnix: Date.parse("2026-12-07T12:00:00Z") / 1000, stale: true, triedUnix: tried - 3600 });
  const ftse = quote({ id: "ftse", last: 10496, asOfUnix: Date.parse("2026-12-16T16:00:00Z") / 1000, stale: true });
  assert.equal(staleQuoteIndex(ids, [fed, palm, ftse], now), 2);
  const stamped = withAttempt(ftse, now.getTime());
  assert.equal(stamped.last, 10496);
  assert.equal(stamped.triedUnix, tried);
  assert.equal(staleQuoteIndex(ids, [fed, palm, stamped], now), 1);
});

test("a Dec 8 Brent bar is stale on 14 Dec even when the stored flag is false", () => {
  const now = new Date("2026-12-14T10:22:00Z");
  const [brent, fresh] = freshenQuoteFlags([
    quote({ id: "brent", last: 90.71, asOfUnix: 1796734493, stale: false }),
    quote({ id: "wti", last: 78.33, asOfUnix: Math.floor(Date.parse("2026-12-12T18:00:00Z") / 1000), stale: false }),
  ], now);
  assert.equal(brent.stale, true);
  assert.equal(fresh.stale, false);
  assert.equal(brent.last, 90.71);
});
