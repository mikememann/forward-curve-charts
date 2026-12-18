/** Refresh a stored session once it is older than the next published day. */
export const CONTRACT_REFRESH_SEC = 26 * 3600;

export function contractNeedsRefresh(lastUnix: number, nowMs: number): boolean {
  if (!(lastUnix > 0)) return true;
  return nowMs / 1000 - lastUnix >= CONTRACT_REFRESH_SEC;
}
