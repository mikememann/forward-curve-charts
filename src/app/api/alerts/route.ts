import { readStoredJson, writeStoredJson } from "@/lib/barStore";
import { ACTIVE_KEY, addAlert, type PriceAlert } from "@/lib/alerts";
import { json } from "@/lib/http";
import { findMarket } from "@/lib/marketModel";
import { clientIp, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

async function readActive(): Promise<PriceAlert[]> {
  const raw = await readStoredJson(ACTIVE_KEY);
  return Array.isArray(raw) ? raw as PriceAlert[] : [];
}

/** Public, because the site is public. The list is capped and each IP is limited. */
export async function GET(req: Request) {
  if (rateLimited(clientIp(req), 30)) return json({ error: "Too many requests" }, 429);
  const alerts = await readActive();
  return json({ ok: true, alerts: alerts.map(({ id, marketId, market, direction, level, createdAt }) => ({ id, marketId, market, direction, level, createdAt })) });
}

export async function POST(req: Request) {
  if (rateLimited(clientIp(req), 10)) return json({ error: "Too many requests" }, 429);
  let body: { marketId?: string; direction?: string; level?: number };
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid json" }, 400);
  }
  const market = body.marketId ? findMarket(body.marketId) : null;
  if (!market) return json({ error: "unknown market" }, 400);
  const direction = body.direction === "below" ? "below" : body.direction === "above" ? "above" : "";
  const existing = await readActive();
  const result = addAlert(existing, {
    id: `${market.id}-${Date.now().toString(36)}`,
    marketId: market.id,
    market: market.name,
    direction: direction || "above",
    level: Number(body.level),
    createdAt: new Date().toISOString(),
  });
  if (result.error) return json({ error: result.error }, 400);
  await writeStoredJson(ACTIVE_KEY, result.alerts);
  return json({ ok: true, alerts: result.alerts });
}

export async function DELETE(req: Request) {
  if (rateLimited(clientIp(req), 10)) return json({ error: "Too many requests" }, 429);
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const alerts = (await readActive()).filter((alert) => alert.id !== id);
  await writeStoredJson(ACTIVE_KEY, alerts);
  return json({ ok: true, alerts });
}
