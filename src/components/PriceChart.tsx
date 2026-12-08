"use client";

import { hitHandle, hitTest, renderScene, type AvwapPath, type CloudSeg, type DrawScene } from "@/components/drawLayer";
import type { ChartType, IndicatorToggles, Tool } from "@/components/uiTypes";
import { anchoredVwap, findDivergences } from "@/lib/indicators";
import { channelOffset, indexForTime, magnetToBar, moveDrawing, newId, timeForIndex, type Drawing, type Point } from "@/lib/drawings";
import { closeOnlyRuns, isFlatBar } from "@/lib/closeBars";
import { sessionStats } from "@/lib/deskStats";
import { logicalWindow, rangeStart, type RangePreset } from "@/lib/range";
import type { Divergence, EnrichedBar, OhlcResponse } from "@/lib/types";
import {
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type Logical,
  type MouseEventParams,
  type SeriesType,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

const UP = "#26a69a";
const DN = "#ef5350";
const SMA20 = "#ffb300";
const SMA50 = "#42a5f5";
const SMA200 = "#ab47bc";
const BB = "#90a4ae";

export interface CompareSeries {
  ticker: string;
  color: string;
  bars: { time: number; close: number }[];
}

interface Props {
  payload: OhlcResponse;
  chartType: ChartType;
  logScale: boolean;
  show: IndicatorToggles;
  drawings: Drawing[];
  tool: Tool;
  /** Snap a new point to that bar's open, high, low or close. */
  magnet?: boolean;
  /** Colour applied to the next drawing. */
  ink?: string;
  /** Trend and channel continue past the later point. */
  extend?: boolean;
  compare: CompareSeries[];
  selectedId: string | null;
  onDrawingsChange: (next: Drawing[]) => void;
  onSelect: (id: string | null) => void;
  onHover: (bar: EnrichedBar | null) => void;
  onStatus: (message: string | null) => void;
  /** When set, move this chart's crosshair to the nearest bar. */
  syncTime?: number | null;
  /** When set, show the same time window as the pane that was panned. */
  syncRange?: { from: number; to: number } | null;
  onSyncTime?: (time: number | null) => void;
  onSyncRange?: (range: { from: number; to: number }) => void;
  /** Highlighted 3M/6M/1Y/2Y window. Null means the user zoomed by hand. */
  rangePreset?: RangePreset | null;
  /** Six-up panes keep indicator strips short so titles and the price plot fit. */
  compact?: boolean;
  /** Headline times, matched to the nearest bar. */
  newsTimes?: number[];
  /** Weekly commitment-of-traders closes, drawn under the price. */
  cot?: { name: string; bars: { time: number; close: number }[] } | null;
  onManualRange?: () => void;
}

export function PriceChart(props: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const extraRef = useRef<ISeriesApi<SeriesType>[]>([]);
  const barsRef = useRef<EnrichedBar[]>([]);
  const propsRef = useRef(props);
  propsRef.current = props;
  const draftRef = useRef<Point[]>([]);
  const cursorRef = useRef<Point | null>(null);
  const liveRef = useRef<Drawing | null>(null);
  const suppressClick = useRef(false);
  const pressRef = useRef<{ x: number; y: number; pointerId: number; drag: { id: string; handle: string } | null } | null>(null);
  const keyRef = useRef<string | null>(null);
  const echoRef = useRef(false);
  const [chartReady, setChartReady] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#0e1117" },
        textColor: "#d7dde6",
        fontFamily: "var(--font-sans), 'Segoe UI', sans-serif",
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: "#2a2f3a" },
        horzLines: { color: "#2a2f3a" },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "#2a2f3a" },
      timeScale: {
        borderColor: "#2a2f3a",
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
      },
      handleScroll: { vertTouchDrag: false },
    });
    chartRef.current = chart;
    setChartReady((n) => n + 1);

    const redraw = () => paint(chart);
    const onRange = () => {
      redraw();
      if (echoRef.current) return;
      const range = chart.timeScale().getVisibleRange();
      if (!range || typeof range.from !== "number" || typeof range.to !== "number") return;
      propsRef.current.onManualRange?.();
      propsRef.current.onSyncRange?.({ from: range.from, to: range.to });
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    chart.timeScale().subscribeVisibleTimeRangeChange(onRange);
    const onClick = (param: MouseEventParams) => handleClick(param);
    const onMove = (param: MouseEventParams) => handleMove(param);
    chart.subscribeClick(onClick);
    chart.subscribeCrosshairMove(onMove);

    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      chart.timeScale().unsubscribeVisibleTimeRangeChange(onRange);
      chart.unsubscribeClick(onClick);
      chart.unsubscribeCrosshairMove(onMove);
      chart.remove();
      if (chartRef.current === chart) chartRef.current = null;
      seriesRef.current = null;
      extraRef.current = [];
    };
    // Chart instance lives for the lifetime of the pane.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const bars = dedupe(props.payload.bars);
    barsRef.current = bars;
    const key = `${props.payload.ticker}|${props.payload.timeframe}`;
    const sameSeries = keyRef.current === key;
    const previous = chart.timeScale().getVisibleRange();
    const previousSpan = !sameSeries && previous && typeof previous.from === "number" && typeof previous.to === "number"
      ? previous.to - previous.from
      : null;
    const preserve = sameSeries ? chart.timeScale().getVisibleLogicalRange() : null;
    keyRef.current = key;
    echoRef.current = true;

    for (const s of extraRef.current) {
      try { chart.removeSeries(s); } catch { /* series belonged to a replaced chart */ }
    }
    extraRef.current = [];
    if (seriesRef.current) {
      try { chart.removeSeries(seriesRef.current); } catch { /* series belonged to a replaced chart */ }
      seriesRef.current = null;
    }

    const intraday = props.payload.timeframe === "15m" || props.payload.timeframe === "1h";
    chart.timeScale().applyOptions({ timeVisible: intraday, secondsVisible: false });
    const nonPositive = bars.some((b) => b.low <= 0 || b.close <= 0);
    chart.priceScale("right").applyOptions({
      borderColor: "#2a2f3a",
      mode: props.logScale && !nonPositive ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
    });

    const decimals = props.payload.pence ? 2 : guessDecimals(props.payload);
    const priceFormat = { type: "price" as const, precision: decimals, minMove: 10 ** -decimals };
    const closeOnly = bars.every(isFlatBar);
    const asLine = props.chartType === "line" || closeOnly;
    const endsFlat = bars.length > 0 && isFlatBar(bars[bars.length - 1]);
    const ohlcOf = (rows: EnrichedBar[]) => rows.map((b) => ({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close }));
    let main: ISeriesApi<SeriesType>;
    if (asLine) {
      main = chart.addSeries(LineSeries, { color: "#e6e6e6", lineWidth: 2, priceFormat });
      main.setData(bars.map((b) => ({ time: b.time as UTCTimestamp, value: b.close })));
    } else if (props.chartType === "ohlc") {
      main = chart.addSeries(BarSeries, {
        upColor: UP,
        downColor: DN,
        thinBars: false,
        priceFormat,
        lastValueVisible: !endsFlat,
        priceLineVisible: !endsFlat,
      });
      main.setData(ohlcOf(bars));
    } else {
      main = chart.addSeries(CandlestickSeries, {
        upColor: UP,
        downColor: DN,
        borderUpColor: UP,
        borderDownColor: DN,
        wickUpColor: UP,
        wickDownColor: DN,
        priceFormat,
        lastValueVisible: !endsFlat,
        priceLineVisible: !endsFlat,
      });
      main.setData(ohlcOf(bars));
    }
    if (!asLine && endsFlat) {
      const runs = closeOnlyRuns(bars);
      runs.forEach((run, index) => {
        const lastRun = index === runs.length - 1;
        const closes = chart.addSeries(LineSeries, {
          color: "#e6e6e6",
          lineWidth: 2,
          priceLineVisible: lastRun,
          lastValueVisible: lastRun,
          priceFormat,
        });
        closes.setData(run.map((b) => ({ time: b.time as UTCTimestamp, value: b.close })));
        createSeriesMarkers(closes, run.filter(isFlatBar).map((b) => ({
          time: b.time as UTCTimestamp,
          position: "inBar" as const,
          color: "#e6e6e6",
          shape: "circle" as const,
          size: 2,
        })));
        extraRef.current.push(closes);
      });
    }
    seriesRef.current = main;
    if (props.newsTimes?.length) {
      const marks = bars.flatMap((bar) => {
        const hit = props.newsTimes?.some((time) => Math.abs(time - bar.time) < 36 * 3600);
        return hit ? [{ time: bar.time as UTCTimestamp, position: "aboveBar" as const, color: "#ffb300", shape: "circle" as const, text: "News" }] : [];
      }).slice(-8);
      if (marks.length) createSeriesMarkers(main, marks);
    }

    const hasVolume = bars.some((b) => b.volume > 0);
    if (hasVolume) {
      const vol = chart.addSeries(HistogramSeries, {
        priceFormat: { type: "volume" },
        priceScaleId: "volume",
      });
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.78, bottom: 0 } });
      vol.setData(
        bars.map((b) => ({
          time: b.time as UTCTimestamp,
          value: b.volume,
          color: b.close >= b.open ? "rgba(38,166,154,0.55)" : "rgba(239,83,80,0.55)",
        })),
      );
      extraRef.current.push(vol);
      main.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.24 } });
    } else {
      main.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.06 } });
    }

    const addLine = (values: (number | null)[], color: string, width: 1 | 2 = 2, style?: LineStyle) => {
      const data = bars.flatMap((b, i) => (values[i] == null ? [] : [{ time: b.time as UTCTimestamp, value: values[i] as number }]));
      if (!data.length) return;
      const s = chart.addSeries(LineSeries, {
        color,
        lineWidth: width,
        priceLineVisible: false,
        lastValueVisible: false,
        ...(style != null ? { lineStyle: style } : {}),
      });
      s.setData(data);
      extraRef.current.push(s);
    };

    if (props.show.sma20) addLine(bars.map((b) => b.sma20), SMA20);
    if (props.show.sma50) addLine(bars.map((b) => b.sma50), SMA50);
    if (props.show.sma200) addLine(bars.map((b) => b.sma200), SMA200);
    if (props.show.bb) {
      addLine(bars.map((b) => b.bbUpper), BB, 1);
      addLine(bars.map((b) => b.bbLower), BB, 1);
      addLine(bars.map((b) => b.bbMid), BB, 1, LineStyle.Dotted);
    }
    if (props.show.ichimoku) {
      addLine(bars.map((b) => b.tenkan), "#4dd0e1", 1);
      addLine(bars.map((b) => b.kijun), "#e0e0e0", 1, LineStyle.Dashed);
    }
    if (props.show.session) {
      const stats = sessionStats(bars);
      if (stats) {
        if (stats.previous != null) {
          main.createPriceLine({ price: stats.previous, color: "#90a4ae", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "Prev" });
        }
        main.createPriceLine({ price: stats.high, color: "#26a69a", lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: "High" });
        main.createPriceLine({ price: stats.low, color: "#ef5350", lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: "Low" });
        if (stats.vwap != null) {
          main.createPriceLine({ price: stats.vwap, color: "#ce93d8", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "VWAP" });
        }
      }
    }
    if (props.show.sma200day && intraday && props.payload.sma200Daily != null) {
      main.createPriceLine({
        price: props.payload.sma200Daily,
        color: SMA200,
        lineWidth: 2,
        lineStyle: LineStyle.LargeDashed,
        axisLabelVisible: true,
        title: "200-day SMA",
      });
    }

    let pane = 1;
    if (props.show.rsi) {
      const rsi = chart.addSeries(LineSeries, {
        color: "#ce93d8",
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
        autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
      }, pane);
      rsi.setData(bars.flatMap((b) => (b.rsi14 == null ? [] : [{ time: b.time as UTCTimestamp, value: b.rsi14 }])));
      rsi.createPriceLine({ price: 70, color: DN, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "" });
      rsi.createPriceLine({ price: 30, color: UP, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "" });
      extraRef.current.push(rsi);
      if (props.show.divergence) {
        const marks = findDivergences(bars, "rsi", !intraday).map((d) => ({
          time: d.time2 as UTCTimestamp,
          position: d.kind === "bear" ? ("aboveBar" as const) : ("belowBar" as const),
          color: d.kind === "bear" ? DN : UP,
          shape: d.kind === "bear" ? ("arrowDown" as const) : ("arrowUp" as const),
          text: d.kind === "bear" ? "bear" : "bull",
        }));
        createSeriesMarkers(rsi, marks);
      }
      pane += 1;
    }
    if (props.show.stoch) {
      const k = chart.addSeries(LineSeries, {
        color: "#4fc3f7",
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
        autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
      }, pane);
      const d = chart.addSeries(LineSeries, {
        color: "#ff8a65",
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      }, pane);
      k.setData(bars.flatMap((b) => (b.stochK == null ? [] : [{ time: b.time as UTCTimestamp, value: b.stochK }])));
      d.setData(bars.flatMap((b) => (b.stochD == null ? [] : [{ time: b.time as UTCTimestamp, value: b.stochD }])));
      k.createPriceLine({ price: 80, color: DN, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "" });
      k.createPriceLine({ price: 20, color: UP, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "" });
      extraRef.current.push(k, d);
      pane += 1;
    }
    if (props.show.macd) {
      const hist = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane);
      const line = chart.addSeries(LineSeries, { color: "#42a5f5", lineWidth: 2, priceLineVisible: false, lastValueVisible: false }, pane);
      const signal = chart.addSeries(LineSeries, { color: SMA20, lineWidth: 1, priceLineVisible: false, lastValueVisible: false }, pane);
      hist.setData(bars.flatMap((b) => (b.macdHist == null ? [] : [{ time: b.time as UTCTimestamp, value: b.macdHist, color: b.macdHist >= 0 ? "rgba(38,166,154,0.8)" : "rgba(239,83,80,0.8)" }])));
      line.setData(bars.flatMap((b) => (b.macd == null ? [] : [{ time: b.time as UTCTimestamp, value: b.macd }])));
      signal.setData(bars.flatMap((b) => (b.macdSignal == null ? [] : [{ time: b.time as UTCTimestamp, value: b.macdSignal }])));
      extraRef.current.push(hist, line, signal);
      pane += 1;
    }

    if (props.cot && props.cot.bars.length) {
      const cotLine = chart.addSeries(LineSeries, {
        color: "#ffb300",
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
      }, pane);
      cotLine.setData(props.cot.bars.map((bar) => ({ time: bar.time as UTCTimestamp, value: bar.close })));
      extraRef.current.push(cotLine);
      pane += 1;
    }

    const panes = chart.panes();
    if (panes[0]) panes[0].setStretchFactor(props.compact ? 6 : 3.4);
    for (let i = 1; i < panes.length; i++) panes[i].setStretchFactor(props.compact ? 0.45 : 1);

    if (props.compare.length && bars.length) {
      const from = bars[0].time;
      const to = bars[bars.length - 1].time;
      const mainPct = percentLine(bars.map((b) => ({ time: b.time, close: b.close })), from, to);
      const mainLine = chart.addSeries(LineSeries, {
        color: "rgba(230,230,230,0.85)",
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        priceScaleId: "compare",
        priceLineVisible: false,
        lastValueVisible: false,
        priceFormat: { type: "custom", formatter: (v: number) => `${v.toFixed(1)}%` },
      });
      mainLine.setData(mainPct);
      extraRef.current.push(mainLine);
      for (const c of props.compare) {
        const s = chart.addSeries(LineSeries, {
          color: c.color,
          lineWidth: 2,
          priceScaleId: "compare",
          priceLineVisible: false,
          lastValueVisible: true,
          priceFormat: { type: "custom", formatter: (v: number) => `${v.toFixed(1)}%` },
        });
        s.setData(percentLine(stepOnto(bars, c.bars), from, to));
        extraRef.current.push(s);
      }
      chart.priceScale("compare").applyOptions({ visible: true, borderColor: "#2a2f3a" });
    }

    const presetSpan = props.rangePreset && bars.length
      ? bars[bars.length - 1].time - rangeStart(bars[bars.length - 1].time, props.rangePreset)
      : null;
    const span = presetSpan ?? previousSpan;
    const window = span != null ? logicalWindow(bars.map((b) => b.time), span) : null;
    if (window) chart.timeScale().setVisibleLogicalRange(window);
    else if (preserve) chart.timeScale().setVisibleLogicalRange(preserve);
    else {
      const n = bars.length;
      const view = Math.min(170, n);
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - view), to: n + 4 });
    }
    requestAnimationFrame(() => {
      echoRef.current = false;
      paint(chart);
    });
  }, [props.payload, props.chartType, props.logScale, props.show, props.compare, props.rangePreset, props.newsTimes, props.cot, chartReady]);

  useEffect(() => {
    draftRef.current = [];
  }, [props.tool]);

  useEffect(() => {
    const chart = chartRef.current;
    if (chart) paint(chart);
  }, [props.drawings, props.tool, props.selectedId, props.show.bb, props.show.ichimoku, props.show.divergence]);

  function paint(chart: IChartApi) {
    const canvas = canvasRef.current;
    const series = seriesRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !series || !wrap) return;
    const plotW = chart.timeScale().width();
    const box = pricePaneBox(wrap, plotW);
    const gutter = Math.max(0, wrap.clientWidth - box.left - box.width);
    const full = box.width + gutter;
    canvas.style.left = `${box.left}px`;
    canvas.style.top = `${box.top}px`;
    canvas.style.width = `${full}px`;
    canvas.style.height = `${box.height}px`;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(full * dpr));
    canvas.height = Math.max(1, Math.round(box.height * dpr));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bars = barsRef.current;
    const times = bars.map((b) => b.time);
    const p = propsRef.current;
    const live = liveRef.current;
    const shown = live ? { ...p, drawings: p.drawings.map((d) => (d.id === live.id ? live : d)) } : p;
    const scene = buildScene(chart, series, times, box.width, full, box.height, shown, draftRef.current, cursorRef.current);
    renderScene(ctx, scene);
  }

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !props.syncRange) return;
    const current = chart.timeScale().getVisibleRange();
    if (
      current &&
      typeof current.from === "number" &&
      typeof current.to === "number" &&
      Math.abs(current.from - props.syncRange.from) < 1 &&
      Math.abs(current.to - props.syncRange.to) < 1
    ) {
      return;
    }
    echoRef.current = true;
    try {
      chart.timeScale().setVisibleRange({
        from: props.syncRange.from as UTCTimestamp,
        to: props.syncRange.to as UTCTimestamp,
      });
    } catch {
      echoRef.current = false;
      return;
    }
    requestAnimationFrame(() => {
      echoRef.current = false;
    });
  }, [props.syncRange, chartReady]);

  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;
    if (props.syncTime == null) return;
    const bars = barsRef.current;
    let best: EnrichedBar | null = null;
    let dist = Infinity;
    for (const bar of bars) {
      const d = Math.abs(bar.time - props.syncTime);
      if (d < dist) {
        dist = d;
        best = bar;
      }
    }
    if (!best || dist > 3 * 86_400) return;
    echoRef.current = true;
    chart.setCrosshairPosition(best.close, best.time as UTCTimestamp, series);
    requestAnimationFrame(() => {
      echoRef.current = false;
    });
  }, [props.syncTime, chartReady]);

  function handleMove(param: MouseEventParams) {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const bars = barsRef.current;
    if (!chart || !series || echoRef.current) return;
    if (param.paneIndex != null && param.paneIndex !== 0) {
      cursorRef.current = null;
      return;
    }
    const point = eventPoint(param, chart, series, bars);
    cursorRef.current = point;
    if (typeof param.logical === "number") {
      const i = Math.round(param.logical);
      const bar = i >= 0 && i < bars.length ? bars[i] : null;
      propsRef.current.onHover(bar);
      propsRef.current.onSyncTime?.(bar ? bar.time : null);
    } else {
      propsRef.current.onHover(null);
      propsRef.current.onSyncTime?.(null);
    }
    if (draftRef.current.length) paint(chart);
  }

  function handleClick(param: MouseEventParams) {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const bars = barsRef.current;
    const p = propsRef.current;
    if (!chart || !series || (param.paneIndex != null && param.paneIndex !== 0)) return;
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    if (p.tool !== "cursor" && p.tool !== "erase") return;
    const point = eventPoint(param, chart, series, bars);
    if (!point || !param.point) return;
    const times = bars.map((b) => b.time);
    const box = pricePaneBox(wrapRef.current!, chart.timeScale().width());
    const scene = buildScene(chart, series, times, box.width, box.width, box.height, p, draftRef.current, point);

    if (p.tool === "cursor" || p.tool === "erase") {
      const id = hitTest(scene, param.point.x, param.point.y);
      if (p.tool === "erase") {
        if (id) p.onDrawingsChange(p.drawings.filter((d) => d.id !== id));
      } else p.onSelect(id);
    }
  }

  function plotBox(): { left: number; top: number; width: number; height: number } | null {
    const wrap = wrapRef.current;
    const chart = chartRef.current;
    if (!wrap || !chart) return null;
    return pricePaneBox(wrap, chart.timeScale().width());
  }

  function localPoint(e: { clientX: number; clientY: number }): { x: number; y: number } | null {
    const wrap = wrapRef.current;
    const box = plotBox();
    if (!wrap || !box) return null;
    const rect = wrap.getBoundingClientRect();
    const x = e.clientX - rect.left - box.left;
    const y = e.clientY - rect.top - box.top;
    if (x < 0 || y < 0 || x > box.width || y > box.height) return null;
    return { x, y };
  }

  function pointerToPrice(x: number, y: number): Point | null {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const bars = barsRef.current;
    if (!chart || !series || !bars.length) return null;
    const price = series.coordinateToPrice(y);
    if (price == null || !Number.isFinite(price)) return null;
    const logical = chart.timeScale().coordinateToLogical(x);
    if (logical == null) return null;
    const time = snappedTime(bars, timeForIndex(bars.map((b) => b.time), logical as number));
    if (!propsRef.current.magnet) return { time, price };
    const bar = nearestBar(bars, time);
    if (!bar) return { time, price };
    return { time: bar.time, price: magnetToBar(price, bar) };
  }

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    const loc = localPoint(e);
    if (!loc) return;
    const p = propsRef.current;
    const point = pointerToPrice(loc.x, loc.y);
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;
    const times = barsRef.current.map((b) => b.time);
    const box = plotBox();
    if (!box) return;
    const scene = buildScene(chart, series, times, box.width, box.width, box.height, p, draftRef.current, point);
    const slop = window.matchMedia?.("(pointer: coarse)").matches ? 18 : 12;
    if (p.tool === "cursor" || p.tool === "erase") {
      const handle = p.tool === "cursor" ? hitHandle(scene, loc.x, loc.y, slop) : null;
      if (handle) {
        e.preventDefault();
        e.stopPropagation();
        suppressClick.current = true;
        pressRef.current = { x: loc.x, y: loc.y, pointerId: e.pointerId, drag: handle };
        e.currentTarget.setPointerCapture(e.pointerId);
        p.onSelect(handle.id);
        return;
      }
      const id = hitTest(scene, loc.x, loc.y);
      if (p.tool === "erase") {
        if (!id) return;
        e.preventDefault();
        e.stopPropagation();
        p.onDrawingsChange(p.drawings.filter((d) => d.id !== id));
        return;
      }
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      suppressClick.current = true;
      p.onSelect(id);
      if (p.drawings.some((d) => d.id === id && d.type === "hline")) {
        pressRef.current = { x: loc.x, y: loc.y, pointerId: e.pointerId, drag: { id, handle: "price" } };
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      return;
    }
    if (!point) return;
    e.preventDefault();
    e.stopPropagation();
    suppressClick.current = true;
    pressRef.current = { x: loc.x, y: loc.y, pointerId: e.pointerId, drag: null };
    e.currentTarget.setPointerCapture(e.pointerId);
    cursorRef.current = point;
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const loc = localPoint(e);
    const chart = chartRef.current;
    if (!loc || !chart) return;
    const point = pointerToPrice(loc.x, loc.y);
    cursorRef.current = point;
    const press = pressRef.current;
    if (press?.drag && point) {
      e.preventDefault();
      e.stopPropagation();
      const p = propsRef.current;
      const current = liveRef.current ?? p.drawings.find((d) => d.id === press.drag!.id);
      if (!current) return;
      liveRef.current = moveDrawing(current, press.drag.handle, point, barsRef.current.map((b) => b.time));
      paint(chart);
      return;
    }
    if (propsRef.current.tool !== "cursor" && propsRef.current.tool !== "erase") paint(chart);
  }

  function onPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    const press = pressRef.current;
    pressRef.current = null;
    const chart = chartRef.current;
    if (press?.drag) {
      const live = liveRef.current;
      liveRef.current = null;
      if (live) {
        const p = propsRef.current;
        p.onDrawingsChange(p.drawings.map((d) => (d.id === live.id ? live : d)));
      }
      if (chart) paint(chart);
      return;
    }
    if (!press || propsRef.current.tool === "cursor" || propsRef.current.tool === "erase") return;
    const loc = localPoint(e);
    const point = loc ? pointerToPrice(loc.x, loc.y) : cursorRef.current;
    if (!point) return;
    placePoint(point);
    if (chart) paint(chart);
  }

  function placePoint(point: Point) {
    const p = propsRef.current;
    const colored = <T extends Drawing>(d: T): T => (p.ink ? { ...d, color: p.ink } : d);
    if (p.tool === "hline") {
      const id = newId();
      p.onDrawingsChange([...p.drawings, colored({ id, type: "hline", price: point.price })]);
      p.onSelect(id);
      p.onStatus(null);
      return;
    }
    if (p.tool === "avwap") {
      const bars = barsRef.current;
      if (!bars.some((b) => b.volume > 0)) {
        p.onStatus("No volume on this symbol, so anchored VWAP cannot be computed.");
        return;
      }
      const existing = p.drawings.filter((d) => d.type === "avwap");
      const slot: 1 | 2 = existing.some((d) => d.type === "avwap" && d.slot === 1) && !existing.some((d) => d.type === "avwap" && d.slot === 2) ? 2 : 1;
      const rest = p.drawings.filter((d) => !(d.type === "avwap" && d.slot === slot));
      p.onDrawingsChange([...rest, { id: newId(), type: "avwap", time: snappedTime(bars, point.time), slot }]);
      p.onStatus(slot === 1 ? "VWAP anchor 1 set. Tap another bar for a second anchor." : "Second VWAP anchor set.");
      return;
    }
    if (p.tool === "channel" && draftRef.current.length === 2) {
      const [a, b] = draftRef.current;
      const offset = channelOffset(a, b, point, barsRef.current.map((bar) => bar.time));
      draftRef.current = [];
      cursorRef.current = null;
      const id = newId();
      p.onDrawingsChange([...p.drawings, colored({ id, type: "channel", a, b, offset, extend: p.extend })]);
      p.onSelect(id);
      p.onStatus(null);
      return;
    }
    const need = p.tool === "pitchfork" ? 3 : 2;
    const next = [...draftRef.current, point];
    if (next.length < need || (p.tool === "channel" && next.length === 2)) {
      draftRef.current = next;
      p.onStatus(p.tool === "pitchfork" ? `Pivot ${next.length} of 3 set.` : p.tool === "channel" && next.length === 2 ? "Drag to set the channel width." : "First point set. Tap the second.");
      return;
    }
    draftRef.current = [];
    cursorRef.current = null;
    const id = newId();
    if (p.tool === "trend") p.onDrawingsChange([...p.drawings, colored({ id, type: "trend", a: next[0], b: next[1], extend: p.extend })]);
    else if (p.tool === "fib") p.onDrawingsChange([...p.drawings, colored({ id, type: "fib", a: next[0], b: next[1] })]);
    else if (p.tool === "pitchfork" && next[2]) p.onDrawingsChange([...p.drawings, colored({ id, type: "pitchfork", a: next[0], b: next[1], c: next[2] })]);
    else return;
    p.onSelect(id);
    p.onStatus(null);
  }

  return (
    <div
      className={`chart-wrap${props.tool === "cursor" || props.tool === "erase" ? "" : " drawing"}`}
      ref={wrapRef}
      onPointerDownCapture={onPointerDown}
      onPointerMoveCapture={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <canvas ref={canvasRef} className="draw-layer" />
    </div>
  );
}

