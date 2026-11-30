import { CATEGORY_NAMES, MONITORED_APP_IDS, MONITORED_APPS, SEVERITY_NAMES } from "@lighthouse/types";
import { and, desc, eq, gte } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";

import { db } from "../db/client";
import { accounts, alertLog, devices, signals } from "../db/schema";
import { thresholdSeverities } from "../lib/alerts";
import {
  ALWAYS_ELIGIBLE,
  type ChildChoice,
  choiceForInstant,
  countPhrase,
  guideFor,
  HOW_PHRASE,
  type HowContext,
  isUrgent,
  resolveChoice,
  resolveContext,
} from "../lib/alert-context";
import { feedbackLinks } from "../lib/alert-feedback";
import { formatForAccount, getConfig } from "../lib/app-config";
import { requireDevice, requireParent } from "../lib/auth-middleware";
import { EPISODE_WINDOW_SECONDS, groupEpisodes, type RawSignal } from "../lib/episodes";
import { ah, publicBaseUrl } from "../lib/http";
import { redis } from "../lib/redis";
import { decryptSignalContent, encryptSignalContent } from "../lib/signal-crypto";
import { emailService } from "../services/email";

type IngestItem = { category: string; severity: string; app: string; channel?: string; meta?: Record<string, unknown> };

const CONTEXT_RANK: Record<string, number> = { search: 6, chat_sent: 5, chat_private: 4, chat: 3, chat_group: 2 };

async function todayCounts(deviceId: string): Promise<Map<string, number>> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const rows = await db
    .select({ payload: signals.payload })
    .from(signals)
    .where(and(eq(signals.deviceId, deviceId), gte(signals.occurredAt, since)))
    .limit(2000);
  const out = new Map<string, number>();
  for (const r of rows) {
    try {
      const c = decryptSignalContent(r.payload);
      const k = `${c.app}|${c.category}`;
      out.set(k, (out.get(k) ?? 0) + 1);
    } catch {
      continue;
    }
  }
  return out;
}

async function openEpisode(deviceId: string, app: string, category: string): Promise<boolean> {
  const key = `pushalert:${deviceId}:${app}:${category}`;
  const isNew = await redis.set(key, "1", { EX: EPISODE_WINDOW_SECONDS, NX: true });
  if (!isNew) await redis.expire(key, EPISODE_WINDOW_SECONDS);
  return Boolean(isNew);
}

async function maybeNotify(accountId: string, deviceId: string, items: IngestItem[], baseUrl: string): Promise<void> {
  const [acct] = await db
    .select({
      email: accounts.email,
      verified: accounts.emailVerified,
      alertsOn: accounts.emailAlertsEnabled,
      threshold: accounts.alertThreshold,
    })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .limit(1);
  if (!acct?.verified || !acct.alertsOn) return;

  const allowed = new Set(thresholdSeverities(acct.threshold));
  const cfg = await getConfig();
  const pool = items.filter((i) => cfg.ocrPopups || i.channel !== "ocr");
  if (pool.length === 0) return;

  const [dev] = await db.select({ name: devices.name }).from(devices).where(eq(devices.id, deviceId)).limit(1);
  const deviceName = dev?.name ?? "your child's device";
  const format = formatForAccount(cfg.alertFormat, accountId);

  if (format === "classic") {
    const high = pool.filter((i) => allowed.has(i.severity));
    const groups = new Map<string, { app: string; category: string; paused: boolean }>();
    for (const h of high) {
      const k = `${h.app}|${h.category}`;
      groups.set(k, { app: h.app, category: h.category, paused: h.meta?.paused === true || groups.get(k)?.paused === true });
    }
    const fresh: { app: string; category: string; paused: boolean }[] = [];
    for (const g of groups.values()) if (await openEpisode(deviceId, g.app, g.category)) fresh.push(g);
    if (fresh.length === 0) return;
    await emailService.sendUrgentAlert(acct.email, {
      apps: Array.from(new Set(fresh.map((g) => APP_LABEL.get(g.app) ?? g.app))),
      categories: Array.from(new Set(fresh.map((g) => g.category))),
      deviceName,
      blocked: fresh.some((g) => g.paused),
    });
    for (const g of fresh) await db.insert(alertLog).values({ deviceId, accountId, kind: "instant", format, category: g.category });
    return;
  }

  const trusted = new Set(cfg.screenContextApps);
  const counts = await todayCounts(deviceId);
  type Group = { app: string; category: string; ctx: HowContext; choice: ChildChoice | null; paused: boolean };
  const groups = new Map<string, Group>();
  for (const i of pool) {
    const ctx = resolveContext(i.meta, i.channel ?? "text", i.app, trusted);
    const n = counts.get(`${i.app}|${i.category}`) ?? 1;
    const eligible = allowed.has(i.severity) || ALWAYS_ELIGIBLE.has(i.category);
    if (!eligible || !isUrgent(i.category, i.severity, ctx, n)) continue;
    const k = `${i.app}|${i.category}`;
    const prev = groups.get(k);
    const choice = resolveChoice(i.meta);
    if (!prev || (CONTEXT_RANK[ctx] ?? 0) > (CONTEXT_RANK[prev.ctx] ?? 0)) {
      groups.set(k, { app: i.app, category: i.category, ctx, choice: choice ?? prev?.choice ?? null, paused: i.meta?.paused === true || Boolean(prev?.paused) });
    } else if (choice && !prev.choice) {
      prev.choice = choice;
    }
  }

  let sent = 0;
  for (const g of groups.values()) {
    if (sent >= 3) break;
    if (!(await openEpisode(deviceId, g.app, g.category))) continue;
    const [log] = await db
      .insert(alertLog)
      .values({ deviceId, accountId, kind: "instant", format, category: g.category, context: g.ctx })
      .returning({ id: alertLog.id });
    const n = counts.get(`${g.app}|${g.category}`) ?? 1;
    await emailService.sendUrgentAlert(acct.email, {
      apps: [APP_LABEL.get(g.app) ?? g.app],
      categories: [g.category],
      deviceName,
      blocked: g.paused,
      details: {
        category: g.category,
        app: APP_LABEL.get(g.app) ?? g.app,
        how: HOW_PHRASE[g.ctx],
        often: countPhrase(n, "today"),
        onPhone: g.paused ? ["Lighthouse paused the screen.", choiceForInstant(g.choice)].filter(Boolean).join(" ").replace(/([^.])$/, "$1.") : null,
        guide: guideFor(g.category),
        feedback: log ? feedbackLinks(baseUrl, log.id) : null,
      },
    });
    sent += 1;
  }
}

