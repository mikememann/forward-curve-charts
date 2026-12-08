/** Browser-only chart chrome. Not sent to the server. */
export const CHROME_KEY = "mm-charts:chrome:v1";

export interface ChromePrefs {
  /** Saved drawing-toolbar state per layout count. Missing uses the default. */
  draw: Partial<Record<"1" | "2" | "4" | "6", boolean>>;
  /** One pane overriding the layout. Key is `${layout}:${paneId}`. */
  drawPane: Record<string, boolean>;
  /** Source and licence lines. Hidden until the reader opens them. */
  notes: boolean;
}

export function emptyChrome(): ChromePrefs {
  return { draw: {}, drawPane: {}, notes: false };
}

/** One chart starts with the tools open. Two, four and six start closed. */
export function defaultDrawOpen(layout: number): boolean {
  return layout <= 1;
}

export function drawOpen(prefs: ChromePrefs, layout: number, paneId: string): boolean {
  const override = prefs.drawPane[`${layout}:${paneId}`];
  if (typeof override === "boolean") return override;
  const saved = prefs.draw[layoutKey(layout)];
  if (typeof saved === "boolean") return saved;
  return defaultDrawOpen(layout);
}

/** Every pane follows this, and earlier per-pane choices for the layout are dropped. */
export function setLayoutDraw(prefs: ChromePrefs, layout: number, open: boolean): ChromePrefs {
  const prefix = `${layout}:`;
  const drawPane: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(prefs.drawPane)) {
    if (!key.startsWith(prefix)) drawPane[key] = value;
  }
  return { ...prefs, draw: { ...prefs.draw, [layoutKey(layout)]: open }, drawPane };
}

export function setPaneDraw(prefs: ChromePrefs, layout: number, paneId: string, open: boolean): ChromePrefs {
  return { ...prefs, drawPane: { ...prefs.drawPane, [`${layout}:${paneId}`]: open } };
}

export function parseChrome(raw: string | null): ChromePrefs {
  if (!raw) return emptyChrome();
  try {
    const value = JSON.parse(raw) as Partial<ChromePrefs> | null;
    if (!value || typeof value !== "object") return emptyChrome();
    const draw: ChromePrefs["draw"] = {};
    if (value.draw && typeof value.draw === "object") {
      for (const key of ["1", "2", "4", "6"] as const) {
        if (typeof value.draw[key] === "boolean") draw[key] = value.draw[key];
      }
    }
    const drawPane: Record<string, boolean> = {};
    if (value.drawPane && typeof value.drawPane === "object") {
      for (const [key, item] of Object.entries(value.drawPane)) {
        if (typeof item === "boolean" && /^\d+:\d+$/.test(key)) drawPane[key] = item;
      }
    }
    return { draw, drawPane, notes: value.notes === true };
  } catch {
    return emptyChrome();
  }
}

function layoutKey(layout: number): "1" | "2" | "4" | "6" {
  if (layout === 2 || layout === 4 || layout === 6) return String(layout) as "2" | "4" | "6";
  return "1";
}
