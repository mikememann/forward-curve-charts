import assert from "node:assert/strict";
import { test } from "node:test";
import { drawOpen, emptyChrome, parseChrome, setLayoutDraw, setPaneDraw } from "./chrome";

test("one chart starts open and a grid starts closed", () => {
  const prefs = emptyChrome();
  assert.equal(drawOpen(prefs, 1, "0"), true);
  assert.equal(drawOpen(prefs, 4, "0"), false);
  assert.equal(drawOpen(prefs, 4, "3"), false);
  assert.equal(prefs.notes, false);
});

test("the layout control sets every pane, and one pane can open on its own", () => {
  const closed = setLayoutDraw(emptyChrome(), 4, false);
  assert.equal(drawOpen(closed, 4, "1"), false);
  const one = setPaneDraw(closed, 4, "1", true);
  assert.equal(drawOpen(one, 4, "1"), true);
  assert.equal(drawOpen(one, 4, "2"), false);
  const all = setLayoutDraw(one, 4, true);
  assert.equal(drawOpen(all, 4, "1"), true);
  assert.equal(drawOpen(all, 4, "2"), true);
  assert.equal(drawOpen(all, 1, "0"), true);
});

test("a saved choice round-trips and a bad value stays hidden", () => {
  const saved = parseChrome(JSON.stringify({ draw: { "1": false, "4": true, "9": true }, drawPane: { "4:2": false, "bad": true }, notes: true }));
  assert.equal(drawOpen(saved, 1, "0"), false);
  assert.equal(drawOpen(saved, 4, "2"), false);
  assert.equal(drawOpen(saved, 4, "0"), true);
  assert.equal(saved.notes, true);
  assert.equal(parseChrome("nope").notes, false);
});
