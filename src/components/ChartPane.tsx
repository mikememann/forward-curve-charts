"use client";

import { unavailableSeries } from "@/config/lseg";
import { CurveView } from "@/components/CurveView";
import type { CompareSeries } from "@/components/PriceChart";
import { TOOL_HINT, type Tool } from "@/components/uiTypes";
import dynamic from "next/dynamic";

const PriceChart = dynamic(() => import("@/components/PriceChart").then((m) => m.PriceChart), { ssr: false });
import { HISTORY_BARS_1D, HISTORY_BARS_1W } from "@/lib/history";
import type { PaneSettings } from "@/lib/layout";
import { fetchCurve, fetchOhlc } from "@/lib/clientCache";
import { drawingMarketKey, drawingStorageKey, drawingsFit, parseDrawingFile, sanitizeDrawings, type Drawing, type DrawingFile } from "@/lib/drawings";
import { formatAge, formatLondon } from "@/lib/time";
import { formatPrice } from "@/lib/format";
import type { MarketView } from "@/lib/marketModel";
import type { CurveResponse, EnrichedBar, OhlcResponse, Quote } from "@/lib/types";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useState, type ForwardedRef } from "react";

export interface PaneSnapshot {
  payload: OhlcResponse | null;
  error: string | null;
  loading: boolean;
  hover: EnrichedBar | null;
  drawings: Drawing[];
  curve: CurveResponse | null;
  curveError: string | null;
}

export interface PaneHandle {
  setDrawings: (next: Drawing[]) => void;
  getSnapshot: () => PaneSnapshot;
}

interface Props {
  settings: PaneSettings;
  /** Stable pane slot. Drawings for the same series stay separate in each slot. */
  paneId: string;
  active: boolean;
  compare: CompareSeries[];
  listed: MarketView[];
  quotes: Record<string, Quote>;
  spreads: { id: string; name: string; formula: string }[];
  now: number;
  syncTime: number | null;
  syncRange: { from: number; to: number } | null;
  onActivate: () => void;
  onSyncTime: (time: number | null) => void;
  onSyncRange: (range: { from: number; to: number }) => void;
  onSnapshot: (snap: PaneSnapshot) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onStatus: (message: string | null) => void;
  onManualRange: () => void;
  /** Single-chart mode already has the big header, so the pane chrome stays out of the way. */
  solo?: boolean;
  /** Drawing toolbar. Collapsed panes keep the pencil and the drawings. */
  toolsOpen: boolean;
  onToggleTools: () => void;
  /** Licence and source lines under the pane title. */
  notesOpen: boolean;
  /** Six-up layout: keep the price plot larger than the indicator strips. */
  compact?: boolean;
  newsTimes?: number[];
  cot?: { name: string; bars: { time: number; close: number }[] } | null;
}

