import { type ReactNode, useEffect, useState } from "react";

import * as api from "./api";
import { type DeviceDetail as Detail } from "./api";
import { Meta, plain } from "./Events";
import { WrongReports } from "./pages/Reports";
import { ErrBanner, Sev, Spinner, errMsg } from "./ui";

const APP: Record<string, string> = { tiktok: "TikTok", instagram: "Instagram", chrome: "Chrome", snapchat: "Snapchat", roblox: "Roblox", whatsapp: "WhatsApp", x: "X", facebook: "Facebook", messages: "Messages" };
const THRESHOLD: Record<string, string> = { severe: "serious only", moderate: "serious and worth a look", all: "everything" };
const when = (s: string | null | undefined) => (s ? new Date(s).toLocaleString() : "never");
const onoff = (v: boolean | null | undefined) => (v === true ? "on" : v === false ? "off" : "unknown");

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div style={{ display: "contents" }}>
      <span className="muted">{k}</span>
      <span>{v}</span>
    </div>
  );
}

function Block({ title, rows, children }: { title: string; rows: [string, string][]; children?: ReactNode }) {
  return (
    <div className="card" style={{ padding: 14 }}>
      <h3 style={{ margin: "0 0 8px" }}>{title}</h3>
      <div className="kv">
        {rows.map(([k, v]) => <Row key={k} k={k} v={v} />)}
      </div>
      {children}
    </div>
  );
}

