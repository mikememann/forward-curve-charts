"use client";

import dynamic from "next/dynamic";

const ChartWorkspace = dynamic(() => import("@/components/ChartWorkspace").then((mod) => mod.ChartWorkspace), {
  ssr: false,
  loading: () => <p className="muted" style={{ padding: 24 }}>Loading Chart Desk…</p>,
});

/** The desk is drawn in the browser. The Worker only sends this shell. */
export function ChartApp() {
  return <ChartWorkspace />;
}
