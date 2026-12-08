"use client";

import { dedupeXForAllMarkets } from "@/lib/xIngest";
import { formatLondon } from "@/lib/time";
import { useEffect, useMemo, useState } from "react";

export interface NewsRow {
  marketId: string;
  title: string;
  source: string;
  time: number;
  url: string;
  snippet: string;
}

interface MarketCount {
  id: string;
  name: string;
  count: number;
}

interface NewsFile {
  refreshedAt: number | null;
  ig: { status: number; note: string } | null;
  markets: MarketCount[];
  items: NewsRow[];
  more?: boolean;
}

const NEWS_SEEN = "mm-charts:news-seen";

export function NewsView(props: { marketId: string }) {
  const [market, setMarket] = useState(props.marketId);
  const file = useNews(market || null);
  const [source, setSource] = useState("");
  const [q, setQ] = useState("");
  const [seenAt] = useState(() => Number(typeof window === "undefined" ? 0 : localStorage.getItem(NEWS_SEEN) || 0));
  useEffect(() => {
    localStorage.setItem(NEWS_SEEN, String(Math.floor(Date.now() / 1000)));
  }, []);
  useEffect(() => {
    setMarket(props.marketId);
  }, [props.marketId]);
  const sources = useMemo(() => {
    const names = new Set<string>(["X"]);
    for (const item of file.items) {
      if (!market || item.marketId === market) names.add(item.source);
    }
    return [...names].sort();
  }, [file.items, market]);
  const items = dedupeXForAllMarkets(file.items.filter((item) => {
    if (source && item.source !== source) return false;
    if (q && !`${item.title} ${item.snippet} ${item.source}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  }), !market);
  return (
    <section className="news-view">
      <header className="news-bar">
        <h2>News</h2>
        <p>{file.refreshedAt ? `Last refresh ${formatLondon(file.refreshedAt)} UK` : file.error ? file.error : "Waiting for the first refresh."}</p>
      </header>
      <div className="news-filters">
        <label>
          Market
          <select value={market} onChange={(e) => setMarket(e.target.value)}>
            <option value="">All</option>
            {file.markets.map((row) => (
              <option key={row.id} value={row.id}>{row.name} ({row.count})</option>
            ))}
          </select>
        </label>
        <label>
          Source
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">All</option>
            {sources.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </label>
        <label className="news-search">
          Search
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Headline" />
        </label>
      </div>
      <ul className="news-list">
        {items.map((item) => (
          <NewsItemRow key={`${item.marketId}:${item.url}`} item={item} showMarket={!market} fresh={seenAt > 0 && item.time > seenAt} name={file.markets.find((row) => row.id === item.marketId)?.name ?? item.marketId} />
        ))}
      </ul>
      {!market && file.more && <button type="button" className="news-more" onClick={file.loadMore}>More</button>}
      {!file.loading && !items.length && <p className="muted">No headlines for this filter. The feed checks at 08:00, 12:00 and 16:00 UK.</p>}
      <p className="news-terms">Headlines are from Google News RSS and Bloomberg for a personal feed. X posts are added by a scheduled search. The link opens the publisher. Full articles are not stored.</p>
    </section>
  );
}

export function MarketNews(props: { marketId: string }) {
  const file = useNews(props.marketId);
  const items = file.items.slice(0, 5);
  return (
    <>
      <h3>News</h3>
      <p className="muted">{file.refreshedAt ? `Updated ${formatLondon(file.refreshedAt)} UK` : "No refresh yet."}</p>
      <ul className="news-list compact">
        {items.map((item) => (
          <NewsItemRow key={item.url} item={item} showMarket={false} name="" />
        ))}
      </ul>
      {!file.loading && !items.length && <p className="muted">No headlines for this market yet.</p>}
    </>
  );
}

function NewsItemRow(props: { item: NewsRow; showMarket: boolean; name: string; fresh?: boolean }) {
  const { item } = props;
  return (
    <li>
      <a href={item.url} target="_blank" rel="noopener noreferrer">{props.fresh ? <em className="news-new">New</em> : null}{item.title}</a>
      <span>
        {props.showMarket ? `${props.name} · ` : ""}
        {item.source === "X" && item.snippet ? `${item.snippet} · ` : ""}
        {item.source} · {formatLondon(item.time)}
      </span>
    </li>
  );
}

function useNews(marketId: string | null): NewsFile & { loading: boolean; error: string | null; loadMore: () => void } {
  const [file, setFile] = useState<NewsFile>({ refreshedAt: null, ig: null, markets: [], items: [], more: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    const query = marketId ? `?market=${encodeURIComponent(marketId)}` : "?limit=40&page=0";
    setLoading(true);
    setPage(0);
    fetch(`/api/news${query}`, { signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`News HTTP ${res.status}`);
        return (await res.json()) as NewsFile;
      })
      .then((body) => {
        setFile(body);
        setError(null);
      })
      .catch((err: Error) => {
        if (err.name !== "AbortError") setError(err.message);
      })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [marketId]);
  function loadMore() {
    if (marketId) return;
    const next = page + 1;
    fetch(`/api/news?limit=40&page=${next}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`News HTTP ${res.status}`);
        return (await res.json()) as NewsFile;
      })
      .then((body) => {
        setPage(next);
        setFile((prev) => ({
          ...prev,
          more: body.more,
          items: [...prev.items, ...body.items.filter((item) => !prev.items.some((have) => have.url === item.url && have.marketId === item.marketId))],
        }));
      })
      .catch((err: Error) => setError(err.message));
  }
  return { ...file, loading, error, loadMore };
}
