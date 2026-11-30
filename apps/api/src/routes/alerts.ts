import { eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";

import { db } from "../db/client";
import { alertLog } from "../db/schema";
import { verifyFeedbackToken } from "../lib/alert-feedback";
import { ah } from "../lib/http";

export const alertsRouter = Router();

const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
  <body style="font-family:system-ui,Arial,sans-serif;max-width:420px;margin:60px auto;padding:0 20px;color:#1A1A1A">
  <h1 style="font-size:22px">${title}</h1><p style="color:#5A6472">${body}</p></body>`;

alertsRouter.get(
  "/feedback",
  ah(async (req, res) => {
    const q = z.object({ id: z.string().uuid(), v: z.enum(["useful", "not_useful"]), t: z.string().min(16).max(64) }).safeParse(req.query);
    if (!q.success || !verifyFeedbackToken(q.data.id, q.data.v, q.data.t)) {
      res.status(400).send(page("Link not valid", "This feedback link is broken or has expired."));
      return;
    }
    await db.update(alertLog).set({ feedback: q.data.v, feedbackAt: new Date() }).where(eq(alertLog.id, q.data.id));
    res.send(page("Thank you", q.data.v === "useful" ? "Glad it helped. Your answer helps us make alerts better." : "Thanks for telling us. We use this to make alerts clearer."));
  }),
);