// Monitored-app id → display name ("whatsapp" → "WhatsApp") for alert emails.
const APP_LABEL = new Map<string, string>(MONITORED_APPS.map((a) => [a.id, a.displayName]));

export const signalsRouter = Router();

// Validation taxonomy comes straight from the central registry in @lighthouse/types
// (no local mirror) — CATEGORY_NAMES, SEVERITY_NAMES, and the monitored-app ids.
const nonEmpty = <T>(arr: readonly T[]) => arr as unknown as [T, ...T[]];

// ── A2: POST /signals — child ingest (device-authed). Batch, encrypt-on-write ──
const SignalItem = z.object({
  category: z.enum(nonEmpty(CATEGORY_NAMES)),
  severity: z.enum(nonEmpty(SEVERITY_NAMES)),
  app: z.enum(nonEmpty(MONITORED_APP_IDS)),
  occurredAt: z.string().datetime({ offset: true }),
  channel: z.enum(["text", "notification", "ocr", "image"]).default("text"),
  meta: z.record(z.union([z.string().max(64), z.number(), z.boolean()])).optional(),
});
const IngestBody = z.object({
  signals: z.array(SignalItem).min(1).max(200),
  // Additive + backward-compatible: tags the batch's origin. Defaults to
  // 'synthetic' (the DEV producer); the Stage B real producer sends 'real'.
  source: z.enum(["synthetic", "real"]).default("synthetic"),
});

signalsRouter.post(
  "/",
  requireDevice,
  ah(async (req, res) => {
    const { signals: items, source } = IngestBody.parse(req.body);
    // deviceId/accountId come from the device token — the client can't widen scope.
    const rows = items.map((it) => ({
      deviceId: req.deviceId!,
      accountId: req.accountId!,
      payload: encryptSignalContent({ category: it.category, severity: it.severity, app: it.app, ...(it.meta ? { meta: it.meta } : {}) }),
      source,
      channel: it.channel,
      occurredAt: new Date(it.occurredAt),
    }));
    await db.insert(signals).values(rows);
    // Heartbeat: this device just reported, so it's alive now.
    await db.update(devices).set({ lastSeenAt: new Date() }).where(eq(devices.id, req.deviceId!));
    // High-severity push alert to the parent (opt-in), per-episode deduped, non-blocking.
    void maybeNotify(req.accountId!, req.deviceId!, items, publicBaseUrl(req)).catch(() => {});
    res.json({ ok: true, count: rows.length });
  }),
);

// ── A3: GET /signals — parent feed (decrypt-on-read), account-scoped ──────────
const ListQuery = z.object({
  deviceId: z.string().uuid().optional(),
  since: z.string().datetime({ offset: true }).optional(),
  // Cap matches what the parent feed/deep-dive request (500). Was 200, which
  // 400'd those calls → the Activity feed silently showed "No activity yet" while
  // Home (summary endpoint, uncapped) correctly showed the real count.
  limit: z.coerce.number().int().positive().max(500).default(50),
});

