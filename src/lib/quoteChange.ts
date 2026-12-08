const DAY = 86_400;

/**
 * A day-change needs the previous bar to be the prior session.
 * A monthly observation spliced onto a daily series is not a day change.
 */
export function sessionMove(
  last: { time: number; close: number } | undefined,
  prev: { time: number; close: number } | undefined,
  basis: string,
): { change: number | null; changePct: number | null; changeBasis: string | null } {
  if (!last || !prev || prev.close === 0) return { change: null, changePct: null, changeBasis: null };
  const monthly = basis === "previous month" || basis === "previous week";
  if (!monthly && last.time - prev.time > 5 * DAY) {
    return { change: null, changePct: null, changeBasis: "previous print is not the prior session" };
  }
  const change = last.close - prev.close;
  return { change, changePct: (change / Math.abs(prev.close)) * 100, changeBasis: basis };
}
