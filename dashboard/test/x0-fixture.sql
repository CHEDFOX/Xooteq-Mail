-- The database the App insights tests read when XM_TEST_PG is set (x0fix): one shaped like X0 Bot's, holding a small
-- world of sixty people and what they did in the last sixty days.
--   createdb x0fix && psql -d x0fix -f test/x0-fixture.sql
-- That makes the tables too (Supabase's auth and storage as test/users-fixture.sql has them, then every table of X0 Bot
-- the dashboard reads, columns as its migrations leave them). On a database that already has X0 Bot's real schema,
-- migration 0146 included, load the rows alone:
--   psql -d x0seed -v data_only=1 -f test/x0-fixture.sql
-- Either way it is one transaction, and for a FRESH database only: it stops if the world is already there. Both loads
-- give the same rows in every table, 4,880 in all, in a second or two.
--
-- HOW TO NAME A ROW. Every id is md5 of a label, read as a uuid:
--   a person            md5('person:asha')                          the twelve below, and u1 to u48
--   a conversation      md5('session:asha:talk:jaipur')             key, bot, name (the made ones are g0, g1, ...)
--   a turn              md5('turn:asha:talk:h1:me'), ...:bot        key, bot, label (h1.. by hand, g<session>.<n> made)
--   a keyboard row      md5('kb:asha:0') to md5('kb:asha:59')       and md5('kb:asha:deleted')
--   a job, a project    md5('job:vikram:3'), md5('project:shopfront')
--   and film:meera:1, picture:meera:1, scene:meera:1, watch:meera:1, errand:omar:1, routine:omar:1, computer:omar:1,
--   research:omar:1, meeting:omar:1, task:omar:1, codechat:vikram:shopfront, note:asha:1, bot:rasoi, space:flat.
--
-- TIME. Every time hangs off now(), so nothing goes stale. "D-3" below is the UTC day three days before the load. A row
-- sits at a fixed minute of its day, so day buckets do not move with the hour. Two bends keep counts still: today's rows
-- are spread over the part of today already gone (none is ahead of now), and the rows of D-1, D-7, D-30 and D-90 are
-- packed into the first 50 seconds of their day, so "the last 7 days" holds the same rows counted from this minute or
-- from midnight (D-6 to today). The numbers below hold on the day of the load; load again for another day.
--
-- THE PEOPLE: 60 accounts in auth.users, joined D-115 to D-3. One deleted (Farid), one anonymous (Noor). They sign in by
-- email 28, Google 14, phone 10 (no email), Apple 7, anonymous 1. Three have no last_sign_in_at. Every account has a
-- profile: 50 with a name, 18 with a username, 43 onboarded (Farid among them), 7 with no last_seen_at. Nine never asked
-- or wrote a thing: Farid, and u6, u12, u18, u24, u30, u36, u42 and u48, who did not come back after the day they joined.
--   asha    Asha Rao      asha@example.com    67b5b1e7-6dc3-708f-dbe2-752121351b6c  email, joined D-96, here today. Elite, App Store.
--   vikram  Vikram Nair   vikram@example.com  898e8568-02b7-ac6b-62f0-f1b49d67718c  Google, D-110, today. Razorpay LIVE. Xode.
--   meera   Meera Iyer    meera@example.com   5416b3e6-d96c-c2ec-aa91-a799f2caff80  Apple, D-45, seen D-2. Lite, App Store. Cinema.
--   kabir   Kabir Singh   +919876500001       e1470f56-92cd-aa3b-d4de-f0221fe2cb45  phone, D-33, today. Free. The keyboard only, in Hindi.
--   lena    Lena Fischer  lena@example.com    9fbbe0c0-fda2-07e1-762d-e6baa70e53cc  email, D-70, seen D-3. Razorpay LIVE, ending. Babbl, Chamen, Nudj.
--   omar    Omar Haddad   omar@example.com    e9f34d60-3c29-aa9f-53d9-df7a368c961c  Google, D-20, seen D-2. Lite, Google Play. Errands and the rest.
--   ravi    (Ravi Menon)  ravi@example.com    a2694f54-e7d1-e408-3580-7e12faacb6c0  Google, D-88, seen D-25. Elite, Google Play. Name only in Google's data.
--   ines    Ines Costa    ines@example.com    010305f2-49cb-0057-7108-c3ed153d51b4  Apple, D-100, seen D-41. Plan ran out D-10: not paying.
--   dev     Dev Tester    dev@example.com     abd4313e-2470-3ef0-87a9-356d64c2422b  email, D-15, seen D-4. SANDBOX and TEST only: not paying.
--   tara    Tara Bose     tara@example.com    6219ff24-583a-4495-1952-6d794b6beba4  email, D-52, seen D-3. Deletion asked D-3, due in 4 days. No history kept.
--   noor    (no name)     (nothing)           35ef32c6-5b0e-37ab-11b9-49795307f089  anonymous, D-3. Not onboarded.
--   farid   Farid Khan    farid@example.com   47afb592-3f54-29de-c703-20a407332819  deleted D-12. Only the account and its profile are left.
-- PAYING NOW: 6. Four through a store in PRODUCTION (Asha and Ravi on x0_elite_monthly, Meera and Omar on x0_lite_monthly;
-- Google Play's product reads "x0_lite_monthly:monthly"), two through Razorpay LIVE (Vikram plan_FxLiteIN, who also has a
-- cancelled older subscription; Lena plan_FxEliteWorld). Dev's SANDBOX purchase and TEST subscription and Ines's expired
-- purchase do not count.
--
-- WHAT EACH DID. An ask is a 'me' row in bot_chat_turns; its answer is the 'bot' row one millisecond later in the same
-- conversation. Unanswered: no such row. Spoke first: a 'bot' row with no ask before it. By another: answered inside Talk
-- by a bot named in extra->'by' (other than Talk itself). Keyboard: cleanup_history rows not deleted. Paise: you_spend.
--             Talk  other bots            unanswered  spoke  by       conver-  keyboard  jobs  you_spend  of it in    code_jobs
--             asks  asks                              first  another  sations                  paise      30 days     paise
--   asha       67   16 (plan 6, oracle 3,      8        1       9       41        60       0      778        493          0
--                       rasoi 7)
--   vikram     14   12 (code 6,                3        0       5       13         8       6      165        130       5980
--                       standup-scribe 6)
--   meera       7    6 (cinema)                2        0       2        8         6       0     9844       9829          0
--   kabir       0    0                         0        0       0        0        40       0       20         19          0
--   lena        9   21 (lingo 7, oracle 6,     4        1       0       17         5       0      209        137          0
--                       plan 8)
--   omar        9    0                         1        1       1        6         7       0      755        755          0
--   ravi 1, ines 2 (in no conversation: session_id is null), dev 3, tara 6 (1 unanswered, 1 by another), noor 1, farid 0.
--   u1         18    6 (plan)                  2        0       3       12         7       0      159        125          0
--   u2         15    3 (code)                  1        0       1       10         0       2      132         42        790
-- Everyone together: 411 asks (338 to Talk), 40 unanswered, 3 spoke first, 56 by another, 249 keyboard rows (and one
-- deleted), 8 jobs, 524 you_spend rows.
--   Asha today, conversation "Weekend in Jaipur", turns h1 to h6: Talk answers h1 and h2, Nudj h3, her bot Rasoi h4, Talk
--     again h5 but saying so (by.slug = 'talk': not "another"), and h6 has no answer. On D-2 a routine speaks first (h7)
--     and she answers (h8, Nudj). Her keyboard rows: 30 voice, 20 typing, 10 draft; the 61st is deleted (deleted_at set,
--     its words begin DELETED-) and is never to be shown or counted. Two of her you_spend rows (14 paise) carry by = u1.
--   Vikram today: h1 asks for a fix, the answer has no words (text ''), extra.did.job is md5('job:vikram:5'). His jobs:
--     1 and 2 done, 3 failed D-3 with reason 'No model could be reached just now. Nothing was committed; try again in a
--     little while.', 4 failed D-16 (tests), 5 running since today, 6 waiting_for_you. 31 worklog lines. His Xode chat on
--     shopfront keeps 4 questions and answers in last_located->'history' (D-6, D-6, D-4, D-2); the one on ledger-api is
--     from before that was kept and has none. u2's two jobs: done D-44, failed D-20 with the same no-model reason.
--   Meera: 3 films (done D-10, failed D-6, rendering D-2), 5 pictures, 2 3D scenes, 1 video check (D-4).
--   Omar: 3 errands, 2 routines (Asha has a third), 4 computer tasks, 3 site researches, 3 Discover asks (Asha has a
--     fourth), 2 meetings with 5 asks (one by Yusuf Rahman, one with no answer), and privately 4 connected-app tasks and
--     6 turns of Ask's memory. Lena: 4 phone calls from Nudj (one missed), 0.1737 dollars; u1 two more, 0.0673.
--   Counted and never shown (their words begin NEVER-SHOWN): notes 5 (Asha 3, one deleted), book_entries 7 (Asha 5),
--     bot_facts 9 (Asha 6), calendar_events 10 (Lena 6), calendar_tasks 13 (Lena 8), thread_messages 12 (8 between Asha
--     and Vikram, 5 of them hers), media_items 8, plan_captures 2, oracle_people 3, lingo_items 40, wall_friends 3.
--
-- MONEY AND USE, by window (UTC days up to today; "active" is anyone with an ask or a keyboard row in it):
--                      today    7 days   30 days   ever
--   joined                 0         3        15     60
--   active                 5        24        41     51
--   asks                  11        65       252    411
--   keyboard rows          4        38       145    249
--   you_spend paise       74      4832     12944  15190
--   code_jobs paise      310       970      6070   6770     (by updated_at)
--   plan_calls dollars     0    0.0612    0.1625  0.2410    (by ring_at_ms)
--   token_uses rows       23       133       478    779
-- At 88 rupees a dollar the 30 days come to 1.4709 + 0.6898 + 0.1625 = 2.3232 dollars.
--
-- THE CALL LOG, insight_calls: 30 days, D-29 to today, 717 rows, 2,046 calls, 4.386939 dollars; 14 models, 22 purposes.
-- All of it is 'ok' but these:
--   GONE     tencent/hy4-flash, D-5 to today: 36 rows (6 purposes x 6 days) of outcome gone, status 404, 136 calls, and
--            not one 'ok' row from D-5 on. deepseek/deepseek-v4.1-flash-1017 answers each as a fallback: the same 36
--            rows as 'ok' with fallbacks = calls, 136 in all. (token_uses names hy4 until D-6 and the next model after.)
--   429s     openai/gpt-5.4-mini, writer, keybot, D-9: failed, status 429, 18 calls. The only 429 anywhere.
--            anthropic/claude-haiku-5.5 took them: ok, 18 calls, 18 fallbacks.
--   TIMEOUT  anthropic/claude-sonnet-5.5: D-3 work.plan 3 and talk.reply 2, D-12 cinema.plan 1. openai/gpt-6.1-sol took
--            them (5 ok, all fallbacks) and timed out once itself, D-3 work.plan.
--   SKIPPED  openai/gpt-6-luna, ask, D-14: failed 503 x 5, then skipped x 7. anthropic/claude-haiku-5.5: ok 12, fallbacks 12.
--   OTHER    invalid x 2 (google/gemini-3.1-flash-lite, code.review, D-8); empty x 1 (deepseek ...-1017, front.decide,
--            D-17); failed 400 x 2 (google/veo-3.1, media, cinema.video, D-6); stopped x 1 (sonnet, D-2) and x 2 (hy4, D-11).
--   OFF MAP  purpose 'experiment.new' (openai/gpt-6-luna): 7 calls D-3, 5 calls D-2. On no step of any pipeline.
-- So of the 30 days' calls 171 got no answer (gone 136, failed 25, timeout 7, invalid 2, empty 1), 7 were skipped and 3
-- stopped. The last 7 days (D-6 to today) hold 200 rows and 586 calls, 144 with no answer: hy4 136 gone (and 22 ok, all
-- on D-6), sonnet 5 timeouts, gpt-6.1-sol 1, veo 2.
-- insight_manifest is left empty: a test that wants the app's own map adds its row.
\set ON_ERROR_STOP 1
\if :{?data_only}
\else
  \set data_only 0
\endif
begin;
set local time zone 'UTC';

\if :data_only
\else
-- ======================================================================================================================
-- THE SHAPE. Supabase's base as test/users-fixture.sql makes it, then X0 Bot's tables as its migrations leave them
-- (tulmi/supabase/migrations 0001-0145): every column with its type and default, the primary, unique and foreign keys,
-- and the checks that list the values a column takes. Left out: row security, policies, triggers, functions, indexes,
-- and the checks on length, size, range and pattern. The last two tables are migration 0146.
-- ======================================================================================================================
create schema auth; create schema storage;
create table auth.users (
  instance_id uuid, id uuid primary key default gen_random_uuid(), aud varchar(255), role varchar(255),
  email varchar(255), encrypted_password varchar(255), email_confirmed_at timestamptz,
  last_sign_in_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb,
  created_at timestamptz, updated_at timestamptz, phone text unique default null,
  phone_confirmed_at timestamptz, deleted_at timestamptz, is_anonymous boolean not null default false);
create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz, updated_at timestamptz, refreshed_at timestamp without time zone, user_agent text);
create table storage.objects (id uuid, name text, owner uuid);
create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade, language text not null default 'auto', onboarded boolean not null default false,
  onboarded_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), full_name text, gender text,
  last_seen_at timestamptz, username text, username_ms bigint, check (gender in ('female', 'male', 'other')));
create table public.personalities (
  user_id uuid primary key references auth.users(id) on delete cascade, data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now());
create table public.usernames (
  name text primary key, user_id uuid references auth.users(id) on delete set null, kind text not null, created_ms bigint not null,
  check (kind in ('held', 'reserved', 'freed')));
create table public.you_settings (
  user_id uuid primary key references auth.users(id) on delete cascade, month_limit_paise integer not null default 50000,
  stop_at_limit boolean not null default false, notify jsonb not null default '{}'::jsonb, privacy jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now());
create table public.account_deletions (
  user_id uuid primary key references auth.users(id) on delete cascade, requested_at timestamptz not null default now(), delete_at timestamptz not null,
  claimed_at timestamptz, last_error text);
create table public.entitlements (
  user_id uuid primary key references auth.users(id) on delete cascade, entitlement text not null, active boolean not null default false,
  expires_at timestamptz, store text, last_event text, updated_at timestamptz not null default now(), environment text, app_id text, product text);
create table public.razorpay_subscriptions (
  subscription_id text primary key, user_id uuid not null references auth.users(id) on delete cascade, plan_id text not null, market text,
  status text not null, period_end timestamptz, entitled_until timestamptz, cancel_at_period_end boolean not null default false, environment text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.push_tokens (
  user_id uuid not null references auth.users(id) on delete cascade, platform text not null, token text not null, app_version text,
  updated_at timestamptz not null default now(), caps text[] not null default '{}', primary key (user_id, platform),
  check (platform in ('ios', 'android')));
create table public.you_computers (
  user_id uuid not null references auth.users(id) on delete cascade, device_id text not null, name text not null default '',
  os text not null default '', first_seen timestamptz not null default now(), last_seen timestamptz not null default now(),
  primary key (user_id, device_id));
create table public.device_tokens (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, token_hash text not null, name text not null default '',
  platform text not null default '', kind text not null default 'cli', created_at timestamptz not null default now(), last_used_at timestamptz,
  revoked_at timestamptz, check (kind in ('cli', 'desktop')), check (platform in ('', 'mac', 'windows', 'linux')), unique (token_hash));
create table public.keyboard_telemetry (
  id bigint generated always as identity primary key, user_id uuid not null references auth.users(id) on delete cascade, build text, app_version text,
  platform text, buckets jsonb not null default '{}'::jsonb, counters jsonb not null default '{}'::jsonb, window_ms bigint not null default 0,
  created_at timestamptz not null default now(), check (platform in ('ios', 'android')));
create table public.usage_events (
  id bigint generated always as identity primary key, user_id uuid not null references auth.users(id) on delete cascade,
  audio_seconds float8 not null default 0, word_count integer not null default 0, model text, source text,
  created_at timestamptz not null default now(), check (source in ('rest', 'stream', 'agent')));
create table public.token_uses (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, at_ms bigint not null, task_key text not null,
  task_label text not null default '', request_id text not null, purpose text not null default '', model text not null default '',
  tokens_in integer not null default 0, tokens_out integer not null default 0, tokens_cached integer not null default 0,
  tokens_reasoning integer not null default 0);
create table public.you_spend (
  id bigint generated always as identity primary key, user_id uuid not null references auth.users(id) on delete cascade, bot text not null,
  at timestamptz not null default now(), paise integer not null, by uuid references auth.users(id) on delete set null);
create table public.front_decisions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(), intent text not null, route text not null, tier text not null, visual text, confidence real not null,
  cost_paise integer not null default 0, latency_ms integer not null default 0, outcome text not null default 'ok', via text not null default 'rules',
  check (intent in ('chat', 'answer', 'code_question', 'code_task', 'design', 'research', 'plan', 'file_question', 'unclear')),
  check (outcome in ('ok', 'rephrased', 'visual_closed', 'visual_kept', 'thumbs_up', 'thumbs_down')),
  check (route in ('reply', 'file', 'code_answer', 'code_job', 'artifact', 'research', 'plan')),
  check (tier in ('tiny', 'cheap', 'code', 'strong', 'review', 'vision', 'indic')), check (via in ('rules', 'model')),
  check (visual in ('table', 'diagram', 'chart', 'component', 'page')));
create table public.bots (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, slug text not null,
  name text not null, colour text not null, purpose text not null, principles jsonb not null default '[]'::jsonb,
  skills jsonb not null default '{}'::jsonb, knowledge jsonb not null default '[]'::jsonb, tone text not null default '',
  budgets jsonb not null default '{}'::jsonb, public_card boolean not null default false, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), brief jsonb, blueprint jsonb,
  check (colour in ('moss', 'clay', 'ochre', 'sea', 'pine', 'plum', 'sand', 'stone')), unique (slug));
create table public.bot_sessions (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, bot text not null, title text not null default '', frame text,
  started_ms bigint not null, touched_ms bigint not null);
create table public.bot_chat_turns (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, bot text not null, role text not null, text text not null,
  extra jsonb not null default '{}'::jsonb, at_ms bigint not null, session_id uuid references public.bot_sessions(id) on delete set null,
  check (role in ('me', 'bot')));
create table public.bot_facts (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, bot_id text not null,
  fact text not null, created_at timestamptz not null default now(), unique (user_id, bot_id, fact));
create table public.bot_threads (
  user_id uuid not null references auth.users(id) on delete cascade, bot_id text not null, summary text not null default '',
  buffer jsonb not null default '[]'::jsonb, turns integer not null default 0, updated_at timestamptz not null default now(),
  primary key (user_id, bot_id));
create table public.bots_app_events (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, kind text not null,
  bot text not null, title text not null, paise integer not null default 0, amount_paise bigint not null default 0, payee text not null default '',
  created_at timestamptz not null default now(), check (kind in ('ask', 'paid')));
create table public.routines (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, bot text not null, bot_name text not null default '',
  task text not null, schedule jsonb not null, tz_min integer not null, status text not null, paused_why text not null default '', next_at timestamptz,
  last_at timestamptz, last_status text, last_text text not null default '', last_paise integer not null default 0, runs integer not null default 0,
  fails integer not null default 0, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (last_status in ('done', 'needs', 'failed')), check (status in ('on', 'paused')));
