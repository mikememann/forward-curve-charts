import nextWorker from "../.open-next/worker.js";

const next = nextWorker.default ?? nextWorker;
/** Bump when the shell HTML changes so a deploy does not keep serving the previous page. */
const SHELL_VERSION = "2026-12-09-spreads";
const hits = new Map();

function tooFast(request) {
  if (request.headers.get("x-cf-cron") === "1" || request.headers.get("x-ingest-key") || request.headers.get("x-palm-import-key")) return false;
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return false;
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const now = Date.now();
  const row = hits.get(ip);
  if (!row || now - row.start > 60_000) {
    hits.set(ip, { start: now, n: 1 });
    return false;
  }
  row.n += 1;
  return row.n > 90;
}

function isDocument(request, url) {
  if (request.method !== "GET") return false;
  if (url.pathname.startsWith("/api") || url.pathname.startsWith("/_next") || url.pathname.startsWith("/cdn-cgi")) return false;
  if (request.headers.get("rsc") === "1" || url.searchParams.has("_rsc")) return false;
  const dest = request.headers.get("sec-fetch-dest");
  return !dest || dest === "document";
}

function shellRequest(url) {
  const key = new URL(`${url.origin}${url.pathname || "/"}`);
  key.searchParams.set("__shell", SHELL_VERSION);
  return new Request(key.toString(), { method: "GET" });
}

export default {
  async fetch(request, env, ctx) {
    if (tooFast(request)) {
      return new Response(JSON.stringify({ error: "Too many requests" }), {
        status: 429,
        headers: { "content-type": "application/json", "cache-control": "private, no-store" },
      });
    }
    const url = new URL(request.url);
    const cacheable = request.method === "GET" && url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/cron") && !url.pathname.startsWith("/api/alerts");
    const shell = isDocument(request, url);
    const cacheKey = shell ? shellRequest(url) : request;
    if (cacheable || shell) {
      const hit = await caches.default.match(cacheKey);
      if (hit) return hit;
    }
    const response = await next.fetch(request, env, ctx);
    if (cacheable && response.ok && (response.headers.get("cache-control") || "").includes("s-maxage")) {
      ctx.waitUntil(caches.default.put(request, response.clone()));
    }
    if (shell && response.ok && (response.headers.get("content-type") || "").includes("text/html")) {
      const cached = new Response(response.clone().body, response);
      cached.headers.set("cache-control", "public, max-age=60, s-maxage=86400");
      ctx.waitUntil(caches.default.put(cacheKey, cached));
    }
    return response;
  },
  async scheduled(event, env, ctx) {
    const cron = typeof event?.cron === "string" ? event.cron : "";
    const path = cron.startsWith("15 ") ? "/api/cron/history" : cron.startsWith("20,25,30,35,40,45,50 ") ? "/api/cron/news" : "/api/cron/daily";
    const request = new Request(`https://forward-curve-charts.forward-curve.workers.dev${path}`, {
      headers: { "x-cf-cron": "1" },
    });
    const step = Math.floor(Date.now() / 60_000);
    const quotes = new Request(`https://forward-curve-charts.forward-curve.workers.dev/api/quotes?fill=1&step=${step}`, {
      headers: { "x-cf-cron": "1" },
    });
    const jobs = [next.fetch(request, env, ctx), next.fetch(quotes, env, ctx)];
    if (cron.startsWith("15 ")) {
      jobs.push(next.fetch(new Request("https://forward-curve-charts.forward-curve.workers.dev/api/alerts/check", {
        headers: { "x-cf-cron": "1" },
      }), env, ctx));
    }
    ctx.waitUntil(Promise.all(jobs));
  },
};
