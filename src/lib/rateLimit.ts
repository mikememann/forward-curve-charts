/** A light in-isolate cap. It must stay in memory: a KV counter would burn the 1,000 writes/day cap. */
const buckets = new Map<string, { start: number; n: number }>();

export function rateLimited(ip: string, limit = 90, windowMs = 60_000, now = Date.now()): boolean {
  const row = buckets.get(ip);
  if (!row || now - row.start >= windowMs) {
    buckets.set(ip, { start: now, n: 1 });
    return false;
  }
  row.n += 1;
  return row.n > limit;
}

export function clientIp(request: Request): string {
  return request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}
