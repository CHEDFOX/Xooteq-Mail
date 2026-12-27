// One person's timeline: each thing they asked and what came back, newest
// first, forty at a time, from every part of the app whose words may be shown.
// What may be shown is surfaces.ts's to say: a kind it calls private adds
// nothing here, and none of its text is selected, until its switch is on; a
// kind it calls never has no reader in this file at all. Every kind is read
// with its own bounded query, so a long history costs no more than a short one.
import { InsightError, reading, type Reader } from "./source.ts";
import { UUID, contains, iso, labelOf, nameSql, num, profile, usdOf } from "./people.ts";
import { KINDS, PRIVATE_OFF, SURFACES, botName, kept, kindsOf, readable, switchOf, type Kind } from "./surfaces.ts";
import type { Interaction, Timeline } from "./types.ts";

export const PAGE = 40;
/** Longer words than this are cut, and the item says so. */
export const LONGEST = 6000;

const NO_PERSON = "No such person.";

// ---- one reader per kind ------------------------------------------------------------------------
//
// Each answers the same columns for one person ($1): at, id (unique across the
// timeline), surface, label, query, response, who, session, session_title,
// state, paise. A reader is only ever built for a kind surfaces.ts lets be read.

const ms = (column: string) => `to_timestamp(${column} / 1000.0)`;
const list = (json: string) => `(case when jsonb_typeof(${json}) = 'array' then ${json} else '[]'::jsonb end)`;
/** A number kept inside JSON, or nothing when it is not one. */
const jnum = (json: string, key: string) => `(case when jsonb_typeof(${json}->'${key}') = 'number' then (${json}->>'${key}')::numeric end)`;

/** What stands for an answer that had no words: what it did instead, in a few words. */
const noWords = (e: string) => `(case
  when ${e}->'did' ? 'job' then '(no words: it started a job)'
  when ${e}->'did' ? 'errand' then '(no words: it took on an errand)'
  when ${e}->'did' ? 'research' then '(no words: it started looking into an order)'
  when ${e}->'did' ? 'routine' then '(no words: it set up a routine)'
  when ${e}->'did' ? 'made' then '(no words: it made a bot)'
  when ${e}->'did' ? 'upi' then '(no words: it got a payment ready)'
  when ${e}->'did' ? 'order' or ${e}->'did' ? 'orderWait' then '(no words: it got an order ready)'
  when ${e}->'did' ? 'need' then '(no words: it asked for something first)'
  when jsonb_typeof(${e}->'did') = 'object' and ${e}->'did' <> '{}'::jsonb then '(no words: it did something)'
  when jsonb_typeof(${e}->'images') = 'array' and jsonb_array_length(${e}->'images') > 0 then '(no words: it made a picture)'
  when ${e} ? 'show' or ${e} ? 'opens' or ${e} ? 'approvals' then '(no words: it showed something)'
  else '(no words)' end)`;

