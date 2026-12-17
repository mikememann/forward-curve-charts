/** One Google News search shared by the markets that are the same story. */
export interface NewsFeed {
  id: string;
  group: "Energy" | "Ags" | "FX" | "Equities" | "Macro";
  query: string;
  markets: { id: string; name: string }[];
  /** Direct RSS. When set, `query` is not sent to Google. */
  url?: string;
  /** Keyword-match headlines onto markets and label the source Bloomberg. */
  bloomberg?: boolean;
}

export interface MarketKeyword {
  ids: { id: string; name: string }[];
  /** Lowercase phrases. Short ones are matched with spaces around them. */
  terms: string[];
}

/**
 * Headline queries only. Google News RSS is a personal feed and already
 * carries Reuters, Bloomberg, OilPrice, Agrimoney and the agencies. Each
 * row is one HTTP request, shared by every market id on it.
 */
export const NEWS_FEEDS: NewsFeed[] = [
  { id: "brent", group: "Energy", query: "Brent crude oil", markets: [{ id: "brent", name: "Brent" }, { id: "dated-brent", name: "Europe Brent spot" }] },
  { id: "wti", group: "Energy", query: "WTI crude oil price", markets: [{ id: "wti", name: "WTI" }] },
  { id: "dubai", group: "Energy", query: "Dubai crude oil", markets: [{ id: "dubai", name: "Dubai crude" }] },
  { id: "ttf", group: "Energy", query: "TTF natural gas price", markets: [{ id: "ttf", name: "EU TTF" }, { id: "nl-gas", name: "NL gas (TTF front)" }, { id: "ttf-cot", name: "TTF COT investment funds" }] },
  { id: "nbp", group: "Energy", query: "UK NBP natural gas price", markets: [{ id: "nbp", name: "NBP gas" }, { id: "nbp-mmbtu", name: "NBP (USD/MMBtu)" }] },
  { id: "power-de", group: "Energy", query: "German power prices", markets: [{ id: "de-power", name: "DE day-ahead power" }, { id: "de-baseload", name: "DE baseload month" }] },
  { id: "power-uk", group: "Energy", query: "UK electricity prices", markets: [{ id: "uk-power", name: "UK power spot" }] },
  { id: "storage", group: "Energy", query: "European gas storage levels", markets: [{ id: "eu-storage", name: "EU gas storage" }] },
  { id: "wheat", group: "Ags", query: "wheat futures price", markets: [{ id: "wheat", name: "Chicago Wheat" }, { id: "uk-wheat", name: "UK Feed Wheat" }, { id: "matif-wheat", name: "MATIF milling wheat" }, { id: "cot-wheat", name: "COT CBOT wheat" }] },
  { id: "corn", group: "Ags", query: "corn futures price", markets: [{ id: "corn", name: "Corn" }, { id: "matif-corn", name: "MATIF corn" }, { id: "cot-corn", name: "COT corn" }] },
  { id: "cocoa", group: "Ags", query: "cocoa futures price", markets: [{ id: "cocoa", name: "London Cocoa" }, { id: "us-cocoa", name: "ICE US Cocoa" }, { id: "cot-cocoa", name: "COT cocoa" }, { id: "ice-cocoa-cot", name: "London cocoa COT" }] },
  { id: "sugar", group: "Ags", query: "sugar futures white premium", markets: [{ id: "sugar", name: "London Sugar No.5" }, { id: "sugar-11", name: "Sugar No.11" }, { id: "whprem", name: "Sugar white premium" }, { id: "cot-sugar", name: "COT sugar No.11" }, { id: "ice-sugar-cot", name: "White sugar COT" }] },
  { id: "rapeseed", group: "Ags", query: "rapeseed oil futures", markets: [{ id: "rapeseed", name: "Euronext Rapeseed" }, { id: "rapeseed-oil", name: "Rapeseed oil" }, { id: "rapeseed-oil-monthly", name: "Rapeseed oil (monthly)" }] },
  { id: "palm", group: "Ags", query: "palm oil futures FCPO", markets: [{ id: "cpo", name: "Crude palm oil" }, { id: "palm-bursa", name: "Bursa palm oil" }, { id: "palm-olein", name: "Palm oil" }] },
  { id: "soy", group: "Ags", query: "soybean oil futures", markets: [{ id: "soybeans", name: "CBOT Soybeans" }, { id: "soyoil", name: "CBOT Soyoil" }, { id: "cot-soy", name: "COT soybeans" }] },
  { id: "sunflower", group: "Ags", query: "sunflower oil price", markets: [{ id: "sunflower-oil", name: "Sunflower oil" }, { id: "sunflower-oil-monthly", name: "Sunflower oil (monthly)" }] },
  { id: "coconut", group: "Ags", query: "coconut oil price", markets: [{ id: "coconut-oil", name: "Coconut oil" }] },
  { id: "arabica", group: "Ags", query: "arabica coffee futures", markets: [{ id: "arabica", name: "Arabica coffee" }] },
  { id: "robusta", group: "Ags", query: "robusta coffee futures", markets: [{ id: "robusta", name: "Robusta coffee" }] },
  { id: "dap", group: "Ags", query: "DAP fertilizer price", markets: [{ id: "dap", name: "DAP" }, { id: "dap-monthly", name: "DAP (monthly)" }] },
  { id: "urea", group: "Ags", query: "urea fertilizer price", markets: [{ id: "urea", name: "Urea FOB Middle East" }, { id: "urea-monthly", name: "Urea (World Bank monthly)" }, { id: "urea-cbot", name: "Urea FOB NOLA" }] },
  { id: "potash", group: "Ags", query: "potash fertilizer price", markets: [{ id: "mop", name: "Potash (World Bank)" }, { id: "mop-gb", name: "GB potash (AHDB)" }] },
  { id: "paper", group: "Ags", query: "recycled paper pulp prices", markets: [{ id: "occ", name: "Recyclable paper PPI" }, { id: "pulp", name: "Wood pulp PPI" }] },
  { id: "gbpusd", group: "FX", query: "GBP USD exchange rate", markets: [{ id: "gbpusd", name: "GBP/USD" }] },
  { id: "gbpeur", group: "FX", query: "GBP EUR exchange rate", markets: [{ id: "gbpeur", name: "GBP/EUR" }] },
  { id: "gbpzar", group: "FX", query: "GBP ZAR exchange rate", markets: [{ id: "gbpzar", name: "GBP/ZAR" }] },
  { id: "gbpsek", group: "FX", query: "GBP SEK exchange rate", markets: [{ id: "gbpsek", name: "GBP/SEK" }] },
  { id: "gbpaed", group: "FX", query: "GBP AED exchange rate", markets: [{ id: "gbpaed", name: "GBP/AED" }] },
  { id: "eurusd", group: "FX", query: "EUR USD exchange rate", markets: [{ id: "eurusd", name: "EUR/USD" }] },
  { id: "gold", group: "FX", query: "gold price", markets: [{ id: "gold", name: "Gold" }] },
  { id: "ftse", group: "Equities", query: "FTSE 100", markets: [{ id: "ftse", name: "FTSE 100" }] },
  { id: "nvda", group: "Equities", query: "NVIDIA stock", markets: [{ id: "nvda", name: "NVIDIA" }] },
  { id: "bp", group: "Equities", query: "BP plc shares", markets: [{ id: "bp", name: "BP" }] },
  { id: "tesco", group: "Equities", query: "Tesco shares", markets: [{ id: "tesco", name: "Tesco" }] },
  { id: "vrtx", group: "Equities", query: "Vertex Pharmaceuticals", markets: [{ id: "vrtx", name: "Vertex" }] },
  { id: "dji", group: "Equities", query: "Dow Jones industrial average", markets: [{ id: "dji", name: "Dow Jones" }] },
  { id: "lseg", group: "Equities", query: "London Stock Exchange Group shares", markets: [{ id: "lseg", name: "LSEG" }] },
  { id: "boe", group: "Macro", query: "Bank of England interest rate", markets: [{ id: "boe-rate", name: "BoE Bank Rate" }] },
  { id: "gilts", group: "Macro", query: "UK gilt yields", markets: [{ id: "uk-1y", name: "UK 1y gilt" }, { id: "uk-5y", name: "UK 5y gilt" }, { id: "uk-10y", name: "UK 10y gilt" }] },
  { id: "ecb", group: "Macro", query: "ECB interest rate", markets: [{ id: "ecb-rate", name: "ECB main refi rate" }] },
  { id: "fed", group: "Macro", query: "Federal Reserve interest rate", markets: [{ id: "fed-upper", name: "Fed funds target upper" }] },
  { id: "ust", group: "Macro", query: "US Treasury yields", markets: [{ id: "us-1y", name: "US 1y yield" }, { id: "us-5y", name: "US 5y yield" }, { id: "us-10y", name: "US 10y yield" }] },
  { id: "bund", group: "Macro", query: "German bund yields", markets: [{ id: "de-1y", name: "Germany 1y" }, { id: "de-5y", name: "Germany 5y" }, { id: "de-10y", name: "Germany 10y" }] },
  { id: "gsci", group: "Macro", query: "S&P GSCI commodity index", markets: [{ id: "gsci", name: "S&P GSCI" }, { id: "gsci-ag", name: "GSCI Agriculture" }, { id: "gsci-en", name: "GSCI Energy" }] },
  { id: "ism", group: "Macro", query: "ISM manufacturing PMI", markets: [{ id: "ism", name: "ISM manufacturing PMI" }] },
  { id: "ez-bci", group: "Macro", query: "Euro area business confidence", markets: [{ id: "ez-pmi", name: "Euro area confidence (discontinued)" }] },
  { id: "uk-bci", group: "Macro", query: "UK business confidence", markets: [{ id: "uk-pmi", name: "UK confidence (discontinued)" }] },
  { id: "hormuz", group: "Macro", query: "Strait of Hormuz shipping", markets: [{ id: "hormuz", name: "Hormuz transits" }] },
];

