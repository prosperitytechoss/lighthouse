import { createHmac, timingSafeEqual } from "node:crypto";

import { env } from "../config/env";

export type FeedbackValue = "useful" | "not_useful";

const KEY = Buffer.from(env.SIGNAL_ENCRYPTION_KEY, "hex");

export function feedbackToken(alertId: string, value: FeedbackValue): string {
  return createHmac("sha256", KEY).update(`alert-feedback|${alertId}|${value}`).digest("hex").slice(0, 32);
}

export function verifyFeedbackToken(alertId: string, value: FeedbackValue, token: string): boolean {
  const want = Buffer.from(feedbackToken(alertId, value));
  const got = Buffer.from(token);
  return want.length === got.length && timingSafeEqual(want, got);
}

export function feedbackLinks(baseUrl: string, alertId: string): { useful: string; notUseful: string } {
  const base = baseUrl.replace(/\/+$/, "");
  const link = (v: FeedbackValue) => `${base}/alerts/feedback?id=${alertId}&v=${v}&t=${feedbackToken(alertId, v)}`;
  return { useful: link("useful"), notUseful: link("not_useful") };
}