/** Each is handed the database's reader and, for the one that can use it (turns), which of its items to fetch the words of. */
const READERS: Record<string, (r: Reader, first: string) => string> = {
  // Talk and every bot's chat. A 'me' row is an ask and the row after it in the same conversation, when a bot's, is its
  // answer; a bot's row with no ask before it stands alone. Paired over the person's whole history (ids and times only),
  // so a pair is never split by where a page ends; then the words are fetched for the items of this page alone (`first`),
  // or, when words are searched for, for each of the person's items.
  turns: (r, first) => {
    const session = r.col("bot_chat_turns", "session_id") ? "session_id" : "null::uuid";
    const titled = r.has("bot_sessions") && r.col("bot_chat_turns", "session_id");
    const made = r.has("bots");
    return `select i.at, i.id, i.surface,
        ${botName("i.bot", made ? "b.name" : "null")} as label,
        case when i.role <> 'me' then null when t.text <> '' then t.text
             when jsonb_typeof(t.extra->'files') = 'array' and jsonb_array_length(t.extra->'files') > 0 then '(no words: they sent a file)'
             else '(no words)' end as query,
        case when not ans.answered then null when ans.said <> '' then ans.said else ${noWords("ans.e")} end as response,
        case when ans.e->'by'->>'slug' is distinct from 'talk' and ans.e->'by'->>'slug' is distinct from i.bot then nullif(ans.e->'by'->>'name', '') end as who,
        i.session_id::text as session, ${titled ? "nullif(s.title, '')" : "null"} as session_title,
        null as state, ${jnum("ans.e", "paise")} as paise
      from (select * from (
              select ${ms("at_ms")} as at, 't:' || id as id, case when bot = 'talk' then 'talk' else 'bot' end as surface,
                     id as turn, bot, role, session_id, next_id, next_role
              from (select id, bot, role, at_ms, ${session} as session_id,
                           lead(id) over w as next_id, lead(role) over w as next_role, lag(role) over w as last_role
                    from public.bot_chat_turns where user_id = $1
                    window w as (partition by bot, ${session} order by at_ms, (role = 'bot'), id)) paired
              where role = 'me' or last_role is distinct from 'me') x ${first}) i
      join public.bot_chat_turns t on t.id = i.turn and t.user_id = $1
      left join public.bot_chat_turns a on a.id = i.next_id and a.user_id = $1 and i.role = 'me' and i.next_role = 'bot'
      ${titled ? "left join public.bot_sessions s on s.id = i.session_id" : ""}
      ${made ? "left join public.bots b on b.slug = i.bot" : ""}
      cross join lateral (select case when i.role = 'bot' then t.extra else a.extra end as e,
                                 case when i.role = 'bot' then t.text else a.text end as said,
                                 (i.role = 'bot' or a.id is not null) as answered) ans`;
  },

  // Xode's chat about a project keeps its questions and answers inside one row a thread.
  chats: (r) => `select coalesce(${ms(jnum("h", "at"))}, c.updated_at) as at,
        'xc:' || c.id || ':' || coalesce(h->>'at', '') || ':' || left(md5(coalesce(h->>'q', '')), 8) as id,
        'xode.chat' as surface, 'Xode · ' || coalesce(${r.has("code_projects") ? "p.full_name" : "null"}, 'a project') as label,
        h->>'q' as query, nullif(h->>'a', '') as response, null as who,
        c.id::text as session, nullif(c.last_located->>'name', '') as session_title, null as state, null::numeric as paise
      from public.code_chat_threads c
      ${r.has("code_projects") ? "left join public.code_projects p on p.id = c.project_id" : ""}
      cross join lateral jsonb_array_elements(${list("c.last_located->'history'")}) h
      where c.user_id = $1`,

  // A Xode job: the task, and what it decided, asked, found and noted on the way.
  jobs: (r) => `select j.created_at as at, 'xj:' || j.id as id, 'xode.job' as surface,
        'Xode · ' || coalesce(${r.has("code_projects") ? "p.full_name" : "null"}, 'a project') as label,
        j.task as query,
        nullif(concat_ws(E'\\n',
          ${r.has("code_worklog") ? `(select string_agg(w.text, E'\\n' order by w.id) from public.code_worklog w
            where w.job_id = j.id and w.kind in ('decision', 'question', 'finding', 'note') and w.text <> '')` : "null"},
          case when j.state = 'failed' and j.reason <> '' then 'It failed: ' || j.reason end), '') as response,
        null as who, null as session, null as session_title, j.state as state, j.spent_paise::numeric as paise
      from public.code_jobs j
      ${r.has("code_projects") ? "left join public.code_projects p on p.id = j.project_id" : ""}
      where j.user_id = $1`,

  films: () => `select created_at as at, 'cf:' || id as id, 'cinema' as surface, 'Kutt · film' as label, idea as query,
        status || coalesce(': ' || nullif(error, ''), '') as response, null as who,
        session_id::text as session, null as session_title, status as state, spent_paise::numeric as paise
      from public.cinema_films where user_id = $1`,

  pictures: () => `select created_at as at, 'cp:' || id as id, 'cinema' as surface, 'Kutt · picture' as label, words as query,
        nullif(note, '') as response, null as who, session_id::text as session, null as session_title, null as state, paise::numeric as paise
      from public.cinema_pictures where user_id = $1`,

  scenes: () => `select created_at as at, 'cs:' || id as id, 'cinema' as surface, 'Kutt · 3D' as label, ask as query,
        status || coalesce(': ' || nullif(error, ''), case when why is not null and why <> status then ' (' || why || ')' end, '') as response,
        null as who, null as session, null as session_title, status as state, paise::numeric as paise
      from public.cinema_scenes where user_id = $1`,

  // A video check: what it made of the video in a line, never the whole reading.
  checks: () => `select ${ms("created_ms")} as at, 'cw:' || id as id, 'cinema' as surface, 'Kutt · video check' as label, words as query,
        case when state = 'failed' then nullif(error, '')
             when result is null then null
             else nullif(concat_ws(' ',
               case when ${jnum("result", "engagement")} is not null then 'Likely to hold people better than ' || (result->>'engagement') || '% of short videos.' end,
               case when ${jnum("result", "score")} is not null then 'Score ' || (result->>'score') || '.' end,
               coalesce(nullif(result->'advice'->>'summary', ''), nullif(result->>'verdict', ''))), '') end as response,
        null as who, null as session, null as session_title, state, null::numeric as paise
      from public.watch_checks where owner_id = $1`,

  // An errand: what they said, and how far each step of the job got.
  errands: () => `select created_at as at, 'e:' || id as id, 'errand' as surface,
        'Errand' || coalesce(' · ' || nullif(job->>'title', ''), '') as label, said as query,
        (select string_agg(coalesce(nullif(s->>'title', ''), nullif(s->>'ask', ''), 'A step') || ': ' || coalesce(nullif(s->>'state', ''), 'not begun')
                  || coalesce('. ' || nullif(s->>'result', ''), ''), E'\\n' order by o)
         from jsonb_array_elements(${list("job->'steps'")}) with ordinality x(s, o)) as response,
        null as who, null as session, null as session_title, state, ${jnum("job", "spentPaise")} as paise
      from public.errands where user_id = $1`,

  // A routine keeps only its latest answer.
  routines: (r) => `select coalesce(last_at, created_at) as at, 'r:' || id as id, 'routine' as surface,
        'Routine · ' || ${r.col("routines", "bot_name") ? botName("bot", "bot_name") : botName("bot", "null")} as label, task as query,
        nullif(last_text, '') as response, null as who, null as session, null as session_title,
        coalesce(last_status, status) as state, last_paise::numeric as paise
      from public.routines where user_id = $1`,

  computer: () => `select created_at as at, 'c:' || id as id, 'computer' as surface, 'Their computer' as label, goal as query,
        coalesce(nullif(result, ''), nullif(why, '')) as response, null as who, null as session, null as session_title, state, null::numeric as paise
      from public.computer_tasks where user_id = $1`,

  // Site research: what they wanted, and the names of what it came back with (or what it asked first).
  research: () => `select created_at as at, 'sr:' || id as id, 'research' as surface, 'Site research · ' || site as label, words as query,
        coalesce((select string_agg(coalesce(nullif(o->>'place', ''), nullif(o->>'name', ''), nullif(o->>'title', ''), 'An option'), E'\\n' order by n)
                  from jsonb_array_elements(${list("options")}) with ordinality x(o, n)), nullif(need, '')) as response,
        null as who, null as session, null as session_title, state, null::numeric as paise
      from public.site_research where owner_id = $1`,

  // A place they asked Discover about: one row a place, at the last time they asked.
  discover: () => `select last_at as at, 'd:' || slug as id, 'discover' as surface, 'Discover' as label,
        coalesce(nullif(said, ''), slug) as query, null as response, null as who, null as session, null as session_title,
        null as state, null::numeric as paise
      from public.discover_asks where owner_id = $1`,

  // What was asked of the bot in a meeting of theirs, by them or by someone else on the call.
  meetingAsks: () => `select a.created_at as at, 'm:' || a.id as id, 'meeting' as surface,
        'Meeting' || coalesce(' · ' || nullif(m.title, ''), '') as label, a.question as query, nullif(a.answer, '') as response,
        nullif(a.asked_by, '') as who, m.id::text as session, nullif(m.title, '') as session_title, null as state, null::numeric as paise
      from public.meeting_asks a join public.meetings m on m.id = a.meeting_id
      where m.user_id = $1`,

  // PRIVATE (keyboard). What they dictated or typed, and what the keyboard wrote; never a row they deleted.
  keyboard: () => `select created_at as at, 'k:' || id as id, 'keyboard' as surface,
        concat_ws(' · ', 'Keyboard', nullif(target_app, ''), kind) as label, input as query, nullif(output, '') as response,
        null as who, null as session, null as session_title, null as state, null::numeric as paise
      from public.cleanup_history where user_id = $1 and deleted_at is null`,

  // PRIVATE (requests). A task through a connected app: its title and what each step came to. What waits for their yes is not read.
  tasks: () => `select created_at as at, 'at:' || id as id, 'requests' as surface, 'Connected apps' as label, title as query,
        (select string_agg(coalesce(nullif(s->>'text', ''), nullif(concat_ws(': ', nullif(s->>'tool', ''), coalesce(nullif(s->>'summary', ''), nullif(s->>'state', ''))), '')), E'\\n' order by o)
         from jsonb_array_elements(${list("steps")}) with ordinality x(s, o)) as response,
        null as who, null as session, null as session_title, state, null::numeric as paise
      from public.assistant_tasks where user_id = $1`,

  // PRIVATE (requests). Ask's short memory: the last few things they asked it to do, and what came of each.
  asked: () => `select coalesce(${ms(jnum("t", "at"))}, p.updated_at) as at, 'pc:' || coalesce(nullif(t->>'id', ''), o::text) as id,
        'requests' as surface, 'Ask' as label, t->>'said' as query, nullif(t->>'result', '') as response,
        null as who, null as session, null as session_title, null as state, null::numeric as paise
      from public.person_context p cross join lateral jsonb_array_elements(${list("p.turns")}) with ordinality x(t, o)
      where p.user_id = $1`,
};

