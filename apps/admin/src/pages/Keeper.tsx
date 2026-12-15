import { useCallback, useEffect, useState } from "react";

import * as api from "../api";
import { type WrongReportText, type AlertFormat, type AppConfig, type AppStatRow, type PopupStats, type KeeperVersion, type PilotRow, type PopupRow } from "../api";
import { type OverviewDevice } from "../DeviceList";
import { Empty, ErrBanner, Page, Spinner, errMsg, fmtWhen } from "../ui";

const BUILT_IN = "0.1";
const mb = (b: number | null) => (b == null ? "missing" : `${(b / 1e6).toFixed(1)} MB`);
const perDay = (r: PopupRow) => (r.phoneDays ? (r.popups / r.phoneDays).toFixed(1) : "0");
const hasButton = (engine: string) => {
  const m = engine.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!m) return false;
  const [x, y, z] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return x > 0 || y > 6 || (y === 6 && z >= 3);
};
const wrongRate = (r: PopupRow) => (!hasButton(r.engine) ? "no button yet" : r.popups ? `${Math.round((r.wrong / r.popups) * 100)}%` : "none");
const label = (r: PopupRow) => `${r.engine.replace("child-", "App ")}, Keeper ${r.keeperVersion === "unknown" ? "none" : r.keeperVersion}`;

