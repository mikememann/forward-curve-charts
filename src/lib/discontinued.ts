/** Series that stopped publishing. They stay on the desk, marked with the last date. */
export const DISCONTINUED: Record<string, string> = {
  ism: "2024-10",
  "ez-pmi": "2024-01",
  "uk-pmi": "2024-01",
};

export function discontinuedOn(id: string): string | null {
  return DISCONTINUED[id] ?? null;
}
