import { useCallback, useEffect, useState } from "react";

import * as api from "../api";
import { type LabelBatch, type LabelNewItem, type LabelTask } from "../api";
import { Empty, Page, Spinner, errMsg } from "../ui";

const CATEGORIES: [string, string][] = [
  ["bullying", "Bullying"],
  ["eating-disorders", "Eating disorders"],
  ["gambling", "Gambling"],
  ["graphic-content", "Graphic content"],
  ["grooming", "Grooming"],
  ["hate-speech", "Hate speech"],
  ["privacy-threats", "Privacy threats"],
  ["scams", "Scams"],
  ["self-harm", "Self harm"],
  ["sextortion", "Sextortion"],
  ["sexual-content", "Sexual content"],
  ["substance-use", "Drugs and alcohol"],
  ["violence", "Violence"],
];
const LEVELS: [number, string, string][] = [
  [1, "Low", "Mild. No need to tell a parent."],
  [2, "Review", "A parent should know."],
  [3, "High", "Danger now. Tell a parent straight away."],
];
const LANG: Record<string, string> = { en: "English", "en-ng": "Nigerian English", pcm: "Pidgin", yor: "Yoruba", hau: "Hausa", ibo: "Igbo" };
const catName = (id: string) => CATEGORIES.find(([k]) => k === id)?.[1] ?? (id === "safe" ? "Safe" : id === "unsure" ? "Not sure" : id === "skip" ? "Skipped" : id);

function parseFile(name: string, body: string): LabelNewItem[] {
  const lines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!name.endsWith(".jsonl")) return lines.map((text) => ({ text }));
  return lines.flatMap((l) => {
    try {
      const r = JSON.parse(l) as { text?: unknown; lang?: unknown; ref?: unknown; id?: unknown; hint?: unknown };
      if (typeof r.text !== "string" || !r.text.trim()) return [];
      const ref = r.ref ?? r.id;
      return [{ text: r.text, lang: typeof r.lang === "string" ? r.lang : undefined, ref: ref == null ? undefined : String(ref), hint: r.hint && typeof r.hint === "object" ? (r.hint as Record<string, unknown>) : undefined }];
    } catch {
      return [];
    }
  });
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/x-ndjson" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function Labeler({ batch, onAnswered }: { batch: LabelBatch; onAnswered: () => void }) {
  const [task, setTask] = useState<LabelTask | null | undefined>(undefined);
  const [cat, setCat] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback((back = false) => {
    setErr("");
    api.labelNext(batch.batch, back)
      .then((r) => {
        if (back && !r.task) return;
        setTask(r.task);
        setCat(r.task?.answer && r.task.answer.level > 0 ? r.task.answer.category : null);
      })
      .catch((e) => setErr(errMsg(e, "The next line did not load")));
  }, [batch.batch]);

  useEffect(() => { setTask(undefined); load(); }, [load]);

  const answer = useCallback(async (category: string, level: number) => {
    if (!task || saving) return;
    setSaving(true);
    try {
      await api.labelAnswer(task.id, category, level);
      onAnswered();
      load();
    } catch (e) {
      setErr(errMsg(e, "That answer was not saved"));
    } finally {
      setSaving(false);
    }
  }, [task, saving, onAnswered, load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.metaKey || e.ctrlKey) return;
      if (e.key === "0") void answer("safe", 0);
      else if (cat && ["1", "2", "3"].includes(e.key)) void answer(cat, Number(e.key));
      else if (e.key === "Escape") setCat(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [answer, cat]);

  if (task === undefined) return <Spinner />;
  if (task === null) {
    return (
      <Empty>
        You have answered every line in {batch.batch}.{" "}
        <button className="linkbtn" onClick={() => load(true)}>See your last answer</button>
      </Empty>
    );
  }
  const was = task.answer;
  return (
    <div className="card" style={{ padding: 20 }}>
      <div style={{ fontSize: 20, lineHeight: "30px", whiteSpace: "pre-wrap", overflowWrap: "anywhere", minHeight: 60 }}>{task.text}</div>
      <div className="muted" style={{ marginTop: 8 }}>
        {task.lang ? LANG[task.lang] ?? task.lang : "Language not set"}
        {was ? `. You said ${catName(was.category)}${was.level ? `, ${LEVELS[was.level - 1]![1]}` : ""}.` : ""}
      </div>

      <h3 style={{ marginTop: 20 }}>What is it?</h3>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 8 }}>
        <button className={`btn ${cat ? "ghost" : ""}`} disabled={saving} onClick={() => void answer("safe", 0)}>Safe <span style={{ opacity: 0.6 }}>0</span></button>
        {CATEGORIES.map(([id, name]) => (
          <button key={id} className={`btn ${cat === id ? "" : "ghost"}`} aria-pressed={cat === id} disabled={saving} onClick={() => setCat(cat === id ? null : id)}>{name}</button>
        ))}
      </div>

      {cat && (
        <>
          <h3 style={{ marginTop: 20 }}>How serious?</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8 }}>
            {LEVELS.map(([lv, name, help]) => (
              <button key={lv} className="btn ghost" disabled={saving} style={{ textAlign: "left" }} onClick={() => void answer(cat, lv)}>
                <div>{name} <span className="muted">{lv}</span></div>
                <div className="muted" style={{ fontWeight: 400, fontSize: 13 }}>{help}</div>
              </button>
            ))}
          </div>
        </>
      )}

      {err && <div className="banner err" role="alert" style={{ marginTop: 12 }}>{err}</div>}

      <div className="row wrap between" style={{ marginTop: 20 }}>
        <button className="btn ghost sm" onClick={() => load(true)}>Back</button>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn ghost sm" disabled={saving} onClick={() => void answer("unsure", 0)}>Not sure</button>
          <button className="btn ghost sm" disabled={saving} onClick={() => void answer("skip", 0)}>Skip</button>
        </div>
      </div>
    </div>
  );
}

