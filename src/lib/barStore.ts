import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { barsFromCache, decodeKv } from "@/lib/igParse";
import { KV_WRITE_CAP, kvWriteAllowed } from "@/lib/kvBudget";
import type { Bar } from "@/lib/types";
async function cocoaSeedText(): Promise<{ text: string; value: unknown }> {
  const mod = await import("../../data/ig-archive/CC.D.LCC.USS.IP.json");
  const value = (mod as { default?: unknown }).default ?? mod;
  return { text: JSON.stringify(value), value };
}

/**
 * Upstash / Vercel KV, or a file when those env vars are absent.
 * Values are stored with the Redis SET command so a JSON array body is not
 * treated as a pipeline and is not quoted twice.
 */

function kv(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return { url, token };
}

/** Null means "writes allowed except on Cloudflare". The cron opts in. */
let writes: boolean | null = null;
export function allowKvWrites(on: boolean): void {
  writes = on;
}

function canWrite(key: string): boolean {
  if (key === COCOA_SEED_KEY || key === "ig:allowance:v1" || key.startsWith("ig:live-epic:")) return true;
  // The archive backfill is cron-only. Chart caches are small enough to store on a request.
  if (onCloudflare() && (key.startsWith("ig:archive:") || key.startsWith("ohlc:v1:"))) return writes === true;
  if (writes !== null) return writes;
  return true;
}

/**
 * Writes already on the account before this guard shipped.
 * 8 Dec 2026 was at 614 puts (61% of 1,000) by 14:45 UTC and still climbing
 * on the backfill, so the rest of that day starts at the cap.
 */
const OBSERVED_WRITES: Record<string, number> = { "2026-12-08": KV_WRITE_CAP };

let budgetDay = "";
let budgetUsed = 0;
let budgetLoaded = false;

function budgetRequest(day: string): Request {
  return new Request(`https://kv-budget.internal/${day}`);
}

function budgetCache(): Cache | null {
  if (typeof caches === "undefined") return null;
  const storage = caches as CacheStorage & { default?: Cache };
  return storage.default ?? null;
}

async function readBudget(day: string): Promise<number | null> {
  try {
    const cache = budgetCache();
    if (!cache) return null;
    const hit = await cache.match(budgetRequest(day));
    if (!hit) return null;
    const n = Number(await hit.text());
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

async function saveBudget(day: string, used: number): Promise<void> {
  try {
    const cache = budgetCache();
    if (!cache) return;
    await cache.put(
      budgetRequest(day),
      new Response(String(used), { headers: { "cache-control": "public, max-age=86400" } }),
    );
  } catch {
    /* The isolate counter still applies. */
  }
}

async function loadBudget(now = new Date()): Promise<number> {
  const day = now.toISOString().slice(0, 10);
  if (budgetDay !== day) {
    budgetDay = day;
    budgetUsed = OBSERVED_WRITES[day] ?? 0;
    budgetLoaded = false;
  }
  if (!budgetLoaded) {
    budgetLoaded = true;
    const cached = await readBudget(day);
    if (cached != null) budgetUsed = Math.max(budgetUsed, cached);
  }
  return budgetUsed;
}

/** True when a backfill or other cache put should be skipped for the rest of the UTC day. */
export async function kvBudgetBlocks(now = new Date()): Promise<boolean> {
  return (await loadBudget(now)) >= KV_WRITE_CAP;
}

/** Count one put. Returns false when a non-essential key is past the daily cap. */
async function takeWrite(key: string): Promise<boolean> {
  const used = await loadBudget();
  if (!kvWriteAllowed(key, used)) return false;
  budgetUsed = used + 1;
  await saveBudget(budgetDay, budgetUsed);
  return true;
}

export function onCloudflare(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
}

type CfKv = {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  list?(opts: { prefix?: string; cursor?: string; limit?: number }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
};

async function cloudflareKv(): Promise<CfKv | null> {
  if (!onCloudflare()) return null;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const env = getCloudflareContext().env as { CHARTS_KV?: CfKv };
    return env.CHARTS_KV ?? null;
  } catch {
    return null;
  }
}

const PART = 800_000;
const COCOA_SEED_KEY = "ig:archive:v1:CC.D.LCC.USS.IP";

async function readCf(store: CfKv, key: string): Promise<unknown | null> {
  const text = await store.get(key);
  if (text == null) {
    if (key !== COCOA_SEED_KEY) return null;
    const seed = await cocoaSeedText();
    try {
      await writeCf(store, key, seed.text);
    } catch {
      /* The bundled archive still answers this request. */
    }
    return seed.value;
  }
  const parsed = decodeKv(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !("__parts" in parsed)) return parsed;
  const parts = Number((parsed as { __parts?: unknown }).__parts);
  if (!Number.isFinite(parts) || parts < 1) return parsed;
  let all = "";
  for (let i = 0; i < parts; i++) all += (await store.get(`${key}#${i}`)) ?? "";
  return decodeKv(all);
}

async function writeCf(store: CfKv, key: string, payload: string): Promise<void> {
  if (payload.length <= 900_000) {
    await store.put(key, payload);
    return;
  }
  const parts = Math.ceil(payload.length / PART);
  await store.put(key, JSON.stringify({ __parts: parts }));
  for (let i = 0; i < parts; i++) await store.put(`${key}#${i}`, payload.slice(i * PART, (i + 1) * PART));
}

export async function listStoredKeys(prefix: string): Promise<string[]> {
  const cf = await cloudflareKv();
  if (cf?.list) {
    const names: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await cf.list({ prefix, cursor, limit: 100 });
      for (const key of page.keys) names.push(key.name);
      if (page.list_complete || !page.cursor) break;
      cursor = page.cursor;
    }
    return names;
  }
  return [];
}

/** The stored text, with no JSON.parse. Chart responses are returned as this string. */
export async function readStoredRaw(key: string): Promise<string | null> {
  const cf = await cloudflareKv();
  if (cf) return cf.get(key);
  const store = kv();
  if (store) {
    const res = await fetch(`${store.url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${store.token}` },
    });
    if (!res.ok) return null;
    const body = await res.text();
    return body || null;
  }
  try {
    return await readFile(fileFor(key), "utf8");
  } catch {
    return null;
  }
}

