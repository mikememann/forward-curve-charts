/** Markets that publish a daily settlement and have no intraday feed. */
export function needsDailyChart(market: {
  dailyOnly?: boolean;
  sourceKind?: string | null;
  nativeFrequency?: string | null;
  igEpic?: string | null;
} | null | undefined): boolean {
  if (!market) return false;
  if (market.dailyOnly || market.sourceKind === "euronext") return true;
  return market.sourceKind === "ice" && market.nativeFrequency === "1d" && !market.igEpic;
}