function PictureText({ toast }: { toast: (m: string) => void }) {
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    api.getConfig().then(setCfg).catch((e) => setErr(errMsg(e, "Settings did not load")));
  }, []);
  const flip = async () => {
    if (!cfg) return;
    const next = !cfg.ocrPopups;
    if (!window.confirm(next ? "Turn on pop-ups for text inside pictures on every phone?" : "Turn off pop-ups for text inside pictures on every phone?")) return;
    setBusy(true);
    try {
      setCfg(await api.setConfig({ ocrPopups: next }));
      toast(next ? "Picture text pop-ups are on. Phones switch at their next check-in." : "Picture text pop-ups are off.");
    } catch (e) {
      setErr(errMsg(e, "Could not save"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card" style={{ maxWidth: 560 }}>
      {err && <ErrBanner e={err} />}
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div style={{ flex: 1 }}>
          <b>Pop-ups for text inside pictures</b>
          <div className="muted">{cfg ? (cfg.ocrPopups ? "On" : "Off. Picture text is logged only.") : "Loading"}{cfg?.updatedBy ? `, changed by ${cfg.updatedBy} ${fmtWhen(cfg.updatedAt)}` : ""}</div>
        </div>
        <button className="btn ghost sm" disabled={!cfg || busy} onClick={() => void flip()}>{cfg?.ocrPopups ? "Turn off" : "Turn on"}</button>
      </div>
    </div>
  );
}

const SCREEN_APPS: { id: string; name: string }[] = [
  { id: "instagram", name: "Instagram" },
  { id: "tiktok", name: "TikTok" },
  { id: "whatsapp", name: "WhatsApp" },
  { id: "chrome", name: "Chrome" },
];

const FORMATS: { id: AlertFormat; name: string; note: string }[] = [
  { id: "context", name: "New alerts", note: "How it happened, instant only when serious, weekly summary with a check-in" },
  { id: "classic", name: "Old alerts", note: "One email per flag above the parent's setting" },
  { id: "ab", name: "Pilot split", note: "Half of families get each, picked by account" },
];

const WRONG_TEXT: { id: WrongReportText; name: string; note: string }[] = [
  { id: "full", name: "Whole screen", note: "Testing only. The flagged line and the rest of the screen." },
  { id: "line", name: "Just the line", note: "For launch. Only the line Keeper flagged." },
  { id: "none", name: "No text", note: "Only the app and the category." },
];

function AlertSettings({ toast }: { toast: (m: string) => void }) {
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  const [sigText, setSigText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    api.getConfig().then((c) => { setCfg(c); setSigText(JSON.stringify(c.screenSignatures ?? {}, null, 2)); }).catch((e) => setErr(errMsg(e, "Settings did not load")));
  }, []);
  const save = async (patch: Parameters<typeof api.setConfig>[0], msg: string) => {
    setBusy(true);
    setErr("");
    try {
      setCfg(await api.setConfig(patch));
      toast(msg);
    } catch (e) {
      setErr(errMsg(e, "Could not save"));
    } finally {
      setBusy(false);
    }
  };
  if (!cfg) return err ? <ErrBanner e={err} /> : <Spinner />;
  const trusted = new Set(cfg.screenContextApps ?? []);
  const toggleApp = (id: string) => {
    const next = new Set(trusted);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    void save({ screenContextApps: [...next] }, next.has(id) ? "Parents now see the screen for this app." : "This app's screen is hidden from parents again.");
  };
  const saveSigs = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(sigText || "{}");
    } catch {
      setErr("The screen map is not valid JSON");
      return;
    }
    void save({ screenSignatures: parsed as AppConfig["screenSignatures"] }, "Screen map saved. Phones pick it up at their next check-in.");
  };
  return (
    <div className="card" style={{ maxWidth: 640 }}>
      {err && <ErrBanner e={err} />}
      <b>Screen text in "This was wrong" reports</b>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, margin: "8px 0 16px" }}>
        {WRONG_TEXT.map((f) => (
          <label key={f.id} style={{ display: "flex", gap: 8, alignItems: "baseline", cursor: "pointer" }}>
            <input type="radio" name="wrongtext" checked={(cfg.wrongReportText ?? "full") === f.id} disabled={busy} onChange={() => void save({ wrongReportText: f.id }, `${f.name}. Phones switch at their next check-in.`)} />
            <span><b>{f.name}</b> <span className="muted">{f.note}</span></span>
          </label>
        ))}
      </div>
      <b>Alert format</b>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, margin: "8px 0 16px" }}>
        {FORMATS.map((f) => (
          <label key={f.id} style={{ display: "flex", gap: 8, alignItems: "baseline", cursor: "pointer" }}>
            <input type="radio" name="format" checked={cfg.alertFormat === f.id} disabled={busy} onChange={() => void save({ alertFormat: f.id }, `${f.name} is on.`)} />
            <span><b>{f.name}</b> <span className="muted">{f.note}</span></span>
          </label>
        ))}
      </div>
      <b>Show the screen to parents</b>
      <div className="muted" style={{ margin: "2px 0 8px" }}>Phones always work out the screen (feed, short videos, chat, search). Parents only see it for apps ticked here, once it has proved right.</div>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 16 }}>
        {SCREEN_APPS.map((a) => (
          <label key={a.id} style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
            <input type="checkbox" checked={trusted.has(a.id)} disabled={busy} onChange={() => toggleApp(a.id)} />
            {a.name}
          </label>
        ))}
      </div>
      <b>Screen map</b>
      <div className="muted" style={{ margin: "2px 0 8px" }}>Extra screen labels by app package, added to the ones built into the app. Use this when an app update renames its screens.</div>
      <textarea value={sigText} onChange={(e) => setSigText(e.target.value)} rows={6} spellCheck={false} style={{ width: "100%", fontFamily: "ui-monospace, Menlo, monospace", fontSize: 12 }} placeholder='{"com.instagram.android": {"short_video": ["clips_viewer"]}}' />
      <button className="btn ghost sm" style={{ marginTop: 8 }} disabled={busy} onClick={saveSigs}>Save screen map</button>
    </div>
  );
}