function ResendConfirmation({ id }: { id: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [err, setErr] = useState("");
  const send = async () => {
    setState("sending");
    setErr("");
    try {
      await api.resendConfirmation(id);
      setState("sent");
    } catch (e) {
      setErr(errMsg(e, "Email did not send"));
      setState("idle");
    }
  };
  return (
    <div className="row wrap" style={{ gap: 10, marginTop: 12 }}>
      <button className="btn sm" disabled={state !== "idle"} onClick={() => void send()}>
        {state === "sending" ? "Sending" : state === "sent" ? "Sent" : "Resend confirmation email"}
      </button>
      {err && <span className="small" style={{ color: "var(--high)" }}>{err}</span>}
    </div>
  );
}

const SCREEN_WORDS: Record<string, string> = { feed: "feed", short_video: "short videos", stories: "stories", chat_thread: "chat", search_results: "search", none: "unknown" };

function screenDetail(s: Record<string, unknown>): string {
  return Object.entries(s)
    .filter(([k]) => k.startsWith("screen:"))
    .map(([k, v]) => {
      const [pkg, label] = k.slice(7).split("|");
      const app = (pkg ?? "").split(".").slice(-1)[0] ?? pkg;
      return `${app} ${SCREEN_WORDS[label ?? ""] ?? label} ${String(v)}`;
    })
    .slice(0, 12)
    .join(", ");
}

export function DeviceDetail({ id }: { id: string }) {
  const [data, setData] = useState<{ device: Detail; events: api.AdminEvent[] } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api.getDevice(id).then(setData).catch((e) => setErr(errMsg(e, "This phone did not load")));
  }, [id]);
  if (err) return <ErrBanner e={err} />;
  if (!data) return <Spinner />;
  const d = data.device;
  const s = d.engineStats ?? {};
  const n = (k: string) => (s[k] == null ? "?" : String(s[k]));
  const apps = d.monitoredApps ? d.monitoredApps.map((a) => APP[a] ?? a).join(", ") : "all";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
      <div className="cols">
        <Block title="Phone" rows={[
          ["Child's age", d.childAge == null ? "not asked, set up before 0.6.2" : String(d.childAge)],
          ["Model", [d.deviceInfo?.manufacturer, d.deviceInfo?.model].filter(Boolean).join(" ") || "unknown"],
          ["Android", d.deviceInfo?.os ?? "unknown"],
          ["Battery", d.batteryLevel == null ? "not reported yet" : `${d.batteryLevel}%${d.batteryCharging ? ", charging" : ""}`],
          ["Last check in", when(d.lastSeenAt)],
          ["Set up", when(d.pairedAt ?? d.createdAt)],
        ]} />
        <Block title="Parent" rows={[
          ["Email", d.email ?? "?"],
          ["Email confirmed", onoff(d.emailVerified)],
          ["Alerts", onoff(d.emailAlertsEnabled)],
          ["Alert level", THRESHOLD[d.alertThreshold ?? ""] ?? d.alertThreshold ?? "?"],
          ["Pause screen on risk", onoff(d.overlayEnabled)],
          ["Watched apps", apps],
        ]}>
          {d.emailVerified === false && <ResendConfirmation id={d.id} />}
        </Block>
      </div>
      <div className="cols">
        <Block title="Monitoring switches on the phone" rows={[
          ["Read screen (accessibility)", s.screenReaderStuck === true ? "on in settings, but the phone stopped it" : onoff(d.accessibilityEnabled)],
          ["Read notifications", onoff(d.notificationAccessEnabled)],
          ["Battery saver exemption", onoff(d.batteryOptimizationExempt)],
        ]} />
        <Block title="Vision" rows={[
          ["Supported", d.visionSupported == null ? "unknown" : d.visionSupported ? "yes" : "no, needs Android 11"],
          ["Switched on", onoff(d.visionEnabled)],
          ["Tier", d.visionTier ? `${d.visionTier}, every ${Math.round((d.visionIntervalMs ?? 0) / 1000)} s` : "not running"],
          ["Frames checked", String(d.visionFrames ?? 0)],
          ["Last frame", when(d.visionLastFrameAt)],
          ["Last timings", `keeper ${n("lastKeeperMs")} ms, ocr ${n("lastOcrMs")} ms, image ${n("lastImageMs")} ms`],
          ["Models", `${n("ocr")} ${s.ocrReady === true ? "ready" : ""}, ${n("imageModel")} ${s.imageReady === true ? "ready" : ""}`],
          ["Keeper on phone", s.keeperVersion ? `${n("keeperVersion")}${s.keeperReady === true ? ", ready" : ", not loaded"}, ${n("keeperSource")}` : "unknown"],
          ["Keeper update", s.keeperUpdate ? `${n("keeperUpdate")}, live version ${n("keeperServerVersion")}` : "unknown"],
          ["Keeper checks", `${n("keeperHits")} flagged of ${n("keeperChecks")} texts since the app started`],
          ["Screen detection", s.screenMatched != null ? `${n("screenMatched")} screens recognised, ${n("screenUnmatched")} not${screenDetail(s) ? `. ${screenDetail(s)}` : ""}` : "not reported, app before 0.6.5"],
          ["App", n("engine")],
        ]} />
      </div>
      <div className="card" style={{ padding: 14 }}>
        <h3 style={{ margin: "0 0 8px" }}>"This was wrong" on this phone</h3>
        <WrongReports deviceId={data.device.id} showPhone={false} />
      </div>
      <div className="card" style={{ padding: 14 }}>
        <h3 style={{ margin: "0 0 8px" }}>Recent alerts on this phone</h3>
        {data.events.length === 0 ? <span className="muted" style={{ fontSize: 13 }}>Nothing flagged yet.</span> : data.events.map((e) => (
          <div key={e.id} style={{ padding: "8px 0", borderTop: "1px solid var(--border)" }}>
            <div style={{ fontSize: 14, lineHeight: "20px" }}>{plain(e)}</div>
            <div className="row wrap" style={{ gap: 8, marginTop: 4 }}>
              <b style={{ fontSize: 13 }}>{e.category ?? "Unknown"}</b>
              {e.severity && <Sev s={e.severity} />}
              <span className="muted" style={{ fontSize: 12 }}>{new Date(e.occurredAt).toLocaleString()}</span>
            </div>
            <Meta e={e} />
          </div>
        ))}
      </div>
    </div>
  );
}
