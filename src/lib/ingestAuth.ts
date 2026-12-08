import { timingSafeEqual } from "node:crypto";

/** Compare the header with X_INGEST_KEY. Both sides are hashed first so length does not decide early. */
export async function ingestKeyOk(header: string | null): Promise<boolean> {
  const expected = process.env.X_INGEST_KEY?.trim() ?? "";
  if (!expected || !header) return false;
  const enc = new TextEncoder();
  const [got, want] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(header)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
