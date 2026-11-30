import { useEffect, useState } from "react";

import * as api from "../api";
import { type WrongReport } from "../api";
import { Empty, ErrBanner, Page, Spinner, errMsg, fmtWhen } from "../ui";

const CHANNEL_WORD: Record<string, string> = { text: "words on screen", notification: "a notification", ocr: "text in a picture", image: "a picture" };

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
        <thead><tr><th>When</th>{showPhone && <th>Phone</th>}<th>App</th><th>Flagged as</th><th>Line</th><th>From</th><th>Version</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="muted">{fmtWhen(r.occurredAt)}</td>
              {showPhone && <td><b>{r.deviceName ?? "Phone"}</b><div className="muted">{r.email ?? ""}</div></td>}
              <td>{r.app ?? "?"}</td>
              <td><b>{r.category ?? "?"}</b>{r.severity ? <span className="muted"> {r.severity}</span> : null}</td>
              <td style={{ maxWidth: 360 }}>
                {r.line ? <span>{r.line}</span> : <span className="muted">No text</span>}
                {r.screen.length > 0 && (
                  <details style={{ marginTop: 4 }}>
                    <summary className="muted" style={{ cursor: "pointer" }}>Whole screen, {r.screen.length} lines</summary>
                    <div style={{ whiteSpace: "pre-wrap", fontSize: 12, marginTop: 4 }}>{r.screen.join("\n")}</div>
                  </details>
                )}
              </td>
              <td className="muted">{CHANNEL_WORD[r.channel] ?? r.channel}</td>
              <td className="muted">{(r.engine ?? "?").replace("child-", "App ")}, Keeper {r.keeperVersion ?? "none"}</td>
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

export function Reports() {
  const [rows, setRows] = useState<WrongReport[] | null>(null);
  const [err, setErr] = useState("");
  const [cat, setCat] = useState("all");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    api.wrongReports().then((r) => setRows(r.reports)).catch((e) => setErr(errMsg(e, "Reports did not load")));
  }, []);
  const shown = rows ? (cat === "all" ? rows : rows.filter((r) => (r.category ?? "?") === cat)) : [];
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
          <div className="row wrap" style={{ gap: 24, margin: "0 0 16px" }}>
            <div className="card" style={{ padding: 14, minWidth: 140 }}><div className="muted">Reports</div><b style={{ fontSize: 24 }}>{rows.length}</b></div>
            <div className="card" style={{ padding: 14, minWidth: 220 }}>
              <div className="muted">By category</div>
              {tally(rows, (r) => r.category).slice(0, 5).map(([k, n]) => <div key={k}>{k} <span className="muted">{n}</span></div>)}
            </div>
            <div className="card" style={{ padding: 14, minWidth: 220 }}>
              <div className="muted">By app</div>
              {tally(rows, (r) => r.app).slice(0, 5).map(([k, n]) => <div key={k}>{k} <span className="muted">{n}</span></div>)}
            </div>
          </div>
          <div className="row wrap" style={{ gap: 8, margin: "0 0 12px", alignItems: "center" }}>
            <select value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="all">All categories</option>
              {tally(rows, (r) => r.category).map(([k]) => <option key={k} value={k}>{k}</option>)}
            </select>
            <button className="btn ghost sm" disabled={lines.length === 0} onClick={() => void copy()}>{copied ? "Copied" : `Copy ${lines.length} lines`}</button>
          </div>
          <ReportTable rows={shown} showPhone />
        </>
      )}
    </Page>
  );
}