// How many items a kind adds to the timeline, as (surface, n), where that is not simply its rows. No text is read to count.
const COUNTS: Record<string, (r: Reader) => string> = {
  turns: (r) => {
    const session = r.col("bot_chat_turns", "session_id") ? "session_id" : "null::uuid";
    return `select case when bot = 'talk' then 'talk' else 'bot' end as surface, count(*) as n
      from (select bot, role, lag(role) over (partition by bot, ${session} order by at_ms, (role = 'bot'), id) as last_role
            from public.bot_chat_turns where user_id = $1) i
      where role = 'me' or last_role is distinct from 'me' group by 1`;
  },
  chats: () => `select 'xode.chat' as surface, coalesce(sum(jsonb_array_length(${list("last_located->'history'")})), 0) as n
      from public.code_chat_threads where user_id = $1`,
};

/** The kinds that feed the timeline and are in this database. */
const feeding = (r: Reader): Kind[] => KINDS.filter((k) => k.surfaces?.length && READERS[k.key] && kept(k, r));

/**
 * How many items each surface holds for one person. A private surface is
 * counted whether or not its words may be read: counting reads no text.
 */
export async function surfaceCounts(r: Reader, id: string): Promise<Map<string, number>> {
  const parts = feeding(r).map((k) => COUNTS[k.key]?.(r)
    ?? `select '${k.surfaces![0]}'::text as surface, (${k.count ?? "count(*)"})::bigint as n
        from ${k.from ?? `public.${k.table}`} where ${k.user ?? "user_id"} = $1${k.live ? ` and ${k.live}` : ""}`);
  const out = new Map<string, number>();
  if (!parts.length) return out;
  const rows = await r.q<{ surface: string; n: number }>(parts.map((p) => `(${p})`).join(" union all "), [id]);
  for (const x of rows) out.set(x.surface, (out.get(x.surface) ?? 0) + num(x.n));
  return out;
}

