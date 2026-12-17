"use client";

import { GROUPS, type UnavailableSeries } from "@/config/markets";
import { formatChange, formatPct, formatPrice } from "@/lib/format";
import { formatAge, formatLondon } from "@/lib/time";
import type { Quote } from "@/lib/types";
import type { MarketView } from "@/lib/marketModel";
import { WATCHLIST_POLL_MS } from "@/lib/cachePolicy";
import { marketIdForEpic } from "@/lib/igEpic";
import { MonthLegs } from "@/components/MonthLegs";
import { watchlistMatches } from "@/lib/watchlistFilter";
import { IG_GROUP, WATCH_ORDER_KEY, moveBy, orderByKey, orderedIds, readWatchOrder, reorderList, type WatchOrder } from "@/lib/watchOrder";
import { useEffect, useRef, useState } from "react";

function deskHits(query: string, markets: MarketView[]): { symbol: string; name: string; type: string; exchange: string; marketId: string }[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return markets.filter((market) => {
    const hay = `${market.name} ${market.id} ${market.ticker} ${market.ric ?? ""}`.toLowerCase();
    return tokens.every((token) => hay.includes(token));
  }).slice(0, 6).map((market) => ({
    symbol: market.ticker,
    name: market.name,
    type: "desk",
    exchange: "Chart Desk",
    marketId: market.id,
  }));
}

export interface CustomSymbol {
  ticker: string;
  name: string;
}

interface Props {
  markets: MarketView[];
  quotes: Record<string, Quote>;
  selectedId: string;
  now: number;
  custom: CustomSymbol[];
  onSelect: (id: string) => void;
  onAdd: (symbol: CustomSymbol) => void;
  onRemove: (ticker: string) => void;
  unavailable: UnavailableSeries[];
  spreads: { id: string; name: string; formula: string }[];
  onAddSpread: (spread: { name: string; formula: string }) => void;
  onRemoveSpread: (id: string) => void;
  hidden: string[];
  onHide: (id: string) => void;
  onShow: (id: string) => void;
  onShowAll: () => void;
}

