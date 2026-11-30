import { createHash } from "node:crypto";

import { eq, inArray } from "drizzle-orm";

import { db } from "../db/client";
import { appConfig } from "../db/schema";

export type AlertFormat = "context" | "classic" | "ab";
export type WrongReportText = "full" | "line" | "none";
export type ScreenSignatures = Record<string, Record<string, string[]>>;

export type ConfigValues = {
  ocrPopups: boolean;
  screenContextApps: string[];
  screenSignatures: ScreenSignatures;
  alertFormat: AlertFormat;
  wrongReportText: WrongReportText;
};

const DEFAULTS: ConfigValues = { ocrPopups: false, screenContextApps: [], screenSignatures: {}, alertFormat: "context", wrongReportText: "full" };
const KEYS = Object.keys(DEFAULTS) as (keyof ConfigValues)[];

let cache: { value: ConfigValues; meta: Record<string, { by: string | null; at: Date | null }>; at: number } | null = null;

async function load() {
  if (cache && Date.now() - cache.at < 30_000) return cache;
  const rows = await db.select().from(appConfig).where(inArray(appConfig.key, KEYS));
  const value: ConfigValues = { ...DEFAULTS };
  const meta: Record<string, { by: string | null; at: Date | null }> = {};
  for (const r of rows) {
    (value as Record<string, unknown>)[r.key] = r.value;
    meta[r.key] = { by: r.updatedBy, at: r.updatedAt };
  }
  cache = { value, meta, at: Date.now() };
  return cache;
}

export async function getConfig(): Promise<ConfigValues> {
  return (await load()).value;
}

export async function setConfig(patch: Partial<ConfigValues>, by: string | null): Promise<void> {
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    await db
      .insert(appConfig)
      .values({ key, value, updatedBy: by, updatedAt: new Date() })
      .onConflictDoUpdate({ target: appConfig.key, set: { value, updatedBy: by, updatedAt: new Date() } });
  }
  cache = null;
}

export async function configSummary() {
  const c = await load();
  const latest = Object.values(c.meta).sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0))[0];
  return { ...c.value, updatedBy: latest?.by ?? null, updatedAt: latest?.at ?? null };
}

export async function ocrPopups(): Promise<boolean> {
  return (await getConfig()).ocrPopups;
}

export async function setOcrPopups(value: boolean, by: string | null): Promise<void> {
  await setConfig({ ocrPopups: value }, by);
}

export async function trustedScreenApps(): Promise<Set<string>> {
  return new Set((await getConfig()).screenContextApps);
}

export function formatForAccount(format: AlertFormat, accountId: string): "context" | "classic" {
  if (format !== "ab") return format;
  return createHash("sha256").update(accountId).digest()[0]! % 2 === 0 ? "context" : "classic";
}

export async function accountFormat(accountId: string): Promise<"context" | "classic"> {
  return formatForAccount((await getConfig()).alertFormat, accountId);
}

export async function getOne<K extends keyof ConfigValues>(key: K): Promise<ConfigValues[K]> {
  const [row] = await db.select({ value: appConfig.value }).from(appConfig).where(eq(appConfig.key, key)).limit(1);
  return (row?.value as ConfigValues[K]) ?? DEFAULTS[key];
}
