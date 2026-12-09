"use client";

import { useEffect, useState } from "react";

export interface ContractMonth {
  marketId: string;
  month: string;
  label: string;
  bars: number;
  first: number | null;
  last: number | null;
  expired: boolean;
}

interface Book {
  tracked?: number;
  remaining?: number;
  finish?: string | null;
  writesToday?: number;
  writeBudget?: number;
  contracts?: ContractMonth[];
}

export function useContractMonths(): { rows: ContractMonth[]; note: string } {
  const [rows, setRows] = useState<ContractMonth[]>([]);
  const [note, setNote] = useState("Loading contract history…");
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/contracts/backfill-status", { signal: ctrl.signal })
      .then(async (res) => (res.ok ? res.json() as Promise<Book> : null))
      .then((body) => {
        if (!body) return;
        setRows(body.contracts ?? []);
        const when = body.finish ? ` Aiming to finish the first pass on ${body.finish}.` : " The first pass has finished.";
        setNote(`${body.tracked ?? 0} contracts stored, ${body.remaining ?? 0} still to fetch.${when} Backfill writes today ${body.writesToday ?? 0} of ${body.writeBudget ?? 36}.`);
      })
      .catch(() => setNote("Contract history has not loaded."));
    return () => ctrl.abort();
  }, []);
  return { rows, note };
}

export function monthHistory(row: ContractMonth | undefined): string {
  if (!row || row.bars <= 0) return "not stored yet";
  const first = row.first ? new Date(row.first * 1000).toISOString().slice(0, 10) : "";
  const last = row.last ? new Date(row.last * 1000).toISOString().slice(0, 10) : "";
  return `${row.bars} days${first ? `, ${first} to ${last}` : ""}${row.expired ? ", expired" : ""}`;
}

export function MonthLegs(props: { onSpread: (spread: { name: string; formula: string }) => void }) {
  const { rows, note } = useContractMonths();
  const markets = [...new Set(rows.map((row) => row.marketId))];
  const [leftMarket, setLeftMarket] = useState("brent");
  const [rightMarket, setRightMarket] = useState("wti");
  const [leftMonth, setLeftMonth] = useState("");
  const [rightMonth, setRightMonth] = useState("");
  const [op, setOp] = useState("-");
  const leftRows = rows.filter((row) => row.marketId === leftMarket);
  const rightRows = rows.filter((row) => row.marketId === rightMarket);
  const left = leftRows.find((row) => row.month === leftMonth) ?? leftRows[0];
  const right = rightRows.find((row) => row.month === rightMonth) ?? rightRows[0];
  return (
    <form
      className="month-legs"
      onSubmit={(event) => {
        event.preventDefault();
        if (!left || !right) return;
        const formula = `${left.marketId}@${left.month} ${op} ${right.marketId}@${right.month}`;
        const name = `${left.label} ${left.marketId} ${op} ${right.label} ${right.marketId}`;
        props.onSpread({ name, formula });
      }}
    >
      <p className="spread-help">{note}</p>
      <Leg market={leftMarket} month={left?.month ?? ""} rows={leftRows} markets={markets} onMarket={setLeftMarket} onMonth={setLeftMonth} />
      <p className="wl-sub">{monthHistory(left)}</p>
      <select aria-label="Spread operator" value={op} onChange={(event) => setOp(event.target.value)}>
        <option value="-">minus</option>
        <option value="+">plus</option>
        <option value="/">divided by</option>
        <option value="*">times</option>
      </select>
      <Leg market={rightMarket} month={right?.month ?? ""} rows={rightRows} markets={markets} onMarket={setRightMarket} onMonth={setRightMonth} />
      <p className="wl-sub">{monthHistory(right)}</p>
      <button type="submit">Add month spread</button>
    </form>
  );
}

function Leg(props: {
  market: string;
  month: string;
  rows: ContractMonth[];
  markets: string[];
  onMarket: (id: string) => void;
  onMonth: (month: string) => void;
}) {
  return (
    <span className="month-leg">
      <select aria-label="Spread market" value={props.market} onChange={(event) => props.onMarket(event.target.value)}>
        {props.markets.map((id) => <option key={id} value={id}>{id}</option>)}
      </select>
      <select aria-label="Contract month" value={props.month} onChange={(event) => props.onMonth(event.target.value)}>
        {props.rows.map((row) => (
          <option key={row.month} value={row.month}>{row.label}{row.bars ? "" : " · waiting"}</option>
        ))}
      </select>
    </span>
  );
}
