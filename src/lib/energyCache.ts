/** What an Energy-Charts walk should do with the stored daily series. */
export function energySeriesResult(added: number, cached: number, rateLimited: boolean): "write" | "keep" | "limit" | "empty" {
  if (added > 0) return "write";
  if (rateLimited && cached > 0) return "limit";
  if (cached > 0) return "keep";
  return "empty";
}
