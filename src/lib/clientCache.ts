import { curveSpreads, trimCurve } from "@/lib/curveMath";
import { enrich } from "@/lib/indicators";
import type { CurveResponse, OhlcResponse } from "@/lib/types";

/** Cloudflare's 1102 page is HTML. Reading it with res.json() throws "Unexpected token '<'". */
export async function readApiJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  const start = text.trimStart();
  if (!start || start.startsWith("<")) {
    if (text.includes("1102") || text.includes("exceeded resource")) {
      throw new Error("Cloudflare stopped this request (error 1102, the worker ran out of CPU). Retry in a moment.");
    }
    throw new Error(`The server returned a page instead of data (HTTP ${res.status}).`);
  }
  let body: T & { error?: string };
  try {
    body = JSON.parse(text) as T & { error?: string };
  } catch {
    throw new Error(`The server returned data that is not JSON (HTTP ${res.status}).`);
  }
  if (!res.ok) throw new Error(body.error || `Request failed (HTTP ${res.status}).`);
  if (body.error && !("bars" in (body as object)) && !("points" in (body as object))) throw new Error(body.error);
  return body;
}

function ttlFor(url: string): number {
  if (/timeframe=1[dw]/.test(url) || url.includes("/api/curve")) return 10 * 60_000;
  return 2 * 60_000;
}

interface Entry<T> {
  exp: number;
  body: T;
}

const ohlcCache = new Map<string, Entry<OhlcResponse>>();
const ohlcInflight = new Map<string, Promise<OhlcResponse>>();
const curveCache = new Map<string, Entry<CurveResponse>>();
const curveInflight = new Map<string, Promise<CurveResponse>>();

/** Same symbol and timeframe share one response across panes. */
export function fetchOhlc(url: string): Promise<OhlcResponse> {
  const hit = ohlcCache.get(url);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.body);
  const pending = ohlcInflight.get(url);
  if (pending) return pending;
  const job = fetch(url)
    .then(async (res) => {
      const body = await readApiJson<OhlcResponse>(res);
      if (body.clientEnrich && body.bars?.length) {
        body.bars = enrich(body.bars);
        body.clientEnrich = false;
      }
      ohlcCache.set(url, { exp: Date.now() + ttlFor(url), body });
      return body;
    })
    .finally(() => ohlcInflight.delete(url));
  ohlcInflight.set(url, job);
  return job;
}

export function fetchCurve(marketId: string): Promise<CurveResponse> {
  const hit = curveCache.get(marketId);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.body);
  const pending = curveInflight.get(marketId);
  if (pending) return pending;
  const job = (async () => {
    let offset = 0;
    let acc: CurveResponse | null = null;
    for (let guard = 0; guard < 12; guard++) {
      const res = await fetch(`/api/curve?market=${encodeURIComponent(marketId)}&offset=${offset}&limit=4`);
      const body = await readApiJson<CurveResponse & { more?: boolean }>(res);
      if (!acc) acc = { ...body, points: [...body.points], gaps: [...(body.gaps ?? [])] };
      else {
        acc.points.push(...body.points);
        acc.gaps.push(...(body.gaps ?? []));
      }
      if (!body.more) break;
      offset += body.points.length || 4;
    }
    if (!acc) throw new Error("Couldn't load the curve");
    acc.points = trimCurve(acc.points);
    acc.spreads = curveSpreads(acc.points);
    curveCache.set(marketId, { exp: Date.now() + ttlFor("/api/curve"), body: acc });
    return acc;
  })()
    .finally(() => curveInflight.delete(marketId));
  curveInflight.set(marketId, job);
  return job;
}