function buildScene(
  chart: IChartApi,
  series: ISeriesApi<SeriesType>,
  times: number[],
  plotWidth: number,
  fullWidth: number,
  height: number,
  p: Props,
  draft: Point[],
  cursor: Point | null,
): DrawScene {
  const bars = p.payload.bars;
  const xOfTime = (time: number) => {
    const direct = chart.timeScale().timeToCoordinate(time as UTCTimestamp);
    if (direct != null) return direct as number;
    const x = chart.timeScale().logicalToCoordinate(indexForTime(times, time) as Logical);
    return x == null ? null : (x as number);
  };
  const yOfPrice = (price: number) => {
    const y = series.priceToCoordinate(price);
    return y == null ? null : (y as number);
  };
  const avwap: AvwapPath[] = [];
  for (const d of p.drawings) {
    if (d.type !== "avwap") continue;
    const path = anchoredVwap(bars, d.time);
    if (path) avwap.push({ id: d.id, slot: d.slot, pts: path });
  }
  let cloud: CloudSeg[] | null = null;
  if (p.show.ichimoku && bars.length) {
    cloud = [];
    for (let i = 0; i < bars.length; i++) {
      const j = i + 26;
      cloud.push({ time: timeForIndex(times, j), a: bars[i].spanA, b: bars[i].spanB });
    }
  }
  const divergences: DrawScene["divergences"] = [];
  if (p.show.divergence) {
    const daily = p.payload.timeframe === "1d" || p.payload.timeframe === "1w";
    const all: Divergence[] = [...findDivergences(bars, "rsi", daily), ...findDivergences(bars, "stoch", daily)];
    for (const d of all) {
      divergences.push({
        kind: d.kind,
        time1: d.time1,
        time2: d.time2,
        price1: d.price1,
        price2: d.price2,
        label: `${d.kind} ${d.osc}`,
      });
    }
  }
  return {
    width: fullWidth,
    height,
    plotWidth,
    hitSlop: typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches ? 16 : 8,
    times,
    xOfTime,
    yOfPrice,
    drawings: p.drawings,
    selectedId: p.selectedId,
    draft,
    cursor,
    tool: p.tool,
    avwap,
    bb: p.show.bb ? bars.filter((b) => b.bbUpper != null && b.bbLower != null).map((b) => ({ time: b.time, upper: b.bbUpper as number, lower: b.bbLower as number })) : null,
    cloud,
    divergences,
    marks: p.payload.splice?.marks ?? [],
    decimals: guessDecimals(p.payload),
  };
}

