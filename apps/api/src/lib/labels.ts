import { and, asc, desc, eq, sql } from "drizzle-orm";

import { db } from "../db/client";
import { labelAnswers, labelTasks, popupReports } from "../db/schema";

import { decryptJson, decryptSignalContent, encryptJson } from "./signal-crypto";

export const LABEL_CATEGORIES = [
  "bullying", "eating-disorders", "gambling", "graphic-content", "grooming", "hate-speech", "privacy-threats",
  "scams", "self-harm", "sextortion", "sexual-content", "substance-use", "violence",
] as const;
export const LABEL_ANSWERS = ["safe", "unsure", "skip", ...LABEL_CATEGORIES] as const;
export type LabelAnswer = (typeof LABEL_ANSWERS)[number];

type TaskBody = { text: string; hint?: Record<string, unknown> };
export type NewTask = { text: string; lang?: string; ref?: string; hint?: Record<string, unknown> };

export const WRONG_FLAGS_BATCH = "Wrong flags";

export async function addTasks(batch: string, source: string, items: NewTask[]): Promise<number> {
  if (items.length === 0) return 0;
  const rows = items.map((i) => ({
    batch,
    source,
    ref: i.ref ?? null,
    lang: i.lang ?? null,
    payload: encryptJson({ text: i.text, hint: i.hint } satisfies TaskBody),
  }));
  const added = await db.insert(labelTasks).values(rows).onConflictDoNothing().returning({ id: labelTasks.id });
  return added.length;
}

export async function addWrongFlags(): Promise<number> {
  const reports = await db
    .select({ id: popupReports.id, payload: popupReports.payload, channel: popupReports.channel, keeper: popupReports.keeperVersion })
    .from(popupReports)
    .orderBy(desc(popupReports.occurredAt))
    .limit(2000);
  const items: NewTask[] = [];
  for (const r of reports) {
    try {
      const c = decryptSignalContent(r.payload) as { category?: string; severity?: string; app?: string; line?: string };
      if (!c.line) continue;
      items.push({ text: c.line, ref: r.id, hint: { flaggedAs: c.category, severity: c.severity, app: c.app, channel: r.channel, keeper: r.keeper } });
    } catch {
      continue;
    }
  }
  return addTasks(WRONG_FLAGS_BATCH, "wrong-report", items);
}

export type BatchRow = { batch: string; total: number; mine: number; two: number };

export async function batchSummary(labeler: string): Promise<BatchRow[]> {
  const rows = await db.execute<BatchRow & { newest: string }>(sql`
    select t.batch,
      count(*)::int as total,
      count(*) filter (where exists (select 1 from label_answers a where a.task_id = t.id and a.labeler = ${labeler}))::int as mine,
      count(*) filter (where (select count(*) from label_answers a where a.task_id = t.id and a.category <> 'skip') >= 2)::int as two,
      max(t.created_at) as newest
    from label_tasks t
    group by t.batch
    order by newest desc`);
  return [...rows].map(({ batch, total, mine, two }) => ({ batch, total, mine, two }));
}

const answerCount = sql<number>`(select count(*) from label_answers a where a.task_id = ${labelTasks.id} and a.category <> 'skip')`;

export async function nextTask(batch: string, labeler: string) {
  const [t] = await db
    .select({ id: labelTasks.id, lang: labelTasks.lang, source: labelTasks.source, payload: labelTasks.payload })
    .from(labelTasks)
    .where(and(eq(labelTasks.batch, batch), sql`not exists (select 1 from label_answers a where a.task_id = ${labelTasks.id} and a.labeler = ${labeler})`))
    .orderBy(asc(answerCount), asc(labelTasks.createdAt), asc(labelTasks.id))
    .limit(1);
  if (!t) return null;
  return { id: t.id, lang: t.lang, source: t.source, text: decryptJson<TaskBody>(t.payload).text };
}

export async function lastAnswered(batch: string, labeler: string) {
  const [t] = await db
    .select({ id: labelTasks.id, lang: labelTasks.lang, source: labelTasks.source, payload: labelTasks.payload, category: labelAnswers.category, level: labelAnswers.level })
    .from(labelAnswers)
    .innerJoin(labelTasks, eq(labelAnswers.taskId, labelTasks.id))
    .where(and(eq(labelTasks.batch, batch), eq(labelAnswers.labeler, labeler)))
    .orderBy(desc(labelAnswers.createdAt))
    .limit(1);
  if (!t) return null;
  return { id: t.id, lang: t.lang, source: t.source, text: decryptJson<TaskBody>(t.payload).text, answer: { category: t.category, level: t.level } };
}

export async function saveAnswer(taskId: string, labeler: string, category: LabelAnswer, level: number) {
  const lv = LABEL_CATEGORIES.includes(category as (typeof LABEL_CATEGORIES)[number]) ? Math.min(3, Math.max(1, level)) : 0;
  await db
    .insert(labelAnswers)
    .values({ taskId, labeler, category, level: lv })
    .onConflictDoUpdate({ target: [labelAnswers.taskId, labelAnswers.labeler], set: { category, level: lv, createdAt: new Date() } });
}

export async function exportBatch(batch: string) {
  const tasks = await db
    .select({ id: labelTasks.id, source: labelTasks.source, ref: labelTasks.ref, lang: labelTasks.lang, payload: labelTasks.payload })
    .from(labelTasks)
    .where(eq(labelTasks.batch, batch))
    .orderBy(asc(labelTasks.createdAt), asc(labelTasks.id));
  const answers = await db
    .select({ taskId: labelAnswers.taskId, labeler: labelAnswers.labeler, category: labelAnswers.category, level: labelAnswers.level, at: labelAnswers.createdAt })
    .from(labelAnswers)
    .innerJoin(labelTasks, eq(labelAnswers.taskId, labelTasks.id))
    .where(eq(labelTasks.batch, batch));
  const byTask = new Map<string, typeof answers>();
  for (const a of answers) byTask.set(a.taskId, [...(byTask.get(a.taskId) ?? []), a]);
  return tasks.map((t) => {
    const body = decryptJson<TaskBody>(t.payload);
    return {
      id: t.id,
      ref: t.ref,
      source: t.source,
      lang: t.lang,
      text: body.text,
      hint: body.hint ?? null,
      answers: (byTask.get(t.id) ?? []).map(({ labeler, category, level, at }) => ({ labeler, category, level, at })),
    };
  });
}
