import { igConfigured, loadMmWatchlist } from "@/lib/ig";
import { json } from "@/lib/http";
import { hydrateCloudflareSecrets } from "@/lib/runtimeEnv";

export const dynamic = "force-dynamic";

export async function GET() {
  await hydrateCloudflareSecrets();
  if (!igConfigured()) {
    return json({ available: false, reason: "IG credentials are not set on the server." });
  }
  try {
    const watchlist = await loadMmWatchlist();
    return json({ available: true, fetchedAt: new Date().toISOString(), ...watchlist }, 200, "watchlist");
  } catch (e) {
    const message = e instanceof Error ? e.message : "Couldn't load the IG watchlist";
    return json({ available: false, reason: message });
  }
}
