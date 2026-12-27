// What the app keeps about one person, kind by kind, and how much of each this
// dashboard may show. This list is the one place that decides it: the person's
// page counts every kind (person.ts), the timeline reads the words of a kind
// only when this list says "shown", or "private" with its switch on
// (timeline.ts), and a kind marked "never" is counted and nothing more: no
// query here or there selects its content.
import type { Reader } from "./source.ts";
import type { Holding, PrivateSurface } from "./types.ts";

export type Visibility = Holding["visibility"];

// ---- the bots, by name ------------------------------------------------------------------------

/** The bots the app ships with, by slug, as people know them. Any other slug is a bot somebody made. */
export const BOTS: Record<string, string> = {
  talk: "Talk", code: "Xode", keybot: "Keylessbord", plan: "Nudj", travel: "Nomaz", oracle: "Chamen",
  mail: "Sribbu", lingo: "Babbl", meet: "Meetings", cinema: "Kutt",
};

/** Names the app's meter files spend under that are no bot's slug: Talk's old name, and the two kinds of room, which are meetings. */
export const METER: Record<string, string> = { tailzu: "talk", room: "meet", rooms: "meet" };

/** SQL: a bot's name from its slug; `made` is the name table bots has for it when somebody made it. */
export const botName = (slug: string, made: string): string =>
  `(case ${slug} ${Object.entries(BOTS).map(([k, v]) => `when '${k}' then '${v}'`).join(" ")} else coalesce(nullif(${made}, ''), ${slug}) end)`;

// ---- the timeline's surfaces ------------------------------------------------------------------

/** The parts a timeline can be narrowed to, in the order the page lists them. */
export const SURFACES: { id: string; label: string }[] = [
  { id: "talk", label: "Talk" },
  { id: "bot", label: "Bots" },
  { id: "xode.chat", label: "Xode chat" },
  { id: "xode.job", label: "Xode jobs" },
  { id: "cinema", label: "Cinema" },
  { id: "errand", label: "Errands" },
  { id: "routine", label: "Routines" },
  { id: "computer", label: "Computer tasks" },
  { id: "research", label: "Site research" },
  { id: "discover", label: "Discover" },
  { id: "meeting", label: "Meetings" },
  { id: "keyboard", label: "Keyboard" },
  { id: "requests", label: "Requests through apps" },
];

/** What is said when words the app calls private are asked for and their switch is off. */
export const PRIVATE_OFF = "The app tells people only they can see this. An owner can switch it on under Connection.";

// ---- every kind of thing kept -----------------------------------------------------------------

export interface Kind {
  key: string;
  /** In words, as the person's page lists it. */
  label: string;
  group: string;
  /** The table in schema public, and any other its count joins. */
  table: string;
  joins?: string[];
  /** Where its rows come from, when that is more than the table itself. */
  from?: string;
  /** The column that names the person (user_id unless said). */
  user?: string;
  /** Which of its rows count: the ones the person has not deleted, the ones still in use. */
  live?: string;
  /** How many, when it is not one a row. */
  count?: string;
  /** SQL for a row's time, to say when the newest is from. Null: only that it exists is said. */
  at: string | null;
  visibility: Visibility;
  /** A private kind's switch on the connection. */
  show?: PrivateSurface;
  /** The timeline surfaces its rows appear under. None: it is not in the timeline. */
  surfaces?: string[];
}

const ms = (column: string) => `to_timestamp(${column} / 1000.0)`;

const TALK = "Conversations";
const WRITING = "Writing";
const XODE = "Xode";
const MADE = "Made with X0";
const PLANS = "Plans and calendar";
const SPACES = "Spaces and people";
const SITES = "Sites";
const LEARNING = "Learning and reading";
const ACCOUNT = "Account and devices";

/** The groups, in the order the page shows them. */
export const GROUPS = [TALK, WRITING, XODE, MADE, PLANS, SPACES, SITES, LEARNING, ACCOUNT];

