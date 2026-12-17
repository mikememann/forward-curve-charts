import assert from "node:assert/strict";
import { test } from "node:test";
import { markets } from "@/config/markets";
import { marketIdForEpic } from "./igEpic";
import { catalog } from "./marketModel";
import {
  buildTtfSlot,
  frontTtf,
  orderTtfSlots,
  ttfBoardDue,
  ttfContract,
  ttfCurveFromBoard,
  ttfEpic,
  ttfPrice,
  ttfQuoteFields,
  type TtfBoard,
} from "./ttfBoard";

const NOW = Date.parse("2026-12-14T10:22:00Z") / 1000;

function slot(n: number, dealing: string, bid: number, offer: number, net = 0) {
  return buildTtfSlot({
    slot: n,
    bid,
    offer,
    lastDealing: dealing,
    netChange: net,
    percentageChange: null,
  });
}

test("IG points become EUR/MWh and Month4 is the January contract", () => {
  assert.equal(ttfPrice(3210, 3221), 32.155);
  assert.equal(ttfPrice(3200, null), 32);
  assert.equal(ttfPrice(null, null), null);
  assert.equal(ttfEpic(4), "EN.D.ICETTF.Month4.IP");
  assert.deepEqual(ttfContract(0, null), { label: "Sep", month: "slot-00" });
  const jan = buildTtfSlot({
    slot: 4,
    bid: 3210,
    offer: 3221,
    lastDealing: "2026-12-28T21:00:00",
    netChange: -15,
    percentageChange: -0.4,
  });
  assert.equal(jan.label, "Jan 2027");
  assert.equal(jan.month, "2027-01");
  assert.equal(jan.price, 32.155);
  assert.equal(jan.change, -0.15);
  assert.equal(ttfContract(0, Date.parse("2026-08-26T21:00:00Z") / 1000).label, "Sep 2026");
  assert.equal(ttfContract(5, Date.parse("2027-01-27T21:00:00Z") / 1000).label, "Feb 2027");
});

test("the strip sorts by last dealing day and the front month is the next one", () => {
  const board: TtfBoard = {
    fetchedAt: Date.parse("2026-12-14T10:22:00Z"),
    slots: [
      slot(5, "2027-01-27T21:00:00", 3300, 3302),
      slot(4, "2026-12-28T21:00:00", 3210, 3221, -15),
      slot(3, "2026-11-26T21:00:00", 3000, 3002),
      slot(11, "2027-07-28T21:00:00", 3400, 3404),
    ],
  };
  assert.deepEqual(orderTtfSlots(board.slots).map((row) => row.label), ["Dec 2026", "Jan 2027", "Feb 2027", "Aug 2027"]);
  const front = frontTtf(board.slots, NOW);
  assert.equal(front?.label, "Jan 2027");
  assert.equal(front?.epic, "EN.D.ICETTF.Month4.IP");
  const fields = ttfQuoteFields(board, NOW);
  assert.equal(fields?.price, 32.155);
  assert.equal(fields?.label, "Jan 2027");
  const curve = ttfCurveFromBoard(board);
  assert.equal(curve?.source, "IG");
  assert.equal(curve?.units, "EUR/MWh");
  assert.deepEqual(curve?.points.map((point) => [point.contract, point.price]), [
    ["Dec 2026", 30.01],
    ["Jan 2027", 32.155],
    ["Feb 2027", 33.01],
    ["Aug 2027", 34.02],
  ]);
  assert.equal(ttfCurveFromBoard({ fetchedAt: board.fetchedAt, slots: board.slots.slice(0, 2) }), null);
});

test("a board younger than six hours is reused", () => {
  const now = Date.parse("2026-12-14T12:00:00Z");
  assert.equal(ttfBoardDue(now - 60 * 60 * 1000, now), false);
  assert.equal(ttfBoardDue(now - 6 * 60 * 60 * 1000, now), true);
  assert.equal(ttfBoardDue(null, now), true);
});

test("the catalogue points at the TTF strip and the chart is the ICE settlement", () => {
  const market = markets.find((row) => row.id === "ttf");
  assert.equal(market?.igEpic, "EN.D.ICETTF.Month0.IP");
  assert.equal(market?.ticker, "ICE:TTF");
  assert.equal(market?.ice?.productId, 4331);
  assert.match(market?.infoNote ?? "", /divided by 100/);
  assert.match(market?.licence ?? "", /ICE/);
  assert.doesNotMatch(market?.infoNote ?? "", /CME stand-in/);
  const rows = catalog().map((row) => ({ id: row.id, igEpic: row.igEpic ?? null, igEpicAlt: row.igEpicAlt ?? null }));
  for (let n = 0; n < 12; n++) assert.equal(marketIdForEpic(ttfEpic(n), rows), "ttf");
});
