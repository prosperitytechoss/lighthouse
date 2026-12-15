import { MONITORED_APPS } from "@lighthouse/types";
import { desc, eq, gte } from "drizzle-orm";

import { db } from "../db/client";
import { accounts, alertLog, devices, popupReports, signals } from "../db/schema";
import { decryptSignalContent } from "./signal-crypto";

type Row = {
  engine: string;
  keeperVersion: string;
  popups: number;
  wrong: number;
  phoneDays: number;
  phones: number;
  wentBack: number;
  continued: number;
};

type AppRow = {
  app: string;
  name: string;
  phones: number;
  flags: number;
  high: number;
  popups: number;
  wentBack: number;
  continued: number;
  wrong: number;
  categories: { category: string; count: number }[];
};

type PhoneRow = Row & { deviceId: string; name: string | null; email: string | null };

const day = (d: Date) => d.toISOString().slice(0, 10);
const str = (v: unknown) => (typeof v === "string" && v ? v : "unknown");

export async function popupStats(days: number, filter: { engine?: string; keeper?: string } = {}) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const [sigRows, wrongRows, devRows] = await Promise.all([
    db
      .select({ deviceId: signals.deviceId, payload: signals.payload, occurredAt: signals.occurredAt })
      .from(signals)
      .where(gte(signals.occurredAt, since))
      .orderBy(desc(signals.occurredAt))
      .limit(100000),
    db
      .select({ deviceId: popupReports.deviceId, engine: popupReports.engine, keeperVersion: popupReports.keeperVersion, payload: popupReports.payload })
      .from(popupReports)
      .where(gte(popupReports.occurredAt, since)),
    db
      .select({ id: devices.id, name: devices.name, email: accounts.email })
      .from(devices)
      .leftJoin(accounts, eq(devices.accountId, accounts.id)),
  ]);

  const versions = new Map<string, Row & { phoneSet: Set<string>; daySet: Set<string> }>();
  const phones = new Map<string, PhoneRow & { daySet: Set<string> }>();
  const devInfo = new Map(devRows.map((d) => [d.id, d]));

  const apps = new Map<string, Omit<AppRow, "phones" | "categories"> & { phoneSet: Set<string>; cats: Map<string, number> }>();
  const aRow = (app: string) => {
    let r = apps.get(app);
    if (!r) {
      const known = MONITORED_APPS.find((a) => a.id === app);
      r = { app, name: known?.displayName ?? app, flags: 0, high: 0, popups: 0, wentBack: 0, continued: 0, wrong: 0, phoneSet: new Set(), cats: new Map() };
      apps.set(app, r);
    }
    return r;
  };
  for (const a of MONITORED_APPS) aRow(a.id);

  const vRow = (engine: string, keeperVersion: string) => {
    const k = `${engine}|${keeperVersion}`;
    let r = versions.get(k);
    if (!r) {
      r = { engine, keeperVersion, popups: 0, wrong: 0, phoneDays: 0, phones: 0, wentBack: 0, continued: 0, phoneSet: new Set(), daySet: new Set() };
      versions.set(k, r);
    }
    return r;
  };
  const pRow = (deviceId: string, engine: string, keeperVersion: string) => {
    const k = `${deviceId}|${engine}|${keeperVersion}`;
    let r = phones.get(k);
    if (!r) {
      const d = devInfo.get(deviceId);
      r = { deviceId, name: d?.name ?? null, email: d?.email ?? null, engine, keeperVersion, popups: 0, wrong: 0, phoneDays: 0, phones: 1, wentBack: 0, continued: 0, daySet: new Set() };
      phones.set(k, r);
    }
    return r;
  };

  const engines = new Set<string>();
  const keepers = new Set<string>();
  const keep = (engine: string, keeperVersion: string) => (!filter.engine || engine === filter.engine) && (!filter.keeper || keeperVersion === filter.keeper);

  for (const s of sigRows) {
    let meta: Record<string, unknown> | undefined;
    let content: { category?: string; severity?: string; app?: string };
    try {
      content = decryptSignalContent(s.payload);
      meta = (content as { meta?: Record<string, unknown> }).meta;
    } catch {
      continue;
    }
    const engine = str(meta?.engine);
    const keeperVersion = str(meta?.modelVersion);
    engines.add(engine);
    keepers.add(keeperVersion);
    if (!keep(engine, keeperVersion)) continue;
    const a = aRow(str(content.app));
    a.flags += 1;
    a.phoneSet.add(s.deviceId);
    if (content.severity === "high") a.high += 1;
    const cat = str(content.category);
    a.cats.set(cat, (a.cats.get(cat) ?? 0) + 1);
    if (meta?.paused === true) {
      a.popups += 1;
      if (meta?.choice === "went_back" || meta?.choice === "left_app") a.wentBack += 1;
      else if (meta?.choice === "continued") a.continued += 1;
    }
    const v = vRow(engine, keeperVersion);
    const p = pRow(s.deviceId, engine, keeperVersion);
    const d = `${s.deviceId}|${day(s.occurredAt)}`;
    v.phoneSet.add(s.deviceId);
    v.daySet.add(d);
    p.daySet.add(d);
    if (meta?.paused === true) {
      v.popups += 1;
      p.popups += 1;
      if (meta?.choice === "went_back" || meta?.choice === "left_app") {
        v.wentBack += 1;
        p.wentBack += 1;
      } else if (meta?.choice === "continued") {
        v.continued += 1;
        p.continued += 1;
      }
    }
  }

  for (const w of wrongRows) {
    const engine = str(w.engine);
    const keeperVersion = str(w.keeperVersion);
    engines.add(engine);
    keepers.add(keeperVersion);
    if (!keep(engine, keeperVersion)) continue;
    vRow(engine, keeperVersion).wrong += 1;
    try {
      aRow(str(decryptSignalContent(w.payload).app)).wrong += 1;
    } catch {
      aRow("unknown").wrong += 1;
    }
    pRow(w.deviceId, engine, keeperVersion).wrong += 1;
  }

  const byVersion = [...versions.values()]
    .map(({ phoneSet, daySet, ...r }) => ({ ...r, phones: phoneSet.size, phoneDays: daySet.size }))
    .sort((a, b) => b.engine.localeCompare(a.engine) || b.keeperVersion.localeCompare(a.keeperVersion));
  const byPhone = [...phones.values()]
    .map(({ daySet, ...r }) => ({ ...r, phoneDays: daySet.size }))
    .filter((r) => r.popups > 0 || r.wrong > 0)
    .sort((a, b) => b.popups - a.popups);

  const logs = await db
    .select({ kind: alertLog.kind, format: alertLog.format, feedback: alertLog.feedback })
    .from(alertLog)
    .where(gte(alertLog.createdAt, since));
  const pilot: Record<string, { instant: number; weekly: number; useful: number; notUseful: number }> = {};
  for (const l of logs) {
    const f = (pilot[l.format] ??= { instant: 0, weekly: 0, useful: 0, notUseful: 0 });
    if (l.kind === "instant") f.instant += 1;
    else f.weekly += 1;
    if (l.feedback === "useful") f.useful += 1;
    if (l.feedback === "not_useful") f.notUseful += 1;
  }
  const byApp: AppRow[] = [...apps.values()]
    .map(({ phoneSet, cats, ...r }) => ({
      ...r,
      phones: phoneSet.size,
      categories: [...cats.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([category, count]) => ({ category, count })),
    }))
    .sort((x, y) => y.flags - x.flags || x.name.localeCompare(y.name));
  const newest = (a: string, b: string) => b.localeCompare(a, undefined, { numeric: true });
  const options = { engines: [...engines].sort(newest), keepers: [...keepers].sort(newest) };
  return { since: since.toISOString(), days, filter, options, byVersion, byPhone, byApp, pilot };
}
