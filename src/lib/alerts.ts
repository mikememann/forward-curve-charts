export const ALERT_CAP = 50;
export const ACTIVE_KEY = "alerts:v1:active";
export const FIRED_KEY = "alerts:v1:fired";

/** Core charts. A stale one of these is reported even when nobody set a price alert. */
export const STALE_FEED_IDS = ["brent", "wti", "ttf", "nbp", "gold", "wheat", "corn", "cocoa", "gbpusd"] as const;

export interface PriceAlert {
  id: string;
  marketId: string;
  market: string;
  direction: "above" | "below";
  level: number;
  createdAt: string;
}

export interface FiredAlert {
  market: string;
  marketId: string;
  level: number | null;
  direction: "above" | "below" | "stale";
  price: number | null;
  time: string;
  kind: "price" | "stale";
}

export interface QuoteSnap {
  id: string;
  name?: string;
  last: number | null;
  stale?: boolean;
  asOfUnix?: number | null;
}

export function addAlert(existing: PriceAlert[], alert: PriceAlert): { alerts: PriceAlert[]; error?: string } {
  if (existing.length >= ALERT_CAP) return { alerts: existing, error: `The public list is full (${ALERT_CAP}).` };
  if (!Number.isFinite(alert.level)) return { alerts: existing, error: "level must be a number" };
  if (alert.direction !== "above" && alert.direction !== "below") return { alerts: existing, error: "direction must be above or below" };
  return { alerts: [...existing, alert] };
}

/** Fire a price alert once, and a stale-feed alert at most once per London day. */
export function checkAlerts(
  active: PriceAlert[],
  fired: FiredAlert[],
  quotes: QuoteSnap[],
  nowIso: string,
): { active: PriceAlert[]; fired: FiredAlert[]; changed: boolean } {
  const byId = new Map(quotes.map((quote) => [quote.id, quote]));
  const day = nowIso.slice(0, 10);
  const nextFired = [...fired];
  const keep: PriceAlert[] = [];
  let changed = false;
  for (const alert of active) {
    const quote = byId.get(alert.marketId);
    const price = quote?.last ?? null;
    const hit = price != null && (alert.direction === "above" ? price >= alert.level : price <= alert.level);
    if (!hit) {
      keep.push(alert);
      continue;
    }
    nextFired.push({
      market: alert.market,
      marketId: alert.marketId,
      level: alert.level,
      direction: alert.direction,
      price,
      time: nowIso,
      kind: "price",
    });
    changed = true;
  }
  for (const id of STALE_FEED_IDS) {
    const quote = byId.get(id);
    if (!quote?.stale) continue;
    const already = nextFired.some((row) => row.kind === "stale" && row.marketId === id && row.time.slice(0, 10) === day);
    if (already) continue;
    nextFired.push({
      market: quote.name || id,
      marketId: id,
      level: null,
      direction: "stale",
      price: quote.last,
      time: nowIso,
      kind: "stale",
    });
    changed = true;
  }
  return { active: keep, fired: nextFired.slice(-100), changed };
}
