// Sponsor airtime, Task 3 (plan 2026-11-30-sponsor-airtime-web.md T3 Step 2; spec §6.2.4, §6.5): the credited view's rule
// table. One credited figure, one source — every report reader reads `credited_ms`, `verdict` and `counts_as_shown` from
// `sponsor_airings_credited`, so its rules are pinned here row by row:
//   - a COMPOSITOR row credits its whole span (end − start, never below 0), untrimmed: its frame is its proof;
//   - a PHONE row credits only the part of its span inside its session's live window (`sponsor_live_window`), and with a
//     proof no more than the proof's in-video time; a proof with in_video_ms 0 credits 0 ("not in the video");
//   - an OPEN row ends at least(now(), start + hold_ms); an open row with NO hold_ms ends at its start (P5: Postgres
//     LEAST ignores NULL, so the naive form would credit elapsed time to now, unbounded);
//   - `counts_as_shown`: every compositor row, and a phone row only when it credits more than 0.
// Every expected value below is hand-computed from those rules (the table in the plan), never read from the view.
//
// Time (m8, D13): the view's open-row clock is the DATABASE's now(), one instant per transaction. Rows are written in
// withTenant's privilegedPrelude and read by `fn` as app_user in the SAME transaction, so the open rows' starts are dated
// from that transaction's own now() (truncated to the millisecond, so the anchor survives the trip into a JS Date). An
// open row then credits (now() − anchor) + its offset, which is the offset plus less than one millisecond: the O rows
// compare the whole milliseconds. Closed rows sit at fixed instants well in the past and compare exactly.
//
// Sport-agnostic: no sport sweep. Airings, frames and the live window carry no sport.
//
// Real Postgres required (skipped without DATABASE_URL like every DB suite under src/server).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, withTenant, type Tx } from "@/lib/db";
import { AIRING_HOLD_MS, closeOpenAirings } from "@/server/sponsors/airings";
import { streamRig, type StreamRig } from "@/server/relay/__tests__/_session-rig";
import { AIRING_VERDICTS, airingVerdictOf } from "@/lib/sponsor-report";

const HAS_DB = !!process.env.DATABASE_URL;

const uniq = () => randomUUID().slice(0, 8);
const S = 1_000;

afterAll(async () => {
  if (!HAS_DB) return;
  await sql.end();
});

type Writer = "compositor" | "phone";
type Style = "lower_third" | "banner";
type Proof = { inVideoMs: number; onAirMs: number; image: boolean };
type AiringRow = {
  id: string;
  writer: Writer;
  session: string | null;
  start: Date;
  end: Date | null;
  style?: Style;
  holdMs: number | null;
  /** A phone proof (a phone frame row); a compositor row may carry its compositor frame (`compositorFrame`). */
  proof?: Proof;
  compositorFrame?: boolean;
};
type Credited = { verdict: string; credited_ms: number; counts_as_shown: boolean; frame_kind: string | null; frame_path: string | null };

/** Writes the airing and its frame, if any, on the privileged connection (the heartbeat's and the frame upload's). */
async function write(tx: Tx, orgId: string, fixtureId: string, r: AiringRow): Promise<{ momentId: string; framePath: string | null }> {
  const momentId = `${r.id}-${uniq()}`;
  await tx`
    insert into sponsor_airings (org_id, sponsor_name, fixture_id, session_id, moment_id, source, break_kind, style,
                                 started_at, ended_at, writer, hold_ms)
    values (${orgId}, 'Acme', ${fixtureId}, ${r.session}, ${momentId}, 'rotation', 'over_end', ${r.style ?? "lower_third"},
            ${r.start}, ${r.end}, ${r.writer}, ${r.holdMs})`;
  let framePath: string | null = null;
  if (r.proof && r.session) {
    framePath = r.proof.image ? `${orgId}/${r.session}/${momentId}.jpg` : null;
    await tx`
      insert into sponsor_airing_frames (session_id, moment_id, org_id, path, kind, captured_at, in_video_at_capture, on_air_ms, in_video_ms)
      values (${r.session}, ${momentId}, ${orgId}, ${framePath}, 'phone', ${r.start}, ${r.proof.inVideoMs > 0},
              ${r.proof.onAirMs}, ${r.proof.inVideoMs})`;
  } else if (r.compositorFrame && r.session) {
    framePath = `${orgId}/${r.session}/${momentId}.jpg`;
    await tx`insert into sponsor_airing_frames (session_id, moment_id, org_id, path) values (${r.session}, ${momentId}, ${orgId}, ${framePath})`;
  }
  return { momentId, framePath };
}

