import assert from "node:assert/strict";
import { test } from "node:test";
import { SERVER_ENRICH_LIMIT, enrich, stubIndicators } from "./indicators";

function bars(n: number) {
  const out = [];
  let close = 100;
  for (let i = 0; i < n; i++) {
    close += Math.sin(i / 9);
    out.push({ time: 1_700_000_000 + i * 86_400, open: close, high: close + 1, low: close - 1, close, volume: 10 });
  }
  return out;
}

function bestOf(runs: number, fn: () => void): number {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

test("server-side indicators stay under the Workers free CPU budget", () => {
  const sample = bars(SERVER_ENRICH_LIMIT);
  enrich(sample);
  const out = enrich(sample);
  const ms = bestOf(5, () => {
    enrich(sample);
  });
  assert.equal(out.length, SERVER_ENRICH_LIMIT);
  assert.ok(ms < 8, `enrich(${SERVER_ENRICH_LIMIT}) took ${ms.toFixed(2)} ms`);
  const heavy = bars(4000);
  stubIndicators(heavy);
  const stubMs = bestOf(5, () => {
    stubIndicators(heavy);
  });
  assert.ok(stubMs < 8, `stub of 4000 bars took ${stubMs.toFixed(2)} ms`);
});
