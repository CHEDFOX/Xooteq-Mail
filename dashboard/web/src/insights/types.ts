// App insights: every shape that crosses between X0 Bot's database, this server
// and the page. Types only. web/src/insights/types.ts is the same file, kept in
// step by hand (the web app and the server are built apart).
//
// The first half is the map X0 Bot's server publishes about itself (its
// tulmi/src/insights/types.ts keeps the same shapes); the rest is what this
// server answers under /api/insights and /api/team.

// ---- the map X0 Bot publishes (table insight_manifest) ------------------------------------

/** Who serves a model: OpenRouter for nearly everything, a provider called directly for speech, a model on the app's own machine. */
export type Via = "openrouter" | "openai" | "groq" | "deepgram" | "sarvam" | "recall" | "local";

/** What a step does. "rules" is a step no model takes part in, kept so a pipeline reads whole. */
export type StepKind =
  | "rules" | "text" | "vision" | "speech_in" | "speech_out" | "realtime" | "image" | "video" | "audio" | "moderation" | "embedding";

export interface ModelRef { id: string; via: Via }

/** A place a model is named: a brain tier, a setting, a speech engine, a worker's chain. */
export interface Slot {
  /** "tier:cheap", "set:CLEANUP_MODEL", "ask:text", "stt:file", "worker:mail". */
  id: string;
  label: string;
  /** ladder: tried in order, the first that answers wins. pool: one is picked. together: all of them hear the same thing. */
  how: "ladder" | "pool" | "together";
  models: ModelRef[];
  /** What the app's meter estimates at when the provider does not report its charge, US dollars a million tokens. */
  usdPerMIn?: number;
  usdPerMOut?: number;
  /** default: as the code ships. setting: a setting on the server changed it. shipped: a worker's own default. */
  from: "default" | "setting" | "shipped";
  setting?: string;
}

export interface Step {
  id: string;
  name: string;
  what: string;
  kind: StepKind;
  /** The slot(s) a call here can go to. More than one: which is picked depends on how hard the ask is. Empty for "rules". */
  slots: string[];
  /** The purposes its calls carry. A trailing ".*" covers every purpose under it. */
  purposes: string[];
  optional?: boolean;
  when?: string;
}

export interface Pipeline { id: string; name: string; what: string; steps: Step[] }
export interface Area { id: string; name: string; what: string; pipelines: Pipeline[] }

export interface Manifest {
  v: 1;
  app: string;
  name: string;
  version: string;
  /** When the app's server wrote it, epoch milliseconds. */
  atMs: number;
  /** Rupees to a dollar as the app's meter counts: turns the paise it keeps back into dollars. */
  usdInr: number;
  areas: Area[];
  slots: Slot[];
  /** How a purpose is filed under a part of the app: a pattern for the lowercased purpose, the task key, its name. */
  parts: { pattern: string; key: string; label: string }[];
  prices: {
    sttUsdPerMinute: Record<string, number>;
    ttsUsdPerMChars: number;
    unlisted: { usdPerMIn: number; usdPerMOut: number };
  };
  plans: { freeForAll: boolean; freeMonthUsd: number; liteMonthUsd: number; eliteMonthUsd: number };
  /** Whether the app's server keeps the call log (table insight_calls). */
  callLog: boolean;
}

/** Which way a call went to a model (the app's insight_calls.door). */
export type Door = "brain" | "ask" | "writer" | "reader" | "speech" | "media";

/** How one try at one model ended (the app's insight_calls.outcome). */
export type Outcome = "ok" | "failed" | "timeout" | "empty" | "gone" | "invalid" | "stopped" | "skipped";

// ---- who may look ---------------------------------------------------------------------------

/** owner: everything, mail included. team: App insights only. */
export type Role = "owner" | "team";

export interface Member {
  id: number;
  email: string;
  name: string;
  role: Role;
  /** May open the People pages: who uses the app, and what they asked and were answered. Always true for an owner. */
  canPeople: boolean;
  createdAt: number;
  /** When they last used the dashboard, epoch milliseconds. */
  lastSeen: number | null;
}

// ---- the connection -------------------------------------------------------------------------

/**
 * Parts of what people wrote that the app itself tells them only they can see.
 * Their words stay out of the dashboard unless an owner switches one on.
 *
 *   keyboard   what they dictated or typed with the keyboard, and what it wrote for them
 *   requests   what they asked through connected apps, and Ask's short memory of recent asks
 */
export type PrivateSurface = "keyboard" | "requests";

export type InsightSource =
  /** `note`: why a connection saved under a Users tab was tried and could not be used here, when one was. */
  | { connected: false; note?: string }
  | {
      connected: true;
      /** What the app is called on every page ("X0 Bot"). */
      name: string;
      /** user@host:port/database, never the password. */
      hint: string;
      updatedAt: number;
      /** The company or app whose Users tab holds this connection, when App insights shares it; null when it has its own. */
      shared: string | null;
      show: Record<PrivateSurface, boolean>;
      /** The map: live when the app's server published it into the database; else the copy this dashboard ships with. */
      map: { live: boolean; atMs: number | null; version: string | null };
      /** Tables this dashboard reads and did not find (an older database, or a migration not run yet). */
      missing: string[];
    };

