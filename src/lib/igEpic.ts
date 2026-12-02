/** IG future epics encode the contract slot as MonthN. The catalog stores one slot; the watchlist rolls to the next. */
export function epicFamily(epic: string): string {
  return epic.replace(/\.Month\d+\.IP$/i, ".IP");
}

export function marketIdForEpic(
  epic: string,
  markets: { id: string; igEpic?: string | null; igEpicAlt?: string | null }[],
): string | null {
  const exact = markets.find((market) => market.igEpic === epic || market.igEpicAlt === epic);
  if (exact) return exact.id;
  const family = epicFamily(epic);
  if (family === epic) return null;
  const hits = markets.filter((market) =>
    (market.igEpic != null && epicFamily(market.igEpic) === family)
    || (market.igEpicAlt != null && epicFamily(market.igEpicAlt) === family),
  );
  return hits.length === 1 ? hits[0].id : null;
}