export const KINDS: Kind[] = [
  // Conversations: what they said to Talk and the bots, and what the bots keep of it.
  { key: "sessions", label: "Conversations", group: TALK, table: "bot_sessions", at: ms("touched_ms"), visibility: "shown" },
  { key: "turns", label: "Messages in them, theirs and the bots'", group: TALK, table: "bot_chat_turns", at: ms("at_ms"), visibility: "shown", surfaces: ["talk", "bot"] },
  { key: "bots", label: "Bots they made", group: TALK, table: "bots", at: "updated_at", visibility: "shown" },
  { key: "routines", label: "Routines", group: TALK, table: "routines", at: "coalesce(last_at, created_at)", visibility: "shown", surfaces: ["routine"] },
  { key: "errands", label: "Errands", group: TALK, table: "errands", at: "updated_at", visibility: "shown", surfaces: ["errand"] },
  { key: "computer", label: "Tasks sent to their computer", group: TALK, table: "computer_tasks", at: "created_at", visibility: "shown", surfaces: ["computer"] },
  { key: "tasks", label: "Requests through connected apps", group: TALK, table: "assistant_tasks", at: "created_at", visibility: "private", show: "requests", surfaces: ["requests"] },
  { key: "asked", label: "Ask's memory of recent requests", group: TALK, table: "person_context", at: "updated_at", visibility: "private", show: "requests", surfaces: ["requests"],
    count: "coalesce(sum(jsonb_array_length(case when jsonb_typeof(turns) = 'array' then turns else '[]'::jsonb end)), 0)" },
  { key: "facts", label: "What bots remember about them", group: TALK, table: "bot_facts", at: "created_at", visibility: "never" },
  { key: "memory", label: "Bots' summaries of their chats", group: TALK, table: "bot_threads", at: "updated_at", visibility: "never" },

  // Writing: the keyboard, notes, the Book, files.
  { key: "keyboard", label: "Keyboard dictations, rewrites and drafts", group: WRITING, table: "cleanup_history", live: "deleted_at is null", at: "created_at",
    visibility: "private", show: "keyboard", surfaces: ["keyboard"] },
  { key: "notes", label: "Notes", group: WRITING, table: "notes", live: "deleted_at is null", at: "created_at", visibility: "never" },
  { key: "rooms", label: "Meetings recorded in the room", group: WRITING, table: "room_meetings", at: ms("updated_ms"), visibility: "never" },
  { key: "book", label: "Entries in the Book", group: WRITING, table: "book_entries", at: "at", visibility: "never" },
  { key: "files", label: "Files", group: WRITING, table: "media_items", at: "created_at", visibility: "never" },

  // Xode.
  { key: "projects", label: "Projects", group: XODE, table: "code_projects", at: "created_at", visibility: "shown" },
  { key: "jobs", label: "Jobs", group: XODE, table: "code_jobs", at: "updated_at", visibility: "shown", surfaces: ["xode.job"] },
  { key: "chats", label: "Chats about a project", group: XODE, table: "code_chat_threads", at: "updated_at", visibility: "shown", surfaces: ["xode.chat"] },

  // Made with X0.
  { key: "films", label: "Films", group: MADE, table: "cinema_films", at: "created_at", visibility: "shown", surfaces: ["cinema"] },
  { key: "pictures", label: "Pictures", group: MADE, table: "cinema_pictures", at: "created_at", visibility: "shown", surfaces: ["cinema"] },
  { key: "scenes", label: "3D scenes", group: MADE, table: "cinema_scenes", at: "created_at", visibility: "shown", surfaces: ["cinema"] },
  { key: "checks", label: "Video checks", group: MADE, table: "watch_checks", user: "owner_id", at: ms("created_ms"), visibility: "shown", surfaces: ["cinema"] },
  { key: "artifacts", label: "Artifacts", group: MADE, table: "artifacts", at: "updated_at", visibility: "never" },

  // Plans and calendar.
  { key: "events", label: "Calendar events", group: PLANS, table: "calendar_events", at: ms("updated_ms"), visibility: "never" },
  { key: "todos", label: "Tasks and reminders", group: PLANS, table: "calendar_tasks", at: ms("updated_ms"), visibility: "never" },
  { key: "calls", label: "Phone calls from Nudj", group: PLANS, table: "plan_calls", at: ms("ring_at_ms"), visibility: "never" },
  { key: "captures", label: "Things given to Nudj to read", group: PLANS, table: "plan_captures", at: ms("created_ms"), visibility: "never" },
  { key: "trips", label: "Trips", group: PLANS, table: "trips", at: ms("updated_ms"), visibility: "never" },

  // Spaces and people.
  { key: "spaces", label: "Spaces they are in", group: SPACES, table: "space_members", at: ms("joined_ms"), visibility: "never" },
  { key: "messages", label: "Messages they sent to people", group: SPACES, table: "thread_messages", user: "sender_id", at: ms("at_ms"), visibility: "never" },
  { key: "meetings", label: "Meetings the bot joined", group: SPACES, table: "meetings", at: "created_at", visibility: "shown" },
  { key: "meetingAsks", label: "Questions asked in those meetings", group: SPACES, table: "meeting_asks", joins: ["meetings"],
    from: "public.meeting_asks a join public.meetings m on m.id = a.meeting_id", user: "m.user_id", at: "a.created_at", visibility: "shown", surfaces: ["meeting"] },

  // Sites.
  { key: "research", label: "Site research", group: SITES, table: "site_research", user: "owner_id", at: "created_at", visibility: "shown", surfaces: ["research"] },
  { key: "discover", label: "Discover asks", group: SITES, table: "discover_asks", user: "owner_id", at: "last_at", visibility: "shown", surfaces: ["discover"] },
  { key: "sites", label: "Sites they are signed in to", group: SITES, table: "site_profiles", user: "owner_id", at: "created_at", visibility: "never" },

  // Learning and reading.
  { key: "lingo", label: "Lingo words and phrases", group: LEARNING, table: "lingo_items", at: ms("updated_ms"), visibility: "never" },
  { key: "courses", label: "Languages they are learning", group: LEARNING, table: "lingo_learners", at: ms("updated_ms"), visibility: "never" },
  { key: "chart", label: "Chamen's chart", group: LEARNING, table: "oracle_people", live: "sky is not null", at: null, visibility: "never" },
  { key: "wall", label: "A friend imagined for the Wall", group: LEARNING, table: "wall_friends", user: "owner_id", at: ms("created_ms"), visibility: "never" },

  // Account and devices.
  { key: "phones", label: "Phones", group: ACCOUNT, table: "push_tokens", at: "updated_at", visibility: "shown" },
  { key: "computers", label: "Computers", group: ACCOUNT, table: "you_computers", at: "last_seen", visibility: "shown" },
  { key: "apps", label: "Desktop apps and terminals signed in", group: ACCOUNT, table: "device_tokens", live: "revoked_at is null", at: "coalesce(last_used_at, created_at)", visibility: "shown" },
  { key: "connectors", label: "Connected apps", group: ACCOUNT, table: "connector_connections", at: "created_at", visibility: "never" },
];