/** Another connection already saved in the dashboard (an app's or a company's Users tab) that can be reused. */
export interface SavedConnection { key: string; label: string; hint: string }

// ---- shared bits ----------------------------------------------------------------------------

export type ModelStatus =
  /** On the provider's list. */
  | "live"
  /** On the list with a date it will be taken off. */
  | "retiring"
  /** Not on the list: retired, renamed, or never a real id. */
  | "gone"
  /** A provider whose list is not read. */
  | "unchecked";

export interface ModelState { status: ModelStatus; expiresOn: string | null }

export interface Alert {
  level: "error" | "warn" | "info";
  kind: "gone" | "retiring" | "failing" | "quiet" | "setup";
  title: string;
  detail: string;
  model?: string;
  /** The view that says more: "models", "costs", "connect". */
  view?: string;
}

// ---- Overview -------------------------------------------------------------------------------

export interface Overview {
  at: number;
  people: {
    total: number; new7: number; new30: number;
    /** Did something in the app in the last day, 7 days, 30 days. */
    active1: number; active7: number; active30: number;
    onboarded: number;
    /** On a paid plan right now. */
    paying: number;
  };
  /** One point a day, oldest first, `days` of them (UTC days). */
  daily: { day: string; joined: number; active: number; asks: number; usd: number }[];
  cost: { today: number; month: number; window: number };
  asks: { today: number; window: number };
  alerts: Alert[];
  /** The parts of the app, busiest first: how much each was used and what it cost. */
  parts: { key: string; label: string; asks: number; people: number; usd: number }[];
  server: { mapLive: boolean; mapAtMs: number | null; version: string | null };
}

// ---- Pipelines ------------------------------------------------------------------------------

export interface PipelinesPage {
  map: Manifest;
  /** False: the copy this dashboard ships with, because the app's server has not published its own yet. */
  live: boolean;
  days: number;
  /** What each purpose did in the window, keyed by purpose as recorded. */
  use: Record<string, { calls: number; failed: number; usd: number; tokensIn: number; tokensOut: number }>;
  /** Each model on the map, by id. */
  models: Record<string, ModelState>;
  /** Purposes that ran and are on no step of the map. */
  offMap: { purpose: string; calls: number }[];
}

// ---- Models ---------------------------------------------------------------------------------

export interface ModelRow {
  id: string;
  via: Via;
  /** The provider's own name for it, when its list was read. */
  name: string | null;
  status: ModelStatus;
  expiresOn: string | null;
  /** When it was first seen missing from the provider's list, epoch milliseconds. */
  goneSince: number | null;
  /** The provider's list price, US dollars a million tokens. */
  priceIn: number | null;
  priceOut: number | null;
  /** On the map. False: only seen in calls. */
  configured: boolean;
  /** The slots that name it, its place in each (0 is first choice), and how that slot uses its models. */
  usedBy: { slot: string; label: string; position: number; how: Slot["how"] }[];
  /** The pipeline steps that can reach it, as "Area · Pipeline · Step". */
  steps: string[];
  calls: number;
  ok: number;
  /** Every try that did not end in an answer: failed, timeout, empty, gone, invalid. */
  failed: number;
  byOutcome: Partial<Record<Outcome, number>>;
  /** The provider's HTTP statuses on its refusals, by count. */
  statuses: Record<string, number>;
  /** Times it was tried or answered as a second choice. */
  fallbacks: number;
  failRate: number | null;
  lastFailMs: number | null;
  avgMs: number | null;
  usd: number;
  tokensIn: number;
  tokensOut: number;
  /** One point a day, oldest first. Empty for a model with no calls in the window. */
  daily: { day: string; ok: number; failed: number }[];
}

export interface FailureRow {
  day: string; door: Door; purpose: string; model: string; outcome: Outcome; status: number; calls: number; lastMs: number;
}

export interface ModelsPage {
  days: number;
  /** Whether the app keeps its call log: without it only answered calls are known (from the token log) and failures are not. */
  callLog: boolean;
  /** The first day the call log has, when it is younger than the window. */
  since: string | null;
  models: ModelRow[];
  /** The latest failures, newest first. */
  failures: FailureRow[];
  catalog: { checkedAt: number | null; error: string | null };
  /** Signs of model trouble the app already kept before the call log. */
  other: {
    /** Xode jobs that ended because no model could be reached, in the window. */
    jobsNoModel: number;
    /** Ask runs that ended with no model reachable, in the window. */
    asksNoModel: number;
    /** Cinema's own record of each picture and video model. */
    cinema: { model: string; work: string; checks: number; passes: number; refused: number; updatedAt: string | null }[];
  };
}

// ---- Costs ----------------------------------------------------------------------------------

