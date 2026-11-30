export type HowContext =
  | "search"
  | "chat_private"
  | "chat_group"
  | "chat_sent"
  | "chat"
  | "feed"
  | "short_video"
  | "stories"
  | "scrolling"
  | "notification"
  | "picture_text"
  | "picture"
  | "on_screen";

export type ChildChoice = "went_back" | "continued" | "reported_wrong" | "left_app";

const SCREEN_TO_CONTEXT: Record<string, HowContext> = {
  feed: "feed",
  short_video: "short_video",
  stories: "stories",
  chat_thread: "chat",
  search_results: "search",
};

const CHAT_APPS = new Set(["whatsapp", "messages", "snapchat"]);

const PHONE_CONTEXTS = new Set<HowContext>(["search", "chat_private", "chat_group", "chat_sent", "scrolling", "notification", "picture"]);

export function resolveContext(meta: Record<string, unknown> | undefined, channel: string, app: string, trustedScreenApps: Set<string>): HowContext {
  const ctx = typeof meta?.ctx === "string" ? (meta.ctx as HowContext) : null;
  if (ctx === "search" || ctx === "chat_private" || ctx === "chat_group" || ctx === "chat_sent") return ctx;
  const screen = typeof meta?.screen === "string" ? SCREEN_TO_CONTEXT[meta.screen] : undefined;
  if (screen && trustedScreenApps.has(app)) return screen;
  if (ctx && PHONE_CONTEXTS.has(ctx) && !(ctx === "notification" && CHAT_APPS.has(app))) return ctx;
  if (channel === "notification") return CHAT_APPS.has(app) && ctx !== "notification" ? "chat" : "notification";
  if (channel === "image") return "picture";
  if (channel === "ocr") return "picture_text";
  return "on_screen";
}

export function resolveChoice(meta: Record<string, unknown> | undefined): ChildChoice | null {
  const c = meta?.choice;
  return c === "went_back" || c === "continued" || c === "reported_wrong" || c === "left_app" ? c : null;
}

export const HOW_PHRASE: Record<HowContext, string> = {
  search: "Searched for",
  chat_private: "In a private chat, received",
  chat_group: "In a group chat",
  chat_sent: "Sent from this phone",
  chat: "In a chat",
  feed: "Seen while scrolling the feed",
  short_video: "Seen in short videos",
  stories: "Seen in stories",
  scrolling: "Seen while scrolling",
  notification: "In a notification",
  picture_text: "Text inside a picture or video",
  picture: "In a picture on screen",
  on_screen: "Seen on screen",
};

export const CHOICE_PHRASE: Record<ChildChoice, string> = {
  went_back: "Chose to go back",
  continued: "Chose to carry on",
  reported_wrong: "Said Lighthouse got it wrong",
  left_app: "Left the app",
};

export function choiceForInstant(choice: ChildChoice | null): string | null {
  if (choice === "went_back" || choice === "left_app") return CHOICE_PHRASE.went_back;
  return null;
}

export function countPhrase(n: number, window: "today" | "this week"): string {
  return n <= 1 ? "Seen once" : `Came up ${n} times ${window}`;
}

const PERSONAL = new Set<HowContext>(["search", "chat_private", "chat_sent", "chat"]);
const CHATTY = new Set<HowContext>(["chat_private", "chat_sent", "chat", "chat_group"]);

export function isUrgent(category: string, severity: string, ctx: HowContext, countToday: number): boolean {
  switch (category) {
    case "Sextortion":
      return severity === "high" || severity === "review";
    case "Grooming":
      return severity === "high" || (severity === "review" && CHATTY.has(ctx));
    case "Self-Harm":
      return severity === "high";
    case "Disappearing Messages":
      return true;
    case "Sexual Content":
    case "Violence":
    case "Graphic Content":
      return severity === "high" && (PERSONAL.has(ctx) || countToday >= 3);
    default:
      return severity === "high" && (CHATTY.has(ctx) || ctx === "search" || countToday >= 5);
  }
}

export const ALWAYS_ELIGIBLE = new Set(["Sextortion", "Grooming", "Self-Harm", "Disappearing Messages"]);