function Pilot({ pilot }: { pilot: Record<string, PilotRow> }) {
  const rows = Object.entries(pilot);
  if (rows.length === 0) return <Empty>No alerts sent in the last 30 days.</Empty>;
  const rate = (r: PilotRow) => (r.useful + r.notUseful ? `${Math.round((r.useful / (r.useful + r.notUseful)) * 100)}% useful` : "no answers yet");
  return (
    <div className="card tablewrap">
      <table className="runs">
        <thead><tr><th>Format</th><th>Instant alerts</th><th>Weekly summaries</th><th>Useful</th><th>Not useful</th><th>Rate</th></tr></thead>
        <tbody>
          {rows.map(([f, r]) => (
            <tr key={f}>
              <td><b>{f === "context" ? "New alerts" : f === "classic" ? "Old alerts" : f}</b></td>
              <td>{r.instant}</td>
              <td>{r.weekly}</td>
              <td>{r.useful}</td>
              <td>{r.notUseful}</td>
              <td className="muted">{rate(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const backRate = (r: PopupRow) => (r.wentBack + r.continued ? `${Math.round((r.wentBack / (r.wentBack + r.continued)) * 100)}%` : "none yet");

const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : "");

function ByApp({ rows }: { rows: AppStatRow[] }) {
  if (rows.length === 0) return <Empty>No flags in the last 30 days.</Empty>;
  return (
    <div className="card tablewrap">
      <table className="runs">
        <thead><tr><th>App</th><th>Phones</th><th>Flags</th><th>High</th><th>Pop-ups</th><th>Went back</th><th>Marked wrong</th><th>Wrong rate</th><th>Top categories</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.app} className={r.flags === 0 && r.wrong === 0 ? "muted" : undefined}>
              <td><b>{r.name}</b></td>
              <td>{r.phones}</td>
              <td>{r.flags}</td>
              <td>{r.high}</td>
              <td>{r.popups}</td>
              <td className="muted">{pct(r.wentBack, r.popups)}</td>
              <td>{r.wrong}</td>
              <td className="muted">{pct(r.wrong, r.popups)}</td>
              <td className="muted">{r.categories.map((c) => `${c.category} ${c.count}`).join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const appWord = (e: string) => (e === "unknown" ? "Unknown app version" : e.replace("child-", "App "));
export const keeperWord = (k: string) => (k === "unknown" ? "No Keeper" : `Keeper ${k}`);

export function VersionFilter({ engines, keepers, engine, keeper, onChange }: { engines: string[]; keepers: string[]; engine: string; keeper: string; onChange: (engine: string, keeper: string) => void }) {
  return (
    <div className="row wrap" style={{ gap: 8, margin: "0 0 12px", alignItems: "center" }}>
      <select value={engine} onChange={(e) => onChange(e.target.value, keeper)} style={{ width: "auto", minWidth: 180 }}>
        <option value="">All app versions</option>
        {engines.map((v) => <option key={v} value={v}>{appWord(v)}</option>)}
      </select>
      <select value={keeper} onChange={(e) => onChange(engine, e.target.value)} style={{ width: "auto", minWidth: 180 }}>
        <option value="">All Keeper versions</option>
        {keepers.map((v) => <option key={v} value={v}>{keeperWord(v)}</option>)}
      </select>
      {(engine || keeper) && <button className="btn ghost sm" onClick={() => onChange("", "")}>Clear</button>}
    </div>
  );
}

function Popups() {
  const [data, setData] = useState<PopupStats | null>(null);
  const [engine, setEngine] = useState("");
  const [keeper, setKeeper] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    setErr("");
    api.popupStats(30, engine, keeper).then((d) => { if (live) setData(d); }).catch((e) => setErr(errMsg(e, "Pop-up numbers did not load")));
    return () => { live = false; };
  }, [engine, keeper]);
  if (err) return <ErrBanner e={err} />;
  if (!data) return <Spinner />;
  const versions = data.byVersion.filter((r) => r.popups > 0 || r.wrong > 0 || r.phoneDays > 0);
  return (
    <>
      <VersionFilter engines={data.options.engines} keepers={data.options.keepers} engine={engine} keeper={keeper} onChange={(e, k) => { setEngine(e); setKeeper(k); }} />
      <h2>Pop-ups by version, last 30 days</h2>
      {versions.length === 0 ? <Empty>No pop-ups in the last 30 days.</Empty> : (
        <div className="card tablewrap">
          <table className="runs">
            <thead><tr><th>Version</th><th>Phones</th><th>Pop-ups</th><th>Per phone per day</th><th>Went back</th><th>Marked wrong</th><th>Wrong rate</th></tr></thead>
            <tbody>
              {versions.map((r) => (
                <tr key={`${r.engine}|${r.keeperVersion}`}>
                  <td><b>{label(r)}</b></td>
                  <td>{r.phones}</td>
                  <td>{r.popups}</td>
                  <td>{perDay(r)}</td>
                  <td className="muted">{backRate(r)}</td>
                  <td>{r.wrong}</td>
                  <td className="muted">{wrongRate(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h2>By app, last 30 days</h2>
      <ByApp rows={data.byApp ?? []} />
      <h2>Alerts sent, last 30 days</h2>
      <Pilot pilot={data.pilot ?? {}} />
      <h2>Pop-ups by phone</h2>
      {data.byPhone.length === 0 ? <Empty>No phone has shown a pop-up in the last 30 days.</Empty> : (
        <div className="card tablewrap">
          <table className="runs">
            <thead><tr><th>Phone</th><th>Version</th><th>Pop-ups</th><th>Per day</th><th>Marked wrong</th><th>Wrong rate</th></tr></thead>
            <tbody>
              {data.byPhone.map((r) => (
                <tr key={`${r.deviceId}|${r.engine}|${r.keeperVersion}`}>
                  <td><b>{r.name ?? "Phone"}</b><div className="muted">{r.email ?? ""}</div></td>
                  <td className="muted">{label(r)}</td>
                  <td>{r.popups}</td>
                  <td>{perDay(r)}</td>
                  <td>{r.wrong}</td>
                  <td className="muted">{wrongRate(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Upload({ onDone, toast }: { onDone: () => void; toast: (m: string) => void }) {
  const [version, setVersion] = useState("");
  const [onnx, setOnnx] = useState<File | null>(null);
  const [spm, setSpm] = useState<File | null>(null);
  const [notes, setNotes] = useState("");
  const [cutoff, setCutoff] = useState("0.8");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const minRisk = Number(cutoff);
  const ok = /^[0-9A-Za-z._-]{1,32}$/.test(version.trim()) && onnx && spm && minRisk >= 0 && minRisk <= 1;

  const send = async () => {
    if (!ok) return;
    const v = version.trim();
    setErr("");
    try {
      setBusy("Uploading the model");
      await api.uploadKeeperFile(v, "keeper.onnx", onnx);
      setBusy("Uploading the word pieces");
      await api.uploadKeeperFile(v, "keeper.spm", spm);
      await api.patchKeeper(v, { minRisk, ...(notes.trim() ? { notes: notes.trim() } : {}) });
      toast(`Keeper ${v} uploaded. Publish it to send it to phones.`);
      setVersion("");
      setOnnx(null);
      setSpm(null);
      setNotes("");
      onDone();
    } catch (e) {
      setErr(errMsg(e, "Upload failed"));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="card" style={{ maxWidth: 560 }}>
      <h3 style={{ margin: "0 0 10px" }}>Upload a version</h3>
      {err && <ErrBanner e={err} />}
      <div className="kv" style={{ alignItems: "center", rowGap: 10 }}>
        <span className="muted">Version</span>
        <input placeholder="0.2" value={version} onChange={(e) => setVersion(e.target.value)} />
        <span className="muted">keeper.onnx</span>
        <input type="file" accept=".onnx" onChange={(e) => setOnnx(e.target.files?.[0] ?? null)} />
        <span className="muted">keeper.spm</span>
        <input type="file" accept=".spm,.model" onChange={(e) => setSpm(e.target.files?.[0] ?? null)} />
        <span className="muted">Cutoff</span>
        <input placeholder="0.8" value={cutoff} onChange={(e) => setCutoff(e.target.value)} />
        <span className="muted">Notes</span>
        <input placeholder="Exam 80%, caught 84%" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <button className="btn" style={{ marginTop: 14 }} disabled={!ok || !!busy} onClick={send}>{busy || "Upload"}</button>
    </div>
  );
}

export function Keeper({ toast }: { toast: (m: string) => void }) {
  const [versions, setVersions] = useState<KeeperVersion[] | null>(null);
  const [devices, setDevices] = useState<OverviewDevice[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(() => {
    api.keeperVersions().then((r) => { setVersions(r.versions); setErr(""); }).catch((e) => setErr(errMsg(e, "Keeper versions did not load")));
    api.getOverview().then((o) => setDevices(o.devices)).catch(() => setDevices([]));
  }, []);
  useEffect(load, [load]);

  const live = versions?.find((v) => v.live) ?? null;
  const onPhone = (v: string) => devices.filter((d) => String(d.engineStats?.keeperVersion ?? "") === v).length;
  const reporting = devices.filter((d) => d.engineStats?.keeperVersion != null).length;

  const publish = async (v: KeeperVersion) => {
    const rollback = live && v.createdAt < live.createdAt;
    if (!window.confirm(rollback ? `Roll phones back to Keeper ${v.version}?` : `Send Keeper ${v.version} to every phone?`)) return;
    setBusy(v.version);
    try {
      await api.publishKeeper(v.version);
      toast(`Keeper ${v.version} is live. Phones switch on their next check, on Wi-Fi.`);
      load();
    } catch (e) {
      setErr(errMsg(e, "Publish failed"));
    } finally {
      setBusy("");
    }
  };

  return (
    <Page title="Keeper" blurb="The safety model on phones. Publish a version and phones download it on Wi-Fi." errors={[err]}>
      {!versions ? <Spinner /> : (
        <>
          <div className="metrics" style={{ maxWidth: 560 }}>
            <div className="metric"><div className="val">{live ? live.version : BUILT_IN}</div><div className="lbl">{live ? "Published version" : "Version built into the app"}</div></div>
            <div className="metric"><div className="val">{onPhone(live ? live.version : BUILT_IN)}</div><div className="lbl">Phones running it</div></div>
            <div className="metric"><div className="val">{devices.length - reporting}</div><div className="lbl">Phones still on the old app</div></div>
          </div>

          <h2>Pop-up settings</h2>
          <PictureText toast={toast} />

          <h2>Alert settings</h2>
          <AlertSettings toast={toast} />

          <Popups />

          <h2>Versions</h2>
          {versions.length === 0 ? <Empty>Nothing uploaded yet. Phones run Keeper {BUILT_IN}, which ships inside app 0.6.0. Upload a new version here when there is one.</Empty> : (
            <div className="card tablewrap">
              <table className="runs">
                <thead><tr><th>Version</th><th>Files</th><th>Cutoff</th><th>Notes</th><th>Uploaded</th><th>Phones</th><th /></tr></thead>
                <tbody>
                  {versions.map((v) => (
                    <tr key={v.version}>
                      <td><b>{v.version}</b>{v.live && <span className="badge tag low" style={{ marginLeft: 8 }}>Live</span>}</td>
                      <td className="muted">{mb(v.onnxBytes)} model, {mb(v.spmBytes)} pieces</td>
                      <td className="muted">{v.minRisk}</td>
                      <td className="muted">{v.notes ?? ""}</td>
                      <td className="muted">{fmtWhen(v.createdAt)}</td>
                      <td>{onPhone(v.version)}</td>
                      <td>
                        {!v.live && (
                          <button className="btn ghost sm" disabled={!!busy || !v.onnxSha256 || !v.spmSha256} onClick={() => void publish(v)}>
                            {busy === v.version ? "Publishing" : live && v.createdAt < live.createdAt ? "Roll back to this" : "Publish"}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h2>New version</h2>
          <Upload onDone={load} toast={toast} />
        </>
      )}
    </Page>
  );
}
