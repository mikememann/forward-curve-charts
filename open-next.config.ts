import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// R2 is not enabled on this account. Incremental cache stays off;
// chart responses use the Cache API and CHARTS_KV instead.
export default defineCloudflareConfig({});