function eventPoint(param: MouseEventParams, chart: IChartApi, series: ISeriesApi<SeriesType>, bars: EnrichedBar[]): Point | null {
  if (!param.point || !bars.length) return null;
  const price = series.coordinateToPrice(param.point.y);
  if (price == null) return null;
  const logical = param.logical ?? chart.timeScale().coordinateToLogical(param.point.x);
  if (logical == null) return null;
  const times = bars.map((b) => b.time);
  const time = timeForIndex(times, logical as number);
  return { time: snappedTime(bars, time), price };
}

function nearestBar(bars: EnrichedBar[], time: number): EnrichedBar | null {
  if (!bars.length) return null;
  let best = bars[0];
  let dist = Math.abs(best.time - time);
  for (const bar of bars) {
    const next = Math.abs(bar.time - time);
    if (next < dist) {
      dist = next;
      best = bar;
    }
  }
  return best;
}

function snappedTime(bars: EnrichedBar[], time: number): number {
  if (!bars.length) return time;
  if (time <= bars[0].time) return bars[0].time;
  if (time >= bars[bars.length - 1].time) return time;
  let best = bars[0].time;
  let bestD = Infinity;
  for (const b of bars) {
    const d = Math.abs(b.time - time);
    if (d < bestD) {
      bestD = d;
      best = b.time;
    }
  }
  return best;
}

