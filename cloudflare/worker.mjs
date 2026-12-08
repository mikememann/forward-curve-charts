import nextWorker from "../.open-next/worker.js";

const next = nextWorker.default ?? nextWorker;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cacheable = request.method === "GET" && url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/cron");
    if (cacheable) {
      const hit = await caches.default.match(request);
      if (hit) return hit;
    }
    const response = await next.fetch(request, env, ctx);
    if (cacheable && response.ok && (response.headers.get("cache-control") || "").includes("s-maxage")) {
      ctx.waitUntil(caches.default.put(request, response.clone()));
    }
    return response;
  },
  async scheduled(event, env, ctx) {
    const cron = typeof event?.cron === "string" ? event.cron : "";
    const path = cron.startsWith("15 ") ? "/api/cron/history" : cron.startsWith("20,25,30,35,40,45,50 ") ? "/api/cron/news" : "/api/cron/daily";
    const request = new Request(`https://forward-curve-charts.forward-curve.workers.dev${path}`, {
      headers: { "x-cf-cron": "1" },
    });
    ctx.waitUntil(next.fetch(request, env, ctx));
  },
};
