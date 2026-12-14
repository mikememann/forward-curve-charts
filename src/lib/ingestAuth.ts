import { timingSafeEqual } from "node:crypto";

/** Hash both sides, then compare, so a short header does not return early. */
export async function secretHeaderOk(header: string | null, expected: string): Promise<boolean> {
  const want = expected.trim();
  if (!want || !header) return false;
  const enc = new TextEncoder();
  const [got, need] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(header)),
    crypto.subtle.digest("SHA-256", enc.encode(want)),
  ]);
  return timingSafeEqual(Buffer.from(got), Buffer.from(need));
}

/** Compare the header with X_INGEST_KEY. */
export async function ingestKeyOk(header: string | null): Promise<boolean> {
  return secretHeaderOk(header, process.env.X_INGEST_KEY ?? "");
}

/** Compare the header with PALM_IMPORT_KEY. The cron header is not enough. */
export async function palmImportKeyOk(header: string | null): Promise<boolean> {
  return secretHeaderOk(header, process.env.PALM_IMPORT_KEY ?? "");
}