create table public.errands (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, said text not null, state text not null, job jsonb not null,
  epoch integer not null default 0, holder text, held_until timestamptz, next_at timestamptz not null default now(),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), check (state in ('working', 'done', 'stopped')));
create table public.computer_tasks (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, goal text not null, source text not null default 'phone',
  state text not null, run_id text, result text not null default '', why text not null default '', created_at timestamptz not null default now(),
  started_at timestamptz, ended_at timestamptz, updated_at timestamptz not null default now(), check (source in ('phone', 'desktop', 'web')),
  check (state in ('waiting', 'starting', 'running', 'done', 'needs', 'failed', 'cancelled')));
create table public.book_entries (
  user_id uuid not null references auth.users(id) on delete cascade, id text not null, kind text not null, person text, who text,
  what text not null default '', amount bigint, currency text, way text, place text, day text, yearly boolean not null default false,
  done boolean not null default false, at timestamptz not null default now(), by text not null default 'you', primary key (user_id, id),
  check (kind in ('money', 'thing', 'date', 'promise', 'where', 'person', 'note')));
create table public.cleanup_history (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, kind text not null, target_app text,
  language text, input text not null, output text not null, duration_ms integer, words_in integer, words_out integer, deleted_at timestamptz,
  created_at timestamptz not null default now(), tone text, preset_id text, check (kind in ('voice', 'typing', 'draft')));
create table public.notes (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'recording', started_at timestamptz not null default now(), ended_at timestamptz,
  duration_seconds numeric not null default 0, words integer not null default 0, title text not null default '', summary text not null default '',
  body jsonb not null default '{}'::jsonb, transcript jsonb not null default '[]'::jsonb, organised boolean not null default false,
  deleted_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (status in ('recording', 'organising', 'ready', 'failed')));
create table public.person_context (
  user_id uuid primary key references auth.users(id) on delete cascade, people jsonb not null default '[]'::jsonb,
  turns jsonb not null default '[]'::jsonb, summary text not null default '', updated_at timestamptz not null default now());
create table public.assistant_tasks (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, run_id text,
  state text not null default 'running', title text not null default '', steps jsonb not null default '[]'::jsonb, approval jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (state in ('running', 'waiting', 'done', 'failed', 'cancelled')));
create table public.connector_connections (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, connector_id text not null,
  level text not null default 'look', tokens_enc text, verifier_enc text, client_info jsonb, auto_ok text[] not null default '{}',
  last_used_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  tool_policy jsonb not null default '{}'::jsonb, tools_pin jsonb, tools_changed text[] not null default '{}',
  check (level in ('look', 'draft', 'send')), unique (user_id, connector_id));
create table public.code_installations (
  user_id uuid not null references auth.users(id) on delete cascade, installation_id bigint not null, account_login text not null,
  account_type text not null default 'User', repository_selection text not null default 'selected', suspended_at timestamptz, github_user_id bigint,
  github_login text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (user_id, installation_id), check (repository_selection in ('all', 'selected')));
create table public.code_projects (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, installation_id bigint not null,
  repo_id bigint not null, full_name text not null, default_branch text not null, private boolean not null default true,
  created_at timestamptz not null default now(), link_kind text not null default 'app', check (link_kind in ('app', 'oauth')), unique (user_id, repo_id));
create table public.code_jobs (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.code_projects(id) on delete cascade, branch text not null, task text not null default '',
  state text not null default 'queued', placement text not null default 'none', lease_holder text, lease_epoch integer not null default 0,
  lease_expires_at timestamptz, checkpoint jsonb not null default '{"notes": "", "headSha": "", "stepIndex": -1}'::jsonb,
  budget_paise integer not null default 0, spent_paise integer not null default 0, reassignments integer not null default 0,
  reason text not null default '', waiting_on text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  agent boolean not null default false, agent_holder text, agent_epoch integer not null default 0, agent_expires_at timestamptz,
  check (placement in ('none', 'desktop', 'github', 'paid')),
  check (state in ('queued', 'running', 'waiting_for_compute', 'waiting_for_you', 'paused', 'done', 'failed', 'cancelled')),
  check (waiting_on in ('paid', 'commit', 'answer', 'approval', 'budget')));
create table public.code_worklog (
  id bigint generated always as identity primary key, job_id uuid not null references public.code_jobs(id) on delete cascade,
  at timestamptz not null default now(), kind text not null, text text not null default '', files text[] not null default '{}', data jsonb,
  check (kind in ('step', 'read', 'edit', 'command', 'finding', 'decision', 'question', 'note')));
create table public.code_branches (
  project_id uuid not null references public.code_projects(id) on delete cascade, branch text not null, task text not null default '',
  base_sha text not null, pr_number integer, pr_url text, state text not null default 'active', last_review_at timestamptz,
  created_at timestamptz not null default now(), handed boolean not null default false, primary key (project_id, branch),
  check (state in ('active', 'pr_open', 'conflict', 'merged', 'closed', 'deleted')));
