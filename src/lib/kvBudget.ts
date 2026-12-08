/** 70% of the Workers KV free-tier write cap (1,000 puts per UTC day). */
export const KV_WRITE_CAP = 700;

/**
 * Keys the desk still stores after the cap: the quote snapshot, the news
 * files, and a fired alert. Everything else is a cache or a backfill.
 */
const ESSENTIAL = ["quotes:v1", "news:v1", "alerts:v1", "ig:allowance:v1", "ig:live-epic:"];

export function essentialKvKey(key: string): boolean {
  return ESSENTIAL.some((prefix) => key === prefix || key.startsWith(prefix));
}

/** Non-essential puts stop once `used` reaches the cap. Essential puts still go through. */
export function kvWriteAllowed(key: string, used: number, cap = KV_WRITE_CAP): boolean {
  if (essentialKvKey(key)) return true;
  return used < cap;
}
