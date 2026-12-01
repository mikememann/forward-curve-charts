export const WATCH_ORDER_KEY = "mm-charts:watch-order:v1";
export const IG_GROUP = "IG · MM";

export interface WatchOrder {
  groups: string[];
  items: Record<string, string[]>;
}

export function readWatchOrder(raw: string | null): WatchOrder | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<WatchOrder>;
    if (!parsed || !Array.isArray(parsed.groups)) return null;
    const items: Record<string, string[]> = {};
    if (parsed.items && typeof parsed.items === "object") {
      for (const [group, ids] of Object.entries(parsed.items)) {
        if (Array.isArray(ids)) items[group] = ids.filter((id) => typeof id === "string");
      }
    }
    return { groups: parsed.groups.filter((group) => typeof group === "string"), items };
  } catch {
    return null;
  }
}

/** Saved ids stay in that order. Ids that were not saved are appended, so new markets land at the end. Removed ids drop out. */
export function orderedIds(current: string[], saved: string[] | undefined): string[] {
  if (!saved?.length) return current;
  const known = new Set(current);
  const kept = saved.filter((id) => known.has(id));
  const keptSet = new Set(kept);
  return [...kept, ...current.filter((id) => !keptSet.has(id))];
}

export function reorderList(list: string[], fromId: string, toId: string): string[] {
  const from = list.indexOf(fromId);
  const to = list.indexOf(toId);
  if (from < 0 || to < 0 || from === to) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** Apply a saved id order to rows. The key is the IG epic for the IG block. New keys append, and keys no longer present are left out. */
export function orderByKey<T>(rows: T[], key: (row: T) => string, saved: string[] | undefined): T[] {
  const ids = orderedIds(rows.map(key), saved);
  const pool = rows.map((row, index) => ({ row, index, id: key(row) }));
  const used = new Set<number>();
  const picked: T[] = [];
  for (const id of ids) {
    const found = pool.find((item) => item.id === id && !used.has(item.index));
    if (!found) continue;
    used.add(found.index);
    picked.push(found.row);
  }
  for (const item of pool) {
    if (!used.has(item.index)) picked.push(item.row);
  }
  return picked;
}

export function moveBy(list: string[], id: string, delta: -1 | 1): string[] {
  const index = list.indexOf(id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= list.length) return list;
  return reorderList(list, id, list[target]);
}
