import assert from "node:assert/strict";
import { test } from "node:test";
import { palmImportKeyOk } from "./ingestAuth";

test("the palm import accepts only the configured key", async () => {
  const previous = process.env.PALM_IMPORT_KEY;
  process.env.PALM_IMPORT_KEY = "test-palm-key";
  try {
    assert.equal(await palmImportKeyOk(null), false);
    assert.equal(await palmImportKeyOk(""), false);
    assert.equal(await palmImportKeyOk("nope"), false);
    assert.equal(await palmImportKeyOk("x-cf-cron"), false);
    assert.equal(await palmImportKeyOk("test-palm-key"), true);
  } finally {
    if (previous == null) delete process.env.PALM_IMPORT_KEY;
    else process.env.PALM_IMPORT_KEY = previous;
  }
});

test("the palm import rejects every header when the secret is unset", async () => {
  const previous = process.env.PALM_IMPORT_KEY;
  delete process.env.PALM_IMPORT_KEY;
  try {
    assert.equal(await palmImportKeyOk("test-palm-key"), false);
    assert.equal(await palmImportKeyOk("1"), false);
  } finally {
    if (previous != null) process.env.PALM_IMPORT_KEY = previous;
  }
});