export interface CostsPage {
  days: number;
  usdInr: number;
  totals: { today: number; month: number; lastMonth: number; window: number; perActivePerson: number | null };
  /** One point a day, oldest first: answers (the meter), Xode's jobs, phone calls. */
  daily: { day: string; answers: number; xode: number; calls: number }[];
  /** By the part of the app that spent it, biggest first. */
  byPart: { key: string; label: string; usd: number }[];
  /** By model. exact: the provider's own charge, from the call log; else tokens at list price. */
  byModel: { model: string; usd: number; exact: boolean; calls: number; tokensIn: number; tokensOut: number }[];
  /** By what the calls were for (the app's own grouping of purposes), biggest first. */
  byTask: { key: string; label: string; calls: number; tokensIn: number; tokensOut: number; usd: number; exact: boolean }[];
  topPeople: { id: string; name: string | null; email: string | null; usd: number }[];
  speech: { minutes: number; requests: number; usdEstimate: number };
  /** People on a paid plan now, by where they pay and for what. Counts: the app keeps no amounts. */
  paying: { source: "store" | "razorpay"; plan: string; people: number }[];
  freeForAll: boolean | null;
  /** What these numbers leave out, in plain words. */
  notCounted: string[];
}

// ---- People ---------------------------------------------------------------------------------

export type PeopleSort = "active" | "joined" | "asks" | "cost" | "name";
export type PeopleFilter = "all" | "active7" | "new30" | "paying" | "quiet";

export interface PersonRow {
  id: string;
  name: string | null;
  username: string | null;
  email: string | null;
  phone: string | null;
  /** How they sign in: email, phone, google, apple, anonymous. */
  provider: string | null;
  createdAt: string | null;
  /** The latest sign of them: a sign-in, the app's own last-seen, something asked. */
  lastActiveAt: string | null;
  onboarded: boolean | null;
  /** "Free", "Lite", "Elite", or the product's own name. */
  plan: string;
  paying: boolean;
  /** Things asked in the last 30 days, every surface together. */
  asks30: number;
  usd30: number;
}

export interface PeoplePage {
  total: number; page: number; totalPages: number;
  people: PersonRow[];
  counts: { total: number; new30: number; active7: number; paying: number };
}

/** One kind of thing the app keeps about a person, as a count. */
export interface Holding {
  key: string;
  label: string;
  /** "Conversations", "Writing", "Xode", "Plans and calendar", "Made with X0", "Account and devices"… */
  group: string;
  count: number;
  lastAt: string | null;
  /**
   * shown: its words are in the timeline. private: the app tells people only they see it; counted, and its words shown only
   * if an owner switched that on. never: counted only, here and always.
   */
  visibility: "shown" | "private" | "never";
}

export interface PersonPage {
  person: PersonRow & {
    gender: string | null;
    language: string | null;
    onboardedAt: string | null;
    /** When they agreed to their words going to AI models, if they did. */
    aiConsentAt: string | null;
    /** Whether the keyboard keeps their history. */
    keepsHistory: boolean | null;
    /** A day their account is set to be deleted on, if they asked. */
    deleteAt: string | null;
    github: string | null;
  };
  plan: { label: string; paying: boolean; source: "store" | "razorpay" | "none"; product: string | null; status: string | null; until: string | null };
  usage: {
    usdMonth: number; usd30: number; usdAll: number;
    asks30: number; asksAll: number; firstAskAt: string | null;
    tokensIn30: number; tokensOut30: number;
    /** One point a day, oldest first, 30 days. */
    daily: { day: string; asks: number; usd: number }[];
    byPart: { key: string; label: string; usd: number; asks: number }[];
    byModel: { model: string; calls: number; tokensIn: number; tokensOut: number }[];
  };
  devices: { kind: "phone" | "computer" | "terminal"; name: string; platform: string; version: string | null; lastSeenAt: string | null }[];
  /** Everything the app keeps about them, as counts. */
  holdings: Holding[];
  /** The surfaces their timeline can be narrowed to, with how many asks each has. */
  surfaces: { id: string; label: string; count: number; hidden: boolean }[];
}

/** One thing a person asked and what came back. */
export interface Interaction {
  /** Unique in the timeline. */
  id: string;
  /** ISO time. */
  at: string;
  /** "talk", "bot", "xode.chat", "xode.job", "cinema", "errand", "routine", "computer", "research", "discover", "meeting", "keyboard", "requests". */
  surface: string;
  /** In words: "Talk", "Nudj", "Xode · owner/repo", "Keyboard · WhatsApp". */
  label: string;
  /** What the person said or asked. Null when the bot spoke first. */
  query: string | null;
  /** What came back. Null when nothing was kept. */
  response: string | null;
  /** True when query or response was cut to fit. */
  cut: boolean;
  /** Who answered inside Talk, when it was not Talk itself. */
  by: string | null;
  /** The conversation it belongs to, and its title, where the app keeps one. */
  session: string | null;
  sessionTitle: string | null;
  /** How it ended, where that is kept: "done", "failed", "waiting"… */
  state: string | null;
  usd: number | null;
}

export interface Timeline {
  /** Newest first. */
  items: Interaction[];
  /** Pass as `before` for the next page; null at the end. */
  next: string | null;
}

/** One time someone opened a person's pages. */
export interface ViewRow { id: number; at: number; by: string; person: string; personLabel: string; what: "profile" | "timeline" | "private" }
