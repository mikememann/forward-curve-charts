/**
 * Watchlist and forward curves.
 *
 * Add a market by appending one object to `markets`. The chart, sidebar,
 * and /api/markets pick it up from here — nothing else needs editing.
 *
 * Futures: set `contract` and leave `ticker` unset. The active month is
 * resolved by the expiry rule (see ContractSpec) so the default rolls
 * forward on its own. `continuous` is the optional Yahoo back-adjusted
 * series (the "=F" ticker); it is never the default for the contracts
 * below because those series jump at rolls.
 *
 * Prices are Yahoo's native units. Nothing is rescaled to IG points.
 * A market with `igEpic` can also show IG's own points, labelled separately.
 */
import type { SourceChain } from "@/lib/types";
import { WHPREM_NOTE } from "@/lib/whprem";

export const GROUPS = [
  "Energy",
  "FX",
  "Metals",
  "Softs/Grains",
  "Equities/Indices",
  "LSEG · Main",
  "LSEG · Cocoa",
  "LSEG · CFTC",
  "LSEG · Macro",
  "LSEG · Bonds",
  "LSEG · Shipping",
] as const;
export type MarketGroup = (typeof GROUPS)[number];
export type AssetClass = "future" | "fx" | "equity" | "index" | "macro";
export type SourceKind =
  | "yahoo"
  | "fred"
  | "boe"
  | "bundesbank"
  | "cftc"
  | "worldbank"
  | "energycharts"
  | "elexon"
  | "portwatch"
  | "agsi"
  | "ice"
  | "splice"
  | "euronext"
  | "special";

/**
 * ICE charting data is free to view for personal use.
 * It is not licensed for redistribution.
 */
export const ICE_LICENCE = "ICE: free to view, personal use, not for redistribution";
export type Exactness = "exact" | "near-exact" | "proxy";
export type NativeFrequency = "15m" | "30m" | "1h" | "1d" | "1w" | "1mo";

export interface ContractSpec {
  /** Yahoo root, e.g. "BZ", "ZW", "CC". */
  root: string;
  /** Yahoo venue suffix, e.g. "NYM", "CBT", "NYB", "CMX". */
  venue: string;
  /**
   * Delivery months this contract lists, as futures month codes
   * (F G H J K M N Q U V X Z = Jan … Dec).
   */
  months: string;
  /**
   * The contract stops being the default chart month on
   * `expiryDay` of (delivery month + expiryMonthOffset).
   * Brent uses -2: it leaves the board about two months before delivery.
   * 0 means it rolls inside the delivery month.
   */
  expiryMonthOffset: number;
  expiryDay: number;
  /**
   * Ignore a contract that expires sooner than this many days, so a
   * thin front month (December corn, December cocoa) is not the chart
   * default. The forward curve still lists it.
   */
  minDaysToExpiry?: number;
}

/** Charting product/hub ids from the ICE product-guide spec. The spec id is not the charting product id. */
export interface IceProduct {
  specId: number;
  productId: number;
  hubId: number;
  /** On-screen label, including the unit. */
  label: string;
  /** Yahoo market shown as an optional true-OHLC comparison. Different contract and units. */
  compareMarketId?: string;
  compareLabel?: string;
}

/** Previous stand-in, used only when the ICE charting request fails. */
export type IceFallback =
  | { kind: "yahoo"; contract: ContractSpec; units: string; note: string; ticker?: string }
  | { kind: "fred"; seriesId: string; nativeFrequency: NativeFrequency; units: string; note: string };

export interface CurveConfig {
  /** Shown under the curve. Say what is missing — do not paper over gaps. */
  note: string;
  /** How many listed months to request, starting at the front. */
  count?: number;
  /** Euronext root when the curve is the live settlement board, not Yahoo. */
  euronext?: "EBM" | "EMA" | "ECO";
  /**
   * Contract list for the curve when it differs from `contract`
   * (TTF has no single chart contract). minDaysToExpiry is ignored:
   * the curve shows every listed month, including ones Yahoo skips.
   */
  spec?: ContractSpec;
}