// ---- the place in the timeline ------------------------------------------------------------------

/** Where a page ended: the last item's time to the microsecond, and its id, so items of one moment keep their order. */
const cursorOf = (us: number, id: string): string => `${us}.${Buffer.from(id, "utf8").toString("base64url")}`;

function cursorFrom(before: string): { us: number; id: string } {
  const m = /^(\d{1,17})\.([A-Za-z0-9_-]{1,400})$/.exec(before);
  const id = m ? Buffer.from(m[2]!, "base64url").toString("utf8") : "";
  if (!m || !id) throw new InsightError("That isn't a place in this timeline. Start again from the top.");
  return { us: Number(m[1]), id };
}

// ---- the timeline -------------------------------------------------------------------------------

interface Item {
  at: Date; us: number; id: string; surface: string; label: string | null; query: string | null; response: string | null;
  who: string | null; session: string | null; session_title: string | null; state: string | null; paise: number | null;
}

/** Words no longer than the longest shown, counted in characters as the database counts them (an emoji is one). */
function cut(text: string | null): { text: string | null; cut: boolean } {
  if (text === null || text.length <= LONGEST) return { text, cut: false };
  const chars = Array.from(text);
  return chars.length > LONGEST ? { text: chars.slice(0, LONGEST).join(""), cut: true } : { text, cut: false };
}

