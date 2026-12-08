/** Searches the scheduled job should run. Each query stays under 512 characters. */
export interface XQueryGroup {
  key: string;
  query: string;
  markets: string[];
}

const TAIL = " lang:en -is:retweet -is:reply";

function search(body: string): string {
  return `${body}${TAIL}`;
}

export const X_QUERY_GROUPS: XQueryGroup[] = [
  {
    key: "crude",
    query: search('(Brent OR WTI OR "crude oil" OR "Dated Brent" OR Dubai) (from:Reuters OR from:Bloomberg OR from:business OR from:JavierBlas OR from:Amena__Bakr OR from:EIAgov OR from:OPECSecretariat OR from:kpler OR from:Vortexa OR from:Platts)'),
    markets: ["brent", "dated-brent", "wti", "dubai"],
  },
  {
    key: "products",
    query: search('(gasoil OR diesel OR gasoline OR "jet fuel" OR "heating oil") (from:Reuters OR from:Bloomberg OR from:Platts OR from:ArgusMedia OR from:spglobalCI OR from:JavierBlas)'),
    markets: ["brent", "wti"],
  },
  {
    key: "euro-gas",
    query: search('(TTF OR NBP OR "gas storage" OR "European gas" OR "UK gas") (from:Reuters OR from:Bloomberg OR from:ICISenergy OR from:ArgusMedia OR from:EIAgov OR from:IEA OR from:JavierBlas)'),
    markets: ["ttf", "nl-gas", "ttf-cot", "nbp", "nbp-mmbtu", "eu-storage"],
  },
  {
    key: "power",
    query: search('("power price" OR baseload OR "day-ahead") (UK OR German OR Germany) (from:Reuters OR from:Bloomberg OR from:business)'),
    markets: ["de-power", "de-baseload", "uk-power"],
  },
  {
    key: "wheat",
    query: search('(wheat OR "feed wheat" OR corn OR maize) (from:Reuters OR from:Bloomberg OR from:USDA OR from:business OR from:FT)'),
    markets: ["wheat", "uk-wheat", "matif-wheat", "cot-wheat", "corn", "matif-corn", "cot-corn"],
  },
  {
    key: "oilseeds",
    query: search('(rapeseed OR canola OR "palm oil" OR soybean OR soyoil OR sunflower) (from:Reuters OR from:Bloomberg OR from:USDA OR from:business)'),
    markets: ["rapeseed", "rapeseed-oil", "rapeseed-oil-monthly", "cpo", "palm-bursa", "palm-olein", "soybeans", "soyoil", "cot-soy", "sunflower-oil", "sunflower-oil-monthly", "coconut-oil"],
  },
  {
    key: "softs",
    query: search('(cocoa OR sugar OR arabica OR robusta OR coffee) (from:Reuters OR from:Bloomberg OR from:ReutersCommods OR from:business)'),
    markets: ["cocoa", "us-cocoa", "cot-cocoa", "ice-cocoa-cot", "sugar", "sugar-11", "whprem", "cot-sugar", "ice-sugar-cot", "arabica", "robusta"],
  },
  {
    key: "ferts",
    query: search('(urea OR potash OR DAP OR fertilizer) (from:ArgusMedia OR from:ICISenergy OR from:Reuters OR from:Bloomberg OR from:Platts)'),
    markets: ["urea", "urea-monthly", "urea-cbot", "dap", "dap-monthly", "mop", "mop-gb"],
  },
  {
    key: "fx",
    query: search('(sterling OR "GBP/USD" OR "EUR/USD" OR cable) (from:Reuters OR from:Bloomberg OR from:business OR from:FT OR from:WSJ)'),
    markets: ["gbpusd", "gbpeur", "gbpzar", "gbpsek", "eurusd"],
  },
  {
    key: "equities",
    query: search('(FTSE OR Nvidia OR Tesco OR "BP Plc" OR "Dow Jones" OR "London Stock Exchange") (from:Reuters OR from:Bloomberg OR from:business OR from:FT OR from:WSJ)'),
    markets: ["ftse", "nvda", "bp", "tesco", "vrtx", "dji", "lseg"],
  },
  {
    key: "macro",
    query: search('("Bank of England" OR "European Central Bank" OR "Federal Reserve" OR gilt OR bund OR Treasuries) (from:Reuters OR from:Bloomberg OR from:FT OR from:WSJ OR from:business)'),
    markets: ["boe-rate", "uk-1y", "uk-5y", "uk-10y", "ecb-rate", "fed-upper", "us-1y", "us-5y", "us-10y", "de-1y", "de-5y", "de-10y", "gsci", "gsci-ag", "gsci-en", "ism", "ez-pmi", "uk-pmi"],
  },
  {
    key: "gold",
    query: search('(gold OR bullion) (from:Reuters OR from:Bloomberg OR from:business OR from:WSJ)'),
    markets: ["gold"],
  },
  {
    key: "shipping",
    query: search('(Hormuz OR tanker) (from:Reuters OR from:kpler OR from:Vortexa OR from:Bloomberg OR from:JavierBlas)'),
    markets: ["hormuz"],
  },
  {
    key: "pulp",
    query: search('(pulp OR containerboard) (from:Reuters OR from:Bloomberg)'),
    markets: ["occ", "pulp"],
  },
];