export interface Market {
  id: string;
  name: string;
  group: MarketGroup;
  /** Display unit. Yahoo's quoting unit, not an IG point. */
  units: string;
  assetClass: AssetClass;
  /** Fixed Yahoo ticker. Omit when `contract` supplies the symbol. */
  ticker?: string;
  /** Quote card symbol when it is not the chart series. */
  quoteTicker?: string;
  /** Unit for that quote card. The chart keeps `units`. */
  quoteUnits?: string;
  contract?: ContractSpec;
  /** Back-adjusted continuous Yahoo series, offered as a chart option. */
  continuous?: string;
  /** Open on the continuous series (gold spot proxy) rather than one month. */
  preferContinuous?: boolean;
  /** Shown as a permanent on-screen warning. */
  proxyNote?: string;
  /** LSE quotes: show "p" and do not divide by 100. */
  pence?: boolean;
  /** Day change versus the 22:00 Europe/London FX close. */
  fxClose22?: boolean;
  /**
   * If the last bar is more than one London business day behind,
   * the price is shown as n/a with the last-updated date.
   */
  hideStale?: boolean;
  decimals?: number;
  curve?: CurveConfig;
  /** Where the bars come from. Defaults to Yahoo. */
  source?: SourceKind;
  /** Adapter series id (FRED id, BoE code, CFTC code, World Bank column, …). */
  seriesId?: string;
  licence?: string;
  attribution?: string;
  exactness?: Exactness;
  /** LSEG RIC, when this row comes from the Workspace layout. */
  ric?: string;
  /** Factual note that is not a proxy warning (month mapping, missing history). */
  infoNote?: string;
  /** Yahoo publishes no intraday bars. Finer timeframes fall back to daily with a warning. */
  dailyOnly?: boolean;
  /** Yahoo publishes no daily history. Daily and weekly requests are refused. */
  intradayOnly?: boolean;
  /** Also list this market under an LSEG panel, in addition to `group`. */
  alsoIn?: MarketGroup;
  /** Observation step of the source. */
  nativeFrequency?: NativeFrequency;
  /** Server env var required before this series is fetched. Off when unset. */
  requiresEnv?: string;
  delayNote?: string;
  /** IG epic for the read-only price history. Absent when IG does not list the market. */
  igEpic?: string;
  /** Second IG epic, kept for reference. The chart uses `igEpic`. */
  igEpicAlt?: string;
  /**
   * Which feed to try first. IG points are not stitched onto the free series.
   * Weekly and long daily history follow `history`.
   */
  sourceChain?: SourceChain;
  /** ICE charting product. `source` must be "ice". */
  ice?: IceProduct;
  /** Labelled stand-in when the ICE request fails. UK wheat has none. */
  iceFallback?: IceFallback;
}

/** IG true-OHLC candles first. Weekly and long daily history stay on the free feed. */
export const IG_THEN_FREE: SourceChain = {
  candles: ["ig", "free"],
  history: ["free"],
};

export interface UnavailableSeries {
  id: string;
  name: string;
  group: MarketGroup;
  ric?: string;
  /** Shown on the row and in the panel. No series is fetched. */
  reason: string;
  licence?: string;
}

const ALL_MONTHS = "FGHJKMNQUVXZ";