/** The person a timeline is of, in a few words; 404 when there is no such account, or it was deleted. */
async function personOf(r: Reader, id: string): Promise<string> {
  const who = (await r.q<{ name: string | null; email: string | null; phone: string | null; username: string | null }>(
    `select ${nameSql(r)} as name, nullif(u.email, '')::text as email, nullif(u.phone, '')::text as phone,
            nullif(${profile(r, "username", "text")}, '') as username
     from auth.users u left join public.profiles p on p.user_id = u.id
     where u.id = $1 and u.deleted_at is null`, [id]))[0];
  if (!who) throw new InsightError(NO_PERSON, 404);
  return labelOf(who);
}

/**
 * A screenful of one person's timeline, and who they are (for the record of
 * who looked). `before` is the `next` of the answer before; `surface` narrows
 * to one part; `q` keeps the items whose ask or answer has that text in it.
 */
export async function timelineOf(id: string, opts: { before?: string; surface?: string; q?: string } = {}): Promise<{ label: string; timeline: Timeline }> {
  const surface = String(opts.surface ?? "").trim();
  const q = String(opts.q ?? "").trim().slice(0, 200);

  return reading(async (r) => {
    if (!UUID.test(String(id))) throw new InsightError(NO_PERSON, 404);
    const label = await personOf(r, id);
    if (surface && !SURFACES.some((s) => s.id === surface)) throw new InsightError("The timeline has no part by that name.");
    const from = opts.before ? cursorFrom(String(opts.before)) : null;
    // Asked for by name while its switch is off: said plainly, not answered as if it were empty.
    const waits = surface ? switchOf(surface) : null;
    if (waits && !r.show[waits]) throw new InsightError(PRIVATE_OFF, 403);

    const kinds = feeding(r).filter((k) => readable(k, r.show) && (!surface || kindsOf(surface).includes(k)));
    if (!kinds.length) return { label, timeline: { items: [], next: null } };

    const params: unknown[] = [id];
    const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
    const keep: string[] = [];
    if (surface) keep.push(`x.surface = ${p(surface)}`);
    if (from) {
      const t = `('epoch'::timestamptz + ${p(from.us)}::bigint * interval '1 microsecond')`;
      keep.push(`x.at <= ${t} and (x.at < ${t} or x.id collate "C" < ${p(from.id)})`);
    }
    const order = `order by x.at desc, x.id collate "C" desc limit ${PAGE + 1}`;
    // Where no words are searched for, which items make the page is known from their times and ids alone.
    const first = q ? "" : `where true${keep.map((c) => ` and ${c}`).join("")} ${order}`;
    if (q) {
      const like = p(contains(q));
      keep.push(`(x.query ilike ${like} or x.response ilike ${like})`);
    }
    const each = kinds.map((k) => `(select x.at::timestamptz as at, x.id::text as id, x.surface::text as surface, x.label::text as label,
        x.query::text as query, x.response::text as response, x.who::text as who, x.session::text as session,
        x.session_title::text as session_title, x.state::text as state, x.paise::numeric as paise
      from (${READERS[k.key]!(r, first)}) x where x.at is not null${keep.map((c) => ` and ${c}`).join("")} ${order})`);

    const rows = await r.q<Item>(
      `select x.at, round(extract(epoch from x.at) * 1000000)::bigint as us, x.id, x.surface, x.label,
              left(x.query, ${LONGEST + 1}) as query, left(x.response, ${LONGEST + 1}) as response,
              x.who, x.session, x.session_title, x.state, x.paise
       from (${each.join("\n union all ")}) x ${order}`, params);

    const page = rows.slice(0, PAGE);
    const items: Interaction[] = page.map((x) => {
      const asked = cut(x.query), came = cut(x.response);
      return {
        id: x.id, at: iso(x.at)!, surface: x.surface, label: x.label ?? "", query: asked.text, response: came.text, cut: asked.cut || came.cut,
        by: x.who, session: x.session, sessionTitle: x.session_title, state: x.state,
        usd: x.paise === null || x.paise === undefined ? null : usdOf(x.paise, r.usdInr),
      };
    });
    const last = page.at(-1);
    return { label, timeline: { items, next: rows.length > PAGE && last ? cursorOf(num(last.us), last.id) : null } };
  });
}

export async function timeline(id: string, opts: { before?: string; surface?: string; q?: string } = {}): Promise<Timeline> {
  return (await timelineOf(id, opts)).timeline;
}
