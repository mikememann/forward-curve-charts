import type { Quote } from "@/lib/types";

/** A failed refresh must not wipe a price we already had. */
export function keepLastGood(fresh: Quote, prior: Quote | undefined): Quote {
  if (fresh.last != null || !prior || prior.last == null) return fresh;
  return {
    ...prior,
    stale: true,
    error: fresh.error,
    change: null,
    changePct: null,
    changeBasis: prior.lastUpdatedLabel ? `last good ${prior.lastUpdatedLabel}` : "last good",
  };
}
