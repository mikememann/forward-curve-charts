/** Series that stopped publishing. They stay on the desk, marked with the last date. */
export const DISCONTINUED: Record<string, string> = {
  ism: "2024-10",
  "ez-pmi": "2024-01",
  "uk-pmi": "2024-01",
};

export function discontinuedOn(id: string): string | null {
  return DISCONTINUED[id] ?? null;
}

/** True when the stored file already reaches the month the series stopped. */
export function historyCaughtUp(id: string, lastUnix: number): boolean {
  const ended = discontinuedOn(id);
  if (!ended || !lastUnix) return false;
  return new Date(lastUnix * 1000).toISOString().slice(0, 7) >= ended;
}