const read = (tx: Tx, orgId: string, momentId: string) => tx<Credited[]>`
  select verdict, credited_ms, counts_as_shown, frame_kind, frame_path from sponsor_airings_credited
   where org_id = ${orgId} and moment_id = ${momentId}`;

async function sessionWith(rig: StreamRig, fixtureId: string, state: string, liveAt: Date | null, endedAt: Date | null): Promise<string> {
  const id = await rig.session(fixtureId, state);
  await sql`update fixture_stream_sessions set live_at = ${liveAt}, ended_at = ${endedAt} where id = ${id}`;
  return id;
}

describe.skipIf(!HAS_DB)("sponsor_airings_credited — the one credited figure (§6.5)", () => {
  /** T0: the ended session's live_at, well in the past; it ran one hour. */
  const T0 = new Date("2026-06-01T12:00:00Z");
  const at = (ms: number) => new Date(T0.getTime() + ms);
  const HOUR = 3_600 * S;
  let a: StreamRig;
  let b: StreamRig;
  /** S: live at T0, ended T0 + 1 h. */
  let ended: string;
  /** Never went live (live_at null). */
  let neverLive: string;
  /** Running: live an hour ago, not ended. */
  let running: string;
  let running2: string;
  /** Org B's session, live at T0 for an hour: a phone row of org A that names it must credit nothing. */
  let foreign: string;

  beforeAll(async () => {
    a = await streamRig({ fixtures: 2 });
    b = await streamRig({ fixtures: 1 });
    ended = await sessionWith(a, a.fixtureIds[0]!, "completed", T0, at(HOUR));
    neverLive = await sessionWith(a, a.fixtureIds[0]!, "failed", null, null);
    const [now] = await sql<{ t: Date }[]>`select now() - interval '1 hour' as t`;
    running = await sessionWith(a, a.fixtureIds[0]!, "live", now!.t, null);
    running2 = await sessionWith(a, a.fixtureIds[1]!, "live", now!.t, null);
    foreign = await sessionWith(b, b.fixtureIds[0]!, "completed", T0, at(HOUR));
  });

  it("is a security_invoker view of named columns (the readers' airing columns, then the frame and the verdict), and app_user may read it", async () => {
    const cols = await sql<{ column_name: string }[]>`
      select column_name from information_schema.columns
       where table_schema = current_schema() and table_name = 'sponsor_airings_credited' order by ordinal_position`;
    expect(cols.map((c) => c.column_name)).toEqual([
      "id", "org_id", "sponsor_id", "sponsor_name", "fixture_id", "competition_id", "session_id", "moment_id", "source",
      "break_kind", "style", "started_at", "ended_at", "writer", "hold_ms",
      "frame_kind", "frame_path", "verdict", "credited_ms", "counts_as_shown",
    ]);
    const [v] = await sql<{ options: string[] | null; may_read: boolean }[]>`
      select c.reloptions as options, has_table_privilege('app_user', c.oid, 'select') as may_read
        from pg_class c where c.relname = 'sponsor_airings_credited' and c.relnamespace = current_schema()::regnamespace`;
    expect(v!.options).toContain("security_invoker=true");
    expect(v!.may_read).toBe(true);
  });

  it("the reader's own RLS applies through the view: org B reads none of org A's rows, while org A reads its own", async () => {
    const row: AiringRow = { id: "RLS", writer: "compositor", session: ended, start: at(400 * S), end: at(408 * S), holdMs: AIRING_HOLD_MS.lower_third };
    let momentId = "";
    const own = await withTenant(a.orgId, (tx) => read(tx, a.orgId, momentId), {
      privilegedPrelude: async (tx) => { momentId = (await write(tx, a.orgId, a.fixtureIds[0]!, row)).momentId; },
    });
    expect(own.map((c) => c.credited_ms), "org A reads its own row").toEqual([8_000]);
    const [seen] = await withTenant(b.orgId, (tx) => tx<{ n: number }[]>`select count(*)::int as n from sponsor_airings_credited where org_id = ${a.orgId}`);
    expect(seen!.n, "org B reads none of org A's rows").toBe(0);
  });

  type Want = { credited: number; verdict: string; shown: boolean };
  /** Each closed row's moment id and frame path, as written (R7 and R10 are read again without a tenant, T2). */
  const written = new Map<string, { momentId: string; framePath: string | null }>();
  /** R1–R11 and R12b on the ENDED session S (live T0 → T0 + 1 h): closed rows at fixed instants, compared exactly. */
  const closedRows = (): (AiringRow & { want: Want })[] => {
    const L = AIRING_HOLD_MS.lower_third;
    return [
      { id: "R1", writer: "phone", session: ended, start: at(-5 * S), end: at(3 * S), holdMs: L, want: { credited: 3_000, verdict: "unproven", shown: true } },
      { id: "R2", writer: "phone", session: neverLive, start: at(10 * S), end: at(18 * S), holdMs: L, want: { credited: 0, verdict: "unproven", shown: false } },
      { id: "R3", writer: "phone", session: ended, start: at(-20 * S), end: at(-12 * S), holdMs: L, want: { credited: 0, verdict: "unproven", shown: false } },
      { id: "R4", writer: "phone", session: ended, start: at(60 * S), end: at(68 * S), holdMs: L, proof: { inVideoMs: 0, onAirMs: 8_000, image: true }, want: { credited: 0, verdict: "not_in_video", shown: false } },
      { id: "R4b", writer: "phone", session: ended, start: at(70 * S), end: at(78 * S), holdMs: L, proof: { inVideoMs: 0, onAirMs: 8_000, image: false }, want: { credited: 0, verdict: "not_in_video", shown: false } },
      { id: "R5", writer: "phone", session: ended, start: at(80 * S), end: at(88 * S), holdMs: L, proof: { inVideoMs: 5_000, onAirMs: 8_000, image: true }, want: { credited: 5_000, verdict: "proven", shown: true } },
      { id: "R6", writer: "phone", session: ended, start: at(90 * S), end: at(94 * S), holdMs: L, proof: { inVideoMs: 7_000, onAirMs: 7_000, image: true }, want: { credited: 4_000, verdict: "proven", shown: true } },
      { id: "R7", writer: "phone", session: ended, start: at(100 * S), end: at(106 * S), holdMs: L, want: { credited: 6_000, verdict: "unproven", shown: true } },
      { id: "R8", writer: "phone", session: ended, start: at(110 * S), end: at(118 * S), holdMs: L, proof: { inVideoMs: 3_000, onAirMs: 8_000, image: false }, want: { credited: 3_000, verdict: "unproven", shown: true } },
      { id: "R9", writer: "phone", session: ended, start: at(HOUR - 2 * S), end: at(HOUR + 6 * S), holdMs: L, want: { credited: 2_000, verdict: "unproven", shown: true } },
      { id: "R10", writer: "compositor", session: ended, start: at(-20 * S), end: at(-12 * S), holdMs: L, compositorFrame: true, want: { credited: 8_000, verdict: "compositor", shown: true } },
      { id: "R11", writer: "compositor", session: ended, start: at(120 * S), end: at(119 * S), holdMs: L, want: { credited: 0, verdict: "compositor", shown: true } },
      // m4: the verdict reads the PROOF, the credit reads the window (§6.5: trim, then verdict). A proven card shown wholly
      // before the stream went live is still "proven", and credits nothing, so it does not count as shown.
      { id: "R12b", writer: "phone", session: ended, start: at(-20 * S), end: at(-12 * S), holdMs: L, proof: { inVideoMs: 5_000, onAirMs: 8_000, image: true }, want: { credited: 0, verdict: "proven", shown: false } },
    ];
  };

  it("R1–R11, R12b: the closed rows — the live-window trim for phone rows only, the proof cap, the verdicts, a proven card with no credit (count reported)", async () => {
    const rows = closedRows();
    const got = await withTenant(a.orgId, async (tx) => {
      const out: { r: (typeof rows)[number]; c: Credited[]; framePath: string | null }[] = [];
      for (const r of rows) {
        const w = written.get(r.id)!;
        out.push({ r, c: await read(tx, a.orgId, w.momentId), framePath: w.framePath });
      }
      return out;
    }, { privilegedPrelude: async (tx) => { for (const r of rows) written.set(r.id, await write(tx, a.orgId, a.fixtureIds[0]!, r)); } });
    let checked = 0;
    for (const { r, c, framePath } of got) {
      expect(c, `${r.id}: one view row`).toHaveLength(1);
      expect({ id: r.id, credited: c[0]!.credited_ms, verdict: c[0]!.verdict, shown: c[0]!.counts_as_shown }).toEqual({ id: r.id, ...r.want });
      // The frame passes through as it is stored: kind and path (null for an image-less proof).
      const kind = r.proof ? "phone" : r.compositorFrame ? "compositor" : null;
      expect({ id: r.id, kind: c[0]!.frame_kind, path: c[0]!.frame_path }).toEqual({ id: r.id, kind, path: framePath });
      checked++;
    }
    expect(checked, "rows checked").toBe(13);

    // T2 (no tenant, Review Focus 5): the privileged client sets no org, so the window reads null and every PHONE row
    // credits 0 — the view fails closed — while a compositor row, which reads no window, keeps its span.
    const r7 = written.get("R7")!.momentId;
    const r10 = written.get("R10")!.momentId;
    const untenanted = await sql<{ moment_id: string; credited_ms: number; counts_as_shown: boolean }[]>`
      select moment_id, credited_ms, counts_as_shown from sponsor_airings_credited
       where org_id = ${a.orgId} and moment_id in (${r7}, ${r10})`;
    expect(Object.fromEntries(untenanted.map((u) => [u.moment_id === r7 ? "R7" : "R10", [u.credited_ms, u.counts_as_shown]])), "T2 no tenant")
      .toEqual({ R7: [0, false], R10: [8_000, true] });
  });

  it("O1, O2, O4, O5 open rows on the DB's clock, then O3: closeOpenAirings at that same instant changes no credit (count reported)", async () => {
    const L = AIRING_HOLD_MS.lower_third;
    const B = AIRING_HOLD_MS.banner;
    let anchor!: Date;
    const rows: (Omit<AiringRow, "start" | "end"> & { startAgo: number; endAfter: number | null; want: Want })[] = [
      // O1 open, inside its hold: 3 s elapsed.
      { id: "O1-phone", writer: "phone", session: running, startAgo: 3 * S, endAfter: null, holdMs: L, want: { credited: 3_000, verdict: "unproven", shown: true } },
      { id: "O1-compositor", writer: "compositor", session: running, startAgo: 3 * S, endAfter: null, holdMs: L, want: { credited: 3_000, verdict: "compositor", shown: true } },
      // O2 open, past its hold (a lower third): credits the hold, never the 20 s elapsed.
      { id: "O2-phone", writer: "phone", session: running, startAgo: 20 * S, endAfter: null, holdMs: L, want: { credited: L, verdict: "unproven", shown: true } },
      { id: "O2-compositor", writer: "compositor", session: running, startAgo: 20 * S, endAfter: null, holdMs: L, want: { credited: L, verdict: "compositor", shown: true } },
      // O4 open with NO hold_ms (P5): credits 0, never elapsed-to-now. A compositor row still counts as shown.
      { id: "O4-phone", writer: "phone", session: running2, startAgo: 20 * S, endAfter: null, holdMs: null, want: { credited: 0, verdict: "unproven", shown: false } },
      { id: "O4-compositor", writer: "compositor", session: running2, startAgo: 20 * S, endAfter: null, holdMs: null, want: { credited: 0, verdict: "compositor", shown: true } },
      // O5 a stale start: its explicit end 5 s later wins; with none, it credits its hold (a banner's here), not the minute.
      { id: "O5-ended", writer: "phone", session: running2, startAgo: 60 * S, endAfter: 5 * S, holdMs: B, style: "banner", want: { credited: 5_000, verdict: "unproven", shown: true } },
      { id: "O5-open", writer: "phone", session: running2, startAgo: 60 * S, endAfter: null, holdMs: B, style: "banner", want: { credited: B, verdict: "unproven", shown: true } },
    ];
    const ids = new Map<string, string>();
    const open = await withTenant(a.orgId, async (tx) => {
      const out = new Map<string, Credited[]>();
      for (const r of rows) out.set(r.id, await read(tx, a.orgId, ids.get(r.id)!));
      return out;
    }, {
      privilegedPrelude: async (tx) => {
        const [t] = await tx<{ t: Date }[]>`select date_trunc('milliseconds', now()) as t`;
        anchor = t!.t;
        for (const r of rows) {
          const start = new Date(anchor.getTime() - r.startAgo);
          const end = r.endAfter === null ? null : new Date(start.getTime() + r.endAfter);
          ids.set(r.id, (await write(tx, a.orgId, a.fixtureIds[0]!, { ...r, start, end })).momentId);
        }
      },
    });
    let checked = 0;
    for (const r of rows) {
      const c = open.get(r.id)!;
      expect(c, `${r.id}: one view row`).toHaveLength(1);
      // The open rows' credit runs on now(), which is the ms-truncated anchor plus under one millisecond.
      expect({ id: r.id, credited: Math.floor(c[0]!.credited_ms), verdict: c[0]!.verdict, shown: c[0]!.counts_as_shown }).toEqual({ id: r.id, ...r.want });
      checked++;
    }
    expect(checked, "open rows checked").toBe(8);

    // O3: the session ends at the instant the rows above were read (the DB's own now(), never a JS clock), closing O1 and
    // O2 by the one transition writer. A closed row's credit no longer moves with now(), and it equals the open read.
    const closed = await sql.begin((tx) => closeOpenAirings(tx, running, anchor));
    expect(closed, "O1 and O2, both writers: four rows closed").toBe(4);
    const after = await withTenant(a.orgId, async (tx) => {
      const out = new Map<string, Credited[]>();
      for (const id of ["O1-phone", "O1-compositor", "O2-phone", "O2-compositor"]) out.set(id, await read(tx, a.orgId, ids.get(id)!));
      return out;
    });
    let closedChecked = 0;
    for (const r of rows.filter((x) => x.session === running)) {
      const c = after.get(r.id)!;
      expect({ id: r.id, credited: c[0]!.credited_ms, verdict: c[0]!.verdict, shown: c[0]!.counts_as_shown }, "O3").toEqual({ id: r.id, ...r.want });
      closedChecked++;
    }
    expect(closedChecked, "O3 rows checked").toBe(4);
  });

  it("T1: a phone row of org A that names org B's session credits nothing, though the same span on its own session would", async () => {
    const own: AiringRow = { id: "T1-own", writer: "phone", session: ended, start: at(200 * S), end: at(206 * S), holdMs: AIRING_HOLD_MS.lower_third };
    const cross: AiringRow = { ...own, id: "T1-foreign", session: foreign };
    const ids: string[] = [];
    const got = await withTenant(a.orgId, async (tx) => Promise.all(ids.map((m) => read(tx, a.orgId, m))), {
      privilegedPrelude: async (tx) => {
        ids.push((await write(tx, a.orgId, a.fixtureIds[0]!, own)).momentId, (await write(tx, a.orgId, a.fixtureIds[0]!, cross)).momentId);
      },
    });
    expect(got.map((c) => [c[0]!.credited_ms, c[0]!.counts_as_shown]), "own session, then org B's").toEqual([[6_000, true], [0, false]]);
  });

  it("a phone row whose session was deleted (session_id set null) credits nothing; a compositor row keeps its span", async () => {
    const gone = await sessionWith(a, a.fixtureIds[1]!, "completed", T0, at(HOUR));
    const ids: string[] = [];
    await sql.begin(async (tx) => {
      ids.push(
        (await write(tx, a.orgId, a.fixtureIds[1]!, { id: "D-phone", writer: "phone", session: gone, start: at(300 * S), end: at(306 * S), holdMs: AIRING_HOLD_MS.lower_third })).momentId,
        (await write(tx, a.orgId, a.fixtureIds[1]!, { id: "D-compositor", writer: "compositor", session: gone, start: at(300 * S), end: at(306 * S), holdMs: AIRING_HOLD_MS.lower_third })).momentId,
      );
    });
    const credited = () => withTenant(a.orgId, async (tx) => Promise.all(ids.map(async (m) => {
      const [c] = await read(tx, a.orgId, m);
      return [c!.credited_ms, c!.counts_as_shown];
    })));
    expect(await credited(), "before the delete: both credit the span").toEqual([[6_000, true], [6_000, true]]);
    await sql`delete from fixture_stream_sessions where id = ${gone}`;
    expect(await credited(), "after: the phone row has no window").toEqual([[0, false], [6_000, true]]);
  });

  // T3 review I1: the window is a security-definer call, and a lateral the planner may pull up is re-evaluated at every
  // reference to it (the span's null test and both bounds, the credit twice, counts_as_shown) — about six calls a row. The
  // view fences it, so a read costs at most one call per PHONE row. Counted by Postgres itself (track_functions, which only
  // the privileged role may set, then the read as app_user in the same transaction). The bound is a RANGE, 1 ≤ calls ≤ N
  // (T3 review round 2, m5): Postgres may cache the window per session (Memoize), so an exact N would fail a correct view
  // under another plan. Each phone row has its OWN session, so no cache can merge them either; the unfenced view makes
  // about six calls a row (36 for 6), and no call at all is no window read.
  it("I1: reading credited_ms and counts_as_shown calls sponsor_live_window at least once and at most once per phone row, each phone row its own session (count reported)", async () => {
    const L = AIRING_HOLD_MS.lower_third;
    const own: string[] = [];
    for (let i = 0; i < 6; i++) own.push(await sessionWith(a, a.fixtureIds[0]!, "completed", T0, at(HOUR)));
    const phone: AiringRow[] = own.map((session, i) => (
      { id: `C-phone-${i}`, writer: "phone", session, start: at((500 + 10 * i) * S), end: at((506 + 10 * i) * S), holdMs: L }));
    const compositor: AiringRow[] = Array.from({ length: 3 }, (_, i) => (
      { id: `C-compositor-${i}`, writer: "compositor", session: ended, start: at((600 + 10 * i) * S), end: at((606 + 10 * i) * S), holdMs: L }));
    const { rows, calls } = await sql.begin(async (tx) => {
      const ids: string[] = [];
      for (const r of [...phone, ...compositor]) ids.push((await write(tx, a.orgId, a.fixtureIds[0]!, r)).momentId);
      await tx`set local track_functions = 'pl'`;
      await tx`select set_config('app.current_org', ${a.orgId}, true)`;
      await tx`set local role app_user`;
      const got = await tx<{ credited_ms: number; counts_as_shown: boolean }[]>`
        select credited_ms, counts_as_shown from sponsor_airings_credited where org_id = ${a.orgId} and moment_id in ${tx(ids)}`;
      await tx`reset role`;
      const [stat] = await tx<{ calls: number }[]>`
        select coalesce(sum(calls), 0)::int as calls from pg_stat_xact_user_functions
         where funcname = 'sponsor_live_window' and schemaname = current_schema()`;
      return { rows: got, calls: stat!.calls };
    });
    // The read itself is right: every span is 6 s inside S's window (phone) or whole (compositor).
    expect(rows.map((r) => [r.credited_ms, r.counts_as_shown]), "rows read").toEqual(Array.from({ length: 9 }, () => [6_000, true]));
    expect(phone.length, "phone rows read").toBe(6);
    expect(new Set(phone.map((r) => r.session)).size, "premise: each phone row its own session").toBe(phone.length);
    expect(calls, "window calls: at least one (a window was read)").toBeGreaterThanOrEqual(1);
    expect(calls, "window calls: at most one per phone row").toBeLessThanOrEqual(phone.length);
  });
});

