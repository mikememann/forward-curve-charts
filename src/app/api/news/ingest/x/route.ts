import { allowKvWrites } from "@/lib/barStore";
import { ingestKeyOk } from "@/lib/ingestAuth";
import { json } from "@/lib/http";
import { readX, writeX } from "@/lib/newsRun";
import { acceptXItems, refileXPosts, statusId } from "@/lib/xIngest";
import { hydrateCloudflareSecrets } from "@/lib/runtimeEnv";

export const dynamic = "force-dynamic";

/** One batch of X posts from the scheduled search. The Worker does not call X. */
export async function POST(req: Request) {
  await hydrateCloudflareSecrets();
  if (!(await ingestKeyOk(req.headers.get("x-ingest-key")))) return json({ ok: false, error: "unauthorized" }, 401);
  allowKvWrites(true);
  let body: unknown;
  try {
    const text = await req.text();
    if (text.length > 500_000) return json({ ok: false, error: "body too large" }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ ok: false, error: "invalid json" }, 400);
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const previous = await readX();
  if (body && typeof body === "object" && !Array.isArray(body) && (body as { refile?: unknown }).refile === true) {
    const items = refileXPosts(previous.items, nowSec);
    const wrote = await writeX(items, nowSec);
    const posts = new Set(items.map((item) => statusId(item.url) ?? item.url)).size;
    return json({ ok: true, refile: true, wrote, rows: items.length, posts });
  }
  const result = acceptXItems(body, previous.items, nowSec);
  const wrote = await writeX(result.items, nowSec);
  return json({ ok: true, ...result.counts, wrote });
}
