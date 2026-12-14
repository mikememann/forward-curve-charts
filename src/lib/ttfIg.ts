import "server-only";
import { readStoredRaw, writeStoredRaw } from "@/lib/barStore";
import { readIgTtfSlot } from "@/lib/ig";
import {
  TTF_BOARD_KEY,
  TTF_SLOT_COUNT,
  buildTtfSlot,
  ttfBoardDue,
  ttfEpic,
  type TtfBoard,
} from "@/lib/ttfBoard";

let memory: TtfBoard | null = null;

function parseBoard(raw: string | null): TtfBoard | null {
  if (!raw || !raw.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(raw) as TtfBoard;
    if (!parsed || typeof parsed.fetchedAt !== "number" || !Array.isArray(parsed.slots)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Twelve GET /markets reads, cached for six hours.
 * A quote fill uses the stored board and does not call IG again.
 */
export async function loadTtfBoard(nowMs = Date.now()): Promise<TtfBoard> {
  if (memory && !ttfBoardDue(memory.fetchedAt, nowMs)) return memory;
  const stored = parseBoard(await readStoredRaw(TTF_BOARD_KEY));
  if (stored && !ttfBoardDue(stored.fetchedAt, nowMs)) {
    memory = stored;
    return stored;
  }
  const slots = [];
  for (let slot = 0; slot < TTF_SLOT_COUNT; slot++) {
    const row = await readIgTtfSlot(ttfEpic(slot));
    slots.push(buildTtfSlot({
      slot,
      bid: row.bid,
      offer: row.offer,
      lastDealing: row.lastDealing,
      netChange: row.netChange,
      percentageChange: row.percentageChange,
    }));
  }
  if (slots.filter((slot) => slot.price != null).length < 4) {
    if (stored) return stored;
    if (memory) return memory;
    throw new Error("IG returned fewer than four TTF month slots");
  }
  const board: TtfBoard = { fetchedAt: nowMs, slots };
  memory = board;
  await writeStoredRaw(TTF_BOARD_KEY, JSON.stringify(board));
  return board;
}
