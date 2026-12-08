import { ingestKeyOk } from "@/lib/ingestAuth";
import { json } from "@/lib/http";
import { X_QUERY_GROUPS } from "@/lib/xQueries";
import { hydrateCloudflareSecrets } from "@/lib/runtimeEnv";

export const dynamic = "force-dynamic";

/** The searches the scheduled job should run. Same key as the ingest. */
export async function GET(req: Request) {
  await hydrateCloudflareSecrets();
  if (!(await ingestKeyOk(req.headers.get("x-ingest-key")))) return json({ ok: false, error: "unauthorized" }, 401);
  return json({ ok: true, groups: X_QUERY_GROUPS });
}
