import { desc, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";

import { env, isProd } from "../config/env";
import {
  consumeMagicToken,
  createAdminSession,
  createMagicToken,
  destroyAdminSession,
  isAdmin,
  requireAdmin,
} from "../lib/admin-auth";
import { db } from "../db/client";
import { accounts, devices, popupReports } from "../db/schema";
import { recentEvents } from "../lib/admin-events";
import { decryptSignalContent } from "../lib/signal-crypto";
import { buildOverview } from "../lib/admin-overview";
import { popupStats } from "../lib/popup-stats";
import { configSummary, setConfig } from "../lib/app-config";
import { createConfirmToken } from "../lib/email-confirm";
import { JOB_NAMES, recentRuns, runJob, type JobName } from "../lib/harvest";
import { ah, allowRequest, clientIp, publicBaseUrl } from "../lib/http";
import { harvestSchedule } from "../lib/jobs";
import { LABEL_ANSWERS, addTasks, addWrongFlags, batchSummary, exportBatch, lastAnswered, nextTask, saveAnswer } from "../lib/labels";
import { logger } from "../lib/logger";
import { queueStats } from "../lib/queue";
import { runWeeklyDigests } from "../services/digest";
import { emailService } from "../services/email";

export const adminRouter = Router();

/**
 * Request a magic link. Always responds ok (never reveals who's allow-listed).
 * In DEV the magic URL is returned in the body so the flow is testable without
 * email delivery — see the Resend blocker note in the report.
 */
adminRouter.post(
  "/login",
  ah(async (req, res) => {
    const { email } = z.object({ email: z.string().email() }).parse(req.body);
    if (!(await allowRequest(`adminlogin:${clientIp(req)}`, 5, 60))) {
      res.status(429).json({ ok: false, error: "Too many attempts, try again shortly." });
      return;
    }
    let devMagicUrl: string | undefined;
    if (isAdmin(email)) {
      const token = await createMagicToken(email);
      const url = `${env.ADMIN_APP_URL}/auth/callback?token=${token}`;
      try {
        await emailService.sendMagicLink(email, url);
      } catch (e) {
        // Resend domain not verified yet → delivery fails. Don't 500 the flow;
        // the dev URL below still unblocks testing.
        logger.warn(`magic-link email failed (expected until Resend domain is set): ${String(e)}`);
      }
      if (!isProd) devMagicUrl = url;
    }
    res.json({ ok: true, ...(devMagicUrl ? { devMagicUrl } : {}) });
  }),
);

/** Exchange a magic-link token for an admin session. */
adminRouter.post(
  "/callback",
  ah(async (req, res) => {
    const { token } = z.object({ token: z.string().min(1) }).parse(req.body);
    const email = await consumeMagicToken(token);
    if (!email || !isAdmin(email)) {
      res.status(401).json({ ok: false, error: "Invalid or expired link" });
      return;
    }
    const session = await createAdminSession(email);
    res.json({ ok: true, token: session, email });
  }),
);

/**
 * DEV-ONLY login bypass (__DEV__). Issues a real admin session without email so
 * the dashboard is usable before the Resend sending domain is set up. Hard-off in
 * production. CLEARLY marked; remove/disable once magic-link email delivers.
 */
adminRouter.post(
  "/dev-login",
  ah(async (req, res) => {
    if (isProd) {
      res.status(403).json({ ok: false, error: "dev-login is disabled in production" });
      return;
    }
    const { email } = z.object({ email: z.string().email() }).parse(req.body);
    if (!isAdmin(email)) {
      res.status(403).json({ ok: false, error: `${email} is not in ADMIN_EMAILS` });
      return;
    }
    const session = await createAdminSession(email);
    logger.warn(`[admin] DEV-LOGIN bypass used for ${email}`);
    res.json({ ok: true, token: session, email, dev: true });
  }),
);

adminRouter.get(
  "/me",
  requireAdmin,
  ah(async (req, res) => {
    res.json({ ok: true, email: req.adminEmail });
  }),
);

/** Fleet overview: all devices + signal stats/graph data (admin-scoped, global). */
adminRouter.get(
  "/overview",
  requireAdmin,
  ah(async (_req, res) => {
    res.json(await buildOverview());
  }),
);

adminRouter.get(
  "/config",
  requireAdmin,
  ah(async (_req, res) => {
    res.json(await configSummary());
  }),
);

adminRouter.put(
  "/config",
  requireAdmin,
  ah(async (req, res) => {
    const patch = z
      .object({
        ocrPopups: z.boolean().optional(),
        screenContextApps: z.array(z.string().max(32)).max(30).optional(),
        screenSignatures: z.record(z.string().max(80), z.record(z.string().max(32), z.array(z.string().max(120)).max(40))).optional(),
        alertFormat: z.enum(["context", "classic", "ab"]).optional(),
        wrongReportText: z.enum(["full", "line", "none"]).optional(),
      })
      .parse(req.body);
    await setConfig(patch, req.adminEmail ?? null);
    logger.info(`[admin] config ${Object.keys(patch).join(", ")} changed by ${req.adminEmail}`);
    res.json(await configSummary());
  }),
);

adminRouter.get(
  "/wrong-reports",
  requireAdmin,
  ah(async (req, res) => {
    const q = z.object({ deviceId: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(req.query);
    const rows = await db
      .select({
        id: popupReports.id,
        deviceId: popupReports.deviceId,
        payload: popupReports.payload,
        channel: popupReports.channel,
        engine: popupReports.engine,
        keeperVersion: popupReports.keeperVersion,
        occurredAt: popupReports.occurredAt,
        deviceName: devices.name,
        email: accounts.email,
      })
      .from(popupReports)
      .leftJoin(devices, eq(popupReports.deviceId, devices.id))
      .leftJoin(accounts, eq(popupReports.accountId, accounts.id))
      .where(q.deviceId ? eq(popupReports.deviceId, q.deviceId) : undefined)
      .orderBy(desc(popupReports.occurredAt))
      .limit(q.limit);
    const reports = rows.map(({ payload, ...r }) => {
      let c: { category?: string; severity?: string; app?: string; line?: string; screen?: string[] } = {};
      try {
        c = decryptSignalContent(payload);
      } catch {
        c = {};
      }
      return { ...r, category: c.category ?? null, severity: c.severity ?? null, app: c.app ?? null, line: c.line ?? null, screen: c.screen ?? [] };
    });
    res.json({ reports });
  }),
);

adminRouter.get(
  "/popups",
  requireAdmin,
  ah(async (req, res) => {
    const q = z
      .object({ days: z.coerce.number().int().min(1).max(90).default(30), engine: z.string().max(64).optional(), keeper: z.string().max(64).optional() })
      .parse(req.query);
    res.json(await popupStats(q.days, { engine: q.engine || undefined, keeper: q.keeper || undefined }));
  }),
);

/**
 * Force a weekly-summary run NOW, ignoring the Sunday window and the
 * once-per-week stamp. Pilot/testing lever: lets us see the real email a
 * parent would get without waiting for Sunday.
 */
adminRouter.post(
  "/weekly-digest/run",
  requireAdmin,
  ah(async (req, res) => {
    const result = await runWeeklyDigests({ force: true });
    logger.info(`[admin] weekly digest force-run by ${req.adminEmail}: ${result.sent} sent`);
    res.json({ ok: true, ...result });
  }),
);

adminRouter.get(
  "/jobs",
  requireAdmin,
  ah(async (_req, res) => {
    const [runs, schedule, queues] = await Promise.all([recentRuns(30), harvestSchedule(), queueStats()]);
    res.json({ runs, schedule, queues });
  }),
);

adminRouter.post(
  "/jobs/:job/run",
  requireAdmin,
  ah(async (req, res) => {
    const job = z.enum(JOB_NAMES as [JobName, ...JobName[]]).parse(req.params.job);
    try {
      const run = await runJob(job, req.adminEmail ?? "admin");
      res.json({ ok: true, run });
    } catch (e) {
      const err = e as Error & { run?: unknown };
      res.status(502).json({ ok: false, error: err.message, ...(err.run ? { run: err.run } : {}) });
    }
  }),
);

adminRouter.get(
  "/events",
  requireAdmin,
  ah(async (req, res) => {
    const limit = Math.min(Number(req.query.limit ?? 100) || 100, 500);
    res.json({ events: await recentEvents(limit) });
  }),
);

adminRouter.get(
  "/devices/:id",
  requireAdmin,
  ah(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const [d] = await db
      .select({
        id: devices.id,
        name: devices.name,
        childAge: devices.childAge,
        assignee: devices.assignee,
        deviceInfo: devices.deviceInfo,
        pairedAt: devices.pairedAt,
        lastSeenAt: devices.lastSeenAt,
        createdAt: devices.createdAt,
        accessibilityEnabled: devices.accessibilityEnabled,
        notificationAccessEnabled: devices.notificationAccessEnabled,
        batteryOptimizationExempt: devices.batteryOptimizationExempt,
        batteryLevel: devices.batteryLevel,
        batteryCharging: devices.batteryCharging,
        monitoredApps: devices.monitoredApps,
        overlayEnabled: devices.overlayEnabled,
        visionEnabled: devices.visionEnabled,
        visionSupported: devices.visionSupported,
        visionTier: devices.visionTier,
        visionIntervalMs: devices.visionIntervalMs,
        visionFrames: devices.visionFrames,
        visionLastFrameAt: devices.visionLastFrameAt,
        engineStats: devices.engineStats,
        email: accounts.email,
        emailVerified: accounts.emailVerified,
        alertThreshold: accounts.alertThreshold,
        emailAlertsEnabled: accounts.emailAlertsEnabled,
      })
      .from(devices)
      .leftJoin(accounts, eq(devices.accountId, accounts.id))
      .where(eq(devices.id, id))
      .limit(1);
    if (!d) {
      res.status(404).json({ ok: false, error: "Device not found" });
      return;
    }
    res.json({ device: d, events: await recentEvents(50, id) });
  }),
);

adminRouter.post(
  "/devices/:id/resend-confirmation",
  requireAdmin,
  ah(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const [acct] = await db
      .select({ id: accounts.id, email: accounts.email, emailVerified: accounts.emailVerified })
      .from(devices)
      .innerJoin(accounts, eq(devices.accountId, accounts.id))
      .where(eq(devices.id, id))
      .limit(1);
    if (!acct) return res.status(404).json({ ok: false, error: "Device not found" });
    if (acct.emailVerified) return res.json({ ok: true, alreadyConfirmed: true });
    if (!(await allowRequest(`admin-resend-confirm:${acct.id}`, 3, 3600))) {
      return res.status(429).json({ ok: false, error: "Sent 3 times this hour. Try again later." });
    }
    const token = await createConfirmToken(acct.id);
    await emailService.sendSetupConfirmation(acct.email, `${publicBaseUrl(req)}/register/confirm?token=${token}`);
    logger.info(`[admin] confirmation email resent to ${acct.email} by ${req.adminEmail}`);
    return res.json({ ok: true });
  }),
);

adminRouter.post(
  "/logout",
  requireAdmin,
  ah(async (req, res) => {
    const token = (req.header("authorization") ?? "").slice(7);
    await destroyAdminSession(token);
    res.json({ ok: true });
  }),
);

const batchName = z.string().trim().min(1).max(60).regex(/^[\w .-]+$/);

adminRouter.get(
  "/labels",
  requireAdmin,
  ah(async (req, res) => {
    res.json({ batches: await batchSummary(req.adminEmail!) });
  }),
);

adminRouter.get(
  "/labels/next",
  requireAdmin,
  ah(async (req, res) => {
    const q = z.object({ batch: batchName, back: z.coerce.boolean().optional() }).parse(req.query);
    const task = q.back ? await lastAnswered(q.batch, req.adminEmail!) : await nextTask(q.batch, req.adminEmail!);
    res.json({ task });
  }),
);

adminRouter.post(
  "/labels/answer",
  requireAdmin,
  ah(async (req, res) => {
    const b = z.object({ taskId: z.string().uuid(), category: z.enum(LABEL_ANSWERS), level: z.number().int().min(0).max(3) }).parse(req.body);
    await saveAnswer(b.taskId, req.adminEmail!, b.category, b.level);
    res.json({ ok: true });
  }),
);

adminRouter.post(
  "/labels/tasks",
  requireAdmin,
  ah(async (req, res) => {
    const b = z
      .object({
        batch: batchName,
        source: z.string().trim().min(1).max(60).default("upload"),
        items: z
          .array(z.object({ text: z.string().trim().min(1).max(2000), lang: z.string().max(16).optional(), ref: z.string().max(120).optional(), hint: z.record(z.unknown()).optional() }))
          .min(1)
          .max(1000),
      })
      .parse(req.body);
    res.json({ added: await addTasks(b.batch, b.source, b.items) });
  }),
);

adminRouter.post(
  "/labels/wrong-flags",
  requireAdmin,
  ah(async (_req, res) => {
    res.json({ added: await addWrongFlags() });
  }),
);

adminRouter.get(
  "/labels/export",
  requireAdmin,
  ah(async (req, res) => {
    const q = z.object({ batch: batchName }).parse(req.query);
    res.json({ batch: q.batch, tasks: await exportBatch(q.batch) });
  }),
);