export function Watchlist(props: Props) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("");
  const [hits, setHits] = useState<{ symbol: string; name: string; type: string; exchange: string; marketId?: string }[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [igNote, setIgNote] = useState<string | null>(null);
  const [igAsOf, setIgAsOf] = useState<string | null>(null);
  const [igRows, setIgRows] = useState<{ epic: string; id: string; name: string; sub: string; bid: number | null; offer: number | null }[]>([]);

  useEffect(() => {
    let stop = false;
    async function load() {
      try {
        const res = await fetch("/api/ig/watchlist");
        const body = (await res.json()) as {
          available?: boolean;
          reason?: string;
          fetchedAt?: string;
          markets?: { epic: string; name: string; expiry: string | null; bid: number | null; offer: number | null }[];
        };
        if (stop) return;
        if (!body.available) {
          setIgNote(body.reason ?? "IG is not configured.");
          setIgAsOf(null);
          setIgRows([]);
          return;
        }
        setIgNote(null);
        setIgAsOf(body.fetchedAt ?? null);
        setIgRows((body.markets ?? []).map((row) => {
          const knownId = marketIdForEpic(row.epic, props.markets);
          const known = knownId ? props.markets.find((m) => m.id === knownId) : undefined;
          return {
            epic: row.epic,
            id: known?.id ?? row.epic,
            name: known?.name ?? row.name,
            sub: row.expiry ? `${row.epic} · ${row.expiry}` : row.epic,
            bid: row.bid,
            offer: row.offer,
          };
        }));
      } catch {
        if (!stop) setIgNote("IG watchlist could not be loaded.");
      }
    }
    let timer = 0;
    let last = 0;
    const run = () => {
      last = Date.now();
      void load();
    };
    const arm = () => {
      window.clearInterval(timer);
      if (document.hidden) return;
      if (Date.now() - last >= WATCHLIST_POLL_MS) run();
      timer = window.setInterval(() => {
        if (!document.hidden) run();
      }, WATCHLIST_POLL_MS);
    };
    run();
    document.addEventListener("visibilitychange", arm);
    arm();
    return () => {
      stop = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", arm);
    };
  }, [props.markets]);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) {
      setHits([]);
      setSearchError(null);
      return;
    }
    const local = deskHits(query, props.markets);
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: ctrl.signal });
        const body = (await res.json()) as { results?: typeof hits; error?: string };
        if (!res.ok) {
          setHits(local);
          setSearchError(local.length ? null : body.error || "Search failed");
          return;
        }
        const remote = (body.results ?? []).filter((row) => !local.some((item) => item.symbol === row.symbol));
        setSearchError(null);
        setHits([...local, ...remote]);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setHits(local);
        setSearchError(local.length ? null : "Search failed");
      } finally {
        if (!ctrl.signal.aborted) setSearching(false);
      }
    }, 250);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, props.markets]);

  const [spreadName, setSpreadName] = useState("");
  const [spreadFormula, setSpreadFormula] = useState("");
  const [order, setOrder] = useState<WatchOrder | null>(null);
  const [orderReady, setOrderReady] = useState(false);
  const [editing, setEditing] = useState(false);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [spreadOpen, setSpreadOpen] = useState(false);
  useEffect(() => {
    setSpreadOpen(localStorage.getItem("mm-charts:spreads-open") === "1");
  }, []);
  function toggleSpreads() {
    setSpreadOpen((open) => {
      const next = !open;
      localStorage.setItem("mm-charts:spreads-open", next ? "1" : "0");
      return next;
    });
  }
  const dragRef = useRef<{ kind: "group" | "item"; group: string; id: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  function clearDrag() {
    dragRef.current = null;
    setOver(null);
  }
  const baseGroups = [IG_GROUP, ...GROUPS, "Custom"];
  const filtering = filter.trim().length > 0;
  const sorting = !filtering;
  const hidden = new Set(props.hidden);

  useEffect(() => {
    setOrder(readWatchOrder(localStorage.getItem(WATCH_ORDER_KEY)));
    setOrderReady(true);
  }, []);

  useEffect(() => {
    if (!orderReady) return;
    if (!order) localStorage.removeItem(WATCH_ORDER_KEY);
    else localStorage.setItem(WATCH_ORDER_KEY, JSON.stringify(order));
  }, [order, orderReady]);

  useEffect(() => {
    if (filtering) setEditing(false);
  }, [filtering]);

  function commit(next: WatchOrder) {
    setOrder(next);
  }

  function groupIds() {
    return orderedIds(baseGroups, order?.groups);
  }

  function itemIds(group: string, ids: string[]) {
    return orderedIds(ids, order?.items[group]);
  }

  function saveItems(group: string, ids: string[]) {
    commit({ groups: groupIds(), items: { ...(order?.items ?? {}), [group]: ids } });
  }

  function saveGroups(ids: string[]) {
    commit({ groups: ids, items: order?.items ?? {} });
  }
  const igOrdered = orderByKey(igRows, (row) => row.epic, order?.items[IG_GROUP]);
  const igIds = igOrdered.map((row) => row.epic);
  const igShown = igOrdered.filter((row) => watchlistMatches(filter, [row.name, row.sub, row.epic, row.id, "IG"]));

  type ListRow = {
    id: string;
    name: string;
    sub: string;
    removable: string | null;
    exactness: string | null;
    unavailable: boolean;
    reason: string;
    ric: string | null;
  };

  function rowsFor(group: string): ListRow[] {
    if (group === "Custom") {
      return props.custom.map((c) => ({
        id: `custom:${c.ticker}`,
        name: c.name,
        sub: c.ticker,
        removable: c.ticker,
        exactness: null,
        unavailable: false,
        reason: "",
        ric: null,
      }));
    }
    const markets = props.markets.filter((m) => m.group === group).map((m) => {
      const quote = props.quotes[m.id];
      const sub = quote?.contractLabel || (m.preferContinuous ? m.ticker : m.contractLabel ?? m.ticker);
      return { id: m.id, name: m.name, sub, removable: null as string | null, exactness: m.exactness, unavailable: false, reason: "", ric: m.ric };
    });
    const missing = props.unavailable.filter((u) => u.group === group).map((u) => ({
      id: u.id,
      name: u.name,
      sub: u.ric ?? "no free feed",
      removable: null,
      exactness: null,
      unavailable: true,
      reason: u.reason,
      ric: u.ric ?? null,
    }));
    return [...markets, ...missing];
  }

  function groupLabel(group: string) {
    return group.replace(/^LSEG · /, "");
  }

  function toggleGroup(group: string) {
    setClosed((prev) => ({ ...prev, [group]: !prev[group] }));
  }

  function rowVisible(group: string, row: ListRow) {
    if (!filtering) return true;
    if (row.unavailable) return watchlistMatches(filter, [row.name, row.ric, group]);
    const market = props.markets.find((m) => m.id === row.id);
    if (market) return watchlistMatches(filter, [market.name, market.ticker, market.continuous, market.contractTicker, market.contractLabel, market.ric, group]);
    return watchlistMatches(filter, [row.name, row.sub, group]);
  }

  const groupBlocks = groupIds().map((group) => {
    if (group === IG_GROUP) return { group, ig: true as const, rows: [] as ListRow[], ids: [] as string[] };
    const all = rowsFor(group);
    const byId = new Map(all.map((row) => [row.id, row]));
    const ordered = itemIds(group, all.map((row) => row.id)).flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    const rows = ordered.filter((row) => !hidden.has(row.id) && rowVisible(group, row));
    if (!rows.length) return null;
    return { group, ig: false as const, rows, ids: ordered.map((row) => row.id) };
  }).filter((block) => block != null);

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark">MM</span>
        <div>
          <strong>Chart Desk</strong>
          <em>Mendelsohn</em>
        </div>
      </div>
      <div className="wl-filter">
        <input
          value={filter}
          placeholder="Filter markets"
          aria-label="Filter markets"
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setFilter("");
              e.currentTarget.blur();
            }
          }}
          autoComplete="off"
        />
        {filter && (
          <button type="button" className="wl-filter-x" aria-label="Clear filter" onClick={() => setFilter("")}>×</button>
        )}
      </div>
      <div className={`wl-order-bar ${editing ? "on" : ""}`}>
        <button type="button" className="wl-edit-only" disabled={filtering} onClick={() => setEditing((value) => !value)}>{editing ? "Done" : "Edit order"}</button>
        <button type="button" onClick={() => setOrder(null)}>Reset order</button>
        {filtering && <span className="wl-sub">Clear the filter to reorder.</span>}
      </div>
      {props.hidden.length > 0 && (
        <details className="wl-hidden">
          <summary>Show hidden ({props.hidden.length})</summary>
          <ul>
            {props.hidden.map((id) => {
              const market = props.markets.find((row) => row.id === id);
              const custom = props.custom.find((row) => `custom:${row.ticker}` === id);
              const missing = props.unavailable.find((row) => row.id === id);
              const name = market?.name ?? custom?.name ?? missing?.name ?? id;
              return (
                <li key={id}>
                  <span>{name}</span>
                  <button type="button" onClick={() => props.onShow(id)}>Restore</button>
                </li>
              );
            })}
          </ul>
          <button type="button" onClick={props.onShowAll}>Restore all</button>
        </details>
      )}
      <div className={`wl-scroll ${editing ? "wl-editing" : ""}`}>
        {groupBlocks.map((block) => {
          if (block.ig) {
            if (filtering && !igShown.length) return null;
            return (
              <section
                key={block.group}
                className={over === block.group ? "drop" : ""}
                onDragOver={(e) => { if (sorting && dragRef.current?.kind === "group") { e.preventDefault(); setOver(block.group); } }}
                onDrop={(e) => {
                  e.preventDefault();
                  const current = dragRef.current;
                  if (sorting && current?.kind === "group") saveGroups(reorderList(groupIds(), current.id, block.group));
                  clearDrag();
                }}
              >
                <div className="wl-head">
                  {sorting && <span className="wl-handle" draggable aria-label="Drag group" onDragStart={(e) => { e.dataTransfer.setData("text/plain", block.group); dragRef.current = { kind: "group", group: block.group, id: block.group }; }} onDragEnd={clearDrag}>⋮⋮</span>}
                  <button type="button" className="wl-fold" onClick={() => toggleGroup(block.group)}>{closed[block.group] ? "▸" : "▾"} {groupLabel(block.group)}</button>
                  {editing && sorting && (
                    <span className="wl-nudges">
                      <button type="button" aria-label="Move group up" onClick={() => saveGroups(moveBy(groupIds(), block.group, -1))}>↑</button>
                      <button type="button" aria-label="Move group down" onClick={() => saveGroups(moveBy(groupIds(), block.group, 1))}>↓</button>
                    </span>
                  )}
                </div>
                {!filtering && !closed[block.group] && igNote && <p className="wl-sub" style={{ padding: "6px 12px" }}>{igNote}</p>}
                {!filtering && !closed[block.group] && igAsOf && <p className="wl-sub" style={{ padding: "0 12px 6px" }}>IG quotes as of {formatLondon(Math.floor(Date.parse(igAsOf) / 1000))} UK</p>}
                {(!closed[block.group] || filtering) && igShown.map((row) => (
                  <div
                    key={row.epic}
                    role="button"
                    tabIndex={0}
                    aria-label={row.name}
                    className={`wl-row ${sorting ? "has-handle" : ""} ${props.selectedId === row.id ? "active" : ""} ${over === `${IG_GROUP}:${row.epic}` ? "drop" : ""}`}
                    onClick={() => { if (!row.id.includes(".")) props.onSelect(row.id); }}
                    onKeyDown={(e) => {
                      if ((e.key === "Enter" || e.key === " ") && !row.id.includes(".")) {
                        e.preventDefault();
                        props.onSelect(row.id);
                      }
                    }}
                    onDragOver={(e) => {
                      const current = dragRef.current;
                      if (sorting && current?.kind === "item" && current.group === IG_GROUP) {
                        e.preventDefault();
                        e.stopPropagation();
                        setOver(`${IG_GROUP}:${row.epic}`);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const current = dragRef.current;
                      if (sorting && current?.kind === "item" && current.group === IG_GROUP) saveItems(IG_GROUP, reorderList(igIds, current.id, row.epic));
                      clearDrag();
                    }}
                  >
                    {sorting && (
                      <span
                        className="wl-handle"
                        draggable
                        aria-label={`Drag ${row.name}`}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                        onDragStart={(e) => {
                          e.stopPropagation();
                          e.dataTransfer.setData("text/plain", row.epic);
                          dragRef.current = { kind: "item", group: IG_GROUP, id: row.epic };
                        }}
                        onDragEnd={clearDrag}
                      >⋮⋮</span>
                    )}
                    <span className="wl-name">
                      <span>{row.name}</span>
                      <i className="flag exact">IG</i>
                      {editing && sorting && (
                        <span className="wl-nudges">
                          <button type="button" aria-label={`Move ${row.name} up`} onClick={(e) => { e.stopPropagation(); saveItems(IG_GROUP, moveBy(igIds, row.epic, -1)); }}>↑</button>
                          <button type="button" aria-label={`Move ${row.name} down`} onClick={(e) => { e.stopPropagation(); saveItems(IG_GROUP, moveBy(igIds, row.epic, 1)); }}>↓</button>
                        </span>
                      )}
                    </span>
                    <span className="wl-sub">{row.sub}</span>
                    <span className="wl-px">{row.bid == null ? "n/a" : formatPrice(row.bid, 1)}</span>
                    <span className="wl-chg">{row.offer == null ? "" : formatPrice(row.offer, 1)}</span>
                  </div>
                ))}
              </section>
            );
          }
          const { group, rows, ids } = block;
          return (
            <section
              key={group}
              className={over === group ? "drop" : ""}
              onDragOver={(e) => { if (sorting && dragRef.current?.kind === "group") { e.preventDefault(); setOver(group); } }}
              onDrop={(e) => {
                e.preventDefault();
                const current = dragRef.current;
                if (sorting && current?.kind === "group") saveGroups(reorderList(groupIds(), current.id, group));
                clearDrag();
              }}
            >
              <div className="wl-head">
                {sorting && <span className="wl-handle" draggable aria-label="Drag group" onDragStart={(e) => { e.dataTransfer.setData("text/plain", group); dragRef.current = { kind: "group", group, id: group }; }} onDragEnd={clearDrag}>⋮⋮</span>}
                <button type="button" className="wl-fold" onClick={() => toggleGroup(group)}>{!filtering && closed[group] ? "▸" : "▾"} {groupLabel(group)}</button>
                {editing && sorting && (
                  <span className="wl-nudges">
                    <button type="button" aria-label="Move group up" onClick={() => saveGroups(moveBy(groupIds(), group, -1))}>↑</button>
                    <button type="button" aria-label="Move group down" onClick={() => saveGroups(moveBy(groupIds(), group, 1))}>↓</button>
                  </span>
                )}
              </div>
              {!( !filtering && closed[group]) && rows.map((row) => {
                const quote = props.quotes[row.id];
                const active = props.selectedId === row.id;
                const up = (quote?.change ?? 0) > 0;
                const down = (quote?.change ?? 0) < 0;
                const age = quote?.asOfUnix != null ? formatAge(props.now / 1000 - quote.asOfUnix) : null;
                return (
                  <div
                    key={row.id}
                    role="button"
                    tabIndex={0}
                    aria-label={row.name}
                    className={`wl-row ${sorting ? "has-handle" : ""} ${row.unavailable ? "unavailable" : ""} ${active ? "active" : ""} ${over === `${group}:${row.id}` ? "drop" : ""}`}
                    onClick={() => props.onSelect(row.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        props.onSelect(row.id);
                      }
                    }}
                    onDragOver={(e) => {
                      const current = dragRef.current;
                      if (sorting && current?.kind === "item" && current.group === group) {
                        e.preventDefault();
                        e.stopPropagation();
                        setOver(`${group}:${row.id}`);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const current = dragRef.current;
                      if (sorting && current?.kind === "item" && current.group === group) saveItems(group, reorderList(ids, current.id, row.id));
                      clearDrag();
                    }}
                  >
                    {sorting && (
                      <span
                        className="wl-handle"
                        draggable
                        aria-label={`Drag ${row.name}`}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                        onDragStart={(e) => {
                          e.stopPropagation();
                          e.dataTransfer.setData("text/plain", row.id);
                          dragRef.current = { kind: "item", group, id: row.id };
                        }}
                        onDragEnd={clearDrag}
                      >⋮⋮</span>
                    )}
                    <span className="wl-name">
                      <span>{row.name}</span>
                      {row.unavailable && <i className="stale">unavailable</i>}
                      {row.exactness && <i className={`flag ${row.exactness === "near-exact" ? "near" : row.exactness}`}>{row.exactness}</i>}
                      {quote?.proxy && !row.exactness && <i className="proxy">proxy</i>}
                      {quote?.stale && <i className="stale">stale</i>}
                      {editing && sorting && (
                        <span className="wl-nudges">
                          <button type="button" aria-label={`Move ${row.name} up`} onClick={(e) => { e.stopPropagation(); saveItems(group, moveBy(ids, row.id, -1)); }}>↑</button>
                          <button type="button" aria-label={`Move ${row.name} down`} onClick={(e) => { e.stopPropagation(); saveItems(group, moveBy(ids, row.id, 1)); }}>↓</button>
                        </span>
                      )}
                    </span>
                    <span className="wl-sub">{row.sub}{quote?.units ? ` · ${quote.units}` : ""}</span>
                    <span className="wl-px">
                      {row.unavailable ? "—" : quote?.last == null ? (quote?.error ? "—" : "n/a") : formatPrice(quote.last, quote.decimals)}
                    </span>
                    <span className={`wl-chg ${up ? "up" : ""} ${down ? "down" : ""}`}>
                      {row.unavailable ? "" : quote?.last != null && quote.stale ? `last ${quote.lastUpdatedLabel ?? ""}` : quote?.error ? "error" : quote?.changeBasis === "—" ? "—" : quote ? `${formatChange(quote.change, quote.decimals)}  ${formatPct(quote.changePct)}` : "…"}
                    </span>
                    <span className="wl-age">
                      {row.unavailable ? row.reason : quote?.last != null && (quote.stale || quote.error) ? (quote.error ?? "not a current price") : quote?.changeBasis === "22:00 UK" ? `vs 22:00 UK · ${age ?? ""}` : age ?? ""}
                    </span>
                    {!row.removable && (
                      <button
                        type="button"
                        className="wl-hide"
                        aria-label={`Hide ${row.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onHide(row.id);
                        }}
                      >
                        Hide
                      </button>
                    )}
                    {row.removable && (
                      <span
                        className="wl-x"
                        role="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onRemove(row.removable!);
                        }}
                      >
                        remove
                      </span>
                    )}
                  </div>
                );
              })}
            </section>
          );
        })}
        {props.spreads.filter((s) => !filtering || watchlistMatches(filter, [s.name, s.formula])).length > 0 && (
          <section>
            <div className="wl-head"><h3>Spreads</h3></div>
            {props.spreads.filter((s) => !filtering || watchlistMatches(filter, [s.name, s.formula])).map((s) => (
              <button key={s.id} className={`wl-row ${props.selectedId === s.id ? "active" : ""}`} onClick={() => props.onSelect(s.id)} type="button">
                <span className="wl-name">{s.name}</span>
                <span className="wl-sub">{s.formula}</span>
                <span className="wl-x" role="button" onClick={(e) => { e.stopPropagation(); props.onRemoveSpread(s.id); }}>remove</span>
              </button>
            ))}
          </section>
        )}
        {filtering && igShown.length === 0 && groupBlocks.every((block) => block.ig) && !props.spreads.some((s) => watchlistMatches(filter, [s.name, s.formula])) && <p className="wl-empty">No markets match.</p>}
      </div>
      <section className={`spread-box ${spreadOpen ? "open" : ""}`}>
        <button type="button" className="spread-toggle" aria-expanded={spreadOpen} onClick={toggleSpreads}>
          {spreadOpen ? "▾" : "▸"} Custom spreads
        </button>
        {spreadOpen && (
          <div className="spread-body">
            <p className="spread-help">Spaces around + − * /. Example: brent - wti. GasSpread stays blank until you add the formula.</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!spreadFormula.trim()) return;
                props.onAddSpread({ name: spreadName.trim() || spreadFormula.trim(), formula: spreadFormula.trim() });
                setSpreadName("");
                setSpreadFormula("");
              }}
            >
              <input value={spreadName} placeholder="Name" onChange={(e) => setSpreadName(e.target.value)} />
              <input value={spreadFormula} placeholder="brent - wti" onChange={(e) => setSpreadFormula(e.target.value)} />
              <button type="submit">Add spread</button>
            </form>
            <MonthLegs onSpread={(spread) => props.onAddSpread(spread)} />
          </div>
        )}
      </section>
      <form
        className="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (hits[0]?.marketId) props.onSelect(hits[0].marketId);
          else if (hits[0]) props.onAdd({ ticker: hits[0].symbol, name: hits[0].name });
          setQ("");
        }}
      >
        <label htmlFor="add-symbol">Add symbol</label>
        <input
          id="add-symbol"
          value={q}
          placeholder="Search Yahoo symbol"
          onChange={(e) => setQ(e.target.value)}
          autoComplete="off"
        />
        {searchError && <p className="search-error">{searchError}</p>}
        {q.trim().length >= 2 && !searching && !searchError && hits.length === 0 && <p className="search-error">No results</p>}
        {hits.length > 0 && (
          <ul>
            {hits.map((h) => (
              <li key={h.symbol}>
                <button
                  type="button"
                  onClick={() => {
                    if (h.marketId) props.onSelect(h.marketId);
                    else props.onAdd({ ticker: h.symbol, name: h.name });
                    setQ("");
                    setHits([]);
                  }}
                >
                  <b>{h.symbol}</b>
                  <span>{h.name}</span>
                  <em>{h.exchange}</em>
                </button>
              </li>
            ))}
          </ul>
        )}
      </form>
    </aside>
  );
}