// T6 review m2: a showing's verdict is the credited view's own word, and the report reads it through `airingVerdictOf`, which
// refuses any other word - so a later migration that redefines the view with a new word would fail the WHOLE report, not one
// card. The words are therefore pinned against the LIVE view, by its name (`pg_get_viewdef`), never against one migration
// file: whichever delta last defined `sponsor_airings_credited` is what this reads.
describe.skipIf(!HAS_DB)("sponsor_airings_credited - its verdict words, read from the live view", () => {
  it("the view's verdict case names exactly AIRING_VERDICTS, and airingVerdictOf admits each (counted)", async () => {
    const [row] = await sql<{ def: string }[]>`select pg_get_viewdef('sponsor_airings_credited'::regclass, true) as def`;
    const def = row!.def;
    const end = def.search(/\bEND\s+AS\s+verdict\b/i);
    expect(end, "premise: the live view names a verdict column").toBeGreaterThan(-1);
    // The verdict's own CASE: from the last CASE that opens before `END AS verdict` (the view's cases do not nest).
    const head = def.slice(0, end);
    const verdictCase = head.slice(head.search(/\bCASE\b(?![\s\S]*\bCASE\b)/i));
    const words = [...verdictCase.matchAll(/\b(?:THEN|ELSE)\s+'([a-z_]+)'/gi)].map((m) => m[1]!);
    expect(new Set(words).size, "the view names four verdicts").toBe(4);
    expect([...new Set(words)].sort()).toEqual([...AIRING_VERDICTS].sort());
    let checked = 0;
    for (const w of new Set(words)) {
      expect(airingVerdictOf(w)).toBe(w);
      checked++;
    }
    expect(checked).toBe(AIRING_VERDICTS.length);
  });
});
