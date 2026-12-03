import { NextResponse } from "next/server";
import { cacheControl, type CacheKind } from "@/lib/cachePolicy";

export const TICKER_RE = /^[A-Za-z0-9.^=\-]{1,32}$/;

export function json(body: unknown, status = 200, cache: CacheKind = "none"): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": status === 200 ? cacheControl(cache) : "private, no-store",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export function bad(message: string, status = 400): NextResponse {
  return json({ error: message }, status);
}