signalsRouter.get(
  "/",
  requireParent,
  ah(async (req, res) => {
    const q = ListQuery.parse(req.query);
    const conds = [eq(signals.accountId, req.accountId!)];
    if (q.deviceId) conds.push(eq(signals.deviceId, q.deviceId));
    if (q.since) conds.push(gte(signals.occurredAt, new Date(q.since)));
    const rows = await db
      .select()
      .from(signals)
      .where(and(...conds))
      .orderBy(desc(signals.occurredAt))
      .limit(q.limit);
    const out = rows.map((r) => {
      const c = decryptSignalContent(r.payload);
      return {
        id: r.id,
        deviceId: r.deviceId,
        category: c.category,
        severity: c.severity,
        app: c.app,
        occurredAt: r.occurredAt,
        source: r.source,
      };
    });
    res.json({ ok: true, signals: out });
  }),
);

// ── A3: GET /signals/summary — weekly counts, decrypt + aggregate IN THE APP ──
// (No SQL GROUP BY: category/severity are encrypted. Volume is tiny.)
const SummaryQuery = z.object({ range: z.enum(["week"]).default("week") });

signalsRouter.get(
  "/summary",
  requireParent,
  ah(async (req, res) => {
    const { range } = SummaryQuery.parse(req.query);
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const rows = await db
      .select()
      .from(signals)
      .where(and(eq(signals.accountId, req.accountId!), gte(signals.occurredAt, since)));

    let total = 0;
    const byDevice: Record<string, number> = {};
    const byCategory: Record<string, number> = {};
    const bySeverity: Record<string, number> = {};
    const byApp: Record<string, number> = {};
    for (const r of rows) {
      const c = decryptSignalContent(r.payload);
      total += 1;
      byDevice[r.deviceId] = (byDevice[r.deviceId] ?? 0) + 1;
      byCategory[c.category] = (byCategory[c.category] ?? 0) + 1;
      bySeverity[c.severity] = (bySeverity[c.severity] ?? 0) + 1;
      byApp[c.app] = (byApp[c.app] ?? 0) + 1;
    }
    res.json({ ok: true, range, since: since.toISOString(), total, byDevice, byCategory, bySeverity, byApp });
  }),
);

// ── GET /signals/episodes — grouped feed (decrypt + group ON READ) ────────────
// Raw signals stay stored; we group them into episodes at query time (volume is
// tiny for the pilot). High-severity episodes are returned individually as cards;
// everything below is collapsed into one lower-priority count (no N rows).
const EpisodesQuery = z.object({
  deviceId: z.string().uuid().optional(),
  // Drill-down filters (applied AFTER decrypt + group — category/app are encrypted).
  app: z.enum(nonEmpty(MONITORED_APP_IDS)).optional(),
  category: z.enum(nonEmpty(CATEGORY_NAMES)).optional(),
  since: z.string().datetime({ offset: true }).optional(),
  // Cap on raw rows scanned (not episodes); generous for the pilot.
  limit: z.coerce.number().int().positive().max(5000).default(2000),
});

signalsRouter.get(
  "/episodes",
  requireParent,
  ah(async (req, res) => {
    const q = EpisodesQuery.parse(req.query);
    const since = q.since ? new Date(q.since) : new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const conds = [eq(signals.accountId, req.accountId!), gte(signals.occurredAt, since)];
    if (q.deviceId) conds.push(eq(signals.deviceId, q.deviceId));
    const rows = await db
      .select()
      .from(signals)
      .where(and(...conds))
      .orderBy(desc(signals.occurredAt))
      .limit(q.limit);

    const raw: RawSignal[] = rows.map((r) => {
      const c = decryptSignalContent(r.payload);
      return {
        id: r.id,
        deviceId: r.deviceId,
        category: c.category,
        severity: c.severity,
        app: c.app,
        occurredAt: r.occurredAt,
      };
    });

    let all = groupEpisodes(raw);
    // Drill-down: narrow to a single app and/or category (post-group, decrypted).
    if (q.app) all = all.filter((e) => e.app === q.app);
    if (q.category) all = all.filter((e) => e.category === q.category);
    // High-severity episodes shown individually; the rest collapse to one count.
    const episodes = all.filter((e) => e.topSeverity === "high");
    const lower = all.filter((e) => e.topSeverity !== "high");
    const lowerPriority = {
      episodeCount: lower.length,
      count: lower.reduce((n, e) => n + e.count, 0),
    };

    res.json({
      ok: true,
      since: since.toISOString(),
      totalSignals: raw.length,
      episodes,
      lowerPriority,
    });
  }),
);
