export type Tool = "cursor" | "hline" | "trend" | "channel" | "fib" | "pitchfork" | "avwap" | "erase";

export type ChartType = "candle" | "line" | "ohlc";

export type SeriesMode = "contract" | "continuous";

export interface IndicatorToggles {
  sma20: boolean;
  sma50: boolean;
  sma200: boolean;
  sma200day: boolean;
  bb: boolean;
  rsi: boolean;
  stoch: boolean;
  macd: boolean;
  ichimoku: boolean;
  divergence: boolean;
}

export const DEFAULT_TOGGLES: IndicatorToggles = {
  sma20: true,
  sma50: true,
  sma200: true,
  sma200day: true,
  bb: true,
  rsi: true,
  stoch: true,
  macd: false,
  ichimoku: false,
  divergence: false,
};

export const TOOL_HINT: Record<Tool, string> = {
  cursor: "Drag to pan, scroll to zoom. Click a drawing to select it. Drag a handle to move it. Delete removes it.",
  hline: "Tap a price. The level is labelled on the price axis. Esc returns to the pointer.",
  trend: "Tap two points. Extend continues the line to the right.",
  channel: "Tap two points, then drag to set the parallel width.",
  fib: "Tap the start of the swing, then the end. 0% is the second point.",
  pitchfork: "Tap three pivots: the base, then the two sides.",
  avwap: "Click a bar to anchor VWAP. A second click adds another anchor. Needs volume.",
  erase: "Click a drawing to delete it.",
};
