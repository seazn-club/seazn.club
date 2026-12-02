// No DB: the migration FILES say enable + force for every table they create and
// create no policy. migration-shape.test.ts proves the same against a live
// schema; this one runs in every process, so a new stream table without its two
// alter lines reds the unit gate before anything is applied anywhere.
//
// Capture QR v2 (T3, ruling R1, spec §17.1): the four V430 tables take V410's
// pattern — enable + force, NO policy, NO trg_set_org, NO grant to app_user —
// so the scan reads the FOLD (V410 and every later stream/capture delta), not
// V410 alone.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { STREAM_DELTA_FILES, STREAM_DELTAS, STREAM_TABLES, stripSqlComments } from "./_stream-migration";

// SQL, not prose: `--` comments are stripped before either claim reads the files. V410's
// own header says "A future `grant … to app_user` lands on a table that is already sealed"
// — a sentence, not a grant — and a commented-out `-- alter table … force row level
// security;` must not satisfy claim 1 either. (No folded file has `--` inside a string
// literal, so the strip cannot eat SQL.)
const SQL_ONLY = stripSqlComments(STREAM_DELTAS);

/** V430's four tables (spec §8.1), by name — the fold must find each of them. */
const V430_TABLES = ["fixture_stream_codes", "fixture_stream_settings", "fixture_stream_pairings", "fixture_stream_phone_beats"];
/** V525's court table (court stream), by name — the fold must find it, enabled AND forced. */
const V525_TABLES = ["court_stream_links"];
/** V541's two Seazn mark tables (Seazn-hosted video, Task 9), by name — the V430 pattern. */
const V541_TABLES = ["seazn_held_alerts", "seazn_locked_videos"];
/** V542's three replay tables (Seazn-hosted video, Task 23), by name — the V430 pattern. */
const V542_TABLES = ["org_video_collections", "fixture_video_replays", "bunny_webhook_events"];
/** V552's delivered-minutes table (Seazn-hosted video, Task 29), by name — the V430 pattern. */
const V552_TABLES = ["fixture_video_delivery"];
/** V558's club-defaults table (Seazn-hosted video, Task 38), by name — the V430 pattern. */
const V558_TABLES = ["org_stream_defaults"];