function ChartPaneInner(props: Props, ref: ForwardedRef<PaneHandle>) {
  const { settings } = props;
  const [payload, setPayload] = useState<OhlcResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [hover, setHover] = useState<EnrichedBar | null>(null);
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [tool, setTool] = useState<Tool>("cursor");
  const [magnet, setMagnet] = useState(false);
  const [extendRight, setExtendRight] = useState(false);
  const [ink, setInk] = useState("#80deea");
  const [armClear, setArmClear] = useState(false);
  const [curve, setCurve] = useState<CurveResponse | null>(null);
  const [curveError, setCurveError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  const viewModel = useMemo(() => {
    return props.listed.find((m) => m.id === settings.marketId) ?? null;
  }, [props.listed, settings.marketId]);
  const spread = props.spreads.find((s) => s.id === settings.marketId) ?? null;
  const unavailable = unavailableSeries.find((u) => u.id === settings.marketId) ?? null;
  const quote = viewModel ? props.quotes[viewModel.id] : undefined;
  const ticker = viewModel
    ? settings.seriesMode === "continuous" && viewModel.continuous
      ? viewModel.continuous
      : viewModel.contractTicker ?? viewModel.ticker
    : "";
  const seriesKey = spread ? `formula:${spread.formula}` : ticker ? `${settings.marketId}~${ticker}` : "";

  const chartUnit = payload?.units ?? null;
  const chartSource = payload?.source ?? null;
  useEffect(() => {
    if (!settings.marketId) {
      setDrawings([]);
      return;
    }
    props.onSelect(null);
    try {
      const key = drawingMarketKey(props.paneId, settings.marketId);
      let file = parseDrawingFile(localStorage.getItem(key));
      if (!file && seriesKey) {
        const legacy = localStorage.getItem(drawingStorageKey(props.paneId, seriesKey))
          ?? (props.paneId === "0" && ticker ? localStorage.getItem(`mm-charts:drawings:v1:${ticker}`) : null);
        const drawings = sanitizeDrawings(legacy ? JSON.parse(legacy) : []);
        if (drawings.length) {
          file = { unit: null, source: null, seriesKey, drawings };
          localStorage.setItem(key, JSON.stringify(file));
        }
      }
      if (!file) {
        setDrawings([]);
        return;
      }
      if (file.unit == null && chartUnit) {
        file = { ...file, unit: chartUnit, source: chartSource };
        localStorage.setItem(key, JSON.stringify(file));
      }
      setDrawings(drawingsFit(file, chartUnit, chartSource) ? file.drawings : []);
    } catch {
      setDrawings([]);
    }
  }, [seriesKey, settings.marketId, props.paneId, ticker, chartUnit, chartSource]);

  function commitDrawings(next: Drawing[]) {
    setDrawings(next);
    if (!settings.marketId) return;
    const prev = parseDrawingFile(localStorage.getItem(drawingMarketKey(props.paneId, settings.marketId)));
    const file: DrawingFile = {
      unit: chartUnit ?? prev?.unit ?? null,
      source: chartSource ?? prev?.source ?? null,
      seriesKey,
      drawings: next,
    };
    localStorage.setItem(drawingMarketKey(props.paneId, settings.marketId), JSON.stringify(file));
  }

  useEffect(() => {
    if (!props.toolsOpen) setTool("cursor");
  }, [props.toolsOpen]);

  useEffect(() => {
    if (!props.active) return;
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "Escape") setTool("cursor");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.active]);

  useImperativeHandle(ref, () => ({
    setDrawings: commitDrawings,
    getSnapshot: () => ({ payload, error, loading, hover, drawings, curve, curveError }),
  }));

  const onSnapshotRef = useMemo(() => ({ fn: props.onSnapshot }), []);
  onSnapshotRef.fn = props.onSnapshot;
  useEffect(() => {
    if (!props.active) return;
    onSnapshotRef.fn({ payload, error, loading, hover, drawings, curve, curveError });
  }, [props.active, payload, error, loading, hover, drawings, curve, curveError, onSnapshotRef]);

  useEffect(() => {
    if (unavailable || (!spread && !ticker)) return;
    let live = true;
    setLoading(true);
    setError(null);
    setPayload(null);
    setHover(null);
    const params = spread
      ? new URLSearchParams({ formula: spread.formula, timeframe: settings.timeframe })
      : new URLSearchParams({
          ticker,
          timeframe: settings.timeframe,
          market: viewModel && !viewModel.id.startsWith("custom:") ? viewModel.id : "",
        });
    if (!spread && settings.timeframe === "1d") params.set("bars", String(HISTORY_BARS_1D));
    if (!spread && settings.timeframe === "1w") params.set("bars", String(HISTORY_BARS_1W));
    if (!spread && (viewModel?.sourceKind === "ice" || viewModel?.sourceKind === "euronext")) params.set("strip", settings.strip || "front");
    // The edge cached the continuous body against the first contract URLs. rev misses that entry.
    if (!spread && viewModel?.sourceKind === "euronext") params.set("rev", "2");
    if (!spread && viewModel?.id === "sugar") params.set("rev", "3");
    if (!spread && viewModel?.id === "gbpaed") params.set("rev", "1");
    if (!spread && (viewModel?.id === "sugar-11" || viewModel?.id === "whprem")) params.set("rev", "2");
    if (!spread && settings.source && settings.source !== "auto") params.set("source", settings.source);
    const url = `/api/ohlc?${params}`;
    fetchOhlc(url)
      .then((body) => {
        if (!live) return;
        setPayload(body);
      })
      .catch((e: Error) => {
        if (!live) return;
        setPayload(null);
        setError(e.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [unavailable, spread, ticker, settings.timeframe, settings.strip, settings.source, viewModel?.id, viewModel?.sourceKind, retry]);

  const curveKey = settings.view === "curve" ? (viewModel?.curveId ?? settings.marketId) : null;
  useEffect(() => {
    if (!curveKey || unavailable) return;
    let live = true;
    setCurveError(null);
    fetchCurve(curveKey)
      .then((body) => {
        if (live) setCurve(body);
      })
      .catch((e: Error) => {
        if (!live) return;
        setCurve(null);
        setCurveError(e.message);
      });
    return () => {
      live = false;
    };
  }, [curveKey, unavailable]);

  const name = unavailable?.name ?? spread?.name ?? viewModel?.name ?? settings.marketId;
  const contract = settings.seriesMode === "contract" ? viewModel?.contractLabel : settings.seriesMode === "continuous" ? "continuous" : null;
  const age = payload?.quoteTimeUnix ? formatAge(props.now / 1000 - payload.quoteTimeUnix) : payload?.ageSeconds != null ? formatAge(payload.ageSeconds) : null;
  const stale = Boolean(quote?.stale || payload?.stale);
  const price = stale ? null : quote?.last ?? payload?.lastPrice ?? null;
  const decimals = quote?.decimals ?? viewModel?.decimals ?? 2;

  return (
    <section
      className={`pane ${props.active ? "active" : ""}`}
      onMouseDown={props.onActivate}
      data-pane={settings.marketId}
    >
      {!props.solo && (
      <header className="pane-head">
        <strong>{name}</strong>
        {contract && <span className="pane-contract">{contract}</span>}
        <span className="pane-tf">{settings.timeframe}</span>
        <span className={`pane-px ${quote && (quote.change ?? 0) < 0 ? "down" : ""} ${quote && (quote.change ?? 0) > 0 ? "up" : ""}`}>
          {price == null ? "n/a" : formatPrice(price, decimals)}
        </span>
        <span className="pane-age">
          {payload ? `${payload.source} · ${age ?? "n/a"}` : loading ? "loading…" : ""}
          {payload?.lastBarUnix ? ` · bar ${formatLondon(payload.lastBarUnix, "date")}` : ""}
        </span>
      </header>
      )}
      {!props.solo && props.notesOpen && viewModel?.exactness && <p className="pane-meta">{viewModel.exactness}{viewModel.licence ? ` · ${viewModel.licence}` : ""}</p>}
      {!props.solo && (stale || quote?.error || error) && (
        <p className="pane-note warn">
          {quote?.error || error || payload?.staleReason || `No fresh quote. Last updated ${quote?.lastUpdatedLabel ?? ""}.`}
        </p>
      )}
      {!props.solo && props.notesOpen && viewModel?.proxyNote && settings.view === "chart" && <p className="pane-note">{viewModel.proxyNote}</p>}
      {!props.solo && props.notesOpen && payload?.splice && settings.view === "chart" && <p className="pane-note">{payload.splice.legend}</p>}
      <div className="pane-body">
        {unavailable && (
          <div className="error-state pane-error">
            <h2>{unavailable.name} is not charted</h2>
            {unavailable.ric && <p className="mono">{unavailable.ric}</p>}
            <p>{unavailable.reason}</p>
          </div>
        )}
        {!unavailable && settings.view === "curve" && (
          curveError ? (
            <div className="error-state pane-error"><h2>Couldn't load the curve</h2><p>{curveError}</p></div>
          ) : curve ? (
            <div className="pane-curve"><CurveView data={curve} /></div>
          ) : (
            <div className="chart-skeleton">Loading curve…</div>
          )
        )}
        {!unavailable && settings.view === "chart" && error && (
          <div className="error-state pane-error">
            <h2>{error.startsWith("History starts") ? error : `Couldn't load ${name}`}</h2>
            {!error.startsWith("History starts") && <p>{error}</p>}
            <p>{error.startsWith("History starts") ? "The daily bar is saved after the Bursa close." : "No price has been substituted."}</p>
            <button type="button" onClick={() => setRetry((n) => n + 1)}>Retry</button>
          </div>
        )}
        {!unavailable && settings.view === "chart" && !error && payload && (
          <DrawToolbar
            open={props.toolsOpen}
            onToggle={() => {
              if (props.toolsOpen) setTool("cursor");
              props.onToggleTools();
            }}
            tool={tool}
            magnet={magnet}
            extendRight={extendRight}
            ink={ink}
            armed={armClear}
            selected={drawings.find((d) => d.id === props.selectedId) ?? null}
            onTool={(next) => {
              setTool(next);
              setArmClear(false);
              props.onActivate();
              props.onStatus(TOOL_HINT[next]);
            }}
            onMagnet={() => setMagnet((v) => !v)}
            onInk={(color) => {
              setInk(color);
              const selected = drawings.find((d) => d.id === props.selectedId);
              if (!selected || selected.type === "avwap" || selected.type === "trade") return;
              commitDrawings(drawings.map((d) => (d.id === selected.id ? { ...d, color } : d)));
            }}
            onExtend={() => {
              const next = !extendRight;
              setExtendRight(next);
              commitDrawings(drawings.map((d) => {
                if (d.id !== props.selectedId || (d.type !== "trend" && d.type !== "channel")) return d;
                return { ...d, extend: next };
              }));
            }}
            onDelete={() => {
              if (!props.selectedId) return;
              commitDrawings(drawings.filter((d) => d.id !== props.selectedId));
              props.onSelect(null);
            }}
            onClear={() => {
              if (!armClear) {
                setArmClear(true);
                return;
              }
              commitDrawings([]);
              props.onSelect(null);
              setArmClear(false);
              setTool("cursor");
            }}
          />
        )}
        {!unavailable && settings.view === "chart" && !error && payload && (
          <PriceChart
            payload={payload}
            chartType={settings.chartType}
            logScale={settings.logScale}
            show={settings.show}
            drawings={drawings}
            tool={tool}
            magnet={magnet}
            extend={extendRight}
            ink={ink}
            compare={props.active ? props.compare : []}
            selectedId={props.selectedId}
            onDrawingsChange={commitDrawings}
            onSelect={props.onSelect}
            onHover={setHover}
            onStatus={props.onStatus}
            syncTime={props.syncTime}
            syncRange={props.syncRange}
            onSyncTime={props.active ? props.onSyncTime : undefined}
            onSyncRange={props.onSyncRange}
            compact={props.compact}
            newsTimes={props.newsTimes}
            cot={props.cot}
            rangePreset={settings.range}
            onManualRange={() => {
              if (settings.range) props.onManualRange();
            }}
          />
        )}
        {!unavailable && settings.view === "chart" && !payload && !error && <div className="chart-skeleton">Loading chart…</div>}
        {loading && <div className="loading-bar" />}
      </div>
    </section>
  );
}

function DrawToolbar(props: {
  open: boolean;
  onToggle: () => void;
  tool: Tool;
  magnet: boolean;
  extendRight: boolean;
  ink: string;
  armed: boolean;
  selected: Drawing | null;
  onTool: (tool: Tool) => void;
  onMagnet: () => void;
  onInk: (color: string) => void;
  onExtend: () => void;
  onDelete: () => void;
  onClear: () => void;
}) {
  const showExtend = props.tool === "trend" || props.tool === "channel" || props.selected?.type === "trend" || props.selected?.type === "channel";
  const tools: { id: Tool; label: string }[] = [
    { id: "cursor", label: "Pointer" },
    { id: "hline", label: "H-line" },
    { id: "trend", label: "Trend" },
    { id: "channel", label: "Channel" },
    { id: "fib", label: "Fib" },
    { id: "pitchfork", label: "Fork" },
  ];
  return (
    <div className={`draw-toolbar${props.open ? "" : " collapsed"}`} role="toolbar" aria-label="Drawing tools" onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        className={`draw-toggle${props.open ? " on" : ""}`}
        aria-expanded={props.open}
        title={props.open ? "Hide drawing tools" : "Show drawing tools"}
        onClick={props.onToggle}
      >
        <PencilIcon />
      </button>
      {props.open && tools.map((item) => (
        <button key={item.id} type="button" className={props.tool === item.id ? "on" : ""} title={TOOL_HINT[item.id]} onClick={() => props.onTool(item.id)}>
          {item.label}
        </button>
      ))}
      {props.open && <button type="button" className={props.magnet ? "on" : ""} title="Snap points to the bar's open, high, low or close" onClick={props.onMagnet}>Magnet</button>}
      {props.open && showExtend && (
        <button type="button" className={props.extendRight ? "on" : ""} title="Continue the line to the right" onClick={props.onExtend}>Extend</button>
      )}
      {props.open && (
        <label className="ink" title="Colour of the selected drawing, and of the next one">
          <span className="sr">Colour</span>
          <input type="color" value={props.ink} aria-label="Drawing colour" onChange={(e) => props.onInk(e.target.value)} />
        </label>
      )}
      {props.open && <button type="button" title="Delete the selected drawing" onClick={props.onDelete} disabled={!props.selected}>Bin</button>}
      {props.open && <button type="button" className={props.armed ? "danger" : ""} title={props.armed ? "Click again to confirm" : "Remove every drawing on this chart. Click again to confirm."} onClick={props.onClear}>{props.armed ? "Clear?" : "Clear"}</button>}
    </div>
  );
}

function PencilIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path d="M8.2 1.6 12.4 5.8 4.7 13.5H.5V9.3L8.2 1.6Z" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M7 2.8 11.2 7" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export const ChartPane = forwardRef(ChartPaneInner);