function dedupe(bars: EnrichedBar[]): EnrichedBar[] {
  const out: EnrichedBar[] = [];
  for (const b of bars) {
    if (!out.length || b.time > out[out.length - 1].time) out.push(b);
    else if (b.time === out[out.length - 1].time) out[out.length - 1] = b;
  }
  return out;
}

/** Hold a daily overlay flat across the intraday bars instead of drawing one long diagonal. */
function stepOnto(main: { time: number; close: number }[], overlay: { time: number; close: number }[]): { time: number; close: number }[] {
  if (main.length < 2 || overlay.length < 2) return overlay;
  const mainSpan = Math.min(10, main.length - 1);
  const overlaySpan = Math.min(5, overlay.length - 1);
  const mainStep = (main[mainSpan].time - main[0].time) / mainSpan;
  const overlayStep = (overlay[overlaySpan].time - overlay[0].time) / overlaySpan;
  if (!(overlayStep > mainStep * 4 && mainStep < 6 * 3600)) return overlay;
  let j = 0;
  const out: { time: number; close: number }[] = [];
  for (const bar of main) {
    while (j + 1 < overlay.length && overlay[j + 1].time <= bar.time) j += 1;
    if (overlay[j].time <= bar.time) out.push({ time: bar.time, close: overlay[j].close });
  }
  return out.length ? out : overlay;
}