describe("the stream deltas — RLS is static text, not a runtime hope", () => {
  it("every created table has `enable row level security` AND `force row level security`", () => {
    // V410's eight, plus V430's four (R1), plus V525's court table, plus V541's two Seazn marks, plus V542's three replay tables,
    // plus V552's delivered-minutes table, plus V558's club defaults.
    expect(STREAM_TABLES.length).toBeGreaterThanOrEqual(
      8 + V430_TABLES.length + V525_TABLES.length + V541_TABLES.length + V542_TABLES.length + V552_TABLES.length + V558_TABLES.length,
    );
    let checked = 0;
    for (const t of STREAM_TABLES) {
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+enable\\s+row level security;`));
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+force\\s+row level security;`));
      checked++;
    }
    expect(checked, "tables checked").toBe(STREAM_TABLES.length);
  });

  it("V430's four tables are in the fold, each enabled AND forced (R1)", () => {
    expect(STREAM_DELTA_FILES.some((f) => /^V430__/.test(f)), "the fold reads V430").toBe(true);
    let checked = 0;
    for (const t of V430_TABLES) {
      expect(STREAM_TABLES, t).toContain(t);
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+enable\\s+row level security;`));
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+force\\s+row level security;`));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("V525's court table is in the fold, enabled AND forced (court stream, the V430 pattern)", () => {
    expect(STREAM_DELTA_FILES, "the fold reads V525").toContain("V525__court_stream_links.sql");
    let checked = 0;
    for (const t of V525_TABLES) {
      expect(STREAM_TABLES, t).toContain(t);
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+enable\\s+row level security;`));
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+force\\s+row level security;`));
      checked++;
    }
    expect(checked).toBe(1);
  });

  it("V541's two Seazn mark tables are in the fold, enabled AND forced, and org_stream_targets stays enabled AND forced", () => {
    expect(STREAM_DELTA_FILES, "the fold reads V541").toContain("V541__seazn_destination.sql");
    let checked = 0;
    for (const t of V541_TABLES) {
      expect(STREAM_TABLES, t).toContain(t);
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+enable\\s+row level security;`));
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+force\\s+row level security;`));
      checked++;
    }
    expect(checked).toBe(2);
    // V541 adds a row to org_stream_targets and changes none of its RLS: no disable, no `no force` anywhere in the fold.
    expect(SQL_ONLY).not.toMatch(/alter table org_stream_targets\s+(disable|no force)\s+row level security/);
  });

  it("V542's three replay tables are in the fold, enabled AND forced, and its view is not granted", () => {
    expect(STREAM_DELTA_FILES, "the fold reads V542").toContain("V542__seazn_replays.sql");
    let checked = 0;
    for (const t of V542_TABLES) {
      expect(STREAM_TABLES, t).toContain(t);
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+enable\\s+row level security;`));
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+force\\s+row level security;`));
      checked++;
    }
    expect(checked).toBe(3);
    expect(SQL_ONLY).toMatch(/create view public_fixture_seazn_replays_v\b/);
    expect(SQL_ONLY).not.toMatch(/grant [^;]*public_fixture_seazn_replays_v/i);
  });

  // The delivered-minutes delta only REFERENCES fixture_stream_sessions (an FK target), so the content sweep below does not count it
  // as touching a stream table: only its file name keeps it in the fold. Pinned by NAME, never by number (Phase 3 review m3: a
  // rebase renumbers it), so a rename that drops `seazn` reds here and a renumber is a `git mv`.
  it("the delivered-minutes delta (V552) is in the fold, enabled AND forced", () => {
    expect(STREAM_DELTA_FILES.filter((f) => /^V\d+__seazn_delivery\.sql$/.test(f)), "the fold reads exactly one delivered-minutes delta").toHaveLength(1);
    let checked = 0;
    for (const t of V552_TABLES) {
      expect(STREAM_TABLES, t).toContain(t);
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+enable\\s+row level security;`));
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+force\\s+row level security;`));
      checked++;
    }
    expect(checked).toBe(1);
  });

  // Pinned by NAME, never by number (a rebase renumbers it): the club-defaults delta joins the fold through its `stream` name, and a
  // rename that drops the word would take its table out of every scan here.
  it("the club-defaults delta (V558) is in the fold, its table enabled AND forced, and no policy or grant is made on it", () => {
    expect(STREAM_DELTA_FILES.filter((f) => /^V\d+__org_stream_defaults\.sql$/.test(f)), "the fold reads exactly one club-defaults delta").toHaveLength(1);
    let checked = 0;
    for (const t of V558_TABLES) {
      expect(STREAM_TABLES, t).toContain(t);
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+enable\\s+row level security;`));
      expect(SQL_ONLY, t).toMatch(new RegExp(`alter table ${t}\\s+force\\s+row level security;`));
      expect(SQL_ONLY, t).not.toMatch(new RegExp(`(create policy [^;]* on ${t}\\b|grant [^;]* on ${t}\\b)`, "i"));
      checked++;
    }
    expect(checked).toBe(1);
  });

  // m-2 (B3 review): the fold selects deltas by FILENAME (/stream|capture/), so a later `V4xx__relay_*.sql` that alters
  // a stream table would escape every scan here (AGENTS #16: sweep by behaviour, never by filename). This reads the
  // directory itself — not the fold's list — and checks every delta from V410 on by what its SQL touches.
  //
  // A foreign key that merely POINTS AT a stream table (`references fixture_stream_sessions(id)`) does not touch it: it
  // creates no stream table, alters none, and grants nothing on one. R4's V492 (tenant sponsor tables with an airing →
  // session key) is such a delta, and it must stay OUT of the fold, whose no-policy/no-grant claim would refuse its
  // org-scoped policies. So FK targets are stripped before the content test — and only they: any other mention in the
  // same file still counts (the synthetic pair below pins both directions).
  const touchesStreamTable = (sqlText: string): boolean =>
    /\b(fixture_stream_|org_stream_)\w*/.test(
      stripSqlComments(sqlText).replace(/\breferences\s+(fixture_stream_|org_stream_)\w+/gi, ""),
    );

  it("a delta that only references a stream table as a foreign-key target does not touch it; one that also alters it does", () => {
    expect(touchesStreamTable("create table t (s uuid references fixture_stream_sessions(id) on delete set null);")).toBe(false);
    expect(touchesStreamTable(
      "create table t (s uuid references fixture_stream_sessions(id));\nalter table fixture_stream_sessions add column x int;",
    )).toBe(true);
    expect(touchesStreamTable("grant select on org_stream_targets to app_user;")).toBe(true);
  });

  // Sponsor airtime (F1, coordinator's call): a phone airing is credited only inside its session's live window, and the
  // window lives on the SEALED session table. The delta that adds the credited view therefore reads that table, through
  // one narrow security-definer function, and must also grant app_user its function and view, so it can neither join
  // the fold (whose no-grant claim it would break) nor stay out of it by content. It is the one named exception: pinned by
  // SUFFIX (never a number, which moves at dispatch) and checked by CONTENT, so a second reader cannot hide behind it.
  /** The ONE delta that may read a sealed stream table without joining the fold: the sponsor airtime delta's window function. */
  const SEALED_READERS = ["__sponsor_airtime_proof.sql"] as const;
  /** The only function the exception admits, and the only sealed table it may read. */
  const SEALED_READER_FN = "sponsor_live_window";
  const SEALED_READER_TABLE = "fixture_stream_sessions";
  const STREAM_TOKEN = /\b(?:fixture_stream_|org_stream_)\w*/gi;
  /** Every `create [or replace] function name(args) <header> as $tag$ <body> $tag$` in a file. */
  const FUNCTION_DEF = /create\s+(?:or\s+replace\s+)?function\s+(\w+)\s*\([^)]*\)([\s\S]*?)\bas\s+(\$\w*\$)([\s\S]*?)\3/gi;
  /** A verb a read-only body has no business holding: a write, DDL, a grant, or dynamic SQL that could do any of them. */
  const BODY_WRITE = /\b(?:insert|update|delete|merge|truncate|alter|grant|revoke|create|drop|copy|execute)\b/i;
  /** True iff the file's ONLY stream-table tokens (after the comment strip and the FK strip) sit inside ONE function's
   *  body, that function is `sponsor_live_window`, a `security definer` with `set search_path = …`, and its body only
   *  `select`s `from fixture_stream_sessions` (no other stream table, no write verb). So outside every function BODY the
   *  file names no stream table at all: no `alter table`, no `create policy`, no `grant`, no view, no comment string, and no
   *  function header or argument (`returns setof <sealed table>` would hand its rows out whatever the body reads). */
  const isSealedWindowReader = (sqlText: string): boolean => {
    const sqlOnly = stripSqlComments(sqlText).replace(/\breferences\s+(fixture_stream_|org_stream_)\w+/gi, "");
    const matches = [...sqlOnly.matchAll(FUNCTION_DEF)];
    const fns = matches.map((m) => ({ name: m[1]!.toLowerCase(), header: m[2]!, body: m[4]! }));
    // Cut out the bodies alone (by position, last first), so each header and argument list stays in `outside`.
    let outside = sqlOnly;
    for (const m of [...matches].reverse()) {
      const bodyAt = m.index + m[0].length - m[3]!.length - m[4]!.length;
      outside = outside.slice(0, bodyAt) + outside.slice(bodyAt + m[4]!.length);
    }
    if ((outside.match(STREAM_TOKEN) ?? []).length > 0) return false;
    // Exactly one function reads a stream table, and it is the window.
    const readers = fns.filter((fn) => (fn.body.match(STREAM_TOKEN) ?? []).length > 0);
    if (readers.length !== 1) return false;
    const fn = readers[0]!;
    if (fn.name !== SEALED_READER_FN) return false;
    if (!/\bsecurity\s+definer\b/i.test(fn.header) || !/\bset\s+search_path\s*=/i.test(fn.header)) return false;
    // Every stream token in the body is one `from fixture_stream_sessions`: each such read holds exactly one token, so equal
    // counts leave no other stream table and no other use of this one (a `join`, a `lock table`, an `update`).
    const tokens = (fn.body.match(STREAM_TOKEN) ?? []).length;
    if ((fn.body.match(new RegExp(`\\bfrom\\s+${SEALED_READER_TABLE}\\b`, "gi")) ?? []).length !== tokens) return false;
    // A `from` can still be a write's (`delete from`), so no write verb either.
    return !BODY_WRITE.test(fn.body);
  };

  it("the sealed-reader predicate admits the window function as written and refuses every widening of it (count reported)", () => {
    const WINDOW_FN = [
      "create function sponsor_live_window(p_session_id uuid) returns tstzrange",
      "  language plpgsql stable security definer",
      "  set search_path = ${flyway:defaultSchema}, pg_temp as $$",
      "declare w tstzrange;",
      "begin",
      "  select tstzrange(s.live_at, s.ended_at, '[)') into w",
      "    from fixture_stream_sessions s",
      "   where s.id = p_session_id and s.org_id = current_org_id() and s.live_at is not null;",
      "  return w;",
      "end $$;",
      "revoke execute on function sponsor_live_window(uuid) from public;",
      "grant execute on function sponsor_live_window(uuid) to app_user;",
      "create view sponsor_airings_credited with (security_invoker = true) as select sponsor_live_window(a.session_id) from sponsor_airings a;",
      "grant select on sponsor_airings_credited to app_user;",
    ].join("\n");
    const SECOND_DEFINER = [
      "create function sponsor_input_peek(p uuid) returns int language sql stable security definer",
      "  set search_path = ${flyway:defaultSchema}, pg_temp as $$ select count(*)::int from fixture_stream_inputs where session_id = p $$;",
    ].join("\n");
    const cases: { name: string; sqlText: string; admitted: boolean }[] = [
      { name: "the function as written", sqlText: WINDOW_FN, admitted: true },
      { name: "plus a second definer reading fixture_stream_inputs", sqlText: `${WINDOW_FN}\n${SECOND_DEFINER}`, admitted: false },
      { name: "plus a grant on the sealed table", sqlText: `${WINDOW_FN}\ngrant select on fixture_stream_sessions to app_user;`, admitted: false },
      { name: "an update inside the body", sqlText: WINDOW_FN.replace("begin\n", "begin\n  update fixture_stream_sessions set live_at = now() where id = p_session_id;\n"), admitted: false },
      { name: "a delete from inside the body (a `from` that is no read)", sqlText: WINDOW_FN.replace("begin\n", "begin\n  delete from fixture_stream_sessions where id = p_session_id;\n"), admitted: false },
      { name: "the body reading another stream table", sqlText: WINDOW_FN.replace("from fixture_stream_sessions s", "from fixture_stream_inputs s"), admitted: false },
      { name: "without security definer", sqlText: WINDOW_FN.replace("stable security definer", "stable"), admitted: false },
      // A FUNCTION replacer: a replacement STRING reads `$$` as one literal `$`, which would unquote the body and refuse the
      // variant for the wrong reason (it no longer parses as a function).
      { name: "without set search_path", sqlText: WINDOW_FN.replace("  set search_path = ${flyway:defaultSchema}, pg_temp as $$", () => "  as $$"), admitted: false },
      { name: "the same reader under another name", sqlText: WINDOW_FN.replaceAll("sponsor_live_window", "sponsor_session_peek"), admitted: false },
      { name: "a lock on the sealed table inside the body (no write verb, no `from`)", sqlText: WINDOW_FN.replace("begin\n", "begin\n  lock table fixture_stream_sessions in access exclusive mode;\n"), admitted: false },
      // T3 review m1: the HEADER is outside the body. A function returning the sealed table's rows hands every column out.
      { name: "a header that returns the sealed table", sqlText: WINDOW_FN.replace("returns tstzrange", "returns setof fixture_stream_sessions"), admitted: false },
    ];
    let checked = 0;
    for (const c of cases) {
      // A replace that matched nothing would test the original text twice and pass for the wrong reason.
      if (c.name !== "the function as written") expect(c.sqlText, `${c.name}: the variant differs from the original`).not.toBe(WINDOW_FN);
      // And a variant must still PARSE as the window function, or it is refused for not being one, whatever it changed.
      expect([...c.sqlText.matchAll(FUNCTION_DEF)].some((m) => m[4]!.includes("return w;")), `${c.name}: the window body still parses`).toBe(true);
      expect(isSealedWindowReader(c.sqlText), c.name).toBe(c.admitted);
      checked++;
    }
    expect(checked, "cases checked").toBe(11);
  });

  it("the fold misses no delta that touches a stream table — chosen by name, checked by content", () => {
    const dir = resolve(import.meta.dirname, "../../../../../../db/migration/deltas");
    const version = (f: string): number => Number(/^V(\d+)__/.exec(f)![1]);
    const deltas = readdirSync(dir).filter((f) => /^V\d+__.+\.sql$/.test(f));
    const v410 = deltas.find((f) => /^V\d+__stream_sessions\.sql$/.test(f));
    expect(v410, "V410 is where the stream tables begin").toBeDefined();
    const isExcepted = (f: string): boolean => SEALED_READERS.some((suffix) => f.endsWith(suffix));
    const touching = deltas
      .filter((f) => version(f) >= version(v410!))
      .filter((f) => touchesStreamTable(readFileSync(join(dir, f), "utf8")));
    expect(touching.length, "no delta touches a stream table — the sweep proved nothing").toBeGreaterThan(1);
    for (const f of touching.filter((t) => !isExcepted(t))) expect(STREAM_DELTA_FILES, f).toContain(f);
    // The exception: exactly one file carries the suffix, and its content is the narrow window reader and nothing more.
    const excepted = deltas.filter(isExcepted);
    expect(excepted, "exactly one excepted file").toHaveLength(1);
    for (const f of excepted) expect(isSealedWindowReader(readFileSync(join(dir, f), "utf8")), `${f} is the sealed window reader`).toBe(true);
  });

  it("creates no policy and no grant to app_user — across the whole fold, V430 and V525 included", () => {
    expect(STREAM_DELTA_FILES.length, "the fold read no file").toBeGreaterThan(0);
    expect(SQL_ONLY).not.toMatch(/create policy/i);
    expect(SQL_ONLY).not.toMatch(/grant .* to app_user/i);
    // R1: the V117 tenant pattern is NOT copied — no trg_set_org on any stream table.
    expect(SQL_ONLY).not.toMatch(/create trigger trg_set_org/i);
  });
});