/**
 * Phrases that attach a Bloomberg headline to a charted market.
 * A story can land on more than one series when they are the same market.
 */
export const BLOOMBERG_RULES: MarketKeyword[] = [
  { ids: [{ id: "brent", name: "Brent" }, { id: "dated-brent", name: "Europe Brent spot" }], terms: ["brent"] },
  { ids: [{ id: "wti", name: "WTI" }], terms: ["wti", "west texas"] },
  { ids: [{ id: "dubai", name: "Dubai crude" }], terms: ["dubai crude", "oman crude"] },
  { ids: [{ id: "ttf", name: "EU TTF" }, { id: "nl-gas", name: "NL gas (TTF front)" }, { id: "ttf-cot", name: "TTF COT investment funds" }], terms: ["ttf", "dutch gas"] },
  { ids: [{ id: "nbp", name: "NBP gas" }, { id: "nbp-mmbtu", name: "NBP (USD/MMBtu)" }], terms: ["nbp", "uk gas"] },
  { ids: [{ id: "de-power", name: "DE day-ahead power" }, { id: "de-baseload", name: "DE baseload month" }], terms: ["german power", "germany power"] },
  { ids: [{ id: "uk-power", name: "UK power spot" }], terms: ["uk power", "britain's power", "uk electricity"] },
  { ids: [{ id: "eu-storage", name: "EU gas storage" }], terms: ["gas storage"] },
  { ids: [{ id: "wheat", name: "Chicago Wheat" }, { id: "uk-wheat", name: "UK Feed Wheat" }, { id: "matif-wheat", name: "MATIF milling wheat" }, { id: "cot-wheat", name: "COT CBOT wheat" }], terms: ["wheat"] },
  { ids: [{ id: "corn", name: "Corn" }, { id: "matif-corn", name: "MATIF corn" }, { id: "cot-corn", name: "COT corn" }], terms: ["corn", "maize"] },
  { ids: [{ id: "cocoa", name: "London Cocoa" }, { id: "us-cocoa", name: "ICE US Cocoa" }, { id: "cot-cocoa", name: "COT cocoa" }, { id: "ice-cocoa-cot", name: "London cocoa COT" }], terms: ["cocoa"] },
  { ids: [{ id: "sugar", name: "London Sugar No.5" }, { id: "sugar-11", name: "Sugar No.11" }, { id: "whprem", name: "Sugar white premium" }, { id: "cot-sugar", name: "COT sugar No.11" }, { id: "ice-sugar-cot", name: "White sugar COT" }], terms: ["sugar"] },
  { ids: [{ id: "rapeseed", name: "Euronext Rapeseed" }, { id: "rapeseed-oil", name: "Rapeseed oil" }, { id: "rapeseed-oil-monthly", name: "Rapeseed oil (monthly)" }], terms: ["rapeseed", "canola"] },
  { ids: [{ id: "cpo", name: "Crude palm oil" }, { id: "palm-bursa", name: "Bursa palm oil" }, { id: "palm-olein", name: "Palm oil" }], terms: ["palm oil"] },
  { ids: [{ id: "soybeans", name: "CBOT Soybeans" }, { id: "soyoil", name: "CBOT Soyoil" }, { id: "cot-soy", name: "COT soybeans" }], terms: ["soy"] },
  { ids: [{ id: "sunflower-oil", name: "Sunflower oil" }, { id: "sunflower-oil-monthly", name: "Sunflower oil (monthly)" }], terms: ["sunflower"] },
  { ids: [{ id: "coconut-oil", name: "Coconut oil" }], terms: ["coconut oil"] },
  { ids: [{ id: "arabica", name: "Arabica coffee" }], terms: ["arabica"] },
  { ids: [{ id: "robusta", name: "Robusta coffee" }], terms: ["robusta"] },
  { ids: [{ id: "arabica", name: "Arabica coffee" }, { id: "robusta", name: "Robusta coffee" }], terms: ["coffee"] },
  { ids: [{ id: "dap", name: "DAP" }, { id: "dap-monthly", name: "DAP (monthly)" }], terms: ["phosphate", " dap "] },
  { ids: [{ id: "urea", name: "Urea FOB Middle East" }, { id: "urea-monthly", name: "Urea (World Bank monthly)" }, { id: "urea-cbot", name: "Urea FOB NOLA" }], terms: ["urea"] },
  { ids: [{ id: "mop", name: "Potash (World Bank)" }, { id: "mop-gb", name: "GB potash (AHDB)" }], terms: ["potash"] },
  { ids: [{ id: "occ", name: "Recyclable paper PPI" }, { id: "pulp", name: "Wood pulp PPI" }], terms: ["wood pulp", "recycled paper"] },
  { ids: [{ id: "gbpusd", name: "GBP/USD" }], terms: ["gbp/usd", "pound-dollar", "cable"] },
  { ids: [{ id: "gbpeur", name: "GBP/EUR" }], terms: ["gbp/eur", "pound-euro"] },
  { ids: [{ id: "gbpzar", name: "GBP/ZAR" }], terms: ["gbp/zar", "pound rand"] },
  { ids: [{ id: "gbpsek", name: "GBP/SEK" }], terms: ["gbp/sek", "pound krona"] },
  { ids: [{ id: "gbpaed", name: "GBP/AED" }], terms: ["gbp/aed", "pound dirham"] },
  { ids: [{ id: "eurusd", name: "EUR/USD" }], terms: ["eur/usd", "euro-dollar"] },
  { ids: [{ id: "gold", name: "Gold" }], terms: ["gold price", "bullion", "gold futures"] },
  { ids: [{ id: "ftse", name: "FTSE 100" }], terms: ["ftse"] },
  { ids: [{ id: "nvda", name: "NVIDIA" }], terms: ["nvidia"] },
  { ids: [{ id: "bp", name: "BP" }], terms: ["bp plc", " bp "] },
  { ids: [{ id: "tesco", name: "Tesco" }], terms: ["tesco"] },
  { ids: [{ id: "vrtx", name: "Vertex" }], terms: ["vertex"] },
  { ids: [{ id: "dji", name: "Dow Jones" }], terms: ["dow jones"] },
  { ids: [{ id: "lseg", name: "LSEG" }], terms: ["lseg", "london stock exchange group"] },
  { ids: [{ id: "boe-rate", name: "BoE Bank Rate" }], terms: ["bank of england"] },
  { ids: [{ id: "uk-1y", name: "UK 1y gilt" }, { id: "uk-5y", name: "UK 5y gilt" }, { id: "uk-10y", name: "UK 10y gilt" }], terms: ["gilt"] },
  { ids: [{ id: "ecb-rate", name: "ECB main refi rate" }], terms: ["european central bank", " ecb "] },
  { ids: [{ id: "fed-upper", name: "Fed funds target upper" }], terms: ["federal reserve", "fomc"] },
  { ids: [{ id: "us-1y", name: "US 1y yield" }, { id: "us-5y", name: "US 5y yield" }, { id: "us-10y", name: "US 10y yield" }], terms: ["treasury yield", "treasuries"] },
  { ids: [{ id: "de-1y", name: "Germany 1y" }, { id: "de-5y", name: "Germany 5y" }, { id: "de-10y", name: "Germany 10y" }], terms: ["bund"] },
  { ids: [{ id: "gsci", name: "S&P GSCI" }, { id: "gsci-ag", name: "GSCI Agriculture" }, { id: "gsci-en", name: "GSCI Energy" }], terms: ["gsci", "commodity index"] },
  { ids: [{ id: "ism", name: "ISM manufacturing PMI" }], terms: ["ism manufacturing"] },
  { ids: [{ id: "ez-pmi", name: "Euro area confidence (discontinued)" }], terms: ["euro-area confidence", "eurozone pmi"] },
  { ids: [{ id: "uk-pmi", name: "UK confidence (discontinued)" }], terms: ["uk business confidence", "uk pmi"] },
  { ids: [{ id: "hormuz", name: "Hormuz transits" }], terms: ["hormuz"] },
];

