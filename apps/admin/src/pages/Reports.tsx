import { useEffect, useState } from "react";

import * as api from "../api";
import { type WrongReport } from "../api";
import { VersionFilter } from "./Keeper";
import { Empty, ErrBanner, Page, Spinner, errMsg } from "../ui";

const CHANNEL_WORD: Record<string, string> = { text: "screen text", notification: "notification", ocr: "text in a picture", image: "picture" };
const APP_NAME: Record<string, string> = { chrome: "Chrome", instagram: "Instagram", tiktok: "TikTok", whatsapp: "WhatsApp", youtube: "YouTube", snapchat: "Snapchat", messages: "Messages", facebook: "Facebook", x: "X", telegram: "Telegram" };
const appName = (a: string | null) => (a ? APP_NAME[a] ?? a.charAt(0).toUpperCase() + a.slice(1) : "Unknown app");
const shortWhen = (s: string) => new Date(s).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const NOWRAP = { whiteSpace: "nowrap" } as const;

export function WrongReports({ deviceId, showPhone = true }: { deviceId?: string; showPhone?: boolean }) {
  const [rows, setRows] = useState<WrongReport[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api.wrongReports(deviceId).then((r) => setRows(r.reports)).catch((e) => setErr(errMsg(e, "Reports did not load")));
  }, [deviceId]);
  if (err) return <ErrBanner e={err} />;
  if (!rows) return <Spinner />;
  return <ReportTable rows={rows} showPhone={showPhone} />;
}

function ReportTable({ rows, showPhone }: { rows: WrongReport[]; showPhone: boolean }) {
  if (rows.length === 0) return <Empty>Nobody has tapped "This was wrong" yet.</Empty>;
  return (
    <div className="card tablewrap">
      <table className="runs">
        <thead><tr><th>When</th>{showPhone && <th>Phone</th>}<th>Flagged as</th><th style={{ width: "45%" }}>Line</th><th>Version</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} style={{ verticalAlign: "top" }}>
              <td className="muted" style={NOWRAP}>{shortWhen(r.occurredAt)}</td>
              {showPhone && <td><b style={NOWRAP}>{r.deviceName ?? "Phone"}</b><div className="muted">{r.email ?? ""}</div></td>}
              <td>
                <div style={NOWRAP}><b>{r.category ?? "Unknown"}</b>{r.severity ? <span className="muted"> {r.severity}</span> : null}</div>
                <div className="muted" style={NOWRAP}>{appName(r.app)}, {CHANNEL_WORD[r.channel] ?? r.channel}</div>
              </td>
              <td style={{ maxWidth: 520, overflowWrap: "anywhere" }}>
                {r.line ? <span>{r.line}</span> : <span className="muted">No text, sent before 0.6.7</span>}
                {r.screen.length > 0 && (
                  <details style={{ marginTop: 6 }}>
                    <summary className="muted" style={{ cursor: "pointer" }}>Whole screen, {r.screen.length} {r.screen.length === 1 ? "line" : "lines"}</summary>
                    <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 13, lineHeight: "20px", marginTop: 6 }}>{r.screen.join("\n")}</div>
                  </details>
                )}
              </td>
              <td className="muted">
                <div style={NOWRAP}>{(r.engine ?? "App ?").replace("child-", "App ")}</div>
                <div style={NOWRAP}>Keeper {r.keeperVersion ?? "none"}</div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function tally(rows: WrongReport[], key: (r: WrongReport) => string | null) {
  const m = new Map<string, number>();
  rows.forEach((r) => { const k = key(r) ?? "?"; m.set(k, (m.get(k) ?? 0) + 1); });
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function summary(rows: WrongReport[]): string {
  if (rows.length === 0) return "No reports yet.";
  const cats = tally(rows, (r) => r.category);
  const apps = tally(rows, (r) => r.app);
  const top = cats.slice(0, 2).map(([k, n]) => `${k} (${n})`).join(" and ");
  const where = apps.length === 1 ? `all in ${appName(apps[0]![0])}` : `mostly in ${appName(apps[0]![0])}`;
  return `${rows.length} ${rows.length === 1 ? "report" : "reports"}. Most are ${top}, ${where}.`;
}

export function Reports() {
  const [rows, setRows] = useState<WrongReport[] | null>(null);
  const [err, setErr] = useState("");
  const [cat, setCat] = useState("all");
  const [engine, setEngine] = useState("");
  const [keeper, setKeeper] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    api.wrongReports(undefined, 500).then((r) => setRows(r.reports)).catch((e) => setErr(errMsg(e, "Reports did not load")));
  }, []);
  const versioned = (rows ?? []).filter((r) => (!engine || (r.engine ?? "unknown") === engine) && (!keeper || (r.keeperVersion ?? "unknown") === keeper));
  const shown = cat === "all" ? versioned : versioned.filter((r) => (r.category ?? "?") === cat);
  const newest = (a: string, b: string) => b.localeCompare(a, undefined, { numeric: true });
  const engines = [...new Set((rows ?? []).map((r) => r.engine ?? "unknown"))].sort(newest);
  const keepers = [...new Set((rows ?? []).map((r) => r.keeperVersion ?? "unknown"))].sort(newest);
  const lines = shown.map((r) => r.line).filter((l): l is string => !!l);
  const copy = async () => {
    await navigator.clipboard.writeText(lines.join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <Page title="Wrong flags" blurb="Every time a child tapped This was wrong, newest first." errors={[err]}>
      {!rows ? <Spinner /> : (
        <>
          <VersionFilter engines={engines} keepers={keepers} engine={engine} keeper={keeper} onChange={(e, k) => { setEngine(e); setKeeper(k); }} />
          <p className="status-line">{summary(versioned)}</p>
          <div className="row wrap" style={{ gap: 8, margin: "0 0 12px", alignItems: "center" }}>
            <select value={cat} onChange={(e) => setCat(e.target.value)} style={{ width: "auto", minWidth: 200 }}>
              <option value="all">All categories</option>
              {tally(versioned, (r) => r.category).map(([k, n]) => <option key={k} value={k}>{k} ({n})</option>)}
            </select>
            <button className="btn ghost sm" disabled={lines.length === 0} onClick={() => void copy()}>{copied ? "Copied" : `Copy ${lines.length} ${lines.length === 1 ? "line" : "lines"}`}</button>
          </div>
          <ReportTable rows={shown} showPhone />
        </>
      )}
    </Page>
  );
}