// ---- asking the list --------------------------------------------------------------------------

/** Does this database have the tables a kind is counted from. */
export const kept = (k: Kind, r: Pick<Reader, "has">): boolean => r.has(k.table) && (k.joins ?? []).every((t) => r.has(t));

/** May this kind's words be read now: shown always, private with its switch on, never not at all. */
export const readable = (k: Kind, show: Record<PrivateSurface, boolean>): boolean =>
  k.visibility === "shown" || (k.visibility === "private" && !!k.show && show[k.show] === true);

/** The kinds whose rows appear under a surface. */
export const kindsOf = (surface: string): Kind[] => KINDS.filter((k) => k.surfaces?.includes(surface));

/** The switch a surface waits on, when its kinds are private. */
export const switchOf = (surface: string): PrivateSurface | null => kindsOf(surface).find((k) => k.visibility === "private")?.show ?? null;

/** SQL: how many of a kind one person ($1) has, and when the newest is from, as (key, n, last). */
export function countSql(k: Kind): string {
  return `select '${k.key}'::text as key, (${k.count ?? "count(*)"})::bigint as n, ${k.at ? `max(${k.at})` : "null"}::timestamptz as last
    from ${k.from ?? `public.${k.table}`} where ${k.user ?? "user_id"} = $1${k.live ? ` and ${k.live}` : ""}`;
}