/** Official Bloomberg RSS plus site-restricted Google searches. One extra minute, not a new cron. */
export const BLOOMBERG_FEEDS: NewsFeed[] = [
  { id: "bbg-markets", group: "Macro", query: "", url: "https://feeds.bloomberg.com/markets/news.rss", bloomberg: true, markets: [] },
  { id: "bbg-industries", group: "Energy", query: "", url: "https://feeds.bloomberg.com/industries/news.rss", bloomberg: true, markets: [] },
  { id: "bbg-economics", group: "Macro", query: "", url: "https://feeds.bloomberg.com/economics/news.rss", bloomberg: true, markets: [] },
  { id: "bbg-energy", group: "Energy", query: 'site:bloomberg.com (Brent OR WTI OR "crude oil" OR "natural gas" OR TTF OR "gas storage" OR "power price")', bloomberg: true, markets: [] },
  { id: "bbg-ags", group: "Ags", query: 'site:bloomberg.com (wheat OR corn OR cocoa OR sugar OR "palm oil" OR soybean OR coffee OR urea OR potash)', bloomberg: true, markets: [] },
  { id: "bbg-fx", group: "FX", query: 'site:bloomberg.com (sterling OR "gold price" OR "eur/usd" OR "gbp/usd")', bloomberg: true, markets: [] },
  { id: "bbg-eq", group: "Equities", query: 'site:bloomberg.com (FTSE OR Nvidia OR Tesco OR "BP Plc" OR "Dow Jones")', bloomberg: true, markets: [] },
  { id: "bbg-macro", group: "Macro", query: 'site:bloomberg.com ("Bank of England" OR ECB OR "Federal Reserve" OR gilt OR Treasury OR bund OR Hormuz)', bloomberg: true, markets: [] },
];

/** Six Google passes plus one Bloomberg pass. Eight feeds is one invocation. */
export const GOOGLE_SHARDS = 6;
export const NEWS_SHARDS = 7;

export function feedsForShard(shard: number): NewsFeed[] {
  if (shard === GOOGLE_SHARDS) return BLOOMBERG_FEEDS;
  if (shard < 0 || shard >= GOOGLE_SHARDS) return [];
  return NEWS_FEEDS.filter((_, index) => index % GOOGLE_SHARDS === shard);
}

export function marketNames(): { id: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const feed of NEWS_FEEDS) {
    for (const market of feed.markets) seen.set(market.id, market.name);
  }
  return [...seen.entries()].map(([id, name]) => ({ id, name }));
}