export async function writeStoredRaw(key: string, payload: string): Promise<void> {
  const cf = await cloudflareKv();
  if (cf) {
    if (!canWrite(key)) return;
    if (!(await takeWrite(key))) return;
    await cf.put(key, payload);
    return;
  }
  const store = kv();
  if (store) {
    await fetch(store.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${store.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(["SET", key, payload]),
    });
    return;
  }
  const file = fileFor(key);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, payload);
}

export async function readStoredJson(key: string): Promise<unknown | null> {
  const cf = await cloudflareKv();
  if (cf) return readCf(cf, key);
  const store = kv();
  if (store) {
    const res = await fetch(`${store.url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${store.token}` },
    });
    if (!res.ok) return null;
    return decodeKv(await res.json());
  }
  try {
    return decodeKv(await readFile(fileFor(key), "utf8"));
  } catch {
    return null;
  }
}

export async function writeStoredJson(key: string, value: unknown): Promise<void> {
  const payload = JSON.stringify(value);
  const cf = await cloudflareKv();
  if (cf) {
    if (!canWrite(key)) return;
    if (!(await takeWrite(key))) return;
    await writeCf(cf, key, payload);
    return;
  }
  const store = kv();
  if (store) {
    await fetch(store.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${store.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(["SET", key, payload]),
    });
    return;
  }
  const file = fileFor(key);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, payload);
}

export async function readStoredBars(key: string): Promise<Bar[]> {
  return barsFromCache(await readStoredJson(key)) ?? [];
}

export async function writeStoredBars(key: string, bars: Bar[]): Promise<void> {
  await writeStoredJson(key, bars);
}

export async function readStoredText(key: string): Promise<string | null> {
  const value = await readStoredJson(key);
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

export async function writeStoredText(key: string, value: string): Promise<void> {
  await writeStoredJson(key, value);
}

function fileFor(key: string): string {
  const dir = process.env.IG_CACHE_DIR || path.join(os.tmpdir(), "mm-charts-ig");
  return path.join(dir, `${key.replace(/[^a-zA-Z0-9._-]+/g, "_")}.json`);
}
