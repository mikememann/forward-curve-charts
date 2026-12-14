import { onCloudflare } from "@/lib/barStore";

const NAMES = [
  "IG_API_KEY",
  "IG_USERNAME",
  "IG_PASSWORD",
  "IG_ACC_TYPE",
  "AGSI_API_KEY",
  "CRON_SECRET",
  "X_INGEST_KEY",
  "PALM_IMPORT_KEY",
  "KV_REST_API_URL",
  "KV_REST_API_TOKEN",
  "KV_REST_API_READ_ONLY_TOKEN",
] as const;

/** Copy Worker secrets onto process.env. Next does not see binding values on its own. */
export async function hydrateCloudflareSecrets(): Promise<void> {
  if (!onCloudflare()) return;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const env = getCloudflareContext().env as Record<string, unknown>;
    for (const name of NAMES) {
      const value = env[name];
      if (typeof value === "string" && value.trim()) process.env[name] = value.trim();
    }
  } catch {
    /* Called outside a request. */
  }
}

export function secretPresent(name: string): boolean {
  return Boolean(process.env[name]);
}

export async function chartsKvBound(): Promise<boolean> {
  if (!onCloudflare()) return false;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    return Boolean((getCloudflareContext().env as { CHARTS_KV?: unknown }).CHARTS_KV);
  } catch {
    return false;
  }
}