function percentLine(bars: { time: number; close: number }[], from: number, to: number): { time: UTCTimestamp; value: number }[] {
  const window = bars.filter((b) => b.time >= from && b.time <= to && b.close);
  if (!window.length || !window[0].close) return [];
  const base = window[0].close;
  return window.map((b) => ({ time: b.time as UTCTimestamp, value: (b.close / base - 1) * 100 }));
}

function guessDecimals(payload: OhlcResponse): number {
  const last = payload.lastPrice ?? payload.bars[payload.bars.length - 1]?.close;
  if (payload.units === "USD/t" || (last != null && last >= 1000 && (payload.units === "index" || payload.units === "USD/t"))) {
    return payload.units === "USD/t" ? 0 : 2;
  }
  if (payload.pence) return 2;
  if (last != null && last < 5) return 4;
  if (last != null && last < 50) return 3;
  return 2;
}

function pricePaneBox(container: HTMLElement, plotWidth: number): { left: number; top: number; width: number; height: number } {
  const root = container.getBoundingClientRect();
  let best: DOMRect | null = null;
  for (const td of container.querySelectorAll("td")) {
    const r = td.getBoundingClientRect();
    if (r.height > 40 && Math.abs(r.width - plotWidth) < 4) {
      if (!best || r.top < best.top) best = r;
    }
  }
  if (!best) return { left: 0, top: 0, width: plotWidth, height: Math.max(40, container.clientHeight - 28) };
  return { left: best.left - root.left, top: best.top - root.top, width: best.width, height: best.height };
}