export type Helpline = { name: string; number: string; note: string; link?: string };

export const HELPLINES: Record<string, Helpline> = {
  ceceYaraChild: { name: "Cece Yara child helpline", number: "0800 800 8001", note: "Free for children" },
  ceceYaraAdult: { name: "Cece Yara", number: "0700 700 7001", note: "For parents and carers" },
  naptip: { name: "NAPTIP", number: "627", note: "Trafficking and exploitation" },
  emergency: { name: "Emergency", number: "112", note: "If your child is in danger now" },
  mani: { name: "MANI", number: "+234 916 841 7413", note: "WhatsApp, mental health support", link: "https://wa.me/2349168417413" },
};

export type Guide = { steps: string[]; help: Helpline[] };

const CALM = "Stay calm. Tell them it's not their fault and you're glad you know.";
const KEEP_PHONE = "Don't take the phone away first. Children stop telling us when they fear losing it.";

export const GUIDES: Record<string, Guide> = {
  Sextortion: {
    steps: [CALM, "Don't pay and don't reply to the person. Paying rarely stops it.", "Save the chat and the account name before blocking. Don't delete anything, then report it."],
    help: [HELPLINES.ceceYaraAdult!, HELPLINES.naptip!, HELPLINES.emergency!],
  },
  Grooming: {
    steps: [CALM, "Ask who they are talking to and how they met, without blame.", "Save the chat, then block and report the account. Ask them to tell you if this person comes back."],
    help: [HELPLINES.ceceYaraAdult!, HELPLINES.naptip!],
  },
  "Self-Harm": {
    steps: ["Talk to them today, somewhere private. Ask directly how they are feeling. Asking does not put the idea in their head.", "Listen more than you speak. Don't promise to keep it secret.", "If they have a plan or are in danger now, stay with them and call 112."],
    help: [HELPLINES.mani!, HELPLINES.emergency!],
  },
  "Disappearing Messages": {
    steps: ["Ask who sends them view-once photos or videos, without blame.", "Remind them that a screenshot can be taken of anything, and nobody should pressure them for photos.", KEEP_PHONE],
    help: [HELPLINES.ceceYaraAdult!],
  },
  "Sexual Content": {
    steps: [CALM, "Ask what they saw and how they came across it. Most children find it by accident.", KEEP_PHONE],
    help: [HELPLINES.ceceYaraAdult!],
  },
  Bullying: {
    steps: [CALM, "Ask what happened and who was involved. Don't reply to the bully for them.", "Save the messages. Block and report the account together."],
    help: [HELPLINES.ceceYaraAdult!],
  },
  Scams: {
    steps: ["Ask what was asked of them. Never share codes, PINs or passwords.", "If money or a code was sent, call the bank now.", "Block and report the account."],
    help: [],
  },
  "Privacy Threats": {
    steps: ["Ask what was shared, like a home address, school or photos.", "Change passwords and turn on two step login if an account was shared.", "Block and report anyone asking for these details."],
    help: [],
  },
};

const DEFAULT_GUIDE: Guide = { steps: [CALM, "Ask what they saw and how they came across it.", KEEP_PHONE], help: [] };

export const guideFor = (category: string): Guide => GUIDES[category] ?? DEFAULT_GUIDE;

export type AgeBand = "young" | "middle" | "teen" | "unknown";

export function ageBand(age: number | null | undefined): AgeBand {
  if (age == null) return "unknown";
  if (age <= 9) return "young";
  if (age <= 12) return "middle";
  return "teen";
}

export const CHECK_IN_QUESTION: Record<AgeBand, string> = {
  young: "Did you see anything on the tablet or phone this week that made you feel funny or scared?",
  middle: "Did you see anything on the phone this week that felt unkind or scary?",
  teen: "Anything online this week you'd want a second opinion on? No trouble, I just want to know.",
  unknown: "Did you see anything on the phone this week that felt unkind or scary?",
};

export const CHECK_IN_MOMENT: Record<AgeBand, string> = {
  young: "at bedtime",
  middle: "at dinner or bedtime",
  teen: "in the car or on a walk",
  unknown: "at dinner or bedtime",
};