create table public.code_chat_threads (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.code_projects(id) on delete cascade, summary text not null default '', turns integer not null default 0,
  last_question text not null default '', last_cites text[] not null default '{}', last_located jsonb, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
create table public.code_schedules (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.code_projects(id) on delete cascade, task text not null, schedule jsonb not null,
  tz integer not null default 0, budget_paise integer not null default 3000, status text not null default 'on', paused_why text not null default '',
  next_at timestamptz, last_at timestamptz, last_job_id uuid references public.code_jobs(id) on delete set null, last_status text,
  last_text text not null default '', runs integer not null default 0, fails integer not null default 0, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
create table public.artifacts (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, project_id uuid, type text not null,
  title text not null, head_version integer not null default 1, share_token text, others_can_save boolean not null default false,
  spent_paise integer not null default 0, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (type in ('html', 'react', 'svg', 'mermaid', 'markdown')), unique (share_token));
create table public.media_items (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, sha256 text not null,
  kind text not null, format text not null, mime text not null, name text not null, bytes bigint not null, text text not null default '',
  text_chars integer not null default 0, meta jsonb not null default '{}'::jsonb, blob_key text, keep boolean not null default false,
  expires_at timestamptz not null, created_at timestamptz not null default now(),
  check (kind in ('image', 'pdf', 'document', 'presentation', 'spreadsheet', 'data', 'text', 'code', 'audio', 'video', 'archive')),
  unique (user_id, sha256));
create table public.calendar_events (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, title text not null, notes text not null default '',
  place text not null default '', start_ms bigint not null, end_ms bigint not null, all_day boolean not null default false,
  tz_min integer not null default 330, repeat text not null default '', repeat_until bigint, skips jsonb not null default '[]'::jsonb,
  remind_min integer, next_remind_ms bigint, source jsonb not null default '{"kind": "me"}'::jsonb, source_key text, created_ms bigint not null,
  updated_ms bigint not null, capture_id uuid, importance text, people jsonb not null default '[]'::jsonb, arrive boolean not null default false,
  check (importance in ('normal', 'must')), check (repeat in ('', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly')));
create table public.calendar_tasks (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, title text not null, notes text not null default '',
  list text not null default '', due_day text, due_ms bigint, tz_min integer not null default 330, done boolean not null default false, done_ms bigint,
  remind_min integer, next_remind_ms bigint, source jsonb not null default '{"kind": "me"}'::jsonb, source_key text, created_ms bigint not null,
  updated_ms bigint not null, kind text not null default 'todo', snoozes smallint not null default 0, amount_paise bigint, payee text, pay_link text,
  repeat text not null default '', prep_for uuid, capture_id uuid, who_name text, who_reach text, draft text, check_ms bigint,
  checks smallint not null default 0, asked_ms bigint, sent_ms bigint, came boolean not null default false, importance text,
  people jsonb not null default '[]'::jsonb, ext_src text, ext_ref text, check (importance in ('normal', 'must')),
  check (kind in ('todo', 'due', 'wait')));
create table public.plan_calls (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, source text not null, source_key text not null,
  origin text not null default 'server', parent_id uuid, state text not null default 'ringing', why text, name text not null, item text not null,
  seed jsonb not null, line text not null, more text not null default '', opening text not null default '', turns jsonb not null default '[]'::jsonb,
  tz_min smallint not null, ring_at_ms bigint not null, ring_until_ms bigint not null, next_ms bigint, rings smallint not null default 1,
  rang jsonb not null default '[]'::jsonb, answered_ms bigint, ended_ms bigint, rt_call text, rt_state text, rt_sec integer not null default 0,
  cost_usd numeric(12,6) not null default 0, acted jsonb not null default '[]'::jsonb, judged boolean not null default false,
  check (origin in ('server', 'user')), check (source in ('leave', 'due', 'follow', 'item')),
  check (state in ('ringing', 'answered', 'declined', 'missed', 'ended')), unique (user_id, source_key));
create table public.plan_captures (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, source text not null default 'share',
  label text not null default '', file_id text, in_hash text not null default '', words text, items jsonb not null default '[]'::jsonb,
  state text not null default 'reading', added jsonb not null default '{}'::jsonb, paise integer not null default 0, seen_ms bigint, told_ms bigint,
  created_ms bigint not null, updated_ms bigint not null, expires_ms bigint not null, check (source in ('share', 'photo', 'pdf', 'text', 'notes')),
  check (state in ('reading', 'waiting', 'consent', 'ready', 'added', 'dismissed', 'failed')));
create table public.spaces (
  id uuid primary key, owner_id uuid not null references auth.users(id) on delete cascade, name text not null, created_ms bigint not null,
  join_code text, draft_ms bigint, named boolean not null default true, pair boolean not null default false);
create table public.space_members (
  space_id uuid not null references public.spaces(id) on delete cascade, user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default '', can_approve boolean not null default false, joined_ms bigint not null, perms jsonb not null default '[]'::jsonb,
  role text, consent_ms bigint, consent_v smallint, primary key (space_id, user_id));
create table public.threads (
  id uuid primary key, kind text not null, space_id uuid references public.spaces(id) on delete cascade, name text not null default '', direct_key text,
  created_by uuid references auth.users(id) on delete set null, created_ms bigint not null, last_ms bigint not null, last_text text not null default '',
  last_public_ms bigint, last_by uuid, check (kind in ('direct', 'group', 'space')), unique (direct_key));
create table public.thread_messages (
  id uuid primary key, thread_id uuid not null references public.threads(id) on delete cascade,
  sender_id uuid references auth.users(id) on delete set null, sender_name text not null default '', text text not null default '',
  files jsonb not null default '[]'::jsonb, item jsonb, at_ms bigint not null, to_id uuid, to_name text not null default '');
create table public.cinema_films (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, status text not null, hold text, idea text not null,
  aspect text not null, tier text not null, length integer not null, voice text not null default 'nova', budget_paise integer not null default 0,
  spent_paise integer not null default 0, body jsonb not null default '{}'::jsonb, error text, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), session_id uuid references public.bot_sessions(id) on delete set null,
  check (aspect in ('16:9', '9:16', '1:1', '4:5', '5:4', '4:3', '3:4', '21:9')), check (hold in ('budget', 'shot')),
  check (status in ('writing', 'script', 'boarding', 'board', 'rendering', 'cutting', 'done', 'failed', 'stopped')),
  check (tier in ('draft', 'standard', 'premium')));
create table public.cinema_pictures (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, words text not null, kind text not null, model text not null,
  media_key text not null, type text not null, paise integer not null default 0, note text, created_at timestamptz not null default now(),
  session_id uuid references public.bot_sessions(id) on delete set null, treatment jsonb);
create table public.cinema_scenes (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, creation text not null, version integer not null default 1,
  ask text not null, status text not null, why text, rounds integer not null default 0, objects integer not null default 0,
  kept jsonb not null default '{}'::jsonb, mime text, paise integer not null default 0, error text, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), ref_key text, check (status in ('working', 'done', 'failed')),
  check (why in ('done', 'rounds', 'budget', 'render', 'model')));
create table public.watch_checks (
  id uuid primary key, owner_id uuid not null references auth.users(id) on delete cascade, media_id text not null, name text not null default '',
  words text not null default '', state text not null default 'working', step text not null default '', result jsonb, error text not null default '',
  created_ms bigint not null, done_ms bigint not null default 0, features text, outcome jsonb, thumbs jsonb,
  check (state in ('working', 'done', 'failed')));
create table public.cinema_model_record (
  model text not null, work text not null, checks integer not null default 0, passes integer not null default 0, score_sum numeric not null default 0,
  f_identity integer not null default 0, f_anatomy integer not null default 0, f_morph integer not null default 0, f_physics integer not null default 0,
  f_artifact integer not null default 0, refused integer not null default 0, updated_at timestamptz not null default now(), primary key (model, work),
  check (work in ('still', 'take', 'picture')));
create table public.code_route_stats (
  task_type text not null, step text not null, model text not null, successes integer not null default 0, failures integer not null default 0,
  paise_total bigint not null default 0, ms_total bigint not null default 0, updated_at timestamptz not null default now(),
  primary key (task_type, step, model));
create table public.site_research (
  id uuid primary key, owner_id uuid not null references auth.users(id) on delete cascade, site text not null, words text not null,
  tz integer not null default 330, state text not null, need text, brief jsonb not null, candidates jsonb, options jsonb, looked text,
  created_at timestamptz not null default now(), done_at timestamptz);
create table public.discover_asks (
  slug text not null, owner_id uuid not null references auth.users(id) on delete cascade, said text, first_at timestamptz not null default now(),
  last_at timestamptz not null default now(), written_at timestamptz, primary key (slug, owner_id));
create table public.meetings (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, bot_id text, token_hash text not null, url text not null,
  platform text not null, title text not null default '', status text not null, voice boolean not null default true,
  source text not null default 'link', event_key text, join_at timestamptz, started_at timestamptz, ended_at timestamptz, note_id uuid,
  live_notes jsonb, participants jsonb not null default '[]'::jsonb, error text, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), space_id uuid, by_id uuid references auth.users(id) on delete set null, brief jsonb,
  check (platform in ('google_meet', 'zoom', 'teams', 'webex')), check (source in ('link', 'calendar')),
  check (status in ('scheduled', 'joining', 'waiting', 'in_call', 'ended', 'done', 'failed', 'cancelled')), unique (bot_id), unique (token_hash),
  unique (user_id, event_key));
create table public.meeting_asks (
  id bigserial primary key, meeting_id uuid not null references public.meetings(id) on delete cascade, asked_by text not null default '',
  question text not null, answer text not null default '', how text not null, created_at timestamptz not null default now(),
  check (how in ('voice', 'chat')));
create table public.oracle_people (
  user_id uuid primary key references auth.users(id) on delete cascade, sky jsonb, last_route jsonb, updated_at timestamptz not null default now(),
  others jsonb not null default '[]'::jsonb, active text, chamen_gender text, suggest jsonb, check (chamen_gender in ('male', 'female', 'other')));
create table public.lingo_learners (
  user_id uuid not null references auth.users(id) on delete cascade, target text not null, from_lang text not null, level text not null default 'a1',
  goal_min smallint not null default 10, calls boolean not null default false, voice text, streak_days integer not null default 0, last_day text,
  used_ms bigint not null, created_ms bigint not null, updated_ms bigint not null, why text, why_note text, unit text, last_answer_ms bigint,
  tally jsonb, set_answers jsonb, primary key (user_id, target), check (level in ('a1', 'a2', 'b1', 'b2', 'c1', 'c2')),
  check (why in ('someone', 'trip', 'living', 'work', 'family', 'study', 'curious')));
create table public.lingo_items (
  user_id uuid not null references auth.users(id) on delete cascade, target text not null, item text not null, kind text not null default 'word',
  gloss text not null default '', source text not null default 'seed', spoken smallint not null default 0, stability float8 not null default 0,
  difficulty float8 not null default 0, reps integer not null default 0, lapses integer not null default 0, steps smallint not null default 0,
  state text not null default 'new', due_ms bigint not null, last_ms bigint, created_ms bigint not null, updated_ms bigint not null, think_ms integer,
  unit text, marks jsonb, primary key (user_id, target, item), check (kind in ('word', 'phrase')), check (source in ('seed', 'said', 'asked', 'heard')),
  check (state in ('new', 'learning', 'review', 'relearning')));
create table public.wall_friends (
  id uuid primary key, owner_id uuid references auth.users(id) on delete cascade, handle text not null, imagined text not null default '',
  persona jsonb not null default '{}'::jsonb, learned jsonb not null default '{}'::jsonb, mood jsonb not null default '{}'::jsonb,
  active boolean not null default true, notify boolean not null default true, next_ms bigint not null default 0, last_ms bigint not null default 0,
  learn_ms bigint not null default 0, seen_ms bigint not null default 0, fails integer not null default 0, created_ms bigint not null,
  house boolean not null default false, unique (owner_id));
create table public.trust_scores (
  user_id uuid primary key references auth.users(id) on delete cascade, score smallint not null default 0, reasons text[] not null default '{}',
  action text not null default 'none', verdicts jsonb not null default '{}'::jsonb, verdicts_at timestamptz,
  updated_at timestamptz not null default now(), check (action in ('none', 'log', 'slow', 'hold', 'ask')));
create table public.agent_runs (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, run_id text not null,
  surface text not null, platform text not null, outcome text not null default 'running', reason text, steps integer not null default 0,
  effects integer not null default 0, ms integer not null default 0, first_ms integer, path text, mode text, language text,
  task_id uuid references public.assistant_tasks(id) on delete set null, follows text, followed_by text, title text not null default '', said text,
  turns jsonb, started_at timestamptz not null default now(), updated_at timestamptz not null default now(), ended_at timestamptz,
  check (mode in ('show', 'do')), check (outcome in ('running', 'done', 'partial', 'failed', 'needs_you', 'cancelled')),
  check (platform in ('ios', 'android', 'mac', 'win')), check (surface in ('phone', 'desktop')), unique (user_id, run_id));
create table public.agent_calls (
  id bigint generated always as identity primary key, user_id uuid not null references auth.users(id) on delete cascade, run_id text not null,
  step integer not null default 0, surface text not null, at timestamptz not null default now(), model text not null, provider text, served text,
  outcome text not null, ms integer not null default 0, first_ms integer, prompt_tokens integer, cached_tokens integer, completion_tokens integer,
  reasoning_tokens integer, cost_usd numeric(12,8), status integer, picture boolean not null default false, deep boolean not null default false,
  check (outcome in ('ok', 'stopped', 'failed', 'timeout', 'empty')), check (surface in ('phone', 'desktop')));
create table public.insight_manifest (
  app text primary key, body jsonb not null, at_ms bigint not null);
create table public.insight_calls (
  day date not null, door text not null, purpose text not null, model text not null,
  outcome text not null, status integer not null default 0,
  calls integer not null default 0, fallbacks integer not null default 0,
  tokens_in bigint not null default 0, tokens_out bigint not null default 0,
  usd numeric(14,6) not null default 0, ms_total bigint not null default 0, last_ms bigint not null default 0,
  primary key (day, door, purpose, model, outcome, status));
\endif

-- ======================================================================================================================
-- THE WORLD
-- ======================================================================================================================
do $$ begin
  if exists (select 1 from auth.users where id = md5('person:asha')::uuid) then
    raise exception 'This world is already here. Load test/x0-fixture.sql on a fresh database.';
  end if;
end $$;

-- An id from a label, the same every load: a test names a row by its label.
create function pg_temp.uid(label text) returns uuid language sql immutable as $$ select md5(label)::uuid $$;
create function pg_temp.who(key text) returns uuid language sql immutable as $$ select md5('person:' || key)::uuid $$;
-- A whole number from 0 to n - 1 out of a label: what stands in for chance, the same every load.
create function pg_temp.pick(label text, n bigint) returns int language sql immutable as $$
  select ((('x' || substr(md5(label), 1, 7))::bit(28)::int) % n)::int $$;
-- A time `days` UTC days ago, `mins` minutes into that day (a negative `days` is ahead). Three kinds of day are bent so
-- that no count moves with the hour of the load: today's minutes are spread over the part of today that has gone by
-- (never ahead of now), and the days exactly 1, 7, 30 and 90 back are packed into their first 50 seconds (so "the last
-- 7 days" holds the same rows whether it is counted from this minute or from midnight). Order within a day is kept.
create function pg_temp.at(days int, mins numeric default 600) returns timestamptz language sql stable as $$
  select case
    when days = 0 then d + (now() - d) * (least(mins, 1439) / 1440.0)::float8
    when days in (1, 7, 30, 90) then d - make_interval(days => days) + make_interval(secs => (50 * least(mins, 1439) / 1440.0)::float8)
    else d - make_interval(days => days) + make_interval(secs => (mins * 60)::float8) end
  from (select date_trunc('day', now(), 'UTC') as d) x $$;
create function pg_temp.ms(days int, mins numeric default 600) returns bigint language sql stable as $$
  select floor(extract(epoch from pg_temp.at(days, mins)) * 1000)::bigint $$;
create function pg_temp.words(t text) returns int language sql immutable as $$
  select coalesce(array_length(regexp_split_to_array(btrim(t), '\s+'), 1), 0) $$;

-- ---------------------------------------------------------------------------------------------------------- the people
-- joined, signin, seen, onb, gone: days ago (null: never). The twelve with names are written out; u1 to u48 are made.
create temp table fx_people (
  key text primary key, id uuid, name text, meta jsonb, email text, phone text, provider text, joined int, signin int,
  seen int, gender text, lang text, onb int, username text, anon boolean not null default false, gone int, last int, i int, born int) on commit drop;
insert into fx_people (key, name, meta, email, phone, provider, joined, signin, seen, gender, lang, onb, username, anon, gone) values
  -- The heavy one: Talk most days, her own bot, the keyboard all day. Elite through the App Store.
  ('asha',   'Asha Rao',     '{}',                                             'asha@example.com',   null,            'email',     96,  0,    0,    'female', 'en',   95,   'asha',     false, null),
  -- Xode: two projects, six jobs, a computer and a terminal. Lite through Razorpay.
  ('vikram', 'Vikram Nair',  '{"name":"Vikram Nair","full_name":"Vikram Nair"}', 'vikram@example.com', null,            'google',    110, 0,    0,    'male',   'en',   110,  'vikram-n', false, null),
  -- Cinema: films, pictures, 3D, a video check. Lite through the App Store.
  ('meera',  'Meera Iyer',   '{}',                                             'meera@example.com',  null,            'apple',     45,  2,    2,    'female', 'en',   45,   'meera_i',  false, null),
  -- The keyboard only, in Hinglish, by phone number. Free.
  ('kabir',  'Kabir Singh',  '{}',                                             null,                 '+919876500001', 'phone',     33,  0,    0,    'male',   'hi',   33,   null,       false, null),
  -- Babbl, Chamen, Nudj and its phone calls. Elite through Razorpay, set to end with the period.
  ('lena',   'Lena Fischer', '{}',                                             'lena@example.com',   null,            'email',     70,  3,    3,    'female', 'de',   69,   'lena',     false, null),
  -- Errands, routines, his computer, research, Discover, the meeting bot, connected apps. Lite through Google Play.
  ('omar',   'Omar Haddad',  '{"name":"Omar Haddad"}',                         'omar@example.com',   null,            'google',    20,  2,    2,    'male',   'auto', 20,   'omar-h',   false, null),
  -- Pays for Elite through Google Play and asked one thing, 25 days ago. The app has no name for him: Google's is all there is.
  ('ravi',   null,           '{"name":"Ravi Menon","full_name":"Ravi Menon"}', 'ravi@example.com',   null,            'google',    88,  25,   25,   'male',   'auto', 88,   null,       false, null),
  -- Her plan ran out ten days ago. Her two asks are from before conversations had sessions.
  ('ines',   'Ines Costa',   '{}',                                             'ines@example.com',  null,            'apple',     100, 41,   41,   'female', 'pt',   99,   null,       false, null),
  -- A tester: an active SANDBOX purchase and a TEST Razorpay subscription. Not paying.
  ('dev',    'Dev Tester',   '{}',                                             'dev@example.com',    null,            'email',     15,  4,    4,    null,     'auto', 15,   'dev-t',    false, null),
  -- Asked for her account to be deleted three days ago; it goes in four. Keeps no keyboard history, took back her AI consent.
  ('tara',   'Tara Bose',    '{}',                                             'tara@example.com',   null,            'email',     52,  3,    3,    'other',  'auto', 50,   null,       false, null),
  -- Anonymous: no email, no phone, no name, not onboarded. One conversation.
  ('noor',   null,           '{}',                                             null,                 null,            'anonymous', 3,   3,    3,    null,     'auto', null, null,       true,  null),
  -- Deleted twelve days ago. Nothing of his is left but the account row and its profile.
  ('farid',  'Farid Khan',   '{}',                                             'farid@example.com',  null,            'email',     80,  60,   null, 'male',   'auto', 79,   null,       false, 12);
update fx_people set last = seen;
-- u1 to u48. Every fifth signs in by phone, the rest by Apple, Google or email. Every sixth never came back after the day
-- they joined. u1 to u8 (but u6) are regulars, seen in the last three days; the rest were last seen any time since they joined.
insert into fx_people (i, key, name, meta, email, phone, provider, joined, signin, seen, gender, lang, onb, username, last)
select i, 'u' || i,
  case when i % 6 = 1 then null else (array['Aarav','Diya','Kiran','Sana','Rohan','Leela','Imran','Nisha','Arjun','Pooja','Tenzin','Farah','Dev','Maya','Sameer','Anika'])[1 + i % 16]
    || ' ' || (array['Sharma','Pillai','Khan','Das','Fernandes','Gupta','Joshi','Reddy','Banerjee','Thomas','Mehta'])[1 + i % 11] end,
  case when i % 5 <> 0 and i % 7 <> 0 and i % 3 = 0 then jsonb_build_object('name', 'Google Name ' || i) else '{}'::jsonb end,
  case when i % 5 = 0 then null else 'user' || i || '@example.com' end,
  case when i % 5 = 0 then '+9198765' || lpad(i::text, 5, '0') end,
  case when i % 5 = 0 then 'phone' when i % 7 = 0 then 'apple' when i % 3 = 0 then 'google' else 'email' end,
  j.joined,
  case when i % 16 = 0 then null when i % 6 = 0 then j.joined else least(j.joined, j.last + (i % 3) * 4) end,
  case when i % 8 = 3 then null else j.last end,
  case i % 4 when 0 then 'female' when 1 then 'male' when 3 then case when i % 12 = 3 then 'other' end end,
  case when i % 9 = 0 then 'hi' when i % 10 = 0 then 'en' else 'auto' end,
  case when i % 3 <> 0 then j.joined end,
  case when i % 4 = 0 then 'user' || i end,
  j.last
from generate_series(1, 48) i
cross join lateral (select 2 + (i * 37) % 117 as joined) j0
cross join lateral (select j0.joined, case when i % 6 = 0 then j0.joined when i <= 8 then i % 4 else least(j0.joined, 2 + (i * 11) % 55) end as last) j;
-- born: the minute of the day they joined, early enough that whatever they did that day comes after it.
update fx_people set id = pg_temp.who(key), born = 60 + pg_temp.pick('born' || key, 340);

insert into auth.users (instance_id, id, aud, role, email, phone, email_confirmed_at, phone_confirmed_at, created_at, updated_at,
  last_sign_in_at, raw_app_meta_data, raw_user_meta_data, deleted_at, is_anonymous)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email, phone,
  case when email is not null then pg_temp.at(joined, born) end, case when phone is not null then pg_temp.at(joined, born) end,
  pg_temp.at(joined, born), pg_temp.at(coalesce(signin, joined), born + 1), case when signin is not null then pg_temp.at(signin, born + 1) end,
  jsonb_build_object('provider', provider, 'providers', jsonb_build_array(provider)), meta,
  case when gone is not null then pg_temp.at(gone, 700) end, anon
from fx_people order by joined desc, key;

-- X0 Bot's own trigger makes a profile and a made-up username for every new account. On the real schema it has just run:
-- its usernames go (they are random), and the profiles are written over. On this file's own tables there is no trigger.
delete from public.usernames where user_id in (select id from fx_people);
insert into public.profiles (user_id, language, onboarded, onboarded_at, created_at, updated_at, full_name, gender, last_seen_at, username, username_ms)
select id, lang, onb is not null, case when onb is not null then pg_temp.at(onb, born + 12) end, pg_temp.at(joined, born), pg_temp.at(coalesce(seen, joined), 1130),
  name, gender, case when seen is not null then pg_temp.at(seen, 1130) end, username, case when username is not null then pg_temp.ms(joined, born + 13) end
from fx_people
on conflict (user_id) do update set language = excluded.language, onboarded = excluded.onboarded, onboarded_at = excluded.onboarded_at,
  created_at = excluded.created_at, updated_at = excluded.updated_at, full_name = excluded.full_name, gender = excluded.gender,
  last_seen_at = excluded.last_seen_at, username = excluded.username, username_ms = excluded.username_ms;
insert into public.usernames (name, user_id, kind, created_ms)
select username, id, 'held', pg_temp.ms(joined, born + 13) from fx_people where username is not null;
-- The 23 names the house keeps back, as X0 Bot's own migration seeds them (already there on the real schema), and one
-- name somebody gave up.
insert into public.usernames (name, user_id, kind, created_ms)
select n, null, 'reserved', 0 from unnest(array['admin', 'all', 'anonymous', 'blip', 'everyone', 'help', 'here', 'keybot', 'null', 'official', 'oracle', 'root',
  'someone', 'staff', 'support', 'system', 'tailzu', 'team', 'tulmi', 'undefined', 'x0bot', 'xode', 'you']) n
on conflict (name) do nothing;
insert into public.usernames (name, user_id, kind, created_ms) values ('old-name', null, 'freed', pg_temp.ms(40));

-- How each writes, and what they agreed to. Everyone onboarded agreed to AI the day they joined; Tara took it back and
-- keeps no history; u2 switched history off too.
insert into public.personalities (user_id, data, updated_at)
select id, jsonb_strip_nulls(jsonb_build_object('tone', (array['casual', 'warm', 'brief', 'formal'])[1 + pg_temp.pick(key, 4)],
    'retainHistory', case when key in ('tara', 'u2') then false when pg_temp.pick('keep' || key, 3) = 0 then true end,
    'learnFromSent', pg_temp.pick('learn' || key, 2) = 0,
    'aiConsentAt', case when key <> 'tara' then to_char(pg_temp.at(onb, born + 14), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
    'aiConsentWithdrawnAt', case when key = 'tara' then to_char(pg_temp.at(4, 600), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
    'aiConsentVersion', 1, 'aiConsentAskedVersion', 1)),
  pg_temp.at(onb, born + 14)
from fx_people where onb is not null and gone is null;
insert into public.you_settings (user_id, month_limit_paise, stop_at_limit, notify, privacy, updated_at) values
  (pg_temp.who('asha'), 100000, true, '{"spend": true, "routines": true}', '{"calls": false}', pg_temp.at(40)),
  (pg_temp.who('vikram'), 300000, false, '{"jobs": true}', '{}', pg_temp.at(63)),
  (pg_temp.who('lena'), 50000, false, '{}', '{}', pg_temp.at(22));
insert into public.account_deletions (user_id, requested_at, delete_at) values (pg_temp.who('tara'), pg_temp.at(3, 615), pg_temp.at(-4, 615));
insert into public.trust_scores (user_id, score, reasons, action, updated_at) values
  (pg_temp.who('asha'), 2, '{}', 'none', pg_temp.at(2)), (pg_temp.who('noor'), 41, '{new_device,many_accounts}', 'log', pg_temp.at(3)),
  (pg_temp.who('u9'), 12, '{vpn}', 'none', pg_temp.at(20));

-- ---------------------------------------------------------------------------------------------------- who pays, and how
-- Paying now, six: Asha, Meera, Omar, Ravi through a store in PRODUCTION; Vikram and Lena through Razorpay LIVE.
-- Not paying: Dev (SANDBOX and TEST), Ines (ran out ten days ago). Vikram's first subscription was cancelled long ago.
insert into public.entitlements (user_id, entitlement, active, expires_at, store, last_event, updated_at, environment, app_id, product) values
  (pg_temp.who('asha'),  'TAILZU AIR', true,  pg_temp.at(-14), 'app_store',  'RENEWAL',          pg_temp.at(16), 'PRODUCTION', 'app1a2b3c', 'x0_elite_monthly'),
  (pg_temp.who('meera'), 'TAILZU AIR', true,  pg_temp.at(-9),  'app_store',  'INITIAL_PURCHASE', pg_temp.at(21), 'PRODUCTION', 'app1a2b3c', 'x0_lite_monthly'),
  (pg_temp.who('omar'),  'TAILZU AIR', true,  pg_temp.at(-22), 'play_store', 'INITIAL_PURCHASE', pg_temp.at(8),  'PRODUCTION', 'app9z8y7x', 'x0_lite_monthly:monthly'),
  (pg_temp.who('ravi'),  'TAILZU AIR', true,  pg_temp.at(-3),  'play_store', 'RENEWAL',          pg_temp.at(27), 'PRODUCTION', 'app9z8y7x', 'x0_elite_monthly:monthly'),
  (pg_temp.who('dev'),   'TAILZU AIR', true,  pg_temp.at(-25), 'app_store',  'INITIAL_PURCHASE', pg_temp.at(5),  'SANDBOX',    'app1a2b3c', 'x0_elite_monthly'),
  (pg_temp.who('ines'),  'TAILZU AIR', false, pg_temp.at(10),  'app_store',  'EXPIRATION',       pg_temp.at(10), 'PRODUCTION', 'app1a2b3c', 'x0_lite_monthly');
insert into public.razorpay_subscriptions (subscription_id, user_id, plan_id, market, status, period_end, entitled_until, cancel_at_period_end, environment, created_at, updated_at) values
  ('sub_FxVikramLive01', pg_temp.who('vikram'), 'plan_FxLiteIN',     'IN',    'active',    pg_temp.at(-18), pg_temp.at(-18), false, 'LIVE', pg_temp.at(72), pg_temp.at(12)),
  ('sub_FxVikramOld001', pg_temp.who('vikram'), 'plan_FxLiteIN',     'IN',    'cancelled', pg_temp.at(75),  pg_temp.at(75),  false, 'LIVE', pg_temp.at(105), pg_temp.at(75)),
  ('sub_FxLenaLive0001', pg_temp.who('lena'),   'plan_FxEliteWorld', 'world', 'active',    pg_temp.at(-6),  pg_temp.at(-6),  true,  'LIVE', pg_temp.at(54), pg_temp.at(24)),
  ('sub_FxDevTest00001', pg_temp.who('dev'),    'plan_FxLiteIN',     'IN',    'active',    pg_temp.at(-20), pg_temp.at(-20), false, 'TEST', pg_temp.at(10), pg_temp.at(10));

-- ------------------------------------------------------------------------------------------------------------- devices
-- A phone for everyone onboarded (Asha has two); a computer for Vikram, Omar and u2; terminals for Vikram (one revoked).
insert into public.push_tokens (user_id, platform, token, app_version, updated_at, caps)
select id, case when pg_temp.pick('os' || key, 2) = 0 then 'ios' else 'android' end, 'ExponentPushToken[fx-' || key || ']',
  (array['2.4.1', '2.4.1', '2.3.0', '2.2.5'])[1 + pg_temp.pick('ver' || key, 4)], pg_temp.at(coalesce(last, joined), 1125),
  case when pg_temp.pick('caps' || key, 3) = 0 then '{live_activity}'::text[] else '{}' end
from fx_people where onb is not null and gone is null;
insert into public.push_tokens (user_id, platform, token, app_version, updated_at)
select id, case when pg_temp.pick('os' || key, 2) = 0 then 'android' else 'ios' end, 'ExponentPushToken[fx-asha-2]', '2.3.0', pg_temp.at(30) from fx_people where key = 'asha';
insert into public.you_computers (user_id, device_id, name, os, first_seen, last_seen) values
  (pg_temp.who('vikram'), 'fx-mbp-vikram', 'Vikram''s MacBook Pro', 'macOS 15.2', pg_temp.at(104), pg_temp.at(0, 900)),
  (pg_temp.who('omar'), 'fx-pc-omar', 'OMAR-PC', 'Windows 11', pg_temp.at(18), pg_temp.at(2, 800)),
  (pg_temp.who('u2'), 'fx-linux-u2', 'thinkpad', 'Ubuntu 24.04', pg_temp.at(60), pg_temp.at(20, 640));
insert into public.device_tokens (id, user_id, token_hash, name, platform, kind, created_at, last_used_at, revoked_at) values
  (pg_temp.uid('device:vikram:cli'), pg_temp.who('vikram'), encode(sha256('fx-vikram-cli'), 'hex'), 'vikram-mbp', 'mac', 'cli', pg_temp.at(60), pg_temp.at(0, 880), null),
  (pg_temp.uid('device:vikram:desktop'), pg_temp.who('vikram'), encode(sha256('fx-vikram-desktop'), 'hex'), 'X0 for Mac', 'mac', 'desktop', pg_temp.at(104), pg_temp.at(2, 700), null),
  (pg_temp.uid('device:vikram:old'), pg_temp.who('vikram'), encode(sha256('fx-vikram-old'), 'hex'), 'build-box', 'linux', 'cli', pg_temp.at(95), pg_temp.at(48), pg_temp.at(40)),
  (pg_temp.uid('device:omar:desktop'), pg_temp.who('omar'), encode(sha256('fx-omar-desktop'), 'hex'), 'X0 for Windows', 'windows', 'desktop', pg_temp.at(18), pg_temp.at(2, 790), null);
insert into auth.sessions (id, user_id, created_at, updated_at, refreshed_at, user_agent)
select pg_temp.uid('authsession:' || key), id, pg_temp.at(signin, born + 1), pg_temp.at(last, 1128), pg_temp.at(last, 1128)::timestamp, 'X0/2.4.1 CFNetwork Darwin'
from fx_people where signin is not null and last <= 3 and gone is null;

-- ------------------------------------------------------------------------------------------ Talk and every bot's chat
-- The bots that answer. Two were made by people: Rasoi (Asha's, private) and Standup Scribe (Vikram's, with a public card).
create temp table fx_bots (slug text primary key, name text, color text) on commit drop;
insert into fx_bots values ('talk', 'Talk', '#0a0a0a'), ('plan', 'Nudj', '#8F6A1F'), ('code', 'Xode', '#4F7A3A'), ('oracle', 'Chamen', '#6E4A6B'),
  ('cinema', 'Kutt', '#A9573A'), ('lingo', 'Babbl', '#6B6762'), ('rasoi', 'Rasoi', '#6E6E6E'), ('standup-scribe', 'Standup Scribe', '#6E6E6E');
insert into public.bots (id, user_id, slug, name, colour, purpose, principles, skills, tone, budgets, public_card, created_at, updated_at) values
  (pg_temp.uid('bot:rasoi'), pg_temp.who('asha'), 'rasoi', 'Rasoi', 'clay', 'Says what to cook tonight from what is in the fridge, vegetarian, under 30 minutes.',
   '["Ask what is in the fridge before suggesting.", "Three ideas at most.", "Indian home cooking first."]', '{"web": true}', 'warm and quick',
   '{"perRequestPaise": 100, "dailyPaise": 500}', false, pg_temp.at(31, 500), pg_temp.at(12)),
  (pg_temp.uid('bot:standup-scribe'), pg_temp.who('vikram'), 'standup-scribe', 'Standup Scribe', 'pine', 'Turns my rough notes into a three line standup update.',
   '["Yesterday, today, blockers.", "No more than three lines."]', '{}', 'plain', '{"perRequestPaise": 50, "dailyPaise": 300}', true, pg_temp.at(18, 480), pg_temp.at(18, 480));

-- What gets asked and answered, by bot. A Talk row with `by` was answered inside Talk by that bot.
create temp table fx_pool (bot text, n int, q text, a text, by text) on commit drop;
insert into fx_pool (bot, q, a, by) values
  ('talk', 'What is a good substitute for buttermilk in pancakes?', 'Stir a tablespoon of lemon juice or vinegar into a cup of milk and leave it five minutes. It curdles a little, which is what you want.', null),
  ('talk', 'How long should I boil eggs for a soft yolk?', 'Six and a half minutes from the moment they go into boiling water, then straight into cold water.', null),
  ('talk', 'Explain compound interest like I am twelve', 'You earn interest on your money, and then you earn interest on that interest too. Leave 100 at 10% and it is 110 next year, then 121, then 133: it grows faster every year.', null),
  ('talk', 'Write a polite message asking my landlord to fix the geyser', 'Hello, the geyser in the bathroom has stopped heating since Monday. Could you send someone to look at it this week? I am home after 6 pm on weekdays. Thank you.', null),
  ('talk', 'What should I pack for three days in Goa in the rains?', 'Quick-dry clothes, a light rain jacket, sandals that can get wet, a dry bag for your phone, and mosquito repellent. Leave the jeans at home.', null),
  ('talk', 'Is it okay to run every day?', 'Most people do better with one or two rest days a week. If you want to move daily, make two of those days an easy walk or a slow jog.', null),
  ('talk', 'Summarise the difference between a will and a nomination', 'A nominee holds the money for the legal heirs; a will decides who the heirs are. For a bank account or a policy, the nominee receives it, and the will says who finally owns it.', null),
  ('talk', 'Give me a name for a bakery that sells sourdough', 'Three to try: Slow Rise, The Daily Crumb, Starter and Salt.', null),
  ('talk', 'How do I get a red wine stain out of a white shirt?', 'Blot it, do not rub. Cover it with salt for ten minutes, rinse with cold water from the back, then wash with a little dish soap before it goes in the machine.', null),
  ('talk', 'Translate "where is the nearest pharmacy" into French', 'Où est la pharmacie la plus proche ?', null),
  ('talk', 'What is 18% GST on 12,400?', '18% of 12,400 is 2,232, so the total is 14,632.', null),
  ('talk', 'Why is my sourdough flat?', 'Usually the starter was past its peak or the dough proofed too long. Use the starter when it has doubled and a spoonful floats, and shorten the final proof.', null),
  ('talk', 'Help me say no to a meeting without sounding rude', 'Thanks for including me. I cannot make this one, and I do not want to slow you down: send me the notes and I will reply the same day.', null),
  ('talk', 'What is the capital of Australia?', 'Canberra.', null),
  ('talk', 'Suggest a gift for my father who likes gardening', 'A good pair of bypass pruners, a kneeling pad, or seeds for something he has not grown before. Under 1,500 rupees, the pruners are the one he will use most.', null),
  ('talk', 'How much water should I drink in a day?', 'About two to three litres for most adults, more when it is hot or you exercise. Pale yellow urine is the easy check.', null),
  ('talk', 'Remind me to call the bank at 4', 'Done. I will remind you at 4:00 pm today: call the bank.', 'plan'),
  ('talk', 'What does this week look like for me?', 'A steady week. Wednesday asks for patience with someone close; Friday is the day to say what you have been holding back.', 'oracle'),
  ('talk', 'Make me a picture of a red kite over the sea', 'Here it is: a red kite, low sun, a calm sea.', 'cinema'),
  ('talk', 'Why does my build fail on node 22?', 'Your lockfile pins a version of sharp that has no prebuilt binary for node 22. Bump sharp to 0.34 or pin node to 20 in .nvmrc.', 'code'),
  ('plan', 'Plan my Saturday: gym, groceries, and lunch with Priya at 1', '8:00 gym (1 h). 10:00 groceries (45 min). 12:30 leave for lunch. 1:00 lunch with Priya. Keep 4:00 onwards free: you have had a full week.', null),
  ('plan', 'Move the dentist to Friday morning', 'Moved: dentist, Friday 10:30 am. I kept the reminder an hour before.', null),
  ('plan', 'What is due this week?', 'Three things: electricity bill by Wednesday, the visa form by Thursday, and the gift for Sunday.', null),
  ('plan', 'Add milk and eggs to the shopping list', 'Added milk and eggs. The list has six things now.', null),
  ('oracle', 'Is this a good month to change jobs?', 'The first half is for looking, the second for deciding. If an offer comes after the 18th, it has more behind it than it shows.', null),
  ('oracle', 'What should I watch out for today?', 'Hurry. Something small goes better if you let it take ten more minutes.', null),
  ('oracle', 'Tell me about my moon sign', 'Your moon is in Taurus: steady, loyal, slow to anger and slower to forget. Comfort matters to you more than you admit.', null),
  ('cinema', 'I want a 15 second film of a paper boat in the rain', 'A paper boat on a flooded lane, three shots: the launch, the drift past a doorway, the boat reaching a drain cover. Shall I board it?', null),
  ('cinema', 'Make the second shot slower', 'Done. The drift is now six seconds and the camera stays low.', null),
  ('cinema', 'Give me a poster for a jazz night', 'A poster in deep blue with a brass trumpet catching one warm light. I can add the date and place if you tell me.', null),
  ('code', 'Where is the cart total calculated?', 'In src/cart/total.ts, totalOf() at line 41. Discounts are applied in applyCoupons() at line 77, before tax.', null),
  ('code', 'Why is the invoice export slow?', 'It loads every line item one invoice at a time (export.ts:112). One query with a join brings it from about 9 s to under 1 s.', null),
  ('code', 'What changed in the last release?', 'Seven commits: the address form, two cart fixes, a dependency bump, and three test changes.', null),
  ('lingo', 'How do I say "I would like a coffee" in Spanish?', 'Quisiera un café, por favor.', null),
  ('lingo', 'Correct this: yo soy cansado', 'Estoy cansado. Use estar for how you feel right now.', null),
  ('lingo', 'What is the difference between por and para?', 'Por is the reason or the way through; para is the goal or who it is for. Gracias por venir. Esto es para ti.', null),
  ('rasoi', 'I have paneer, spinach and one tomato', 'Palak paneer without the fuss: wilt the spinach, blend it with the tomato, fry cumin and garlic, add the paneer. Twenty minutes.', null),
  ('rasoi', 'Something quick with leftover rice', 'Lemon rice: mustard seeds, curry leaves, peanuts, turmeric, the rice, and lemon at the end. Ten minutes.', null),
  ('rasoi', 'Guests tonight, four people, no onion or garlic', 'Jeera aloo, a dal with tomato and hing, and cucumber raita. All three are done in forty minutes.', null),
  ('standup-scribe', 'fixed cart rounding, started address form, blocked on api keys', 'Yesterday: fixed the cart rounding bug. Today: the new address form. Blocked: waiting for the address API keys.', null),
  ('standup-scribe', 'reviewed two prs, tests for export, nothing blocking', 'Yesterday: reviewed two PRs. Today: tests for the invoice export. Blockers: none.', null);
update fx_pool p set n = x.n from (select ctid, row_number() over (partition by bot order by ctid) - 1 as n from fx_pool) x where x.ctid = p.ctid;

-- Who talks to which bot: how many sessions, from `first` days ago to `last` days ago. Session s has 1 + s % 3 asks, two
-- minutes apart. Asks are numbered through a person's sessions with one bot; every 13th from the 6th gets no answer.
create temp table fx_chats (key text, bot text, n_sess int, first int, last int) on commit drop;
insert into fx_chats values
  ('asha', 'talk', 30, 58, 2), ('asha', 'plan', 3, 44, 5), ('asha', 'oracle', 2, 36, 11), ('asha', 'rasoi', 4, 29, 3),
  ('vikram', 'talk', 6, 55, 2), ('vikram', 'code', 3, 25, 4), ('vikram', 'standup-scribe', 3, 17, 2),
  ('meera', 'talk', 4, 40, 2), ('meera', 'cinema', 3, 38, 2),
  ('lena', 'talk', 5, 50, 3), ('lena', 'lingo', 4, 45, 3), ('lena', 'oracle', 3, 52, 6), ('lena', 'plan', 4, 48, 4),
  ('omar', 'talk', 5, 19, 2), ('ravi', 'talk', 1, 25, 25), ('dev', 'talk', 2, 10, 4), ('tara', 'talk', 3, 40, 9), ('noor', 'talk', 1, 3, 3),
  ('u1', 'plan', 3, 30, 1), ('u2', 'code', 2, 44, 20), ('u3', 'oracle', 2, 50, 3), ('u4', 'lingo', 2, 28, 0), ('u5', 'cinema', 2, 33, 1);
insert into fx_chats
select key, 'talk', case when i <= 8 then 9 - i / 2 else 1 + i % 3 end, case when i <= 8 then least(joined, 59) else least(joined, 59, last + 20) end, last
from fx_people where i % 6 <> 0;

-- Every ask, one row: a null q is a bot that spoke first, a null a is an ask nothing answered, a null sess is a turn from
-- before sessions were kept. label names the turn: its two rows are uid('turn:<key>:<bot>:<label>:me') and ...:bot.
create temp table fx_asks (key text, bot text, sess text, title text, label text, d int, m numeric, q text, a text, by text,
  extra jsonb not null default '{}', paise int) on commit drop;
insert into fx_asks (key, bot, sess, label, d, m, q, a, by)
select c.key, c.bot, 'g' || s, 'g' || s || '.' || j, c.last + ((c.first - c.last) * s) / greatest(c.n_sess - 1, 1),
  480 + pg_temp.pick(c.key || c.bot || s, 540) + 2 * j, p.q,
  case when (sum(1) over (partition by c.key, c.bot order by s, j)) % 13 = 6 then null else p.a end, p.by
from fx_chats c cross join lateral generate_series(0, c.n_sess - 1) s cross join lateral generate_series(0, s % 3) j
join fx_pool p on p.bot = c.bot and p.n = pg_temp.pick(c.key || c.bot || s || '.' || j, (select count(*) from fx_pool where bot = c.bot));

-- Asha, by hand. Today, one conversation: Talk answers twice, Nudj once, her own bot once, and the last ask is still
-- open. Two days ago a routine spoke first and she answered it. One answer is Talk's own and says so (by.slug = talk).
insert into fx_asks (key, bot, sess, title, label, d, m, q, a, by, extra) values
  ('asha', 'talk', 'jaipur', 'Weekend in Jaipur', 'h1', 0, 600, 'Plan a two day trip to Jaipur for this weekend',
   'Day one: Amber Fort early, lunch near Jal Mahal, the City Palace and Hawa Mahal before sunset. Day two: Nahargarh at sunrise, Jantar Mantar, then the bazaars. Take the 6:05 Shatabdi; it gets in by 10:40.', null, '{}'),
  ('asha', 'talk', 'jaipur', null, 'h2', 0, 610, 'What will the weather be like there on Saturday?', 'Clear and dry, about 24 degrees in the afternoon and 9 at night. Carry a jacket for the fort in the morning.', null,
   '{"opens": [{"label": "Jaipur forecast", "url": "https://weather.example/jaipur"}]}'),
  ('asha', 'talk', 'jaipur', null, 'h3', 0, 620, 'Remind me to book the train tonight at 9', 'I will remind you at 9:00 pm tonight: book the Jaipur train.', 'plan', '{}'),
  ('asha', 'talk', 'jaipur', null, 'h4', 0, 630, 'What can I cook quickly before we leave on Saturday?', 'Poha with peanuts and lemon. Fifteen minutes, and it travels well if anyone is late.', 'rasoi', '{}'),
  ('asha', 'talk', 'jaipur', null, 'h5', 0, 640, 'Keep this in my book: the hotel is Samode Haveli, booking 48213', 'Kept. Samode Haveli, booking 48213.', 'talk', '{}'),
  ('asha', 'talk', 'jaipur', null, 'h6', 0, 650, 'And find me a hotel near Hawa Mahal for under 4000 a night', null, null, '{}'),
  ('asha', 'talk', 'morning', '', 'h7', 2, 150, null, 'Good morning. Today: standup at 10, lunch with Priya at 1, and the electricity bill is due.', null, '{}'),
  ('asha', 'talk', 'morning', null, 'h8', 2, 158, 'Thanks. Move the lunch to 1:30', 'Moved: lunch with Priya, 1:30 pm.', 'plan', '{}'),
-- Vikram, today: he asks Talk for a fix and Xode takes it as a job. The answer has no words: the job is the answer.
  ('vikram', 'talk', 'checkout', 'Checkout form', 'h1', 0, 700, 'Upgrade the checkout form in shopfront to the new address API', '', 'code',
   jsonb_build_object('did', jsonb_build_object('job', pg_temp.uid('job:vikram:5')))),
  ('vikram', 'talk', 'checkout', null, 'h2', 0, 720, 'How long will it take?', 'About twenty minutes. It has read the form and is on the third file now.', 'code', '{}'),
-- Omar, five days ago: a routine's answer nobody asked for, in Talk. Lena, six days ago: Nudj opens a phone call.
  ('omar', 'talk', 'digest', '', 'h1', 5, 120, null, 'Your morning digest: 3 new mails that need a reply, and the flight to Dubai is on time.', null, '{}'),
  ('lena', 'plan', 'call', '', 'h1', 6, 480, null, 'Hi Lena, it is Nudj. Your visa appointment is at 11. Are you on your way?', null, '{}'),
  ('lena', 'plan', 'call', null, 'h2', 6, 481, 'Yes, leaving in ten minutes', 'Good. I will check again at 10:30.', null, '{}'),
-- Ines, 41 days ago, before sessions: two asks with no session.
  ('ines', 'talk', null, null, 'h1', 41, 540, 'What is a good substitute for buttermilk in pancakes?', 'Stir a tablespoon of lemon juice or vinegar into a cup of milk and leave it five minutes.', null, '{}'),
  ('ines', 'talk', null, null, 'h2', 41, 560, 'And without milk at all?', 'Oat milk with the same spoon of lemon juice works. The pancakes come out a little denser.', null, '{}');
-- What each answer cost on the meter, in paise: 2 to 8, more when the strong model wrote it. Nothing for an ask with no answer.
update fx_asks set paise = case when a is null or q is null then 0 when extra ? 'did' then 0
  else 2 + pg_temp.pick('paise' || key || bot || label, 7) + case when pg_temp.pick('strong' || key || bot || label, 9) = 0 then 30 else 0 end end;

insert into public.bot_sessions (id, user_id, bot, title, frame, started_ms, touched_ms)
select pg_temp.uid('session:' || a.key || ':' || a.bot || ':' || a.sess), p.id, a.bot,
  coalesce(max(a.title), left((array_agg(a.q order by a.d desc, a.m) filter (where a.q is not null))[1], 60), ''), null,
  min(pg_temp.ms(a.d, a.m)), max(pg_temp.ms(a.d, a.m)) + 1
from fx_asks a join fx_people p using (key) where a.sess is not null group by a.key, p.id, a.bot, a.sess;
insert into public.bot_chat_turns (id, user_id, bot, role, text, extra, at_ms, session_id)
select pg_temp.uid('turn:' || a.key || ':' || a.bot || ':' || a.label || ':me'), p.id, a.bot, 'me', a.q, '{}', pg_temp.ms(a.d, a.m),
  pg_temp.uid('session:' || a.key || ':' || a.bot || ':' || a.sess)
from fx_asks a join fx_people p using (key) where a.q is not null
union all
select pg_temp.uid('turn:' || a.key || ':' || a.bot || ':' || a.label || ':bot'), p.id, a.bot, 'bot', a.a,
  a.extra || case when a.paise > 0 then jsonb_build_object('paise', a.paise) else '{}' end
    || case when b.slug is not null then jsonb_build_object('by', jsonb_build_object('slug', b.slug, 'name', b.name, 'color', b.color)) else '{}' end,
  pg_temp.ms(a.d, a.m) + 1, pg_temp.uid('session:' || a.key || ':' || a.bot || ':' || a.sess)
from fx_asks a join fx_people p using (key) left join fx_bots b on b.slug = a.by where a.a is not null;

-- What the bots remember (never shown): facts and rolling summaries.
insert into public.bot_facts (id, user_id, bot_id, fact, created_at)
select pg_temp.uid('fact:' || k || ':' || n), pg_temp.who(k), b, f, pg_temp.at(d)
from (values ('asha', 1, '_you', 'Vegetarian. Allergic to peanuts in large amounts.', 60), ('asha', 2, '_you', 'Lives in Bengaluru, works in design.', 58),
  ('asha', 3, 'plan', 'Gym on Monday, Wednesday and Saturday mornings.', 41), ('asha', 4, 'plan', 'Priya is her sister.', 30),
  ('asha', 5, 'rasoi', 'No onion or garlic when her parents visit.', 22), ('asha', 6, 'oracle', 'Asks about work more than anything else.', 11),
  ('vikram', 1, '_you', 'Prefers TypeScript, tabs over spaces.', 90), ('vikram', 2, 'code', 'shopfront deploys from main on merge.', 21),
  ('vikram', 3, 'standup-scribe', 'Standup is at 10:15 on weekdays.', 18)) v(k, n, b, f, d);
insert into public.bot_threads (user_id, bot_id, summary, buffer, turns, updated_at) values
  (pg_temp.who('asha'), 'talk', 'Planning a weekend in Jaipur; asks short practical questions about cooking, money and travel.', '[{"r": "me", "t": "Plan a two day trip to Jaipur"}]', 46, pg_temp.at(0, 660)),
  (pg_temp.who('asha'), 'rasoi', 'Cooks vegetarian on weeknights, wants fast ideas.', '[]', 8, pg_temp.at(3)),
  (pg_temp.who('vikram'), 'code', 'Working on shopfront checkout and ledger-api exports.', '[]', 6, pg_temp.at(4));

-- -------------------------------------------------------------------------------------------- the keyboard (private)
-- cleanup_history: what was dictated or typed, and what the keyboard wrote. Row k of n runs from `first` to `last` days
-- ago; of every six, three are voice, two typing, one a draft. Its id is uid('kb:<key>:<k>').
create temp table fx_kbpool (kind text, lang text, n int, input text, output text) on commit drop;
insert into fx_kbpool (kind, lang, input, output) values
  ('voice', 'en', 'um tell him i will be late by like ten minutes traffic is really bad', 'I''ll be about ten minutes late. Traffic is really bad.'),
  ('voice', 'en', 'can we move the call to four thirty i have a thing at four', 'Can we move the call to 4:30? I have something at 4.'),
  ('voice', 'en', 'happy birthday hope you have a great day lets catch up soon', 'Happy birthday! Hope you have a great day. Let''s catch up soon.'),
  ('voice', 'en', 'yes please send me the invoice and i will pay it today', 'Yes, please send me the invoice and I''ll pay it today.'),
  ('voice', 'en', 'note to self buy printer paper and call the plumber', 'Buy printer paper. Call the plumber.'),
  ('voice', 'en', 'i am outside the gate which floor are you on', 'I''m outside the gate. Which floor are you on?'),
  ('voice', 'en', 'sorry i missed your call i was driving will call back in ten', 'Sorry I missed your call, I was driving. I''ll call back in ten minutes.'),
  ('voice', 'en', 'the meeting went well they want a revised quote by friday', 'The meeting went well. They want a revised quote by Friday.'),
  ('voice', 'hi', 'bhai kal ka plan pakka hai na main saat baje tak pahunch jaunga', 'Bhai, kal ka plan pakka hai na? Main 7 baje tak pahunch jaunga.'),
  ('voice', 'hi', 'mummy ko bol dena dawai le li hai chinta na kare', 'Mummy ko bol dena dawai le li hai, chinta na karein.'),
  ('voice', 'hi', 'sir invoice bhej diya hai please ek baar check kar lijiye', 'Sir, invoice bhej diya hai. Please ek baar check kar lijiye.'),
  ('voice', 'hi', 'aaj shaam ko cricket khelne aa raha hai kya', 'Aaj shaam ko cricket khelne aa raha hai kya?'),
  ('voice', 'hi', 'gaadi service pe di hai parso milegi', 'Gaadi service pe di hai, parso milegi.'),
  ('voice', 'hi', 'paise bhej diye hain ek baar dekh lena aaya ki nahi', 'Paise bhej diye hain. Ek baar dekh lena, aaye ki nahi.'),
  ('typing', 'en', 'hey sorry cant make it tmrw something came up', 'Hey, sorry, I can''t make it tomorrow. Something came up.'),
  ('typing', 'en', 'pls find attached the report let me know if any changes', 'Please find the report attached. Let me know if you would like any changes.'),
  ('typing', 'en', 'thx for the help yesterday really appreciate it', 'Thanks for the help yesterday. I really appreciate it.'),
  ('typing', 'en', 'running 5 min late start without me', 'Running five minutes late. Please start without me.'),
  ('typing', 'en', 'can u share the deck from mondays meeting', 'Could you share the deck from Monday''s meeting?'),
  ('typing', 'hi', 'kal office nahi aa paunga tabiyat thik nahi hai', 'Kal office nahi aa paunga, tabiyat theek nahi hai.'),
  ('typing', 'hi', 'bhaiya rent kal tak transfer kar dunga', 'Bhaiya, rent kal tak transfer kar dunga.'),
  ('typing', 'hi', 'party kahan hai location bhej do', 'Party kahan hai? Location bhej do.'),
  ('draft', 'en', 'Reply yes to the dinner invite, friendly, ask what to bring', 'Yes, we would love to come! What can we bring?'),
  ('draft', 'en', 'Decline the vendor politely, we chose someone else', 'Thank you for the proposal. We have decided to go with another vendor this time, and we will keep you in mind for the next one.'),
  ('draft', 'en', 'Thank the interviewer, short, say I am keen', 'Thank you for your time today. I enjoyed the conversation and I am keen on the role.'),
  ('draft', 'en', 'Ask the neighbour to turn the music down after 11, kindly', 'Hi! Could I ask you to keep the music a little lower after 11? Early start for us. Thank you!'),
  ('draft', 'hi', 'Chacha ko shaadi ki badhai, formal', 'Chacha ji, shaadi ki bahut bahut badhai. Aap dono ko dher saari shubhkamnayein.'),
  ('draft', 'hi', 'Landlord ko bolo geyser kharab hai, politely', 'Namaste ji, geyser do din se kaam nahi kar raha. Kya aap kisi ko bhej sakte hain?');
update fx_kbpool p set n = x.n from (select ctid, row_number() over (partition by kind, lang order by ctid) - 1 as n from fx_kbpool) x where x.ctid = p.ctid;
create temp table fx_kbd (key text primary key, n int, first int, last int) on commit drop;
insert into fx_kbd values ('asha', 60, 58, 0), ('kabir', 40, 32, 0), ('vikram', 8, 50, 3), ('meera', 6, 40, 2), ('lena', 5, 44, 3), ('omar', 7, 19, 2), ('ines', 3, 58, 45);
insert into fx_kbd
select key, case when i <= 8 then 6 + i else 2 + i % 5 end, least(joined, 59), last from fx_people where i % 2 = 1;
create temp table fx_kb on commit drop as
select b.key, p.id as user_id, k, b.last + ((b.first - b.last) * k) / greatest(b.n - 1, 1) as d, 420 + pg_temp.pick(b.key || 'kb' || k, 700) + (k % 5) * 0.2 as m,
  (array['voice', 'voice', 'voice', 'typing', 'typing', 'draft'])[1 + k % 6] as kind, case when p.lang = 'hi' then 'hi' else 'en' end as lang,
  case when k % 11 = 10 then null else (array['WhatsApp', 'Gmail', 'Slack', 'Notes', 'Messages', 'Instagram', 'LinkedIn'])[1 + pg_temp.pick(b.key || 'app' || k, 7)] end as app
from fx_kbd b join fx_people p using (key) cross join lateral generate_series(0, b.n - 1) k;
insert into public.cleanup_history (id, user_id, kind, target_app, language, input, output, duration_ms, words_in, words_out, deleted_at, created_at, tone, preset_id)
select pg_temp.uid('kb:' || r.key || ':' || r.k), r.user_id, r.kind, r.app, r.lang, t.input, t.output,
  case when r.kind = 'voice' then 3000 + pg_temp.pick('dur' || r.key || r.k, 9000) end, pg_temp.words(t.input), pg_temp.words(t.output), null,
  pg_temp.at(r.d, r.m), case when r.k % 4 = 0 then 'casual' end, null
from fx_kb r join fx_kbpool t on t.kind = r.kind and t.lang = r.lang
  and t.n = pg_temp.pick('kbt' || r.key || r.k, (select count(*) from fx_kbpool x where x.kind = r.kind and x.lang = r.lang));
-- The one she deleted: still in the table (the app only marks it), and never to be shown or counted as hers.
insert into public.cleanup_history (id, user_id, kind, target_app, language, input, output, duration_ms, words_in, words_out, deleted_at, created_at)
values (pg_temp.uid('kb:asha:deleted'), pg_temp.who('asha'), 'voice', 'WhatsApp', 'en', 'DELETED-INPUT this dictation was deleted by its owner',
  'DELETED-OUTPUT This dictation was deleted by its owner.', 4100, 8, 7, pg_temp.at(6, 800), pg_temp.at(8, 700));
insert into public.keyboard_telemetry (user_id, build, app_version, platform, buckets, counters, window_ms, created_at)
select p.id, '2410', '2.4.1', case when pg_temp.pick('os' || b.key, 2) = 0 then 'ios' else 'android' end, '{"latency_ms": {"p50": 420, "p95": 1180}}',
  jsonb_build_object('dictations', b.n, 'refines', b.n / 3), 86400000, pg_temp.at(b.last, 1126)
from fx_kbd b join fx_people p using (key) order by p.joined desc, b.key;

-- Ask's short memory and the requests through connected apps (private): Omar's last six asks, and his tasks.
insert into public.person_context (user_id, people, turns, summary, updated_at) values (pg_temp.who('omar'),
  '[{"name": "Layla", "via": "whatsapp", "count": 4, "lastAt": 0}, {"name": "Yusuf", "via": "gmail", "count": 2, "lastAt": 0}]',
  jsonb_build_array(
    jsonb_build_object('id', 't1', 'said', 'Send Layla the flight details', 'did', 'send', 'to', 'Layla', 'via', 'whatsapp', 'result', 'Sent to Layla on WhatsApp.', 'at', pg_temp.ms(12, 500)),
    jsonb_build_object('id', 't2', 'said', 'What did Yusuf say about the contract?', 'did', 'read', 'via', 'gmail', 'result', 'He wants the payment terms changed to 45 days.', 'at', pg_temp.ms(9, 610)),
    jsonb_build_object('id', 't3', 'said', 'Reply that 45 days is fine', 'did', 'send', 'to', 'Yusuf', 'via', 'gmail', 'result', 'Draft ready for your yes.', 'at', pg_temp.ms(9, 612)),
    jsonb_build_object('id', 't4', 'said', 'Put the Dubai trip on my calendar', 'did', 'add', 'result', 'Added: Dubai, 14 to 17.', 'at', pg_temp.ms(6, 450)),
    jsonb_build_object('id', 't5', 'said', 'Find the hotel confirmation mail', 'did', 'read', 'via', 'gmail', 'result', 'Found it: Rove Downtown, confirmation 7741.', 'at', pg_temp.ms(4, 700)),
    jsonb_build_object('id', 't6', 'said', 'Tell Layla I land at 6', 'did', 'send', 'to', 'Layla', 'via', 'whatsapp', 'at', pg_temp.ms(2, 660))),
  'Earlier he asked for mails from the bank to be summarised every morning.', pg_temp.at(2, 660));
insert into public.connector_connections (id, user_id, connector_id, level, tokens_enc, auto_ok, last_used_at, created_at, updated_at) values
  (pg_temp.uid('conn:omar:gmail'), pg_temp.who('omar'), 'gmail', 'draft', 'v1.c2VhbGVkLW5vdC1yZWFkYWJsZQ', '{}', pg_temp.at(2, 660), pg_temp.at(19), pg_temp.at(2, 660)),
  (pg_temp.uid('conn:omar:gcal'), pg_temp.who('omar'), 'google-calendar', 'send', 'v1.c2VhbGVkLW5vdC1yZWFkYWJsZQ', '{create_event}', pg_temp.at(6, 450), pg_temp.at(19), pg_temp.at(6, 450)),
  (pg_temp.uid('conn:asha:gcal'), pg_temp.who('asha'), 'google-calendar', 'look', 'v1.c2VhbGVkLW5vdC1yZWFkYWJsZQ', '{}', pg_temp.at(2), pg_temp.at(70), pg_temp.at(2));
insert into public.assistant_tasks (id, user_id, run_id, state, title, steps, approval, created_at, updated_at) values
  (pg_temp.uid('task:omar:1'), pg_temp.who('omar'), 'run_fx_omar_01', 'done', 'Send Layla the flight details', '[{"tool": "whatsapp.send", "state": "done", "summary": "Sent to Layla"}]', null, pg_temp.at(12, 500), pg_temp.at(12, 501)),
  (pg_temp.uid('task:omar:2'), pg_temp.who('omar'), 'run_fx_omar_02', 'waiting', 'Reply that 45 days is fine', '[{"tool": "gmail.draft", "state": "done", "summary": "Draft written"}]',
   '{"connector": "gmail", "tool": "gmail.send", "preview": "Hi Yusuf, 45 days works for us."}', pg_temp.at(9, 612), pg_temp.at(9, 613)),
  (pg_temp.uid('task:omar:3'), pg_temp.who('omar'), 'run_fx_omar_03', 'done', 'Put the Dubai trip on my calendar', '[{"tool": "calendar.create_event", "state": "done", "summary": "Event added"}]', null, pg_temp.at(6, 450), pg_temp.at(6, 451)),
  (pg_temp.uid('task:omar:4'), pg_temp.who('omar'), 'run_fx_omar_04', 'failed', 'Tell Layla I land at 6', '[{"tool": "whatsapp.send", "state": "failed", "summary": "WhatsApp was not reachable"}]', null, pg_temp.at(2, 660), pg_temp.at(2, 661));
-- The run ledger is off by default; it was on for a fortnight. One run ended with no model to ask (14 days ago).
insert into public.agent_runs (id, user_id, run_id, surface, platform, outcome, reason, steps, effects, ms, language, task_id, title, started_at, updated_at, ended_at) values
  (pg_temp.uid('run:omar:1'), pg_temp.who('omar'), 'run_fx_omar_01', 'phone', 'android', 'done', null, 2, 1, 4200, 'en', pg_temp.uid('task:omar:1'), 'Send Layla the flight details', pg_temp.at(12, 500), pg_temp.at(12, 501), pg_temp.at(12, 501)),
  (pg_temp.uid('run:omar:2'), pg_temp.who('omar'), 'run_fx_omar_02', 'phone', 'android', 'needs_you', 'approval', 2, 0, 5100, 'en', pg_temp.uid('task:omar:2'), 'Reply that 45 days is fine', pg_temp.at(9, 612), pg_temp.at(9, 613), pg_temp.at(9, 613)),
  (pg_temp.uid('run:omar:5'), pg_temp.who('omar'), 'run_fx_omar_05', 'desktop', 'win', 'failed', 'model_unavailable', 1, 0, 9000, 'en', null, '', pg_temp.at(14, 640), pg_temp.at(14, 641), pg_temp.at(14, 641)),
  (pg_temp.uid('run:vikram:1'), pg_temp.who('vikram'), 'run_fx_vikram_01', 'desktop', 'mac', 'done', null, 6, 3, 31000, 'en', null, '', pg_temp.at(10, 700), pg_temp.at(10, 701), pg_temp.at(10, 701));
insert into public.agent_calls (user_id, run_id, step, surface, at, model, provider, served, outcome, ms, first_ms, prompt_tokens, cached_tokens, completion_tokens, reasoning_tokens, cost_usd, status)
select pg_temp.who(k), r, s, sf, pg_temp.at(d, m), mo, pr, null, o, ms, 400, tin, 0, tout, 0, usd, st
from (values ('omar', 'run_fx_omar_01', 1, 'phone', 12, 500.0, 'openai/gpt-6-luna', 'OpenAI', 'ok', 1900, 2100, 90, 0.00025500, 200),
  ('omar', 'run_fx_omar_01', 2, 'phone', 12, 500.5, 'openai/gpt-6-luna', 'OpenAI', 'ok', 1700, 2300, 60, 0.00026000, 200),
  ('omar', 'run_fx_omar_02', 1, 'phone', 9, 612.0, 'openai/gpt-6-luna', 'OpenAI', 'ok', 2200, 2500, 140, 0.00032000, 200),
  ('omar', 'run_fx_omar_05', 1, 'desktop', 14, 640.0, 'openai/gpt-6-luna', null, 'failed', 3000, 0, 0, null, 503),
  ('omar', 'run_fx_omar_05', 1, 'desktop', 14, 640.2, 'anthropic/claude-haiku-5.5', null, 'timeout', 6000, 0, 0, null, null),
  ('vikram', 'run_fx_vikram_01', 1, 'desktop', 10, 700.0, 'openai/gpt-6-luna', 'OpenAI', 'ok', 2400, 3100, 180, 0.00040000, 200),
  ('vikram', 'run_fx_vikram_01', 2, 'desktop', 10, 700.4, 'google/gemini-3.1-flash-lite', 'Google', 'ok', 2900, 4200, 150, 0.00127500, 200)
) v(k, r, s, sf, d, m, mo, pr, o, ms, tin, tout, usd, st) order by d desc, m;

-- ------------------------------------------------------------------------------------------------------------- Xode
insert into public.code_installations (user_id, installation_id, account_login, account_type, repository_selection, github_user_id, github_login, created_at, updated_at) values
  (pg_temp.who('vikram'), 51000001, 'vikram-nair', 'User', 'selected', 7700001, 'vikram-nair', pg_temp.at(104), pg_temp.at(104)),
  (pg_temp.who('u2'), 51000002, 'kiran-builds', 'User', 'all', 7700002, 'kiran-builds', pg_temp.at(60), pg_temp.at(60));
insert into public.code_projects (id, user_id, installation_id, repo_id, full_name, default_branch, private, created_at, link_kind) values
  (pg_temp.uid('project:shopfront'), pg_temp.who('vikram'), 51000001, 880001, 'vikram-nair/shopfront', 'main', true, pg_temp.at(104, 620), 'app'),
  (pg_temp.uid('project:ledger-api'), pg_temp.who('vikram'), 51000001, 880002, 'vikram-nair/ledger-api', 'main', true, pg_temp.at(61, 620), 'app'),
  (pg_temp.uid('project:notes-cli'), pg_temp.who('u2'), 51000002, 880003, 'kiran-builds/notes-cli', 'master', false, pg_temp.at(60, 620), 'app');
-- Vikram's six jobs and u2's two. Two ended because no model could be reached: Vikram's third (3 days ago), u2's second (20).
create temp table fx_jobs (key text, n int, project text, branch text, task text, state text, placement text, spent int, reason text, waiting text, d0 int, m0 numeric, d1 int, m1 numeric) on commit drop;
insert into fx_jobs values
  ('vikram', 1, 'shopfront', 'tailzu/dark-mode-toggle', 'Add a dark mode toggle to the settings page', 'done', 'github', 1840, '', null, 21, 560, 21, 598),
  ('vikram', 2, 'shopfront', 'tailzu/cart-rounding', 'Fix the cart total rounding when a discount is applied', 'done', 'desktop', 960, '', null, 12, 610, 12, 631),
  ('vikram', 3, 'ledger-api', 'tailzu/invoice-export-tests', 'Write tests for the invoice export', 'failed', 'github', 120, 'No model could be reached just now. Nothing was committed; try again in a little while.', null, 3, 640, 3, 652),
  ('vikram', 4, 'ledger-api', 'tailzu/invoices-pagination', 'Add pagination to GET /invoices', 'failed', 'github', 2210, 'The tests did not pass after three tries.', null, 16, 700, 16, 760),
  ('vikram', 5, 'shopfront', 'tailzu/checkout-address-api', 'Upgrade the checkout form in shopfront to the new address API', 'running', 'desktop', 310, '', null, 0, 700, 0, 760),
  ('vikram', 6, 'ledger-api', 'tailzu/rename-tax-id', 'Rename Customer.tax_id to gstin everywhere', 'waiting_for_you', 'github', 540, '', 'approval', 2, 500, 2, 530),
  ('u2', 1, 'notes-cli', 'tailzu/add-search', 'Add a search command', 'done', 'github', 700, '', null, 44, 600, 44, 640),
  ('u2', 2, 'notes-cli', 'tailzu/export-markdown', 'Export notes as markdown', 'failed', 'github', 90, 'No model could be reached just now. Nothing was committed; try again in a little while.', null, 20, 600, 20, 606);
insert into public.code_jobs (id, user_id, project_id, branch, task, state, placement, budget_paise, spent_paise, reason, waiting_on, created_at, updated_at, agent)
select pg_temp.uid('job:' || key || ':' || n), pg_temp.who(key), pg_temp.uid('project:' || project), branch, task, state, placement, 3000, spent, reason, waiting,
  pg_temp.at(d0, m0), pg_temp.at(d1, m1), true from fx_jobs;
insert into public.code_branches (project_id, branch, task, base_sha, pr_number, pr_url, state, created_at)
select pg_temp.uid('project:' || project), branch, task, substr(md5(branch), 1, 40), case when state = 'done' then 40 + n end,
  case when state = 'done' then 'https://github.com/' || (case when key = 'vikram' then 'vikram-nair/' else 'kiran-builds/' end) || project || '/pull/' || (40 + n) end,
  case when state = 'done' and n = 1 then 'merged' when state = 'done' then 'pr_open' else 'active' end, pg_temp.at(d0, m0) from fx_jobs;
insert into public.code_worklog (job_id, at, kind, text, files, data)
select pg_temp.uid('job:' || j.key || ':' || j.n), pg_temp.at(j.d0, j.m0 + w.o * (case when j.d0 = j.d1 then (j.m1 - j.m0) / 8.0 else 1 end)), w.kind, w.text, w.files, null
from fx_jobs j join (values
  (1, 'step', 'Reading the project to find where this belongs.', '{}'::text[], '*'),
  (2, 'read', 'Read the files the task touches.', '{src/index.ts}'::text[], '*'),
  (3, 'decision', 'Keep the change to one module and add a test beside it.', '{}'::text[], '*'),
  (4, 'edit', 'Wrote the change.', '{src/index.ts,test/index.test.ts}'::text[], 'done'),
  (5, 'command', 'npm test: 42 passed.', '{}'::text[], 'done'),
  (6, 'finding', 'All tests pass. Opened a pull request.', '{}'::text[], 'done'),
  (4, 'note', 'A model could not be reached for one step, so it was tried again.', '{}'::text[], 'nomodel'),
  (5, 'note', 'A model could not be reached for one step, so it was tried again.', '{}'::text[], 'nomodel'),
  (4, 'edit', 'Wrote the change.', '{src/routes/invoices.ts}'::text[], 'tests'),
  (5, 'command', 'npm test: 3 failed.', '{}'::text[], 'tests'),
  (6, 'finding', 'The page size test still fails: the cursor skips one row at the boundary.', '{test/invoices.test.ts}'::text[], 'tests'),
  (4, 'edit', 'Changed the form to call the new address API.', '{src/checkout/form.tsx}'::text[], 'running'),
  (4, 'question', 'This renames a database column. Shall I write the migration too?', '{}'::text[], 'waiting')
) w(o, kind, text, files, onlyfor) on w.onlyfor = '*' or w.onlyfor = case when j.reason like 'No model%' then 'nomodel' when j.state = 'failed' then 'tests'
    when j.state = 'waiting_for_you' then 'waiting' else j.state end
order by j.d0 desc, j.m0, j.key, j.n, w.o, w.text;
-- Xode's chat: one row a thread, the questions and answers inside last_located->'history'. Vikram's shopfront thread has
-- four; his ledger-api thread is from before the history was kept (the located files alone).
insert into public.code_chat_threads (id, user_id, project_id, summary, turns, last_question, last_cites, last_located, created_at, updated_at) values
  (pg_temp.uid('codechat:vikram:shopfront'), pg_temp.who('vikram'), pg_temp.uid('project:shopfront'), 'Questions about the cart and the checkout form.', 4,
   'Can the address form reuse the profile form?', '{src/checkout/form.tsx}',
   jsonb_build_object('name', 'Cart and checkout', 'located', jsonb_build_object('files', jsonb_build_array('src/cart/total.ts', 'src/checkout/form.tsx')), 'history', jsonb_build_array(
     jsonb_build_object('q', 'Where is the cart total calculated?', 'a', 'In src/cart/total.ts, totalOf() at line 41. Discounts are applied in applyCoupons() at line 77, before tax.', 'at', pg_temp.ms(6, 600)),
     jsonb_build_object('q', 'Is tax applied before or after the discount?', 'a', 'After. applyCoupons() runs first, then taxOf() on the discounted amount (total.ts:88).', 'at', pg_temp.ms(6, 604)),
     jsonb_build_object('q', 'Which tests cover rounding?', 'a', 'test/cart/total.test.ts has five cases; none uses a percentage discount with paise left over, which is the bug you fixed.', 'at', pg_temp.ms(4, 655)),
     jsonb_build_object('q', 'Can the address form reuse the profile form?', 'a', 'Mostly. The fields match except for the delivery note; lift AddressFields out of profile/form.tsx and pass the extra field in.', 'at', pg_temp.ms(2, 520)))),
   pg_temp.at(6, 600), pg_temp.at(2, 520)),
  (pg_temp.uid('codechat:vikram:ledger-api'), pg_temp.who('vikram'), pg_temp.uid('project:ledger-api'), 'Asked how invoices are exported.', 2, 'Why is the invoice export slow?', '{src/export.ts}',
   '{"files": ["src/export.ts"], "symbols": ["exportInvoices"]}', pg_temp.at(58, 600), pg_temp.at(58, 640));
insert into public.code_schedules (id, user_id, project_id, task, schedule, tz, budget_paise, status, next_at, last_at, last_job_id, last_status, last_text, runs, fails, created_at, updated_at) values
  (pg_temp.uid('codeschedule:vikram:1'), pg_temp.who('vikram'), pg_temp.uid('project:shopfront'), 'Update the dependencies and open a pull request if the tests pass',
   '{"every": "week", "day": 1, "minute": 540}', 330, 3000, 'on', pg_temp.at(-2, 540), pg_temp.at(5, 540), null, 'done', 'Nothing to update this week.', 6, 1, pg_temp.at(50), pg_temp.at(5, 540));
insert into public.artifacts (id, user_id, project_id, type, title, head_version, spent_paise, created_at, updated_at) values
  (pg_temp.uid('artifact:vikram:1'), pg_temp.who('vikram'), pg_temp.uid('project:shopfront'), 'react', 'Checkout flow mock', 3, 220, pg_temp.at(14), pg_temp.at(13)),
  (pg_temp.uid('artifact:vikram:2'), pg_temp.who('vikram'), null, 'mermaid', 'Order states', 1, 35, pg_temp.at(9), pg_temp.at(9)),
  (pg_temp.uid('artifact:asha:1'), pg_temp.who('asha'), null, 'html', 'Jaipur weekend plan', 2, 60, pg_temp.at(0, 615), pg_temp.at(0, 616));

-- ----------------------------------------------------------------------------------------------------------- cinema
insert into public.bot_sessions (id, user_id, bot, title, started_ms, touched_ms) values
  (pg_temp.uid('session:meera:cinema:bakery'), pg_temp.who('meera'), 'cinema', 'Bakery ad', pg_temp.ms(10, 500), pg_temp.ms(10, 590));
insert into public.cinema_films (id, user_id, status, hold, idea, aspect, tier, length, voice, budget_paise, spent_paise, body, error, created_at, updated_at, session_id) values
  (pg_temp.uid('film:meera:1'), pg_temp.who('meera'), 'done', null, 'A 20 second ad for my bakery: croissants coming out of the oven at sunrise, steam, a hand breaking one open', '9:16', 'standard', 20, 'nova', 9000, 4200,
   '{"title": "First batch", "shots": [{"n": 1, "what": "Oven door opens, warm light"}, {"n": 2, "what": "Tray on the counter, steam rising"}, {"n": 3, "what": "A hand breaks a croissant open"}]}', null,
   pg_temp.at(10, 500), pg_temp.at(10, 590), pg_temp.uid('session:meera:cinema:bakery')),
  (pg_temp.uid('film:meera:2'), pg_temp.who('meera'), 'failed', null, 'A 10 second clip of a famous actor eating my croissant', '16:9', 'draft', 10, 'nova', 3000, 380, '{}', 'The video model refused the shot twice.',
   pg_temp.at(6, 640), pg_temp.at(6, 655), null),
  (pg_temp.uid('film:meera:3'), pg_temp.who('meera'), 'rendering', null, 'A 30 second film for the shop window: bread through the day, morning to closing', '16:9', 'premium', 30, 'nova', 20000, 2600, '{"title": "All day"}', null,
   pg_temp.at(2, 610), pg_temp.at(2, 700), null),
  (pg_temp.uid('film:u5:1'), pg_temp.who('u5'), 'done', null, 'A paper boat in the rain, 15 seconds', '1:1', 'draft', 15, 'nova', 3000, 1100, '{"title": "Paper boat"}', null, pg_temp.at(33, 620), pg_temp.at(33, 650), null);
insert into public.cinema_pictures (id, user_id, words, kind, model, media_key, type, paise, note, created_at, session_id)
select pg_temp.uid('picture:' || k || ':' || n), pg_temp.who(k), w, kind, mo, 'u/' || pg_temp.who(k) || '/cinema/' || substr(md5(k || n), 1, 12) || '.png', 'image/png', p, note, pg_temp.at(d, m),
  case when k = 'meera' and n = 1 then pg_temp.uid('session:meera:cinema:bakery') end
from (values ('meera', 1, 'A croissant on a marble counter, morning light, shallow focus', 'photo', 'google/gemini-nano-banana-2.1', 352, null, 10, 480.0),
  ('meera', 2, 'The same croissant, broken open, steam', 'edit', 'google/gemini-nano-banana-2.1', 352, null, 10, 486.0),
  ('meera', 3, 'A logo for Meera''s Oven: a wheat ear inside a circle', 'logo', 'bytedance-seed/seedream-5-5', 290, 'Made twice: the first had a misspelt name.', 8, 700.0),
  ('meera', 4, 'A poster for the Sunday sourdough class', 'poster', 'google/gemini-nano-banana-2.1', 352, null, 4, 520.0),
  ('meera', 5, 'A portrait of me in the bakery, apron on', 'portrait', 'google/gemini-nano-banana-2.1', 410, null, 2, 640.0),
  ('u5', 1, 'A red kite over the sea', 'photo', 'google/gemini-nano-banana-2.1', 352, null, 12, 610.0),
  ('u5', 2, 'A jazz night poster in deep blue', 'poster', 'bytedance-seed/seedream-5-5', 290, null, 1, 600.0)) v(k, n, w, kind, mo, p, note, d, m);
insert into public.cinema_scenes (id, user_id, creation, version, ask, status, why, rounds, objects, kept, mime, paise, error, created_at, updated_at) values
  (pg_temp.uid('scene:meera:1'), pg_temp.who('meera'), 'bakery-counter', 1, 'A 3D model of my bakery counter with a glass display', 'done', 'done', 3, 14, '{"note": "Display case and till kept"}', 'model/gltf-binary', 640, null, pg_temp.at(9, 560), pg_temp.at(9, 580)),
  (pg_temp.uid('scene:meera:2'), pg_temp.who('meera'), 'bakery-counter', 2, 'Add a chalkboard menu behind the counter', 'failed', 'render', 2, 15, '{}', null, 210, 'The render did not finish.', pg_temp.at(5, 600), pg_temp.at(5, 612));
insert into public.watch_checks (id, owner_id, media_id, name, words, state, step, result, error, created_ms, done_ms) values
  (pg_temp.uid('watch:meera:1'), pg_temp.who('meera'), 'media_fx_reel_01', 'reel-draft.mp4', 'Will people watch this to the end? It is for Instagram.', 'done', '',
   '{"score": 62, "verdict": "The first three seconds are slow: open on the croissant breaking, not on the shop sign.", "stretches": [{"from": 0, "to": 3, "shows": "Shop sign", "attention": 0.4}, {"from": 3, "to": 12, "shows": "Baking", "attention": 0.8}]}',
   '', pg_temp.ms(4, 500), pg_temp.ms(4, 503));
insert into public.cinema_model_record (model, work, checks, passes, score_sum, f_identity, f_anatomy, f_morph, f_physics, f_artifact, refused, updated_at) values
  ('google/gemini-nano-banana-2.1', 'picture', 120, 111, 96.4, 2, 4, 0, 0, 3, 1, pg_temp.at(2)),
  ('bytedance-seed/seedream-5-5', 'picture', 44, 37, 31.9, 1, 3, 0, 0, 3, 0, pg_temp.at(8)),
  ('google/veo-3.1', 'take', 60, 49, 44.1, 3, 2, 4, 2, 0, 5, pg_temp.at(6)),
  ('bytedance/seedance-2.5', 'take', 38, 24, 23.5, 4, 3, 5, 2, 0, 0, pg_temp.at(10)),
  ('google/gemini-nano-banana-2.1', 'still', 90, 84, 73.0, 1, 3, 0, 0, 2, 0, pg_temp.at(2));
insert into public.code_route_stats (task_type, step, model, successes, failures, paise_total, ms_total, updated_at) values
  ('bug_fix', 'write_code', 'deepseek/deepseek-v4.1-flash', 212, 9, 18400, 2540000, pg_temp.at(0, 300)),
  ('bug_fix', 'write_code', 'z-ai/glm-5.3-flash', 31, 12, 2900, 610000, pg_temp.at(3)),
  ('feature', 'plan', 'anthropic/claude-sonnet-5.5', 88, 4, 61200, 1930000, pg_temp.at(2)),
  ('feature', 'plan', 'openai/gpt-6.1-sol', 6, 1, 5100, 170000, pg_temp.at(3)),
  ('feature', 'review', 'google/gemini-3.1-flash-lite', 140, 6, 7300, 880000, pg_temp.at(0, 300)),
  ('question', 'search', 'tencent/hy4-flash', 420, 38, 3900, 1210000, pg_temp.at(5));

-- ---------------------------------------------------------------- errands, routines, the computer, research, Discover
insert into public.errands (id, user_id, said, state, job, epoch, next_at, created_at, updated_at) values
  (pg_temp.uid('errand:omar:1'), pg_temp.who('omar'), 'Find three hotels in Dubai near the Marina under 600 dirhams and send the list to Layla', 'done',
   '{"title": "Dubai hotels for Layla", "tz": 240, "budgetPaise": 2000, "spentPaise": 410, "asked": [], "steps": [{"id": "s1", "title": "Find the hotels", "bot": "travel", "ask": "Three hotels near Dubai Marina under 600 AED", "after": [], "state": "done", "tries": 1, "result": "Rove Marina (420), Stella Di Mare (560), Jannah Marina (510)."}, {"id": "s2", "title": "Send to Layla", "bot": "talk", "ask": "Send the list to Layla", "after": ["s1"], "state": "done", "tries": 1, "result": "Sent to Layla on WhatsApp."}]}',
   1, pg_temp.at(11, 700), pg_temp.at(11, 640), pg_temp.at(11, 700)),
  (pg_temp.uid('errand:omar:2'), pg_temp.who('omar'), 'Every time the Dubai flight price drops below 14000, tell me', 'working',
   '{"title": "Watch the Dubai fare", "tz": 240, "budgetPaise": 2000, "spentPaise": 120, "asked": [], "steps": [{"id": "s1", "title": "Check the fare", "bot": "travel", "ask": "Fare to Dubai on the 14th", "after": [], "state": "doing", "tries": 3}]}',
   4, pg_temp.at(-1, 300), pg_temp.at(8, 500), pg_temp.at(2, 300)),
  (pg_temp.uid('errand:omar:3'), pg_temp.who('omar'), 'Cancel my gym membership and tell me what they say', 'stopped',
   '{"title": "Cancel the gym", "tz": 240, "budgetPaise": 2000, "spentPaise": 40, "asked": [], "steps": [{"id": "s1", "title": "Write to the gym", "bot": "talk", "ask": "Write a cancellation mail", "after": [], "state": "declined", "tries": 1, "result": "You said not to send it."}]}',
   2, pg_temp.at(15, 610), pg_temp.at(15, 600), pg_temp.at(15, 610));
insert into public.routines (id, user_id, bot, bot_name, task, schedule, tz_min, status, paused_why, next_at, last_at, last_status, last_text, last_paise, runs, fails, created_at, updated_at) values
  (pg_temp.uid('routine:omar:1'), pg_temp.who('omar'), 'talk', 'Talk', 'Every morning, tell me which mails need a reply and whether my flights are on time', '{"every": "day", "minute": 390}', 240, 'on', '',
   pg_temp.at(-1, 150), pg_temp.at(2, 150), 'done', 'Your morning digest: 2 mails need a reply (Yusuf, the bank). No flights today.', 6, 17, 1, pg_temp.at(19, 400), pg_temp.at(2, 150)),
  (pg_temp.uid('routine:omar:2'), pg_temp.who('omar'), 'plan', 'Nudj', 'On Sundays, plan my week from the calendar', '{"every": "week", "day": 0, "minute": 1080}', 240, 'paused', 'You paused it.',
   null, pg_temp.at(13, 840), 'needs', 'I need your calendar connected to plan the week.', 2, 1, 0, pg_temp.at(16, 400), pg_temp.at(12, 400)),
  (pg_temp.uid('routine:asha:1'), pg_temp.who('asha'), 'talk', 'Talk', 'Each weekday at 8, tell me my day', '{"every": "weekdays", "minute": 480}', 330, 'on', '',
   pg_temp.at(-1, 150), pg_temp.at(2, 150), 'done', 'Good morning. Today: standup at 10, lunch with Priya at 1, and the electricity bill is due.', 4, 38, 0, pg_temp.at(55, 400), pg_temp.at(2, 150));
insert into public.computer_tasks (id, user_id, goal, source, state, run_id, result, why, created_at, started_at, ended_at, updated_at) values
  (pg_temp.uid('computer:omar:1'), pg_temp.who('omar'), 'Open the Q3 budget spreadsheet and export the summary tab as a PDF to my desktop', 'phone', 'done', 'run_fx_pc_01', 'Exported Q3-summary.pdf to the desktop.', '', pg_temp.at(10, 600), pg_temp.at(10, 601), pg_temp.at(10, 604), pg_temp.at(10, 604)),
  (pg_temp.uid('computer:omar:2'), pg_temp.who('omar'), 'Rename all the photos in Downloads by date', 'phone', 'failed', 'run_fx_pc_02', '', 'The computer went to sleep before it finished.', pg_temp.at(8, 700), pg_temp.at(8, 701), pg_temp.at(8, 709), pg_temp.at(8, 709)),
  (pg_temp.uid('computer:omar:3'), pg_temp.who('omar'), 'Print the boarding pass that is in my mail', 'phone', 'waiting', null, '', '', pg_temp.at(2, 650), null, null, pg_temp.at(2, 650)),
  (pg_temp.uid('computer:omar:4'), pg_temp.who('omar'), 'Empty the recycle bin', 'desktop', 'cancelled', null, '', 'You cancelled it.', pg_temp.at(17, 500), null, pg_temp.at(17, 502), pg_temp.at(17, 502));
insert into public.site_research (id, owner_id, site, words, tz, state, need, brief, candidates, options, looked, created_at, done_at) values
  (pg_temp.uid('research:omar:1'), pg_temp.who('omar'), 'amazon.in', 'A carry-on suitcase under 6000 that fits Emirates cabin size', 240, 'done', null, '{"what": "carry-on suitcase", "max": 6000, "must": ["55 x 38 x 20 cm"]}',
   '[{"title": "Safari Thorium 55"}, {"title": "American Tourister Ivy 55"}, {"title": "Mokobara Cabin"}]',
   '[{"site": "amazon.in", "place": "Safari Thorium 55 cm", "items": [], "total": 3299, "why": "Fits the size, lightest of the three.", "url": "https://www.amazon.in/dp/FX0001"}, {"site": "amazon.in", "place": "American Tourister Ivy 55 cm", "items": [], "total": 4599, "why": "Sturdier shell, 300 g heavier.", "url": "https://www.amazon.in/dp/FX0002"}]',
   'Read 14 listings.', pg_temp.at(13, 700), pg_temp.at(13, 703)),
  (pg_temp.uid('research:omar:2'), pg_temp.who('omar'), 'swiggy.com', 'Dinner for two, something light, delivered by 9', 240, 'done', null, '{"what": "dinner for two", "by": "21:00"}', null,
   '[{"site": "swiggy.com", "place": "Salad Days", "items": [{"name": "Thai crunch bowl", "qty": 2}], "total": 780, "why": "Light, and it arrives in 35 minutes.", "url": "https://www.swiggy.com/restaurants/fx-1"}]',
   'Read 9 menus.', pg_temp.at(4, 1080), pg_temp.at(4, 1082)),
  (pg_temp.uid('research:omar:3'), pg_temp.who('omar'), 'amazon.in', 'Noise cancelling earbuds for flights', 240, 'asking', 'A budget: under 5000, or the best there is?', '{"what": "noise cancelling earbuds"}', null, null, null, pg_temp.at(2, 705), null);
insert into public.discover_asks (slug, owner_id, said, first_at, last_at, written_at) values
  ('dubai-marina-walk', pg_temp.who('omar'), 'What is there to do near Dubai Marina in an evening?', pg_temp.at(11, 720), pg_temp.at(11, 720), pg_temp.at(11, 721)),
  ('old-dubai-food', pg_temp.who('omar'), 'Where do people eat in old Dubai?', pg_temp.at(9, 800), pg_temp.at(3, 640), pg_temp.at(9, 801)),
  ('abu-dhabi-day-trip', pg_temp.who('omar'), 'Is Abu Dhabi worth a day trip?', pg_temp.at(5, 610), pg_temp.at(5, 610), null),
  ('jaipur-bazaars', pg_temp.who('asha'), 'Which bazaar in Jaipur is best for block prints?', pg_temp.at(0, 655), pg_temp.at(0, 655), pg_temp.at(0, 656));
-- The meeting bot: two of Omar's meetings and what was asked in them. One question came from someone else on the call.
insert into public.meetings (id, user_id, bot_id, token_hash, url, platform, title, status, voice, source, join_at, started_at, ended_at, participants, created_at, updated_at) values
  (pg_temp.uid('meeting:omar:1'), pg_temp.who('omar'), 'recall_fx_0001', encode(sha256('fx-meeting-1'), 'hex'), 'https://meet.google.com/fx-abcd-efg', 'google_meet', 'Vendor contract review', 'done', true, 'link',
   pg_temp.at(9, 540), pg_temp.at(9, 541), pg_temp.at(9, 585), '[{"name": "Omar Haddad"}, {"name": "Yusuf Rahman"}]', pg_temp.at(9, 530), pg_temp.at(9, 586)),
  (pg_temp.uid('meeting:omar:2'), pg_temp.who('omar'), 'recall_fx_0002', encode(sha256('fx-meeting-2'), 'hex'), 'https://zoom.us/j/9900000002', 'zoom', 'Trip planning with Layla', 'done', true, 'calendar',
   pg_temp.at(3, 900), pg_temp.at(3, 901), pg_temp.at(3, 930), '[{"name": "Omar Haddad"}, {"name": "Layla"}]', pg_temp.at(3, 890), pg_temp.at(3, 931));
insert into public.meeting_asks (meeting_id, asked_by, question, answer, how, created_at)
select pg_temp.uid('meeting:omar:' || n), by, q, a, how, pg_temp.at(d, m)
from (values (1, 'Omar Haddad', 'What payment terms did we agree last year?', 'Thirty days from invoice, with a 2% discount for payment inside ten.', 'voice', 9, 550.0),
  (1, 'Yusuf Rahman', 'Can you note that we want 45 days this time?', 'Noted: Yusuf asks for 45 day payment terms.', 'chat', 9, 556.0),
  (1, 'Omar Haddad', 'Summarise what we have agreed so far', 'Scope unchanged, price up 4%, payment terms still open between 30 and 45 days.', 'voice', 9, 580.0),
  (2, 'Omar Haddad', 'What time does the desert safari pick up?', 'I do not have that. It was not said in this call.', 'voice', 3, 910.0),
  (2, 'Omar Haddad', 'Add "book the safari" to my list', '', 'chat', 3, 925.0)) v(n, by, q, a, how, d, m) order by d desc, m;

-- ------------------------------------------------------------------------- kept, and never shown: counted on the page
-- Notes and their transcripts (one of Asha's is deleted), the Book, calendar and Plan items, files, messages between
-- people, birth details, a language course, Wall friends.
insert into public.notes (id, user_id, status, started_at, ended_at, duration_seconds, words, title, summary, body, transcript, organised, deleted_at, created_at, updated_at)
select pg_temp.uid('note:' || k || ':' || n), pg_temp.who(k), 'ready', pg_temp.at(d, 600), pg_temp.at(d, 640), 2400, 310, t, s, '{"points": ["NEVER-SHOWN note body"]}',
  '[{"at": 0, "text": "NEVER-SHOWN transcript line one"}, {"at": 9, "text": "NEVER-SHOWN transcript line two"}]', true, case when del then pg_temp.at(d - 1) end, pg_temp.at(d, 600), pg_temp.at(d, 641)
from (values ('asha', 1, 'Design review', 'NEVER-SHOWN summary of the design review', 20, false), ('asha', 2, 'Call with the landlord', 'NEVER-SHOWN summary of a call', 9, false),
  ('asha', 3, 'Deleted note', 'NEVER-SHOWN summary of a deleted note', 34, true), ('omar', 1, 'Vendor contract review', 'NEVER-SHOWN meeting summary', 9, false),
  ('u1', 1, 'Lecture', 'NEVER-SHOWN lecture summary', 18, false)) v(k, n, t, s, d, del);
insert into public.book_entries (user_id, id, kind, person, who, what, amount, currency, way, place, day, done, at, by)
select pg_temp.who(k), 'fx' || n, kind, person, null, what, amt, case when amt is not null then 'INR' end, null, null, null, false, pg_temp.at(d), 'you'
from (values ('asha', 1, 'money', 'Priya', 'NEVER-SHOWN lent Priya for the trip', 2500, 28), ('asha', 2, 'where', null, 'NEVER-SHOWN the spare keys are in the blue tin', null, 40),
  ('asha', 3, 'promise', 'Vikram', 'NEVER-SHOWN return his tripod', null, 14), ('asha', 4, 'date', 'Amma', 'NEVER-SHOWN birthday 12 March', null, 70),
  ('asha', 5, 'note', null, 'NEVER-SHOWN the hotel is Samode Haveli, booking 48213', null, 0), ('lena', 1, 'thing', 'Jonas', 'NEVER-SHOWN has my bike pump', null, 30),
  ('lena', 2, 'money', 'Jonas', 'NEVER-SHOWN owes me for dinner', 1800, 12)) v(k, n, kind, person, what, amt, d);
insert into public.calendar_events (id, user_id, title, notes, place, start_ms, end_ms, tz_min, created_ms, updated_ms)
select pg_temp.uid('event:' || k || ':' || n), pg_temp.who(k), 'NEVER-SHOWN ' || t, '', '', pg_temp.ms(-n, 600), pg_temp.ms(-n, 660), 330, pg_temp.ms(d), pg_temp.ms(d)
from (values ('lena', 1, 'Visa appointment', 8), ('lena', 2, 'Spanish class', 20), ('lena', 3, 'Dinner with Jonas', 5), ('lena', 4, 'Flight to Madrid', 30), ('lena', 5, 'Dentist', 3), ('lena', 6, 'Yoga', 2),
  ('asha', 1, 'Standup', 50), ('asha', 2, 'Lunch with Priya', 4), ('asha', 3, 'Train to Jaipur', 0), ('asha', 4, 'Design review', 21)) v(k, n, t, d);
insert into public.calendar_tasks (id, user_id, title, list, due_day, done, done_ms, created_ms, updated_ms, kind)
select pg_temp.uid('caltask:' || k || ':' || n), pg_temp.who(k), 'NEVER-SHOWN ' || t, '', to_char(pg_temp.at(-n), 'YYYY-MM-DD'), n % 3 = 0, case when n % 3 = 0 then pg_temp.ms(d - 1) end, pg_temp.ms(d), pg_temp.ms(d),
  case when n % 4 = 0 then 'due' else 'todo' end
from (values ('lena', 1, 'Fill the visa form', 9), ('lena', 2, 'Buy a travel adapter', 8), ('lena', 3, 'Renew the gym', 20), ('lena', 4, 'Pay the electricity bill', 6), ('lena', 5, 'Book the airport taxi', 5),
  ('lena', 6, 'Call the bank', 12), ('lena', 7, 'Return the library books', 15), ('lena', 8, 'Send the rent', 3), ('asha', 1, 'Book the Jaipur train', 0), ('asha', 2, 'Buy printer paper', 3),
  ('asha', 3, 'Call the plumber', 11), ('asha', 4, 'Electricity bill', 2), ('asha', 5, 'Gift for Sunday', 4)) v(k, n, t, d);
insert into public.plan_captures (id, user_id, source, label, in_hash, words, items, state, paise, created_ms, updated_ms, expires_ms) values
  (pg_temp.uid('capture:lena:1'), pg_temp.who('lena'), 'photo', 'Visa checklist', md5('fx-capture-1'), 'NEVER-SHOWN words read off a photo of a checklist', '[{"title": "NEVER-SHOWN passport photos"}]', 'added', 12, pg_temp.ms(9, 500), pg_temp.ms(9, 501), pg_temp.ms(-21)),
  (pg_temp.uid('capture:lena:2'), pg_temp.who('lena'), 'share', 'Class timetable', md5('fx-capture-2'), 'NEVER-SHOWN words from a shared timetable', '[]', 'ready', 9, pg_temp.ms(20, 500), pg_temp.ms(20, 501), pg_temp.ms(-10));
-- Nudj's phone calls: real dollars, outside the meter. Lena has four (one missed, costing nothing), u1 has two.
insert into public.plan_calls (id, user_id, source, source_key, origin, state, why, name, item, seed, line, opening, turns, tz_min, ring_at_ms, ring_until_ms, answered_ms, ended_ms, rt_state, rt_sec, cost_usd, judged)
select pg_temp.uid('call:' || k || ':' || n), pg_temp.who(k), 'due', 'fx:' || k || ':' || n, 'server', st, null, 'NEVER-SHOWN name', 'item-' || n, '{}', 'NEVER-SHOWN line', 'NEVER-SHOWN opening',
  case when st = 'ended' then '[{"n": 1, "said": "NEVER-SHOWN what they said on the call", "at": 1}]'::jsonb else '[]' end, 60, pg_temp.ms(d, m), pg_temp.ms(d, m + 1),
  case when st = 'ended' then pg_temp.ms(d, m + 0.3) end, case when st = 'ended' then pg_temp.ms(d, m + 2) end, case when st = 'ended' then 'done' end, sec, usd, st = 'ended'
from (values ('lena', 1, 'ended', 6, 480.0, 74, 0.061200), ('lena', 2, 'ended', 14, 500.0, 41, 0.034000), ('lena', 3, 'missed', 21, 500.0, 0, 0.000000), ('lena', 4, 'ended', 33, 470.0, 96, 0.078500),
  ('u1', 1, 'ended', 10, 520.0, 52, 0.042300), ('u1', 2, 'ended', 26, 520.0, 30, 0.025000)) v(k, n, st, d, m, sec, usd);
insert into public.media_items (id, user_id, sha256, kind, format, mime, name, bytes, text, text_chars, blob_key, keep, expires_at, created_at)
select pg_temp.uid('media:' || k || ':' || n), pg_temp.who(k), encode(sha256(('fx-media-' || k || n)::bytea), 'hex'), kind, fmt, mime, name, bytes, 'NEVER-SHOWN text read out of ' || name, 40,
  'u/' || pg_temp.who(k) || '/' || encode(sha256(('fx-media-' || k || n)::bytea), 'hex'), false, pg_temp.at(d - 30), pg_temp.at(d)
from (values ('asha', 1, 'pdf', 'pdf', 'application/pdf', 'rent-agreement.pdf', 482113, 25), ('asha', 2, 'image', 'jpeg', 'image/jpeg', 'fridge.jpg', 1920334, 3), ('asha', 3, 'spreadsheet', 'xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'budget.xlsx', 38211, 16),
  ('meera', 1, 'video', 'mp4', 'video/mp4', 'reel-draft.mp4', 18200331, 4), ('meera', 2, 'image', 'png', 'image/png', 'logo-sketch.png', 220918, 8), ('meera', 3, 'image', 'jpeg', 'image/jpeg', 'counter.jpg', 2400112, 9),
  ('meera', 4, 'image', 'jpeg', 'image/jpeg', 'me-apron.jpg', 1800771, 2), ('vikram', 1, 'code', 'ts', 'text/plain', 'total.ts', 4120, 12)) v(k, n, kind, fmt, mime, name, bytes, d);
-- Asha and Vikram write to each other directly (eight messages) and share a space with u1 (four more in its chat).
insert into public.spaces (id, owner_id, name, created_ms, join_code, named, pair) values (pg_temp.uid('space:flat'), pg_temp.who('asha'), 'Flat 4B', pg_temp.ms(48), 'FX4B01', true, false);
insert into public.space_members (space_id, user_id, name, can_approve, joined_ms, role)
select pg_temp.uid('space:flat'), pg_temp.who(k), n, k = 'asha', pg_temp.ms(d), case when k = 'asha' then 'admin' end
from (values ('asha', 'Asha', 48), ('vikram', 'Vikram', 47), ('u1', 'Diya', 35)) v(k, n, d);
insert into public.threads (id, kind, space_id, name, direct_key, created_by, created_ms, last_ms, last_text, last_by) values
  (pg_temp.uid('thread:asha-vikram'), 'direct', null, '', 'fx:' || least(pg_temp.who('asha')::text, pg_temp.who('vikram')::text) || ':' || greatest(pg_temp.who('asha')::text, pg_temp.who('vikram')::text),
   pg_temp.who('asha'), pg_temp.ms(46), pg_temp.ms(2, 807), 'NEVER-SHOWN message 8', pg_temp.who('vikram')),
  (pg_temp.uid('thread:flat'), 'space', pg_temp.uid('space:flat'), 'Flat 4B', null, pg_temp.who('asha'), pg_temp.ms(48), pg_temp.ms(4, 903), 'NEVER-SHOWN space message 4', pg_temp.who('u1'));
insert into public.thread_messages (id, thread_id, sender_id, sender_name, text, at_ms)
select pg_temp.uid('message:direct:' || n), pg_temp.uid('thread:asha-vikram'), pg_temp.who(case when n in (2, 5, 8) then 'vikram' else 'asha' end), case when n in (2, 5, 8) then 'Vikram' else 'Asha' end,
  'NEVER-SHOWN message ' || n, pg_temp.ms(case when n <= 4 then 46 else 2 end, 800 + n) from generate_series(1, 8) n
union all
select pg_temp.uid('message:flat:' || n), pg_temp.uid('thread:flat'), pg_temp.who((array['asha', 'vikram', 'asha', 'u1'])[n]), (array['Asha', 'Vikram', 'Asha', 'Diya'])[n],
  'NEVER-SHOWN space message ' || n, pg_temp.ms(4, 899 + n) from generate_series(1, 4) n;
insert into public.oracle_people (user_id, sky, last_route, updated_at, others, active)
select pg_temp.who(k), jsonb_build_object('date', 'NEVER-SHOWN birth date', 'time', 'NEVER-SHOWN birth time', 'place', 'NEVER-SHOWN birth place'), '{"topic": "work"}', pg_temp.at(d), '[]', null
from (values ('asha', 11), ('lena', 6), ('u3', 3)) v(k, d);
insert into public.lingo_learners (user_id, target, from_lang, level, goal_min, streak_days, last_day, used_ms, created_ms, updated_ms, why) values
  (pg_temp.who('lena'), 'es', 'de', 'a2', 15, 12, to_char(pg_temp.at(3), 'YYYY-MM-DD'), pg_temp.ms(3, 700), pg_temp.ms(45), pg_temp.ms(3, 700), 'trip'),
  (pg_temp.who('u4'), 'fr', 'en', 'a1', 10, 2, to_char(pg_temp.at(0), 'YYYY-MM-DD'), pg_temp.ms(0, 500), pg_temp.ms(28), pg_temp.ms(0, 500), 'curious');
insert into public.lingo_items (user_id, target, item, kind, gloss, source, state, reps, due_ms, last_ms, created_ms, updated_ms)
select pg_temp.who(k), t, 'palabra' || n, case when n % 5 = 0 then 'phrase' else 'word' end, 'word ' || n, (array['seed', 'said', 'asked', 'heard'])[1 + n % 4],
  (array['new', 'learning', 'review'])[1 + n % 3], n % 6, pg_temp.ms(-1 - n % 5), pg_temp.ms(3 + n % 20), pg_temp.ms(d), pg_temp.ms(3 + n % 20)
from (values ('lena', 'es', 30, 45), ('u4', 'fr', 10, 28)) v(k, t, cnt, d) cross join lateral generate_series(1, v.cnt) n;
insert into public.wall_friends (id, owner_id, handle, imagined, persona, created_ms, seen_ms, house) values
  (pg_temp.uid('wall:asha'), pg_temp.who('asha'), 'chai.and.maps', 'NEVER-SHOWN what she imagines her friend to be like', '{"traits": ["curious"]}', pg_temp.ms(27), pg_temp.ms(2), false),
  (pg_temp.uid('wall:meera'), pg_temp.who('meera'), 'crumb.daily', 'NEVER-SHOWN a baker who posts at dawn', '{"traits": ["early"]}', pg_temp.ms(19), pg_temp.ms(4), false),
  (pg_temp.uid('wall:house'), null, 'x0.house', '', '{"traits": ["host"]}', pg_temp.ms(118), 0, true);

-- ------------------------------------------------------------------------------------------------------------- money
-- you_spend: the meter, in paise. One row for each answered ask (Talk's own answers are filed under 'tailzu', another
-- bot's under its slug), one for every second keyboard row ('keybot'), then cinema, meetings, captures and errands.
-- Two of Asha's rows were used by u1 on her plan (`by`).
insert into public.you_spend (user_id, bot, at, paise, by)
select user_id, bot, at, paise, by from (
  select p.id as user_id, case when a.bot = 'talk' then coalesce(nullif(a.by, 'talk'), 'tailzu') else a.bot end as bot, pg_temp.at(a.d, a.m + 0.1) as at, a.paise, null::uuid as by
  from fx_asks a join fx_people p using (key) where a.paise > 0
  union all select r.user_id, 'keybot', pg_temp.at(r.d, r.m), 1 + r.k % 2, null from fx_kb r where r.k % 2 = 0
  union all select user_id, 'cinema', updated_at, spent_paise, null from public.cinema_films
  union all select user_id, 'cinema', created_at, paise, null from public.cinema_pictures
  union all select user_id, 'cinema', updated_at, paise, null from public.cinema_scenes
  union all select user_id, 'meet', ended_at, 55, null from public.meetings
  union all select user_id, 'plan', to_timestamp(created_ms / 1000.0), paise, null from public.plan_captures
  union all select user_id, 'tailzu', updated_at, (job->>'spentPaise')::int, null from public.errands
  union all select pg_temp.who('asha'), 'tailzu', pg_temp.at(d, 900), 7, pg_temp.who('u1') from (values (4), (16)) v(d)
) s order by at, user_id, bot, paise;
-- What they saw of it: Talk's activity list (the question's first 200 characters; never the answer), and two UPI payments.
insert into public.bots_app_events (id, user_id, kind, bot, title, paise, amount_paise, payee, created_at)
select pg_temp.uid('event:' || a.key || ':' || a.bot || ':' || a.label), p.id, 'ask', a.bot, left(a.q, 200), a.paise, 0, '', pg_temp.at(a.d, a.m)
from fx_asks a join fx_people p using (key) where a.q is not null and a.bot = 'talk'
union all select pg_temp.uid('event:paid:' || n), pg_temp.who('asha'), 'paid', 'talk', 'Paid Priya', 0, amt, 'priya@upi', pg_temp.at(d, 800) from (values (1, 250000, 28), (2, 48000, 6)) v(n, amt, d);
-- The front door's own record of how each Talk ask was routed: categories and cost, no words.
insert into public.front_decisions (id, user_id, at, intent, route, tier, visual, confidence, cost_paise, latency_ms, outcome, via)
select pg_temp.uid('front:' || a.key || ':' || a.label), p.id, pg_temp.at(a.d, a.m),
  case a.by when 'code' then 'code_question' when 'plan' then 'plan' else (array['chat', 'answer', 'answer', 'research'])[1 + pg_temp.pick('intent' || a.key || a.label, 4)] end,
  case a.by when 'code' then 'code_answer' when 'plan' then 'plan' else 'reply' end, case when a.paise >= 30 then 'strong' else 'cheap' end, null,
  0.6 + pg_temp.pick('conf' || a.key || a.label, 40) / 100.0, a.paise, 700 + pg_temp.pick('lat' || a.key || a.label, 2500), 'ok',
  case when pg_temp.pick('via' || a.key || a.label, 3) = 0 then 'model' else 'rules' end
from fx_asks a join fx_people p using (key) where a.q is not null and a.bot = 'talk';

-- token_uses: one row a model call that answered, tokens only. The model is the one that was asked: tencent/hy4-flash
-- until six days ago, and from five days ago the next on its ladder (the first is gone; see the call log below).
create function pg_temp.cheap(d int) returns text language sql immutable as $$
  select case when d <= 5 then 'deepseek/deepseek-v4.1-flash-1017' else 'tencent/hy4-flash' end $$;
insert into public.token_uses (id, user_id, at_ms, task_key, task_label, request_id, purpose, model, tokens_in, tokens_out, tokens_cached, tokens_reasoning)
select pg_temp.uid('tok:' || rid || ':' || purpose || ':' || n), user_id, at_ms + n, task_key, task_label, rid, purpose, model, tin, tout, tin / 4, 0 from (
  -- the answer to each ask
  select p.id as user_id, pg_temp.ms(a.d, a.m) as at_ms, 0 as n, 'r:' || substr(md5(a.key || a.bot || a.label), 1, 16) as rid,
    case a.bot when 'talk' then case a.by when 'code' then 'f:ask' when 'plan' then 'f:bots' when 'oracle' then 'f:bots' when 'rasoi' then 'f:bots' when 'cinema' then 'f:cinema' else 'f:talk' end
      when 'lingo' then 'f:lingo' when 'cinema' then 'f:cinema' when 'code' then 'f:ask' else 'f:bots' end as task_key,
    case a.bot when 'talk' then case a.by when 'code' then 'Ask' when 'plan' then 'Your bots' when 'oracle' then 'Your bots' when 'rasoi' then 'Your bots' when 'cinema' then 'Cinema' else 'Talk' end
      when 'lingo' then 'Lingo' when 'cinema' then 'Cinema' when 'code' then 'Ask' else 'Your bots' end as task_label,
    case a.bot when 'talk' then case a.by when 'code' then 'front.code_answer' when 'plan' then 'bot.run' when 'oracle' then 'bot.run' when 'rasoi' then 'bot.run' when 'cinema' then 'cinema.brief' else 'talk.reply' end
      when 'lingo' then 'lingo_say' when 'cinema' then 'cinema.plan' when 'code' then 'front.code_answer' else 'bot.run' end as purpose,
    case when a.paise >= 30 or a.bot = 'cinema' or a.by = 'cinema' then 'anthropic/claude-sonnet-5.5' when a.bot = 'code' or a.by = 'code' then 'deepseek/deepseek-v4.1-flash' else pg_temp.cheap(a.d) end as model,
    500 + pg_temp.pick('tin' || a.key || a.bot || a.label, 1500) as tin, 40 + pg_temp.pick('tout' || a.key || a.bot || a.label, 360) as tout
  from fx_asks a join fx_people p using (key) where a.a is not null and a.q is not null
  -- the front door deciding where a Talk ask goes, for one in three
  union all select p.id, pg_temp.ms(a.d, a.m), -1, 'r:' || substr(md5(a.key || a.bot || a.label), 1, 16), 'f:ask', 'Ask', 'front.decide', 'deepseek/deepseek-v4.1-flash-1017', 310, 28
  from fx_asks a join fx_people p using (key) where a.bot = 'talk' and a.q is not null and pg_temp.pick('via' || a.key || a.label, 3) = 0
  -- the keyboard: the writer, which fell back on the day its first model was refused (nine days ago)
  union all select r.user_id, pg_temp.ms(r.d, r.m), 0, 'r:' || substr(md5('kb' || r.key || r.k), 1, 16), 'f:keybot', 'Keylessbord', 'keybot',
    case when r.d = 9 then 'anthropic/claude-haiku-5.5' else 'openai/gpt-5.4-mini' end, 620 + pg_temp.pick('ktin' || r.key || r.k, 300), 18 + pg_temp.pick('ktout' || r.key || r.k, 40)
  from fx_kb r
  -- Xode's jobs: a spec, a plan, the work in steps, a review. A job that found no model has only its spec.
  union all select pg_temp.who(j.key), pg_temp.ms(j.d0, j.m0 + s.o), s.o, 'job:' || pg_temp.uid('job:' || j.key || ':' || j.n) || ':' || s.o, 'job:' || pg_temp.uid('job:' || j.key || ':' || j.n),
    'Xode: ' || left(j.task, 70), s.purpose, s.model, s.tin, s.tout
  from fx_jobs j join (values (0, 'work.spec', 'deepseek/deepseek-v4.1-flash', 2100, 420), (1, 'work.plan', 'anthropic/claude-sonnet-5.5', 6400, 1300), (2, 'agent.work', 'deepseek/deepseek-v4.1-flash', 14200, 2100),
    (3, 'agent.work', 'deepseek/deepseek-v4.1-flash', 18900, 2600), (4, 'agent.work', 'deepseek/deepseek-v4.1-flash', 21400, 1900), (5, 'code.review', 'google/gemini-3.1-flash-lite', 9800, 600)) s(o, purpose, model, tin, tout)
    on s.o = 0 or (j.reason not like 'No model%' and (s.o < 5 or j.state = 'done'))
  -- the rest: Ask through connected apps, errands, research, Discover, Wall, Nudj's captures, notes, video checks
  union all select pg_temp.who(k), pg_temp.ms(d, m), 0, 'r:' || substr(md5('misc' || k || purpose || d || m), 1, 16), tk, tl, purpose, mo, tin, tout
  from (values ('omar', 12, 500.0, 'f:ask', 'Ask', 'ask', 'openai/gpt-6-luna', 2100, 90), ('omar', 9, 612.0, 'f:ask', 'Ask', 'ask', 'openai/gpt-6-luna', 2500, 140),
    ('omar', 6, 450.0, 'f:ask', 'Ask', 'ask', 'openai/gpt-6-luna', 1900, 70), ('omar', 2, 660.0, 'f:ask', 'Ask', 'ask', 'openai/gpt-6-luna', 2000, 60),
    ('omar', 11, 640.0, 'f:other', 'Other', 'errand.plan', 'tencent/hy4-flash', 900, 260), ('omar', 8, 500.0, 'f:other', 'Other', 'errand.plan', 'tencent/hy4-flash', 870, 190),
    ('omar', 13, 700.0, 'f:sites', 'Sites', 'site.candidates', 'tencent/hy4-flash', 5200, 480), ('omar', 13, 701.0, 'f:sites', 'Sites', 'site.verdict', 'tencent/hy4-flash', 3100, 220),
    ('omar', 4, 1080.0, 'f:sites', 'Sites', 'site.read', 'deepseek/deepseek-v4.1-flash-1017', 4400, 310), ('omar', 11, 720.0, 'f:sites', 'Sites', 'discover_card', 'tencent/hy4-flash', 1800, 520),
    ('omar', 9, 800.0, 'f:sites', 'Sites', 'discover_card', 'tencent/hy4-flash', 1700, 560), ('asha', 0, 655.0, 'f:sites', 'Sites', 'discover_card', 'deepseek/deepseek-v4.1-flash-1017', 1750, 540),
    ('asha', 2, 400.0, 'f:wall', 'Wall', 'wall.mind', 'deepseek/deepseek-v4.1-flash-1017', 1300, 180), ('asha', 12, 400.0, 'f:wall', 'Wall', 'wall.mind', 'tencent/hy4-flash', 1250, 170),
    ('meera', 4, 410.0, 'f:wall', 'Wall', 'wall.mind', 'deepseek/deepseek-v4.1-flash-1017', 1280, 160), ('meera', 4, 500.0, 'f:watch', 'Video checks', 'cinema.watch.describe', 'google/gemini-3.1-flash-lite', 8800, 700),
    ('meera', 4, 502.0, 'f:watch', 'Video checks', 'cinema.watch.advise', 'anthropic/claude-sonnet-5.5', 2900, 480), ('lena', 9, 500.0, 'f:plan', 'Nudj', 'plan:capture', 'openai/gpt-5.4-mini', 1900, 210),
    ('lena', 20, 500.0, 'f:plan', 'Nudj', 'plan:capture', 'openai/gpt-5.4-mini', 2300, 260), ('asha', 20, 641.0, 'f:notes', 'Notes', 'notes', 'anthropic/claude-haiku-5.5', 5200, 640),
    ('asha', 9, 641.0, 'f:notes', 'Notes', 'notes', 'anthropic/claude-haiku-5.5', 4100, 510), ('vikram', 14, 600.0, 'f:artifacts', 'Artifacts', 'artifact.generate', 'anthropic/claude-sonnet-5.5', 3800, 4200)
  ) v(k, d, m, tk, tl, purpose, mo, tin, tout)
) t;

-- usage_events: one row a request that was metered by the second or the word: every keyboard row, and Talk by voice.
insert into public.usage_events (user_id, audio_seconds, word_count, model, source, created_at)
select user_id, secs, words, model, source, at from (
  select h.user_id, coalesce(h.duration_ms, 0) / 1000.0 as secs, h.words_out as words, 'openai/gpt-5.4-mini' as model, case when h.kind = 'voice' then 'stream' else 'rest' end as source, h.created_at as at
  from public.cleanup_history h where h.deleted_at is null
  union all select p.id, 4 + pg_temp.pick('aud' || a.key || a.label, 12), pg_temp.words(a.q), 'front', 'agent', pg_temp.at(a.d, a.m)
  from fx_asks a join fx_people p using (key) where a.bot = 'talk' and a.q is not null and pg_temp.pick('voice' || a.key || a.label, 4) = 0
) u order by at, user_id;

-- ---------------------------------------------------------------------------------------------- the call log (0146)
-- insight_calls: how every try at a model ended, a count a UTC day. Thirty days, today back to 29 days ago. The ordinary
-- traffic is made from this table of what is asked of which model how often; the trouble is written out after it.
create temp table fx_traffic (door text, purpose text, model text, per_day int, tin int, tout int, usd numeric, ms int) on commit drop;
insert into fx_traffic values
  ('brain', 'talk.reply', 'tencent/hy4-flash', 8, 1400, 220, 0.000080, 1900), ('brain', 'talk.reply', 'anthropic/claude-sonnet-5.5', 1, 2600, 520, 0.010400, 6400),
  ('brain', 'talk.look', 'tencent/hy4-flash', 2, 1800, 160, 0.000086, 2300), ('brain', 'ask.decide', 'tencent/hy4-flash', 6, 700, 40, 0.000030, 600),
  ('brain', 'front.decide', 'deepseek/deepseek-v4.1-flash-1017', 4, 310, 28, 0.000021, 500), ('brain', 'classify', 'deepseek/deepseek-v4.1-flash-1017', 3, 260, 20, 0.000016, 450),
  ('brain', 'bot.run', 'tencent/hy4-flash', 3, 1600, 240, 0.000090, 2100), ('brain', 'bot.run', 'deepseek/deepseek-v4.1-flash', 1, 3200, 700, 0.000328, 5200),
  ('brain', 'agent.work', 'deepseek/deepseek-v4.1-flash', 6, 16000, 2100, 0.001304, 14000), ('brain', 'work.plan', 'anthropic/claude-sonnet-5.5', 1, 6400, 1300, 0.025800, 21000),
  ('brain', 'code.review', 'google/gemini-3.1-flash-lite', 1, 9800, 600, 0.003350, 7000), ('brain', 'cinema.plan', 'anthropic/claude-sonnet-5.5', 1, 3000, 900, 0.015000, 12000),
  ('brain', 'lingo_say', 'tencent/hy4-flash', 1, 600, 90, 0.000034, 900), ('brain', 'wall.mind', 'tencent/hy4-flash', 5, 1300, 180, 0.000071, 1700),
  ('ask', 'ask', 'openai/gpt-6-luna', 2, 2200, 110, 0.000275, 1800), ('writer', 'keybot', 'openai/gpt-5.4-mini', 9, 760, 36, 0.000732, 800),
  ('reader', 'plan:capture', 'openai/gpt-5.4-mini', 1, 2100, 240, 0.002655, 2400), ('reader', 'notes', 'anthropic/claude-haiku-5.5', 1, 4600, 580, 0.000750, 3900),
  ('speech', 'stt', 'whisper-large-v3-turbo', 5, 0, 0, 0.000110, 700), ('speech', 'stt.live', 'nova-2', 4, 0, 0, 0.000620, 0), ('speech', 'tts', 'elevenlabs/eleven-multilingual-v2', 2, 0, 0, 0.002900, 1100),
  ('media', 'cinema.image', 'google/gemini-nano-banana-2.1', 1, 0, 0, 0.039000, 9000);
-- How many calls a line of traffic had on a day: its usual number, 70% to 130% of it.
create function pg_temp.calls(per_day int, label text, d int) returns int language sql immutable as $$
  select greatest(1, per_day * (70 + pg_temp.pick(label || ':' || d, 61)) / 100) $$;
-- The ordinary days. tencent/hy4-flash stops answering five days ago: from then it has no 'ok' row at all.
insert into public.insight_calls (day, door, purpose, model, outcome, status, calls, fallbacks, tokens_in, tokens_out, usd, ms_total, last_ms)
select pg_temp.at(d, 0)::date, door, purpose, model, 'ok', 0, c, 0, c::bigint * tin, c::bigint * tout, c * usd, c::bigint * ms, pg_temp.ms(d, 1430)
from fx_traffic cross join generate_series(0, 29) d cross join lateral (select pg_temp.calls(per_day, purpose || model, d) as c) x
where not (model = 'tencent/hy4-flash' and d <= 5);
-- GONE. From five days ago to today, every call that would have gone to tencent/hy4-flash is refused with a 404 and
-- answered by the next on the ladder, deepseek/deepseek-v4.1-flash-1017, as a fallback: 6 purposes x 6 days = 36 rows each.
insert into public.insight_calls (day, door, purpose, model, outcome, status, calls, fallbacks, tokens_in, tokens_out, usd, ms_total, last_ms)
select pg_temp.at(d, 0)::date, door, purpose, v.model, v.outcome, v.status, c, case when v.outcome = 'ok' then c else 0 end, case when v.outcome = 'ok' then c::bigint * tin else 0 end,
  case when v.outcome = 'ok' then c::bigint * tout else 0 end, case when v.outcome = 'ok' then c * usd * 1.1 else 0 end, c::bigint * case when v.outcome = 'ok' then ms else 240 end, pg_temp.ms(d, 1430)
from fx_traffic cross join generate_series(0, 5) d cross join lateral (select pg_temp.calls(per_day, purpose || model, d) as c) x
cross join (values ('tencent/hy4-flash', 'gone', 404), ('deepseek/deepseek-v4.1-flash-1017', 'ok', 0)) v(model, outcome, status)
where fx_traffic.model = 'tencent/hy4-flash';
-- The rest of the trouble, row by row. d is days ago.
insert into public.insight_calls (day, door, purpose, model, outcome, status, calls, fallbacks, tokens_in, tokens_out, usd, ms_total, last_ms)
select pg_temp.at(d, 0)::date, door, purpose, model, outcome, status, calls, fallbacks, tin, tout, usd, ms_total, pg_temp.ms(d, m)
from (values
  -- A BURST OF 429s: nine days ago the writer's first model refused 18 calls in an afternoon; the next one answered them.
  (9, 'writer', 'keybot', 'openai/gpt-5.4-mini', 'failed', 429, 18, 0, 0, 0, 0.0, 2700, 905.0),
  (9, 'writer', 'keybot', 'anthropic/claude-haiku-5.5', 'ok', 0, 18, 18, 13680, 648, 0.001692, 17100, 906.0),
  -- TIMEOUTS on the strong model. Three days ago it timed out on three plans and two Talk answers; the next model took
  -- them, and timed out once itself (that is the Xode job that found no model). Twelve days ago, once more.
  (3, 'brain', 'work.plan', 'anthropic/claude-sonnet-5.5', 'timeout', 0, 3, 0, 0, 0, 0.0, 360000, 651.0),
  (3, 'brain', 'work.plan', 'openai/gpt-6.1-sol', 'ok', 0, 2, 2, 12800, 2600, 0.051600, 48000, 650.0),
  (3, 'brain', 'work.plan', 'openai/gpt-6.1-sol', 'timeout', 0, 1, 1, 0, 0, 0.0, 120000, 652.0),
  (3, 'brain', 'talk.reply', 'anthropic/claude-sonnet-5.5', 'timeout', 0, 2, 0, 0, 0, 0.0, 24000, 648.0),
  (3, 'brain', 'talk.reply', 'openai/gpt-6.1-sol', 'ok', 0, 2, 2, 5200, 1040, 0.020800, 13000, 649.0),
  (12, 'brain', 'cinema.plan', 'anthropic/claude-sonnet-5.5', 'timeout', 0, 1, 0, 0, 0, 0.0, 120000, 700.0),
  (12, 'brain', 'cinema.plan', 'openai/gpt-6.1-sol', 'ok', 0, 1, 1, 3000, 900, 0.015000, 14000, 701.0),
  -- SKIPPED: fourteen days ago Ask's first model answered 503 five times, its breaker opened and 7 calls were not sent
  -- to it at all; the next model answered all 12.
  (14, 'ask', 'ask', 'openai/gpt-6-luna', 'failed', 503, 5, 0, 0, 0, 0.0, 15000, 640.0),
  (14, 'ask', 'ask', 'openai/gpt-6-luna', 'skipped', 0, 7, 0, 0, 0, 0.0, 0, 646.0),
  (14, 'ask', 'ask', 'anthropic/claude-haiku-5.5', 'ok', 0, 12, 12, 26400, 1320, 0.003300, 24000, 647.0),
  -- ODD ENDS: two reviews not in the shape asked for, one empty answer, Talk answers the person stopped, and the
  -- video model refusing a shot twice (Meera's second film).
  (8, 'brain', 'code.review', 'google/gemini-3.1-flash-lite', 'invalid', 0, 2, 0, 19600, 1200, 0.006700, 14000, 600.0),
  (17, 'brain', 'front.decide', 'deepseek/deepseek-v4.1-flash-1017', 'empty', 0, 1, 0, 310, 0, 0.000012, 500, 600.0),
  (2, 'brain', 'talk.reply', 'anthropic/claude-sonnet-5.5', 'stopped', 0, 1, 0, 2600, 130, 0.007200, 3000, 800.0),
  (11, 'brain', 'talk.reply', 'tencent/hy4-flash', 'stopped', 0, 2, 0, 2800, 150, 0.000120, 2000, 800.0),
  (6, 'media', 'cinema.video', 'google/veo-3.1', 'failed', 400, 2, 0, 0, 0, 0.0, 8000, 650.0),
  -- Video is made on the days a film is: three takes ten days ago, two takes two days ago. (u5's film is older than the log.)
  (10, 'media', 'cinema.video', 'google/veo-3.1', 'ok', 0, 3, 0, 0, 0, 0.420000, 285000, 585.0),
  (2, 'media', 'cinema.video', 'google/veo-3.1', 'ok', 0, 2, 0, 0, 0, 0.280000, 190000, 690.0),
  -- OFF THE MAP: a purpose no step of any pipeline names.
  (3, 'brain', 'experiment.new', 'openai/gpt-6-luna', 'ok', 0, 7, 0, 9100, 1400, 0.001610, 9800, 900.0),
  (2, 'brain', 'experiment.new', 'openai/gpt-6-luna', 'ok', 0, 5, 0, 6500, 1000, 0.001150, 7000, 900.0)
) v(d, door, purpose, model, outcome, status, calls, fallbacks, tin, tout, usd, ms_total, m);

commit;