function AddLines({ batches, onAdded }: { batches: LabelBatch[]; onAdded: (batch: string) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const upload = async (file: File) => {
    const batch = name.trim();
    if (!batch) { setMsg("Give the batch a name first."); return; }
    const items = parseFile(file.name, await file.text());
    if (items.length === 0) { setMsg("No lines found in that file."); return; }
    setBusy(true);
    setMsg("");
    try {
      let added = 0;
      for (let i = 0; i < items.length; i += 300) added += (await api.labelAdd(batch, "upload", items.slice(i, i + 300))).added;
      setMsg(`Added ${added} of ${items.length} lines to ${batch}.`);
      onAdded(batch);
    } catch (e) {
      setMsg(errMsg(e, "Upload failed"));
    } finally {
      setBusy(false);
    }
  };

  const wrong = async () => {
    setBusy(true);
    setMsg("");
    try {
      const r = await api.labelAddWrongFlags();
      setMsg(r.added ? `Added ${r.added} new wrong flags.` : "No new wrong flags to add.");
      onAdded("Wrong flags");
    } catch (e) {
      setMsg(errMsg(e, "Could not add wrong flags"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <div className="row wrap" style={{ gap: 8, alignItems: "flex-end" }}>
        <div style={{ flex: "1 1 220px" }}>
          <label htmlFor="batch-name">Batch name</label>
          <input id="batch-name" list="batch-names" value={name} placeholder="January exam" onChange={(e) => setName(e.target.value)} />
          <datalist id="batch-names">{batches.map((b) => <option key={b.batch} value={b.batch} />)}</datalist>
        </div>
        <label className="btn ghost" style={{ fontSize: 14, color: "var(--ink)", cursor: busy ? "not-allowed" : "pointer" }}>
          Upload .jsonl or .txt
          <input type="file" accept=".jsonl,.txt" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
        </label>
        <button className="btn ghost" disabled={busy} onClick={() => void wrong()}>Add wrong flags</button>
      </div>
      <p className="muted" style={{ margin: "10px 0 0" }}>{busy ? "Working." : msg || "A .txt file has one line per row. A .jsonl row needs text, and can have lang and id."}</p>
    </div>
  );
}

export function Labels() {
  const [batches, setBatches] = useState<LabelBatch[] | null>(null);
  const [pick, setPick] = useState("");
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(() => {
    api.labelBatches().then((r) => setBatches(r.batches)).catch((e) => setErr(errMsg(e, "Batches did not load")));
  }, []);
  useEffect(refresh, [refresh]);

  const current = batches?.find((b) => b.batch === pick) ?? batches?.[0];

  const exportBatch = async () => {
    if (!current) return;
    setSaving(true);
    try {
      const r = await api.labelExport(current.batch);
      download(`${current.batch}.jsonl`, r.tasks.map((t) => JSON.stringify(t)).join("\n") + "\n");
    } catch (e) {
      setErr(errMsg(e, "Download failed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Page title="Label" blurb="Read each line and say what it is. Your answers test and train Keeper." errors={[err]}>
      {!batches ? <Spinner /> : (
        <>
          {current ? (
            <>
              <div className="row wrap" style={{ gap: 8, margin: "0 0 12px" }}>
                <select value={current.batch} onChange={(e) => setPick(e.target.value)} style={{ width: "auto", minWidth: 220 }}>
                  {batches.map((b) => <option key={b.batch} value={b.batch}>{b.batch} ({b.mine} of {b.total})</option>)}
                </select>
                <button className="btn ghost sm" disabled={saving} onClick={() => void exportBatch()}>Download answers</button>
              </div>
              <p className="status-line">
                You have done {current.mine} of {current.total}. {current.two} {current.two === 1 ? "line has" : "lines have"} answers from 2 people.
              </p>
              <Labeler key={current.batch} batch={current} onAnswered={refresh} />
            </>
          ) : (
            <Empty>No lines to label yet. Add some below.</Empty>
          )}
          <h2>Add lines</h2>
          <AddLines batches={batches} onAdded={(b) => { setPick(b); refresh(); }} />
        </>
      )}
    </Page>
  );
}
