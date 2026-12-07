import { igArchiveStatus } from "@/lib/igArchiveRun";
import { igConfigured } from "@/lib/ig";
import { json } from "@/lib/http";
import { onCloudflare } from "@/lib/barStore";
import { chartsKvBound, hydrateCloudflareSecrets, secretPresent } from "@/lib/runtimeEnv";

export const dynamic = "force-dynamic";

/** Per-epic archive progress. No credentials. */
export async function GET() {
  await hydrateCloudflareSecrets();
  const status = await igArchiveStatus();
  return json({
    ...status,
    runtime: {
      cloudflare: onCloudflare(),
      ig: igConfigured(),
      agsi: secretPresent("AGSI_API_KEY"),
      chartsKv: await chartsKvBound(),
      sourceKv: onCloudflare()
        ? await chartsKvBound()
        : secretPresent("KV_REST_API_URL") && (secretPresent("KV_REST_API_TOKEN") || secretPresent("KV_REST_API_READ_ONLY_TOKEN")),
    },
  }, 200, "intraday");
}
