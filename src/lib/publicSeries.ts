import type { Bar } from "@/lib/types";

function closeBar(time: number, close: number): Bar {
  return { time, open: close, high: close, low: close, close, volume: 0 };
}

/** EIA Europe Brent spreadsheet dates are Excel serials (1899-12-30 epoch). */
export function eiaSerialToUnix(serial: number): number {
  const ms = Date.UTC(1899, 11, 30) + Math.round(serial) * 86_400_000;
  return Math.floor(ms / 1000);
}

export function parseEiaBrentRows(rows: (string | number | null)[][]): Bar[] {
  const bars: Bar[] = [];
  for (const row of rows) {
    const date = row?.[0];
    const price = Number(String(row?.[1] ?? "").replace(/,/g, ""));
    let time: number | null = null;
    if (typeof date === "number" && date > 20_000 && date < 80_000) time = eiaSerialToUnix(date);
    else if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}/.test(date)) {
      const parsed = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
      time = Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
    }
    if (time == null || !Number.isFinite(price) || price <= 0) continue;
    bars.push(closeBar(time, price));
  }
  bars.sort((a, b) => a.time - b.time);
  return bars;
}

const TREASURY_COLUMN: Record<string, string> = { DGS1: "1 Yr", DGS5: "5 Yr", DGS10: "10 Yr" };

export function treasuryColumn(seriesId: string): string | null {
  return TREASURY_COLUMN[seriesId] ?? null;
}

/** US Treasury daily yield curve CSV. Dates are M/D/YYYY. */
export function parseTreasuryYields(csv: string, column: string): Bar[] {
  const lines = csv.split(/\r?\n/).filter((line) => line.trim());
  const header = splitCsv(lines[0] ?? "");
  const dateAt = header.findIndex((cell) => cell.trim().toLowerCase() === "date");
  const col = header.findIndex((cell) => cell.trim() === column);
  if (dateAt < 0 || col < 0) return [];
  const bars: Bar[] = [];
  for (const line of lines.slice(1)) {
    const cells = splitCsv(line);
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((cells[dateAt] ?? "").trim());
    const value = Number(cells[col]);
    if (!match || !Number.isFinite(value)) continue;
    const time = Date.parse(`${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}T00:00:00Z`);
    if (!Number.isFinite(time)) continue;
    bars.push(closeBar(Math.floor(time / 1000), value));
  }
  bars.sort((a, b) => a.time - b.time);
  return bars;
}

/** ECB SDMX csvdata. TIME_PERIOD is YYYY-MM-DD. */
export function parseEcbCsv(csv: string): Bar[] {
  const lines = csv.split(/\r?\n/).filter((line) => line.trim());
  const header = splitCsv(lines[0] ?? "");
  const timeAt = header.indexOf("TIME_PERIOD");
  const valueAt = header.indexOf("OBS_VALUE");
  if (timeAt < 0 || valueAt < 0) return [];
  const bars: Bar[] = [];
  for (const line of lines.slice(1)) {
    const cells = splitCsv(line);
    const day = (cells[timeAt] ?? "").slice(0, 10);
    const value = Number(cells[valueAt]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(value)) continue;
    const time = Date.parse(`${day}T00:00:00Z`);
    if (!Number.isFinite(time)) continue;
    bars.push(closeBar(Math.floor(time / 1000), value));
  }
  bars.sort((a, b) => a.time - b.time);
  return bars;
}

/** BLS public API v1. period M11 is November. */
export function parseBlsSeries(body: unknown): Bar[] {
  const series = (body as { Results?: { series?: { data?: { year?: string; period?: string; value?: string }[] }[] } })?.Results?.series?.[0]?.data ?? [];
  const bars: Bar[] = [];
  for (const row of series) {
    const month = /^M(\d{2})$/.exec(row.period ?? "");
    const year = Number(row.year);
    const value = Number(row.value);
    if (!month || !Number.isFinite(year) || !Number.isFinite(value)) continue;
    const time = Date.parse(`${year}-${month[1]}-01T00:00:00Z`);
    if (!Number.isFinite(time)) continue;
    bars.push(closeBar(Math.floor(time / 1000), value));
  }
  bars.sort((a, b) => a.time - b.time);
  return bars;
}

function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote = false;
  for (const ch of line) {
    if (ch === '"') quote = !quote;
    else if (ch === "," && !quote) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