export const markets: Market[] = [
  {
    id: "brent",
    name: "Brent",
    group: "Energy",
    units: "USD/bbl",
    assetClass: "future",
    decimals: 2,
    ticker: "ICE:B",
    source: "ice",
    ice: {
      specId: 219,
      productId: 254,
      hubId: 403,
      label: "ICE Brent, delayed, close-based, USD/bbl",
    },
    iceFallback: {
      kind: "yahoo",
      contract: { root: "BZ", venue: "NYM", months: ALL_MONTHS, expiryMonthOffset: -2, expiryDay: 15 },
      units: "USD/bbl",
      note: "ICE Brent did not load. This is NYMEX Brent Last Day Financial (BZ) via Yahoo, which cash-settles to ICE Brent. Yahoo's month runs about one month ahead of the ICE screen month.",
    },
    curve: {
      note: "ICE Brent months, USD/bbl, delayed lasts. Months the charting list does not return are absent. Not the NYMEX BZ curve. IG points are a separate series and are not stitched on.",
    },
    alsoIn: "LSEG · Main",
    exactness: "exact",
    ric: "LCOc1",
    licence: ICE_LICENCE,
    attribution: "ICE Futures Europe",
    delayNote: "Delayed. Close-only.",
    infoNote: "ICE Brent futures, delayed, close-based, USD/bbl. The front month skips a contract within 14 days of delivery. Yahoo NYMEX BZ is only the fallback when the ICE list does not answer.",
    igEpic: "CC.D.LCO.USS.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "ttf",
    name: "EU TTF",
    group: "Energy",
    units: "EUR/MWh",
    assetClass: "future",
    decimals: 3,
    ticker: "ICE:TTF",
    source: "ice",
    ice: {
      specId: 27996665,
      productId: 4331,
      hubId: 7979,
      label: "ICE TTF, delayed, close-based, EUR/MWh",
    },
    iceFallback: {
      kind: "yahoo",
      contract: { root: "TTF", venue: "NYM", months: ALL_MONTHS, expiryMonthOffset: 0, expiryDay: 1 },
      ticker: "TTF=F",
      units: "EUR/MWh",
      note: "ICE TTF did not load. Yahoo TTF=F is the continuous stand-in, not the ICE screen month.",
    },
    hideStale: true,
    curve: {
      count: 12,
      note: "IG bid/offer midpoints for the twelve ICE Endex month slots, divided by 100, in EUR/MWh. When IG does not answer, the curve is the ICE month list. Quarters are omitted. Yahoo TTF=F is not this curve.",
    },
    alsoIn: "LSEG · Main",
    exactness: "exact",
    ric: "TRNLTTFMc1",
    infoNote: "ICE Endex Dutch TTF. The quote is the IG bid/offer midpoint divided by 100 when IG answers, otherwise the ICE front-month last. The chart is the ICE daily settlement. Yahoo TTF=F is only the last fallback.",
    licence: ICE_LICENCE,
    attribution: "ICE Endex",
    // Month0 is the September slot. The quote and curve read Month0–Month11; this field only names the family.
    igEpic: "EN.D.ICETTF.Month0.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "gbpusd",
    name: "GBP/USD",
    group: "FX",
    units: "USD",
    assetClass: "fx",
    decimals: 4,
    ticker: "GBPUSD=X",
    fxClose22: true,
    alsoIn: "LSEG · Macro",
    exactness: "exact",
    ric: "GBP=",
    licence: "Yahoo terms: free to view, personal use, no redistribution",
    attribution: "Yahoo Finance",
    proxyNote:
      "Spot proxy for IG's GBP/USD Dec-26 forward. This is GBPUSD=X (spot), not the forward, and it is not scaled to IG's ×10,000 quote.",
    igEpic: "CF.D.GBPUSD.DEC.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "gbpeur",
    name: "GBP/EUR",
    group: "FX",
    units: "EUR",
    assetClass: "fx",
    decimals: 4,
    ticker: "GBPEUR=X",
    fxClose22: true,
    alsoIn: "LSEG · Macro",
    exactness: "exact",
    ric: "GBPEUR=",
    licence: "Yahoo terms: free to view, personal use, no redistribution",
    attribution: "Yahoo Finance",
    igEpic: "CS.D.GBPEUR.TODAY.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "gbpzar",
    name: "GBP/ZAR",
    group: "FX",
    units: "ZAR",
    assetClass: "fx",
    decimals: 4,
    ticker: "GBPZAR=X",
    fxClose22: true,
    alsoIn: "LSEG · Bonds",
    exactness: "exact",
    ric: "GBPZAR=",
    licence: "Yahoo terms: free to view, personal use, no redistribution",
    attribution: "Yahoo Finance",
    igEpic: "CS.D.GBPZAR.TODAY.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "gbpsek",
    name: "GBP/SEK",
    group: "FX",
    units: "SEK",
    assetClass: "fx",
    decimals: 4,
    ticker: "GBPSEK=X",
    fxClose22: true,
    alsoIn: "LSEG · Macro",
    exactness: "exact",
    ric: "GBPSEK=",
    licence: "Yahoo terms: free to view, personal use, no redistribution",
    attribution: "Yahoo Finance",
  },
  {
    id: "gbpaed",
    name: "GBP/AED",
    group: "FX",
    units: "AED",
    assetClass: "fx",
    decimals: 4,
    ticker: "GBPAED=X",
    fxClose22: true,
    alsoIn: "LSEG · Macro",
    exactness: "exact",
    ric: "GBPAED=",
    licence: "Yahoo terms: free to view, personal use, no redistribution",
    attribution: "Yahoo Finance",
    infoNote:
      "Yahoo GBPAED=X spot. IG's forex list does not include GBP/AED. This is the direct cross, not GBP/USD multiplied by the 3.6725 dirham peg.",
  },
  {
    id: "gold",
    name: "Gold",
    group: "Metals",
    units: "USD/oz",
    assetClass: "future",
    decimals: 2,
    preferContinuous: true,
    continuous: "GC=F",
    contract: { root: "GC", venue: "CMX", months: ALL_MONTHS, expiryMonthOffset: 0, expiryDay: 20 },
    alsoIn: "LSEG · Main",
    exactness: "proxy",
    ric: "XAU=",
    licence: "Yahoo terms: free to view, personal use, no redistribution",
    attribution: "Yahoo Finance",
    proxyNote:
      "COMEX gold futures as a proxy for spot gold. The default series GC=F is Yahoo's continuous contract; it is back-adjusted and is not a spot fix or a single delivery month. XAUUSD=X is not on Yahoo. Switch to the specific contract for a month's actual price.",
    curve: {
      count: 16,
      note: "COMEX gold (GC) via Yahoo. Serial months often have no daily settlement on Yahoo; those points are gaps, not interpolated. Not a spot gold curve.",
    },
    igEpic: "CS.D.USCGC.TODAY.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "cocoa",
    name: "London Cocoa",
    group: "Softs/Grains",
    units: "GBP/t",
    assetClass: "future",
    decimals: 0,
    ticker: "ICE:C",
    source: "ice",
    ice: {
      specId: 37089076,
      productId: 15246,
      hubId: 17450,
      label: "ICE London Cocoa, delayed, close-based, GBP/t",
      compareMarketId: "us-cocoa",
      compareLabel: "NY cocoa OHLC",
    },
    iceFallback: {
      kind: "yahoo",
      contract: { root: "CC", venue: "NYB", months: "HKNUZ", expiryMonthOffset: 0, expiryDay: 15, minDaysToExpiry: 25 },
      units: "USD/t",
      note: "ICE London cocoa did not load. This is the old stand-in: NY ICE cocoa in USD per tonne, not London cocoa in GBP per tonne. It has not been converted with GBPUSD.",
    },
    exactness: "exact",
    ric: "LCCc1",
    licence: ICE_LICENCE,
    attribution: "ICE Futures Europe",
    alsoIn: "LSEG · Cocoa",
    delayNote: "Delayed. Close-only.",
    infoNote: "ICE London Cocoa, delayed, close-based, GBP/t. Front skips a contract whose delivery month starts within 14 days, so Dec 2026 is not the default. NY cocoa (CC, USD/t) is an optional true-OHLC comparison, not this price, and it is not multiplied by GBPUSD. The ICE charting endpoints are undocumented and may change.",
    curve: {
      note: "ICE London cocoa (GBP/t), delayed lasts, including a month the chart has rolled off. Months the list does not return are absent. Not the NY cocoa curve. IG points are a separate series and are not stitched onto this curve.",
    },
    igEpic: "CC.D.LCC.USS.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "wheat",
    name: "Chicago Wheat",
    group: "Softs/Grains",
    units: "USc/bu",
    assetClass: "future",
    decimals: 2,
    contract: { root: "ZW", venue: "CBT", months: "HKNUZ", expiryMonthOffset: 0, expiryDay: 14, minDaysToExpiry: 12 },
    continuous: "ZW=F",
    alsoIn: "LSEG · Main",
    exactness: "exact",
    ric: "Wc1",
    licence: "Yahoo terms: free to view, personal use, no redistribution",
    attribution: "Yahoo Finance",
    curve: {
      count: 10,
      note: "CBOT wheat (ZW) in US cents per bushel. Listed months are Mar, May, Jul, Sep, Dec. Not IG points. The IG series is separate and is not stitched on.",
    },
    igEpic: "CO.D.W.Month1.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "sugar",
    name: "London Sugar No.5",
    group: "Softs/Grains",
    units: "USD/t",
    assetClass: "future",
    decimals: 1,
    ticker: "ICE:W",
    source: "ice",
    ice: {
      specId: 37089080,
      productId: 15249,
      hubId: 17453,
      label: "ICE White Sugar, delayed, close-based, USD/t",
      compareMarketId: "sugar-11",
      compareLabel: "No.11 OHLC",
    },
    iceFallback: {
      kind: "yahoo",
      contract: { root: "SB", venue: "NYB", months: "HKNV", expiryMonthOffset: -1, expiryDay: 15 },
      units: "USc/lb",
      note: "ICE white sugar did not load. This is the old stand-in: NY raw sugar No.11 in US cents per pound, not London No.5 in USD per tonne.",
    },
    exactness: "exact",
    ric: "LSUc1",
    licence: "IG historical prices, read-only, personal view. ICE curve data: free to view, not for redistribution.",
    attribution: "IG daily candles; ICE Futures Europe for the curve and the white-premium settlement",
    alsoIn: "LSEG · Main",
    delayNote: "IG daily candles. Read-only.",
    infoNote: "Daily candles are IG's open, high, low and close for CC.D.LSU.USS.IP, in dollars per tonne, the same quote as the IG row. Older ICE settlement closes are not mixed in. The white premium still uses the ICE settlement, not this candle's close.",
    curve: {
      note: "ICE white sugar No.5 (USD/t), delayed lasts. Months the charting list does not return are absent. Not NY sugar No.11. IG points are not stitched onto this curve.",
    },
    igEpic: "CC.D.LSU.USS.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "whprem",
    name: "Sugar white premium",
    group: "Softs/Grains",
    units: "USD/t",
    assetClass: "future",
    decimals: 2,
    ticker: "WHPREM",
    dailyOnly: true,
    exactness: "exact",
    ric: "S)WHprem",
    alsoIn: "LSEG · Main",
    licence: "ICE and Yahoo: free to view for personal analysis, not for redistribution",
    attribution: "ICE Futures Europe No.5; Yahoo Finance No.11",
    infoNote: WHPREM_NOTE,
  },
  {
    id: "corn",
    name: "Corn",
    group: "Softs/Grains",
    units: "USc/bu",
    assetClass: "future",
    decimals: 2,
    contract: { root: "ZC", venue: "CBT", months: "HKNUZ", expiryMonthOffset: 0, expiryDay: 14, minDaysToExpiry: 25 },
    continuous: "ZC=F",
    alsoIn: "LSEG · Main",
    exactness: "exact",
    ric: "Cc1",
    licence: "Yahoo terms: free to view, personal use, no redistribution",
    attribution: "Yahoo Finance",
    curve: {
      count: 10,
      note: "CBOT corn (ZC) in US cents per bushel. The chart defaults to the next liquid month (December is skipped once it is inside 25 days of expiry). The curve still includes December when Yahoo quotes it. IG points are not stitched on.",
    },
    igEpic: "CC.D.C.USS.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "ftse",
    name: "FTSE 100",
    group: "Equities/Indices",
    units: "index",
    assetClass: "index",
    decimals: 2,
    ticker: "^FTSE",
    alsoIn: "LSEG · Macro",
    exactness: "exact",
    ric: ".FTSE",
    licence: "Yahoo terms: free to view, personal use, no redistribution",
    attribution: "Yahoo Finance",
    igEpic: "IX.D.FTSE.DAILY.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "nvda",
    name: "NVIDIA",
    group: "Equities/Indices",
    units: "USD",
    assetClass: "equity",
    decimals: 2,
    ticker: "NVDA",
    igEpic: "UC.D.NVDA.DAILY.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "bp",
    name: "BP",
    group: "Equities/Indices",
    units: "p",
    assetClass: "equity",
    decimals: 2,
    ticker: "BP.L",
    pence: true,
    alsoIn: "LSEG · Cocoa",
    exactness: "exact",
    ric: "BP.L",
    licence: "Yahoo terms: free to view, personal use, no redistribution",
    attribution: "Yahoo Finance",
    igEpic: "KA.D.BP.DAILY.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "tesco",
    name: "Tesco",
    group: "Equities/Indices",
    units: "p",
    assetClass: "equity",
    decimals: 2,
    ticker: "TSCO.L",
    pence: true,
    alsoIn: "LSEG · Cocoa",
    exactness: "exact",
    ric: "TSCO.L",
    licence: "Yahoo terms: free to view, personal use, no redistribution",
    attribution: "Yahoo Finance",
    igEpic: "KA.D.TSCO.DAILY.IP",
    sourceChain: IG_THEN_FREE,
  },
  {
    id: "vrtx",
    name: "Vertex",
    group: "Equities/Indices",
    units: "USD",
    assetClass: "equity",
    decimals: 2,
    ticker: "VRTX",
    igEpic: "UD.D.VRTX.DAILY.IP",
    sourceChain: IG_THEN_FREE,
  },
];

/**
 * Forward curves that are not on the IG watchlist. Watchlist futures carry
 * their curve on the market object above.
 */
export interface ExtraCurve {
  id: string;
  name: string;
  units: string;
  decimals: number;
  spec: ContractSpec;
  count?: number;
  note: string;
}

export const extraCurves: ExtraCurve[] = [
  {
    id: "hh",
    name: "Henry Hub",
    units: "USD/MMBtu",
    decimals: 3,
    count: 18,
    spec: { root: "NG", venue: "NYM", months: ALL_MONTHS, expiryMonthOffset: 0, expiryDay: 25 },
    note: "NYMEX Henry Hub natural gas (NG), USD per MMBtu. This is not EU TTF. Reference curve only. Months Yahoo skips are gaps.",
  },
];
