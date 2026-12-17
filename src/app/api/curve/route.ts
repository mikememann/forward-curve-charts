import { loadCurve } from "@/lib/curve";
import { loadEuronextCurve } from "@/lib/euronext";
import { loadIceBoard, loadIceCurve } from "@/lib/ice";
import { bad, json } from "@/lib/http";
import { onCloudflare, readStoredRaw, writeStoredRaw } from "@/lib/barStore";
import { hydrateCloudflareSecrets } from "@/lib/runtimeEnv";
import { findCurve, findMarket } from "@/lib/marketModel";
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  await hydrateCloudflareSecrets();
  const id = req.nextUrl.searchParams.get("market")?.trim() ?? "";
  if (!id) return bad("market is required (brent, wti, ttf, hh, gold, wheat, corn, cocoa, sugar)");
  const def = findCurve(id);
  if (!def) return bad(`No forward curve configured for "${id}"`, 404);
  try {
    if (def.euronext) {
      const curve = await loadEuronextCurve(def.euronext, def.name);
      curve.id = def.id;
      curve.note = def.note;
      return json(curve, 200, "curve");
    }
    if (def.id === "ttf") {
      try {
        const { loadTtfBoard } = await import("@/lib/ttfIg");
        const { ttfCurveFromBoard } = await import("@/lib/ttfBoard");
        const curve = ttfCurveFromBoard(await loadTtfBoard());
        if (curve) {
          curve.id = def.id;
          curve.name = def.name;
          curve.units = def.units;
          curve.decimals = def.decimals;
          return json(curve, 200, "curve");
        }
      } catch {
        /* The ICE month list is the fallback below. */
      }
    }
    if (def.ice) {
      const market = def.marketId ? findMarket(def.marketId) : null;
      if (!market?.ice) return bad(`No ICE product configured for "${id}"`, 404);
      const month = (strip: string) => /^[A-Za-z]{3}\d{2}$/.test(strip);
      if (def.id === "nbp" || def.id === "brent" || def.id === "ttf") {
        const curve = await loadIceBoard({
          id: def.id,
          name: def.name,
          units: def.units,
          decimals: def.decimals,
          note: def.note,
          product: market.ice,
          keep: (strip) => def.id === "nbp" ? month(strip) || /^Summer\d{2}$/.test(strip) || /^Winter\d{2}$/.test(strip) : month(strip),
        });
        return json(curve, 200, "curve");
      }
      const curve = await loadIceCurve({
        id: def.id,
        name: def.name,
        units: def.units,
        decimals: def.decimals,
        note: def.note,
        product: market.ice,
      });
      return json(curve, 200, "curve");
    }
    const offset = Math.max(0, Number(req.nextUrl.searchParams.get("offset") ?? "0") || 0);
    const limitRaw = req.nextUrl.searchParams.get("limit");
    const limit = limitRaw == null ? (onCloudflare() ? 4 : 40) : Math.min(8, Math.max(1, Number(limitRaw) || 4));
    const snap = `curve:v2:${def.id}:${offset}:${limit}`;
    if (onCloudflare()) {
      const stored = await readStoredRaw(snap);
      if (stored && stored.startsWith("{")) {
        return new Response(stored, {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=120, s-maxage=3600, stale-while-revalidate=21600",
            "Access-Control-Allow-Origin": "*",
          },
        });
      }
    }
    const curve = await loadCurve(def, new Date(), { offset, limit });
    const payload = JSON.stringify(curve);
    if (onCloudflare()) await writeStoredRaw(snap, payload);
    return new Response(payload, {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=120, s-maxage=3600, stale-while-revalidate=21600",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Couldn't load the curve";
    return json({ error: message, id }, 502);
  }
}
