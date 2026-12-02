// W6 app PR B, Task 5 (X-DE-11 <- RB6-G6, G8, G11; X-DE-12 <- RB6-G7, G10; X-DE-15 <- RB6-F9, F10; X-CH-9 <- RB6-C2, C3, C4; owner rulings 293,
// 298; design §4.2): the double-elimination grand-final reset row is SEATED IF AND ONLY IF it is owed, and that is a STORED fact one writer
// (`settleReset`) decides - never a derivation each reader repeats. An unneeded reset is PR A's stored-void row (`abandoned`, no outcome, no
// seats, no event); every reader (the completion read, the open count, `unsettledCount`, auto-advance, Complete's guard) reads that row.
//
// EXPECTED VALUES come from the rulebook's oracle in `packages/reference` - `resetOwedRB6`, `stageCompleteRB6`, `gf1AfterForfeitRB6`,
// `loserDropsRB6` - and from rows this file reads BEFORE the step under test, never from the code under test. Who the WB and LB champions
// are is read off the stored outcomes of the two lanes' last lines; which of GF1's seats is home is never assumed.
//
// Sports: badminton carries the bracket cases (the reset reads no sport field); the sequence's first three steps run over the WHOLE registry
// through the sport-blind door (`core.forfeit`, one loss in a double elimination), and a HELD level result in GF1 (cricket's abandon, football's
// level full time) is its own named case.
//
// MARKED, owed to later tasks: the setting flip's void (Task 9). Task 6 added the public champion as the sixth reader; Task 8 (X-CH-10) added the joint-winners
// column (which match of the deciding pair is OFFERED the ruling, `expectJointOffered`) and opened the joint door, so the shapes table's joint row now goes through
// `declareJointWinners` like the vacant row goes through its Withdraw door (Task 5b): no row of the table is written by the rig.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-reset-row.test.ts
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

// The sixth reader of the shapes table (Task 6) is the public champion, which reads through `getPublicDivision`'s data cache.
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

import { builtinModules } from "@seazn/engine/sports";
import { appendEvent } from "@/server/engine-db";
import { forEachSportAsync } from "@seazn/engine/testkit";
import { sql, withTenant } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { RESET_EXT_KEY, resetRowForm, type ResetRowForm } from "@/lib/reset-row";
import { jointWinnersOffered, type JointWinnersFixture } from "@/lib/joint-winners";
import { bracketStageIsDecided } from "@/server/engine-db/competition";
import { settleReset } from "@/server/engine-db/competition/reset-row";
import { divisionTitle, type DivisionTitle } from "@/server/public-site/champion";
import { getPublicDivision } from "@/server/public-site/data";
import { hasActiveAbandonSql } from "@/server/engine-db/recorded-abandon";
import { stageOpenCount } from "@/server/engine-db/stage-open-count";
import { bracketAwaitsCompletion, openStageState, unsettledCount, type OpenStageFixtureRow, type StageFinalsRow } from "@/server/engine-db/stage-finals";
import { declaredVariant, legacyAbandon, seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { fixtureRow, heldFootball, playBadminton, post, rowsOf, seatOf, tip, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import {
  GF1_STATES,
  RESET_SETTINGS,
  gf1AfterForfeitRB6,
  loserDropsRB6,
  resetOwedRB6,
  stageCompleteRB6,
  type Gf1State,
  type ResetSetting,
} from "../../../../../../packages/reference/src/index.ts";
import { maybeAutoAdvance, scoreEvent } from "../scoring";
import { declareJointWinners } from "../joint-winners";
import { completeStage, loadBracketFixtures, patchDoubleElimStage, rebuildStageFixtures, undecidedBracketFixtures } from "../stages";
import { resolveBracketSeats } from "../stages/bracket-seats";
import { withdrawEntrantCascade } from "../withdrawal";
import { createEntrants, patchEntrant } from "../entrants";
import { resnapshotFixtureConfig } from "../admin-fixture-config";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const BYE = "bracket.slot.bye";

// ─── the rig ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The labels the generator wrote on a stage's reset row ("Winner of GF1" / "Loser of GF1"), read BEFORE any play: what "labels as generated" means. */
const GENERATED_LABELS = new Map<string, { home: unknown; away: unknown }>();
const scene = async (n: number, reset = true) => {
  const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: n, stageConfig: { bracketReset: reset } });
  if (reset) {
    const r = await resetNow(s.stageId);
    GENERATED_LABELS.set(s.stageId, { home: r.homeLabel, away: r.awayLabel });
  }
  return s;
};
type Scene = Awaited<ReturnType<typeof scene>>;

const byKey = (rows: readonly FixtureRow[], key: string): FixtureRow => {
  const r = rows.find((x) => x.ext_key === key);
  if (r === undefined) throw new Error(`rig: no line ${key}`);
  return r;
};
/** The highest-numbered line of a lane: the WB final / the LB final (rounds number sparsely, so the round, never the position). */
const laneFinal = (rows: readonly FixtureRow[], prefix: "wb-" | "lb-"): FixtureRow => {
  const lane = rows.filter((r) => r.ext_key?.startsWith(prefix));
  if (lane.length === 0) throw new Error(`rig: no ${prefix} lane`);
  return [...lane].sort((a, b) => b.round_no - a.round_no || b.seq_in_round - a.seq_in_round)[0]!;
};

/** Play every seated, scheduled line `pick` accepts until none is left (home wins). */
async function playRows(auth: AuthCtx, stageId: string, pick: (r: FixtureRow) => boolean): Promise<number> {
  let played = 0;
  for (let guard = 0; guard < 80; guard++) {
    const next = (await rowsOf(stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && pick(r));
    if (next === undefined) return played;
    await playBadminton(auth, next.id, true);
    played++;
  }
  throw new Error("rig: the bracket did not finish in 80 lines");
}
const notGfOrReset = (r: FixtureRow) => r.ext_key !== "gf" && r.ext_key !== RESET_EXT_KEY;
const playToGf1 = (s: Scene) => playRows(s.auth, s.stageId, notGfOrReset);

/** The two grand finalists as the rulebook names them: the WB champion won the WB final, the LB champion the LB final (n >= 3). */
async function champions(stageId: string): Promise<{ wb: string; lb: string }> {
  const rows = await rowsOf(stageId);
  const wb = laneFinal(rows, "wb-").outcome?.winner;
  const lb = laneFinal(rows, "lb-").outcome?.winner;
  if (wb === undefined || lb === undefined) throw new Error("rig: the lanes' last lines are not decided");
  return { wb, lb };
}

/** Decide GF1 by play for the WB champion or the LB champion - found by identity, never by which seat is home. */
async function decideGf1(s: Scene, who: "wb" | "lb"): Promise<void> {
  const rows = await rowsOf(s.stageId);
  const gf = byKey(rows, "gf");
  const target = (await champions(s.stageId))[who];
  await playBadminton(s.auth, gf.id, gf.home_entrant_id === target);
}

interface Ev {
  id: string;
  type: string;
}
/** The events the fold reads: neither a void nor voided. */
const activeEvents = (fixtureId: string) =>
  sql<Ev[]>`
    select e.id, e.type from score_events e
     where e.fixture_id = ${fixtureId} and e.type <> 'core.void'
       and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
     order by e.seq`;
/** Take back the newest live event (the console's Take back). */
async function undoLast(auth: AuthCtx, fixtureId: string): Promise<void> {
  const last = (await activeEvents(fixtureId)).at(-1);
  if (last === undefined) throw new Error(`rig: ${fixtureId} has no live event to take back`);
  await post(auth, fixtureId, "core.void", { event_id: last.id });
}
/** An Undo of the line entirely: every live event voided, newest first. */
async function undoAll(auth: AuthCtx, fixtureId: string): Promise<number> {
  let n = 0;
  for (; (await activeEvents(fixtureId)).length > 0; n++) await undoLast(auth, fixtureId);
  return n;
}

/** The reset row as stored, with the slot it holds and its row version (`xmin` moves on ANY update, so an unchanged value proves no write). */
interface ResetState {
  id: string;
  status: string;
  outcome: unknown;
  home: string | null;
  away: string | null;
  homeLabel: { key?: string } | null;
  awayLabel: { key?: string } | null;
  scheduledAt: string | null;
  courtId: string | null;
  venueId: string | null;
  locked: boolean;
  xmin: string;
  events: number;
}
async function resetNow(stageId: string): Promise<ResetState> {
  const [r] = await sql<ResetState[]>`
    select f.id, f.status, f.outcome, f.home_entrant_id as home, f.away_entrant_id as away,
           f.home_slot_label as "homeLabel", f.away_slot_label as "awayLabel",
           f.scheduled_at::text as "scheduledAt", f.court_id as "courtId", f.venue_id as "venueId",
           f.schedule_locked as locked, f.xmin::text as xmin,
           (select count(*)::int from score_events e where e.fixture_id = f.id) as events
      from fixtures f where f.stage_id = ${stageId} and f.ext_key = ${RESET_EXT_KEY}`;
  if (r === undefined) throw new Error("rig: the stage has no gf-reset row");
  return r;
}
const formOf = (r: ResetState): ResetRowForm =>
  resetRowForm({ status: r.status, outcome: r.outcome, home_entrant_id: r.home, away_entrant_id: r.away });
const slotOf = (r: ResetState) => [r.scheduledAt, r.courtId, r.venueId, r.locked] as const;
const NO_SLOT = [null, null, null, false] as const;

/** Give the reset a time, a venue and a court, pinned: the slot RB6-G8 lets an "if needed" row hold. Returns what it was given. */
async function giveSlot(s: Scene): Promise<ResetState> {
  const [v] = await sql<{ id: string }[]>`insert into venues (org_id, name, address) values (${s.auth.orgId}, 'Main Arena', '12 Court Road') returning id`;
  const [c] = await sql<{ id: string }[]>`insert into courts (venue_id, org_id, name) values (${v!.id}, ${s.auth.orgId}, 'Court 1') returning id`;
  const reset = await resetNow(s.stageId);
  await sql`update fixtures set scheduled_at = '2031-01-15T10:00:00Z', court_id = ${c!.id}, venue_id = ${v!.id}, schedule_locked = true where id = ${reset.id}`;
  const given = await resetNow(s.stageId);
  expect(slotOf(given), "rig: the reset holds a slot").not.toEqual(NO_SLOT);
  return given;
}

const settle = (s: Scene) => withTenant(s.auth.orgId, (tx) => settleReset(tx, s.stageId));
const stageStatus = async (stageId: string) => (await sql<{ status: string }[]>`select status from stages where id = ${stageId}`)[0]!.status;
const advances = async (divisionId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${divisionId} and type = 'stage_auto_advanced'`)[0]!.n;

/** The row shapes the desk's readers select (`StageFinalsRow` plus what tells a bracket's final). */
async function finalsRows(stageId: string): Promise<(StageFinalsRow & OpenStageFixtureRow)[]> {
  return sql<(StageFinalsRow & OpenStageFixtureRow)[]>`
    select f.status, f.outcome, f.ext_key, f.winner_to_fixture, f.home_entrant_id, f.away_entrant_id, f.home_slot_label, f.away_slot_label,
           ${hasActiveAbandonSql(sql, "f")} as has_active_abandon,
           ${hasActiveAbandonSql(sql, "f", { expunge: true })} as expunged,
           ${hasActiveAbandonSql(sql, "f", { noResult: true })} as no_result
      from fixtures f where f.stage_id = ${stageId}`;
}

/** What each reader that decides "is anything left" answers right now. */
async function readers(s: Scene) {
  return {
    decided: await sql.begin((tx) => bracketStageIsDecided(tx as never, s.stageId)),
    open: await sql.begin((tx) => stageOpenCount(tx as never, s.stageId, "double_elim")),
    unsettled: unsettledCount("double_elim", await finalsRows(s.stageId)),
    guard: await sql.begin((tx) => undecidedBracketFixtures(tx as never, s.stageId)),
  };
}

/** The rulebook's answer for one setting x one GF1 state: whether the stage is complete, whether the reset is owed, how many lines are left, the
 *  reset row's form (null: the stage has no reset row) and how many seats the reset holds. `open` counts the lines the stage still waits on: GF1 and
 *  its reset while GF1 is unsettled; the owed reset alone once GF1 is settled and earned it; none otherwise. */
function expectedFor(setting: ResetSetting, state: Gf1State) {
  const hasReset = setting === "reset_if_needed";
  const complete = stageCompleteRB6(setting, state, "unplayed");
  const owed = resetOwedRB6(setting, state);
  const open = complete ? 0 : owed ? 1 : 1 + (hasReset ? 1 : 0);
  const form: ResetRowForm | null = !hasReset ? null : owed ? "owed" : state === "unsettled" ? "if_needed" : "not_owed";
  return { hasReset, complete, owed, open, form, seats: owed ? 2 : 0 };
}

/** An unseated reset (void or "if needed") reads its open seats as the generator labelled them - never empty, never a bye label. */
function expectGeneratedLabels(s: Scene, reset: ResetState, label: string): void {
  const want = GENERATED_LABELS.get(s.stageId);
  expect(want, `${label}: rig - the generated labels were captured`).toBeDefined();
  expect({ home: reset.homeLabel, away: reset.awayLabel }, `${label}: the open seats are labelled as generated`).toEqual(want);
}

/** Assert every reader against the rulebook's answer for (setting, state), and the reset row against its form. Returns the number of readers asserted. */
async function expectState(s: Scene, setting: ResetSetting, state: Gf1State, label: string): Promise<number> {
  const want = expectedFor(setting, state);
  const got = await readers(s);
  expect(got.decided, `${label}: the completion read`).toBe(want.complete);
  expect(got.open, `${label}: the open count`).toBe(want.open);
  expect(got.unsettled, `${label}: unsettledCount`).toBe(want.open);
  expect(got.guard.length, `${label}: Complete's guard lists ${JSON.stringify(got.guard)}`).toBe(want.open);
  if (want.hasReset) {
    const reset = await resetNow(s.stageId);
    expect(formOf(reset), `${label}: the reset row's form`).toBe(want.form);
    expect([reset.home, reset.away].filter((x) => x !== null).length, `${label}: the reset is seated iff it is owed`).toBe(want.seats);
    if (want.form === "not_owed") expect([reset.events, reset.outcome], `${label}: a void reset holds no event and no result`).toEqual([0, null]);
    if (want.form === "not_owed" || want.form === "if_needed") expectGeneratedLabels(s, reset, label);
  }
  return 4;
}

/** W6 app PR B, Task 8 (X-CH-10 <- RB6-C5): the joint-winners column of a state - which of the deciding pair (`is_final` rows: GF1 and its reset) the shared predicate OFFERS
 *  the ruling on, read off the stored rows. The expected answer is the rulebook's: the deciding match is GF1 while it is unsettled, the reset once the rulebook says it
 *  is owed (`resetOwedRB6`), and nothing once the title is settled - never the product's own predicate. Returns 1 (one reader asserted). */
async function expectJointOffered(s: Scene, setting: ResetSetting, state: Gf1State, label: string): Promise<number> {
  const finals = await sql<(JointWinnersFixture & { ext_key: string | null })[]>`
    select f.ext_key, f.is_final, f.third_place, f.status, f.home_entrant_id, f.away_entrant_id, f.joint_winners_at::text as joint_winners_at
      from fixtures f where f.stage_id = ${s.stageId} and f.is_final`;
  expect(finals.length, `${label}: the deciding pair read (GF1${setting === "reset_if_needed" ? " and its reset" : ""})`).toBe(setting === "reset_if_needed" ? 2 : 1);
  const offered = finals.filter(jointWinnersOffered).map((f) => f.ext_key);
  const want = state === "unsettled" ? ["gf"] : expectedFor(setting, state).owed ? [RESET_EXT_KEY] : [];
  expect(offered, `${label}: the ruling is offered on`).toEqual(want);
  return 1;
}

/** W6 app PR B, Task 6 (X-CH-9): the SIXTH reader of a state - the public champion, read the way the live page, its OG card and the hub's Table tab read it
 *  (`divisionTitle` over `getPublicDivision`). Its expected title is the rulebook's (RB6-C2, C4, C5, G11) for the state, never the product's: withheld while GF1 is
 *  unsettled or the reset it earned is owed (`expectedFor(...).owed`, from `resetOwedRB6`); otherwise the title the state wears - the WB champion, the LB
 *  champion, both finalists (joint) or nobody (vacant) - with who the finalists are read off the stored outcomes of the two lanes' last lines BEFORE the read. */
async function expectedTitleFor(s: Scene, setting: ResetSetting, state: Gf1State): Promise<DivisionTitle | null> {
  if (state === "unsettled" || expectedFor(setting, state).owed) return null;
  if (state === "bye_no_wb_champion") {
    const gf = byKey(await rowsOf(s.stageId), "gf");
    const sole = [gf.home_entrant_id, gf.away_entrant_id].filter((x): x is string => x !== null);
    expect(sole.length, "rig: a bye GF1 holds ONE seat").toBe(1);
    return { kind: "champion", champion: sole[0]! };
  }
  const { wb, lb } = await champions(s.stageId);
  switch (state) {
    case "wb_won":
      return { kind: "champion", champion: wb };
    case "lb_won": // reaches here only with the reset setting off (no reset to play): the LB champion won the one grand final
    case "walkover_over_out_finalist": // the WB champion is out: GF1 went to the finalist still in
      return { kind: "champion", champion: lb };
    case "joint":
      return { kind: "joint", winners: [wb, lb].sort() as [string, string] };
    case "vacant":
      return { kind: "vacant" };
  }
}
/** The public champion of the stage as the live page's input reads it (the surface that withheld every not-owed shape before Task 6). Returns readers asserted. */
async function expectPublicTitle(s: Scene, setting: ResetSetting, state: Gf1State, label: string): Promise<number> {
  const want = await expectedTitleFor(s, setting, state);
  const [slugs] = await sql<{ org: string; comp: string; div: string }[]>`
    select o.slug as org, c.slug as comp, d.slug as div from divisions d
      join competitions c on c.id = d.competition_id join organizations o on o.id = d.org_id where d.id = ${s.divisionId}`;
  await sql`update competitions set visibility = 'public' where id = ${s.competitionId}`;
  const data = await getPublicDivision(slugs!.org, slugs!.comp, slugs!.div);
  expect(data, `${label}: the public division reads`).not.toBeNull();
  const got = divisionTitle(data!.stages, data!.fixtures, data!.standings, data!.pools);
  const sortedJoint = (t: DivisionTitle | null) => (t?.kind === "joint" ? { kind: "joint", winners: [...t.winners].sort() } : t);
  expect(sortedJoint(got), `${label}: the public champion`).toEqual(sortedJoint(want));
  return 1;
}

// ─── X-DE-11: the reset's sequence ─────────────────────────────────────────────────────────────────────────────────────

describe("W6 T5: the reset row is written once and seated only when owed", () => {
  it.skipIf(!HAS_DB)("X-DE-11 the reset's sequence: six steps, the row, its seats, its slot and the readers after every one", async () => {
    // differential: today after step 1 the row stays scheduled and SEATED (the fill has no status guard) and only two read-time derivations hide it
    const s = await scene(4);
    await playToGf1(s);
    const ch = await champions(s.stageId);
    const gf = byKey(await rowsOf(s.stageId), "gf");
    const generated = await resetNow(s.stageId);
    expect(formOf(generated), "premise: the reset starts as an 'if needed' row").toBe("if_needed");
    expect(generated.homeLabel?.key ?? null, "premise: the generator labelled the open seats").not.toBeNull();
    const given = await giveSlot(s);
    const spy = vi.spyOn(await import("@/server/engine-db/competition/reset-row"), "settleReset");
    let steps = 0;
    let readersChecked = 0;
    let offeredChecked = 0;
    try {
      // 1. GF1 decided for the WB champion -> the reset is void, unseated, its slot released and reported once.
      await decideGf1(s, "wb");
      let r = await resetNow(s.stageId);
      expect([r.status, r.outcome, r.home, r.away], "step 1: the unneeded reset is a stored void").toEqual(["abandoned", null, null, null]);
      expect(slotOf(r), "step 1: the slot it held is released").toEqual(NO_SLOT);
      expect(r.events, "step 1: no event on a void row").toBe(0);
      readersChecked += await expectState(s, "reset_if_needed", "wb_won", "step 1");
      offeredChecked += await expectJointOffered(s, "reset_if_needed", "wb_won", "step 1");
      const afterStep1 = (await Promise.all(spy.mock.results.map((x) => x.value))) as Awaited<ReturnType<typeof settle>>[];
      expect(afterStep1.filter((x) => x.releasedSlot !== null).map((x) => x.releasedSlot), "step 1: the released slot is reported exactly once").toEqual([{ fixtureId: given.id }]);
      steps++;

      // 2. GF1 taken back -> "if needed" again: scheduled, unseated, labels as generated, NO slot (revived silently).
      await undoAll(s.auth, gf.id);
      r = await resetNow(s.stageId);
      expect([r.status, r.outcome, r.home, r.away], "step 2: 'if needed'").toEqual(["scheduled", null, null, null]);
      expect([r.homeLabel, r.awayLabel], "step 2: the open seats read as generated").toEqual([generated.homeLabel, generated.awayLabel]);
      expect(slotOf(r), "step 2: revived with no slot").toEqual(NO_SLOT);
      readersChecked += await expectState(s, "reset_if_needed", "unsettled", "step 2");
      offeredChecked += await expectJointOffered(s, "reset_if_needed", "unsettled", "step 2");
      steps++;

      // 3. GF1 decided for the LB champion -> the reset is owed: both finalists, seated at GF1's own edges; one line open; Complete does nothing.
      await decideGf1(s, "lb");
      r = await resetNow(s.stageId);
      const gfNow = byKey(await rowsOf(s.stageId), "gf");
      const resetRow = byKey(await rowsOf(s.stageId), RESET_EXT_KEY);
      expect(r.status, "step 3: owed, so scheduled").toBe("scheduled");
      expect(seatOf(resetRow, gfNow.winner_to_slot), "step 3: GF1's winner (the LB champion) sits at GF1's winner edge").toBe(ch.lb);
      expect(seatOf(resetRow, gfNow.loser_to_slot), "step 3: GF1's loser (the WB champion) sits at GF1's loser edge").toBe(ch.wb);
      readersChecked += await expectState(s, "reset_if_needed", "lb_won", "step 3");
      offeredChecked += await expectJointOffered(s, "reset_if_needed", "lb_won", "step 3");
      const events = await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${s.divisionId}`;
      expect((await completeStage(s.auth, s.stageId)).completed, "step 3: an owed, unplayed reset keeps the stage open").toBe(false);
      expect((await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${s.divisionId}`)[0]!.n, "step 3: Complete wrote nothing").toBe(events[0]!.n);
      steps++;

      // 4. GF1 taken back again -> "if needed", both seats empty.
      await undoAll(s.auth, gf.id);
      r = await resetNow(s.stageId);
      expect([r.status, r.outcome, r.home, r.away], "step 4: 'if needed' again").toEqual(["scheduled", null, null, null]);
      expect([r.homeLabel, r.awayLabel], "step 4: the open seats read as generated").toEqual([generated.homeLabel, generated.awayLabel]);
      readersChecked += await expectState(s, "reset_if_needed", "unsettled", "step 4");
      offeredChecked += await expectJointOffered(s, "reset_if_needed", "unsettled", "step 4");
      steps++;

      // 5. Step 1 again (the reset given a slot first, so there is one to release), then a same-winner score fix: nothing changes.
      await sql`update fixtures set scheduled_at = ${given.scheduledAt}, court_id = ${given.courtId}, venue_id = ${given.venueId}, schedule_locked = true where id = ${r.id}`;
      const seen = spy.mock.results.length;
      await decideGf1(s, "wb");
      r = await resetNow(s.stageId);
      expect([r.status, r.home, r.away, slotOf(r)], "step 5: void again, slot released again").toEqual(["abandoned", null, null, NO_SLOT]);
      // The console's Correct (R55, `replaces_event_id`): the void and its replacement are ONE write - the deciding game replayed with the SAME winner
      // and another score, so GF1 is never undecided between the two.
      const decidingGame = (await activeEvents(gf.id)).filter((e) => e.type === "badminton.game.summary").at(-1)!;
      const before = await resetNow(s.stageId);
      await scoreEvent(s.auth, gf.id, {
        expected_seq: await tip(gf.id),
        type: "badminton.game.summary",
        payload: gf.home_entrant_id === ch.wb ? { home: 21, away: 3 } : { home: 3, away: 21 },
        replaces_event_id: decidingGame.id,
      } as never);
      expect(byKey(await rowsOf(s.stageId), "gf").status, "step 5: premise - the corrected GF1 is still decided").toBe("decided");
      const afterFix = await resetNow(s.stageId);
      expect(afterFix.status, "step 5: the winner is unchanged, so the reset is still void").toBe("abandoned");
      // The row's STATE is unchanged. (Its row version may move: a re-decision's own cascade fills the grand final's two edges into the void row, which has
      // no status guard by design - a correction from not-owed to owed needs the fill to seat it - and `settleReset` unseats it again in the same pass.)
      const stateOf = (r: typeof before) => ({ ...r, xmin: undefined });
      expect(stateOf(afterFix), "step 5: the score fix leaves the reset exactly the stored void it was").toEqual(stateOf(before));
      const writes = (await Promise.all(spy.mock.results.slice(seen).map((x) => x.value))) as Awaited<ReturnType<typeof settle>>[];
      expect(writes.length, "step 5: settleReset ran after GF1's decision and again after the correction").toBeGreaterThanOrEqual(2);
      expect(writes.filter((x) => x.releasedSlot !== null).length, "step 5: the slot is reported released exactly once across the writes").toBe(1);
      readersChecked += await expectState(s, "reset_if_needed", "wb_won", "step 5");
      offeredChecked += await expectJointOffered(s, "reset_if_needed", "wb_won", "step 5");
      steps++;

      // 6. A GF1 walkover over an out finalist (the WB champion withdrawn), then reversed (the walkover voided, the entrant reinstated):
      //    the row ends "if needed", whatever the release plan revived.
      await undoAll(s.auth, gf.id);
      await withdrawEntrantCascade(s.auth, ch.wb, {});
      r = await resetNow(s.stageId);
      expect([r.status, r.home, r.away], "step 6: a walkover over an out finalist owes no reset").toEqual(["abandoned", null, null]);
      readersChecked += await expectState(s, "reset_if_needed", "walkover_over_out_finalist", "step 6 (walked over)");
      offeredChecked += await expectJointOffered(s, "reset_if_needed", "walkover_over_out_finalist", "step 6 (walked over)");
      const walkover = (await activeEvents(gf.id)).at(-1)!;
      expect(walkover.type, "premise: the walkover is a core.forfeit").toBe("core.forfeit");
      await post(s.auth, gf.id, "core.void", { event_id: walkover.id });
      await patchEntrant(s.auth, ch.wb, { status: "registered" });
      r = await resetNow(s.stageId);
      expect([r.status, r.outcome, r.home, r.away], "step 6: reversed, the reset is 'if needed' again").toEqual(["scheduled", null, null, null]);
      readersChecked += await expectState(s, "reset_if_needed", "unsettled", "step 6 (reversed)");
      offeredChecked += await expectJointOffered(s, "reset_if_needed", "unsettled", "step 6 (reversed)");
      steps++;
    } finally {
      spy.mockRestore();
    }
    expect(steps, "steps checked").toBe(6);
    expect(readersChecked, "readers asserted: 4 per state, 7 states (the six steps, step 6 twice)").toBe(28);
    expect(offeredChecked, "the joint-winners column read after every one of those 7 states (X-CH-10): GF1 while unsettled (steps 2, 4, 6 reversed), the reset once owed (step 3), nothing else").toBe(7);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-11 a re-freeze that un-decides GF1 revives the void reset (the refreeze call site): the staff re-snapshot onto best of five", async () => {
    // differential: without the settle after the release in `refreezeFixture` the reset stays the stored void under an UNSETTLED grand final
    let cases = 0;
    for (const who of ["wb", "lb"] as const) {
      const s = await scene(4);
      await playToGf1(s);
      await decideGf1(s, who); // two straight games under best of three: decided
      const gf = byKey(await rowsOf(s.stageId), "gf");
      expect(gf.status, `${who}: premise - GF1 is decided by two games`).toBe("decided");
      const before = await resetNow(s.stageId);
      expect(formOf(before), `${who}: premise - the reset is ${who === "wb" ? "the stored void" : "owed and seated"}`).toBe(who === "wb" ? "not_owed" : "owed");
      // The live division format becomes best of five; two games no longer decide it.
      await sql`update divisions set config = coalesce(config, '{}'::jsonb) || ${sql.json({ bestOf: 5 } as never)} where id = ${s.divisionId}`;
      const [staff] = await sql<{ id: string }[]>`
        insert into users (email, display_name, is_staff, staff_role)
        values (${`staff-${randomUUID().slice(0, 8)}@example.test`}, 'Staff', true, 'superadmin') returning id`;
      await resnapshotFixtureConfig(staff!.id, gf.id, "the cup is best of five");
      const after = byKey(await rowsOf(s.stageId), "gf");
      expect(after.outcome, `${who}: the re-freeze un-decided GF1`).toBeNull();
      expect(await resetNow(s.stageId).then(formOf), `${who}: the reset is 'if needed' again`).toBe("if_needed");
      await expectState(s, "reset_if_needed", "unsettled", `${who}: after the re-freeze`);
      cases++;
    }
    expect(cases, "cases asserted").toBe(2);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-11 an 'if needed' reset keeps its slot; an owed one keeps it too (RB6-G8); only a not-owed one releases it", async () => {
    const owed = await scene(4);
    await playToGf1(owed);
    const given = await giveSlot(owed);
    expect(slotOf(await resetNow(owed.stageId)), "an 'if needed' reset keeps the slot while GF1 is unsettled").toEqual(slotOf(given));
    await decideGf1(owed, "lb");
    const kept = await resetNow(owed.stageId);
    expect([kept.status, slotOf(kept)], "an owed reset keeps its slot").toEqual(["scheduled", slotOf(given)]);
    const unneeded = await scene(4);
    await playToGf1(unneeded);
    await giveSlot(unneeded);
    await decideGf1(unneeded, "wb");
    expect(slotOf(await resetNow(unneeded.stageId)), "a not-owed one releases it").toEqual(NO_SLOT);
  }, 300_000);

  // ─── one table of GF1 shapes ─────────────────────────────────────────────────────────────────────────────────────────

  /** How each GF1 state is reached. `real` states go through the product's own doors, so the reset must already be settled when they return; a state with
   *  no door would be WRITTEN BY THE RIG and marked (none is left: Task 8 opened the joint door). The vacant title's door is Task 5b's: both finalists out (a
   *  Withdraw, then a Withdraw). `completes` marks the door that also completes the stage itself (the joint ruling does, after its commit): the auto-advance
   *  ask below then finds a finished stage and records no advance - the stage is complete without it. */
  const SHAPES: { state: Gf1State; n: number; real: boolean; completes?: boolean; mark?: string; drive: (s: Scene) => Promise<void> }[] = [
    { state: "unsettled", n: 4, real: true, drive: async (s) => void (await playToGf1(s)) },
    { state: "wb_won", n: 4, real: true, drive: async (s) => (await playToGf1(s), decideGf1(s, "wb")) },
    { state: "lb_won", n: 4, real: true, drive: async (s) => (await playToGf1(s), decideGf1(s, "lb")) },
    {
      state: "joint",
      n: 4,
      real: true,
      completes: true,
      drive: async (s) => {
        await playToGf1(s);
        const gf = byKey(await rowsOf(s.stageId), "gf");
        const done = await declareJointWinners(s.auth, gf.id);
        expect(done.stage_completed, "the joint door: the declaration completed the stage").toBe(true);
      },
    },
    {
      state: "vacant",
      n: 4,
      real: true,
      drive: async (s) => {
        await playToGf1(s);
        const ch = await champions(s.stageId);
        await withdrawEntrantCascade(s.auth, ch.wb, {});
        await withdrawEntrantCascade(s.auth, ch.lb, {});
        const gf = byKey(await rowsOf(s.stageId), "gf");
        expect([gf.status, gf.outcome], "the vacant title's door: GF1 is the departure double walkover").toEqual(["forfeited", { kind: "double_walkover" }]);
      },
    },
    {
      state: "walkover_over_out_finalist",
      n: 4,
      real: true,
      drive: async (s) => {
        await playToGf1(s);
        await withdrawEntrantCascade(s.auth, (await champions(s.stageId)).wb, {});
      },
    },
    { state: "bye_no_wb_champion", n: 8, real: true, drive: (s) => wbFinalDoubleWalkoverThenPlayOut(s) },
  ];

  /** n = 8: everything is played except the WB final and the last two LB rounds; the WB final is a recorded double walkover (RB6-F7); then the LB's
   *  last played line is decided, and the resolver settles the LB final and GF1 by byes in that write's transaction. */
  async function wbFinalDoubleWalkoverThenPlayOut(s: Scene): Promise<void> {
    const rows = await rowsOf(s.stageId);
    const wbFinal = laneFinal(rows, "wb-");
    const lbLast = laneFinal(rows, "lb-");
    const early = (r: FixtureRow) =>
      notGfOrReset(r) && r.id !== wbFinal.id && !(r.ext_key!.startsWith("lb-") && r.round_no >= lbLast.round_no - 1) && !(r.ext_key!.startsWith("wb-") && r.round_no >= wbFinal.round_no);
    await playRows(s.auth, s.stageId, early);
    const seated = await fixtureRow(wbFinal.id);
    expect([seated.home_entrant_id !== null, seated.away_entrant_id !== null], "rig: the WB final is seated").toEqual([true, true]);
    await post(s.auth, wbFinal.id, "core.forfeit", { by: "both", reason: "walkover" });
    await playRows(s.auth, s.stageId, notGfOrReset);
  }

  it.skipIf(!HAS_DB)("X-DE-11 one table of GF1 shapes: 7 states x 2 settings + n=5's void line, every reader and the reset row against the rulebook", async () => {
    expect(SHAPES.map((x) => x.state).sort(), "the table covers exactly the oracle's GF1 states").toEqual([...GF1_STATES].sort());
    let rows = 0;
    let readersChecked = 0;
    let advanced = 0;
    let completedByDoor = 0;
    let offeredChecked = 0;
    let titlesCrowned = 0;
    for (const setting of RESET_SETTINGS) {
      for (const shape of SHAPES) {
        const label = `${setting} x ${shape.state}${shape.mark ? ` [${shape.mark}]` : ""}`;
        const s = await scene(shape.n, setting === "reset_if_needed");
        await shape.drive(s);
        const want = expectedFor(setting, shape.state);
        if (want.hasReset && shape.real) {
          // The product's own doors settled the reset already: the explicit settle below must find nothing to do.
          const stored = await resetNow(s.stageId);
          expect(formOf(stored), `${label}: the real door left the reset in its form`).toBe(want.form);
          const second = await settle(s);
          expect(second.changed, `${label}: a second settle writes nothing`).toBe(false);
        } else if (want.hasReset) {
          const first = await settle(s);
          expect(first.form, `${label}: settleReset reports the form it left`).toBe(want.form);
          expect((await settle(s)).changed, `${label}: and a second settle writes nothing`).toBe(false);
        } else {
          const none = await settle(s);
          expect([none.resetFixtureId, none.form, none.changed], `${label}: no reset row, nothing to settle`).toEqual([null, null, false]);
        }
        readersChecked += await expectState(s, setting, shape.state, label);
        // the sixth reader (Task 6, X-CH-9): the public champion, from the stored reset
        readersChecked += await expectPublicTitle(s, setting, shape.state, label);
        titlesCrowned += (await expectedTitleFor(s, setting, shape.state)) === null ? 0 : 1;
        // the joint-winners column (Task 8): which match of the deciding pair is offered the ruling in this state
        offeredChecked += await expectJointOffered(s, setting, shape.state, label);
        // auto-advance, the fifth reader: with auto-progress on, one ask advances the stage iff the rulebook says it is complete - unless the door that
        // reached the state completed the stage itself (the joint ruling): then the stage is already complete before the ask and the ask records nothing.
        if (shape.completes === true) {
          expect(await stageStatus(s.stageId), `${label}: the door completed the stage before any ask`).toBe("complete");
          completedByDoor++;
        }
        await sql`update divisions set auto_progress = true where id = ${s.divisionId}`;
        await maybeAutoAdvance(s.auth, s.stageId, s.divisionId);
        expect(await stageStatus(s.stageId) === "complete", `${label}: auto-advance`).toBe(want.complete);
        expect(await advances(s.divisionId), `${label}: the ledger records the advance iff it happened`).toBe(want.complete && shape.completes !== true ? 1 : 0);
        readersChecked++;
        if (want.complete) advanced++;
        rows++;
      }
    }
    // The two rows with no reset question: n = 5's draw-dead void line (RB6-B3, E6), the reset on and off. Settled to every reader that counts lines.
    for (const setting of RESET_SETTINGS) {
      const s = await scene(5, setting === "reset_if_needed");
      const voids = (await rowsOf(s.stageId)).filter((r) => r.status === "abandoned" && r.outcome === null && r.ext_key !== RESET_EXT_KEY);
      expect(voids.length, `n=5 ${setting}: premise - the draw wrote a stored void line (LB 1.2)`).toBeGreaterThan(0);
      await playToGf1(s);
      await decideGf1(s, "wb");
      readersChecked += await expectState(s, setting, "wb_won", `n=5 ${setting}`);
      readersChecked += await expectPublicTitle(s, setting, "wb_won", `n=5 ${setting}`);
      rows++;
    }
    expect(rows, "rows asserted: 7 states x 2 settings + 2 void-line rows").toBe(16);
    // 6 readers per state row (the completion read, the open count, unsettledCount, Complete's guard, auto-advance, the public champion: Task 6 adds the sixth),
    // 5 per void-line row (no auto-advance question there)
    expect(readersChecked, "readers asserted: 6 x 14 state rows + 5 x 2 void-line rows").toBe(14 * 6 + 2 * 5);
    // the rulebook withholds the public title in exactly three of the 14 state rows: GF1 unsettled (both settings) and the reset the LB champion earned (reset on)
    expect(titlesCrowned, "titles crowned: 14 state rows less the 3 the rulebook withholds (anti-vacuity: some crown, some withhold)").toBe(14 - 3);
    expect(completedByDoor, "the joint rows (reset on and off) were completed by the door itself").toBe(2);
    expect(offeredChecked, "the joint-winners column read on every state row: 7 states x 2 settings").toBe(14);
    expect(advanced, "anti-vacuity: some rows advanced and some did not").toBeGreaterThan(0);
    expect(advanced, "anti-vacuity: and some did not").toBeLessThan(14);
  }, 1_800_000);

  // ─── the resolver never awards the reset ─────────────────────────────────────────────────────────────────────────────

  async function expectResetNeverAwarded(s: Scene, label: string): Promise<void> {
    const reset = await resetNow(s.stageId);
    expect([reset.status, reset.outcome, reset.home, reset.away], `${label}: the reset is the stored void - never forfeited, never a credited win`).toEqual(["abandoned", null, null, null]);
    expect([reset.homeLabel?.key, reset.awayLabel?.key].includes(BYE), `${label}: no bye label on either seat`).toBe(false);
    expect(reset.events, `${label}: no score event`).toBe(0);
    expect(formOf(reset)).toBe("not_owed");
  }

  it.skipIf(!HAS_DB)("X-DE-11 GF1 settled by the resolver never awards the reset (review focus 3): n=8 WB-final double walkover, then the LB line decides", async () => {
    // differential: today the resolver seats GF1's winner in the reset, stamps the other seat a bye and AWARDS the reset: the title is crowned there
    const s = await scene(8);
    await wbFinalDoubleWalkoverThenPlayOut(s);
    const rows = await rowsOf(s.stageId);
    const gf = byKey(rows, "gf");
    expect([gf.status, gf.outcome?.kind, gf.outcome?.reason], "premise: GF1 was settled by the resolver as a bye").toEqual(["forfeited", "award", "bye"]);
    await expectResetNeverAwarded(s, "n=8 route (a)");
    expect(resetOwedRB6("reset_if_needed", "bye_no_wb_champion"), "oracle: a bye owes no reset").toBe(false);
    const done = await completeStage(s.auth, s.stageId);
    expect(done.completed, "the stage completes over the void reset").toBe(true);
    expect((done.events[0] as { finalRanks: string[] }).finalRanks[0], "the champion is GF1's bye winner, not a reset winner").toBe(gf.outcome!.winner);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-11 GF1 settled by the resolver never awards the reset (review focus 3): the WB champion withdraws, then the LB final decides; and the withdrawal as the last write", async () => {
    // differential: same award of the reset as above, via the departed seat's stamp (RB6-C2)
    let routes = 0;
    for (const order of ["withdraw_then_lb_final", "lb_final_then_withdraw"] as const) {
      const s = await scene(4);
      const rows = await rowsOf(s.stageId);
      const lbFinal = laneFinal(rows, "lb-");
      await playRows(s.auth, s.stageId, (r) => notGfOrReset(r) && r.id !== lbFinal.id);
      const wb = laneFinal(await rowsOf(s.stageId), "wb-").outcome!.winner!;
      if (order === "withdraw_then_lb_final") {
        await withdrawEntrantCascade(s.auth, wb, {});
        expect((await resetNow(s.stageId)).status, `${order}: GF1 is not settled yet, so the reset is still 'if needed'`).toBe("scheduled");
        await playBadminton(s.auth, lbFinal.id, true);
      } else {
        await playBadminton(s.auth, lbFinal.id, true);
        await withdrawEntrantCascade(s.auth, wb, {});
      }
      const gf = byKey(await rowsOf(s.stageId), "gf");
      expect(gf.status, `${order}: premise - GF1 was walked over`).toBe("forfeited");
      expect(gf.outcome, `${order}: premise - to the LB champion, over the withdrawn WB champion`).toMatchObject({ kind: "award", loser: wb, reason: "withdrew" });
      await expectResetNeverAwarded(s, order);
      routes++;
    }
    expect(routes, "routes asserted").toBe(2);
  }, 600_000);

  // ─── a settled GF1 whose loser edge is killed (review Critical 1) ───────────────────────────────────────────────────

  it.skipIf(!HAS_DB)("X-DE-11 a settled GF1 whose loser edge is killed never awards the reset: two doors x two sides", async () => {
    // differential: today the resolver stamps the reset's open seat as a bye and awards the reset to GF1's winner
    let cases = 0;
    for (const door of ["disqualified forfeit", "withdrawal"] as const) {
      for (const side of ["wb", "lb"] as const) {
        const s = await scene(4);
        await playToGf1(s);
        const ch = await champions(s.stageId);
        const gf = byKey(await rowsOf(s.stageId), "gf");
        const out = ch[side];
        // the oracle's own state for each door: both reasons take the forfeiter out of the stage, so GF1 is a walkover over an out finalist
        const reason = door === "withdrawal" ? "withdrew" : "disqualified";
        expect(gf1AfterForfeitRB6(side === "wb" ? "wb_champion" : "lb_champion", reason), `${door} x ${side}: oracle`).toBe("walkover_over_out_finalist");
        expect(resetOwedRB6("reset_if_needed", "walkover_over_out_finalist")).toBe(false);
        if (door === "withdrawal") {
          await withdrawEntrantCascade(s.auth, out, {});
        } else {
          await post(s.auth, gf.id, "core.start");
          await post(s.auth, gf.id, "badminton.game.summary", gf.home_entrant_id === out ? { home: 21, away: 10 } : { home: 10, away: 21 });
          await post(s.auth, gf.id, "core.forfeit", { by: out, reason: "disqualified" });
        }
        const after = await fixtureRow(gf.id);
        expect(after.outcome, `${door} x ${side}: premise - GF1 settled as a forfeit by the out finalist`).toMatchObject({ kind: "award", loser: out });
        await expectResetNeverAwarded(s, `${door} x ${side}`);
        cases++;
      }
    }
    expect(cases, "cases asserted: 2 doors x 2 sides").toBe(4);
  }, 900_000);

  // ─── a lost settle (review Critical 2) ───────────────────────────────────────────────────────────────────────────────

  /** The state a lost `onDecided` leaves: GF1 decided, the reset written back to "if needed" (scheduled, no outcome, unseated). */
  async function loseTheSettle(s: Scene): Promise<void> {
    const reset = await resetNow(s.stageId);
    await sql`update fixtures set status = 'scheduled', outcome = null, home_entrant_id = null, away_entrant_id = null where id = ${reset.id}`;
  }

  it.skipIf(!HAS_DB)("X-DE-12 a stage whose onDecided settle was lost still completes: Complete repairs it, and the next ask the product makes repairs it too", async () => {
    // differential: with the settle in beforeBracketComplete the first case answers { completed: false } for ever
    let cases = 0;
    // (1) the WB champion won GF1 and the settle was lost: Complete settles the reset void and completes.
    const wbWon = await scene(4);
    await playToGf1(wbWon);
    await decideGf1(wbWon, "wb");
    await loseTheSettle(wbWon);
    expect(formOf(await resetNow(wbWon.stageId)), "premise: the lost settle left 'if needed' beside a decided GF1").toBe("if_needed");
    const done = await completeStage(wbWon.auth, wbWon.stageId);
    expect(done.completed, "Complete over a lost settle").toBe(true);
    expect(formOf(await resetNow(wbWon.stageId)), "the reset is the stored void now").toBe("not_owed");
    expect(await stageStatus(wbWon.stageId)).toBe("complete");
    cases++;
    // (2) the LB champion won GF1 and the settle was lost: Complete seats the reset, and answers not complete with one line open.
    const lbWon = await scene(4);
    await playToGf1(lbWon);
    await decideGf1(lbWon, "lb");
    await loseTheSettle(lbWon);
    expect((await completeStage(lbWon.auth, lbWon.stageId)).completed, "an owed reset: not complete").toBe(false);
    const seated = await resetNow(lbWon.stageId);
    expect([formOf(seated), (await readers(lbWon)).open], "Complete seated the reset: one line open").toEqual(["owed", 1]);
    cases++;
    // (3) auto-progress on: GF1's own result - the ask the product already makes - repairs it in the same call.
    const auto = await scene(4);
    await playToGf1(auto);
    await decideGf1(auto, "wb");
    await loseTheSettle(auto);
    await sql`update divisions set auto_progress = true where id = ${auto.divisionId}`;
    const gf = byKey(await rowsOf(auto.stageId), "gf");
    const decidingGame = (await activeEvents(gf.id)).filter((e) => e.type === "badminton.game.summary").at(-1)!;
    await post(auto.auth, gf.id, "core.void", { event_id: decidingGame.id });
    await post(auto.auth, gf.id, "badminton.game.summary", gf.home_entrant_id === (await champions(auto.stageId)).wb ? { home: 21, away: 7 } : { home: 7, away: 21 });
    expect(await stageStatus(auto.stageId), "the GF1 result repaired the reset and its own ask advanced the stage").toBe("complete");
    expect(formOf(await resetNow(auto.stageId))).toBe("not_owed");
    cases++;
    expect(cases, "cases asserted").toBe(3);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-12 an owed reset whose row is void is refused by the engine through the real read", async () => {
    // differential: today it completes and crowns GF1's winner
    const owed = await scene(4);
    await playToGf1(owed);
    await decideGf1(owed, "lb");
    const reset = await resetNow(owed.stageId);
    expect(formOf(reset), "premise: owed").toBe("owed");
    // Forced void behind the writer's back, in the one way the writer will not touch: a CANCELLED row (the engine reads it void; settleReset's writable set
    // is scheduled/abandoned rows only). An `abandoned` row would simply be repaired - it is settleReset's own void.
    await sql`update fixtures set status = 'cancelled' where id = ${reset.id}`;
    const { readBracketStage } = await import("@/server/engine-db/competition/bracket-stage");
    const { loadStageInputs } = await import("@/server/engine-db/competition/stage-inputs");
    const { completeBracketStage, isBracketStageComplete } = await import("@seazn/engine/competition");
    const read = await sql.begin(async (tx) => {
      const inputs = await loadStageInputs(tx as never, owed.stageId);
      const { bracketStage, bracketFixtures } = await readBracketStage(tx as never, inputs, owed.stageId);
      const void_ = bracketFixtures.find((bf) => bf.conditional === true);
      let refusal: { code?: string; data?: { reason?: string } } | null = null;
      try {
        completeBracketStage(bracketStage, bracketFixtures);
      } catch (err) {
        refusal = err as { code?: string; data?: { reason?: string } };
      }
      return { complete: isBracketStageComplete(bracketStage, bracketFixtures), status: void_?.status, refusal };
    });
    expect([read.status, read.complete], "the real read: the reset is conditional and void, and the bracket is not complete").toEqual(["void", false]);
    expect([read.refusal?.code, read.refusal?.data?.reason], "the engine's named refusal").toEqual(["STAGE_NOT_READY", "reset_owed"]);
    const events = (await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${owed.divisionId}`)[0]!.n;
    expect((await completeStage(owed.auth, owed.stageId)).completed, "Complete never completes and never crowns GF1's winner").toBe(false);
    expect((await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${owed.divisionId}`)[0]!.n).toBe(events);
    // the pair: the WB champion won -> completes
    const unneeded = await scene(4);
    await playToGf1(unneeded);
    await decideGf1(unneeded, "wb");
    expect((await completeStage(unneeded.auth, unneeded.stageId)).completed).toBe(true);
  }, 600_000);

  // ─── the writer's own contract ───────────────────────────────────────────────────────────────────────────────────────

  it.skipIf(!HAS_DB)("X-DE-11 a second settleReset writes nothing; a legitimate change still writes (both directions)", async () => {
    const s = await scene(4);
    await playToGf1(s);
    const given = await giveSlot(s);
    await decideGf1(s, "wb");
    const settled = await resetNow(s.stageId);
    const second = await settle(s);
    expect([second.changed, second.releasedSlot, second.form, second.resetFixtureId], "a second call: no change, no slot reported").toEqual([false, null, "not_owed", settled.id]);
    expect((await resetNow(s.stageId)).xmin, "no row version change").toBe(settled.xmin);
    // the lost settle: the first call writes and reports the slot it released, the second writes nothing
    await sql`update fixtures set status = 'scheduled', scheduled_at = ${given.scheduledAt}, court_id = ${given.courtId}, venue_id = ${given.venueId}, schedule_locked = true where id = ${settled.id}`;
    const first = await settle(s);
    expect([first.changed, first.releasedSlot, first.form], "the lost settle is repaired and its slot reported").toEqual([true, { fixtureId: settled.id }, "not_owed"]);
    const again = await settle(s);
    expect([again.changed, again.releasedSlot]).toEqual([false, null]);
    // and the other direction: taking GF1 back revives the row; a settle after it writes nothing more
    await undoAll(s.auth, byKey(await rowsOf(s.stageId), "gf").id);
    const revived = await resetNow(s.stageId);
    expect(formOf(revived)).toBe("if_needed");
    expect((await settle(s)).changed).toBe(false);
    expect((await resetNow(s.stageId)).xmin).toBe(revived.xmin);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-11 a stage with no reset row is left alone: the setting off, a knockout, an unknown stage", async () => {
    const off = await scene(4, false);
    const knock = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "knockout", entrants: 4 });
    let checked = 0;
    for (const [name, auth, stageId] of [
      ["the setting off", off.auth, off.stageId],
      ["a knockout", knock.auth, knock.stageId],
      ["an unknown stage", off.auth, randomUUID()],
    ] as const) {
      const r = await withTenant(auth.orgId, (tx) => settleReset(tx, stageId));
      expect(r, name).toEqual({ resetFixtureId: null, form: null, changed: false, releasedSlot: null });
      checked++;
    }
    expect(checked).toBe(3);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-DE-11 a reset row stored with conditional=false still reads conditional (the key is the durable fact)", async () => {
    let cases = 0;
    for (const who of ["wb", "lb"] as const) {
      const s = await scene(4);
      await sql`update fixtures set conditional = false where stage_id = ${s.stageId} and ext_key = ${RESET_EXT_KEY}`;
      await playToGf1(s);
      await decideGf1(s, who);
      const want = expectedFor("reset_if_needed", who === "wb" ? "wb_won" : "lb_won");
      expect(formOf(await resetNow(s.stageId)), `${who} won: the form`).toBe(want.form);
      expect((await readers(s)).decided, `${who} won: the completion read`).toBe(want.complete);
      cases++;
    }
    expect(cases).toBe(2);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-DE-11 the answer does not depend on which seat is home: GF1's two seats swapped by the rig", async () => {
    let cases = 0;
    for (const who of ["wb", "lb"] as const) {
      const s = await scene(4);
      await playToGf1(s);
      const gf = byKey(await rowsOf(s.stageId), "gf");
      await sql`update fixtures set home_entrant_id = ${gf.away_entrant_id}, away_entrant_id = ${gf.home_entrant_id} where id = ${gf.id}`;
      await decideGf1(s, who);
      const want = expectedFor("reset_if_needed", who === "wb" ? "wb_won" : "lb_won");
      const reset = await resetNow(s.stageId);
      expect([formOf(reset), [reset.home, reset.away].filter((x) => x !== null).length], `${who} won, seats swapped`).toEqual([want.form, want.seats]);
      expect((await readers(s)).decided).toBe(want.complete);
      cases++;
    }
    expect(cases).toBe(2);
  }, 300_000);

  // ─── forfeits in the grand final (X-DE-15) ───────────────────────────────────────────────────────────────────────────

  it.skipIf(!HAS_DB)("X-DE-15 a forfeit in GF1 is lane-agnostic: the WB champion's is one loss (the reset is owed), the LB champion's is its second; a forfeit in the reset is the second loss", async () => {
    let cases = 0;
    const walkover = async (s: Scene, by: "wb" | "lb") => {
      const gf = byKey(await rowsOf(s.stageId), "gf");
      await post(s.auth, gf.id, "core.forfeit", { by: (await champions(s.stageId))[by], reason: "walkover" });
    };
    // (1) the WB champion forfeits GF1, reset on: owed.
    const a = await scene(4);
    await playToGf1(a);
    await walkover(a, "wb");
    const stateA = gf1AfterForfeitRB6("wb_champion", "walkover");
    expect(stateA, "oracle: RB6-F9").toBe("lb_won");
    expect(formOf(await resetNow(a.stageId)), "WB forfeits, reset on: owed").toBe(expectedFor("reset_if_needed", stateA).form);
    cases++;
    // (2) the WB champion forfeits GF1, reset off: the LB champion is champion.
    const b = await scene(4, false);
    await playToGf1(b);
    await walkover(b, "wb");
    const doneB = await completeStage(b.auth, b.stageId);
    expect(doneB.completed, "no reset: the stage completes").toBe(true);
    expect((doneB.events[0] as { finalRanks: string[] }).finalRanks[0], "the LB champion is champion").toBe((await champions(b.stageId)).lb);
    cases++;
    // (3) the LB champion forfeits GF1, reset on: not owed, the WB champion is champion.
    const c = await scene(4);
    await playToGf1(c);
    await walkover(c, "lb");
    const stateC = gf1AfterForfeitRB6("lb_champion", "walkover");
    expect(stateC, "oracle: RB6-F9").toBe("wb_won");
    expect(formOf(await resetNow(c.stageId)), "LB forfeits, reset on: not owed").toBe(expectedFor("reset_if_needed", stateC).form);
    const doneC = await completeStage(c.auth, c.stageId);
    expect((doneC.events[0] as { finalRanks: string[] }).finalRanks[0], "the WB champion is champion").toBe((await champions(c.stageId)).wb);
    cases++;
    // (4) a forfeit in the reset is the forfeiter's second loss (RB6-F10): the WB champion forfeits GF1 and then the reset - out, runner-up.
    expect(loserDropsRB6("double_elim", "RESET", "walkover"), "oracle: the reset's loser is out").toBe("out");
    const reset = await resetNow(a.stageId);
    await post(a.auth, reset.id, "core.forfeit", { by: (await champions(a.stageId)).wb, reason: "walkover" });
    const doneA = await completeStage(a.auth, a.stageId);
    expect(doneA.completed).toBe(true);
    const ranks = (doneA.events[0] as { finalRanks: string[] }).finalRanks;
    expect([ranks[0], ranks[1]], "the LB champion wins the title; the forfeiter is runner-up, out at its second loss").toEqual([(await champions(a.stageId)).lb, (await champions(a.stageId)).wb]);
    cases++;
    expect(cases, "cases asserted").toBe(4);
  }, 900_000);

  it.skipIf(!HAS_DB)("X-CH-9 one finalist out between GF1 and an owed reset: the reset is a walkover (RB6-C3)", async () => {
    const s = await scene(4);
    await playToGf1(s);
    await decideGf1(s, "lb");
    const ch = await champions(s.stageId);
    expect(formOf(await resetNow(s.stageId)), "premise: owed").toBe("owed");
    await withdrawEntrantCascade(s.auth, ch.wb, {});
    const reset = await resetNow(s.stageId);
    expect([reset.status, reset.outcome], "the reset is walked over to the finalist still in").toMatchObject(["forfeited", { kind: "award", winner: ch.lb, loser: ch.wb, reason: "withdrew" }]);
    expect(formOf(reset)).toBe("played");
    const done = await completeStage(s.auth, s.stageId);
    expect(done.completed).toBe(true);
    expect((done.events[0] as { finalRanks: string[] }).finalRanks[0]).toBe(ch.lb);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-11 n = 2: the WB final's loser goes straight to GF1, and a forfeit in that WB final still leaves a GF1 to play", async () => {
    let cases = 0;
    for (const how of ["played", "walkover"] as const) {
      const s = await scene(2);
      const rows = await rowsOf(s.stageId);
      const wbFinal = byKey(rows, "wb-r0-i0");
      expect(rows.some((r) => r.ext_key?.startsWith("lb-")), "premise: n = 2 has no losers' bracket").toBe(false);
      if (how === "played") await playBadminton(s.auth, wbFinal.id, true);
      else {
        expect(loserDropsRB6("double_elim", "WB", "walkover"), "oracle: a walkover in the WB drops").toBe("drops");
        await post(s.auth, wbFinal.id, "core.forfeit", { by: wbFinal.away_entrant_id!, reason: "walkover" });
      }
      const after = await rowsOf(s.stageId);
      const decided = byKey(after, "wb-r0-i0");
      const gf = byKey(after, "gf");
      expect([gf.home_entrant_id, gf.away_entrant_id].filter((x) => x !== null).sort(), `${how}: GF1 holds both of the WB final's entrants`).toEqual(
        [wbFinal.home_entrant_id, wbFinal.away_entrant_id].sort(),
      );
      expect(seatOf(gf, decided.loser_to_slot), `${how}: the loser went straight to GF1 at the stored loser edge`).toBe(decided.outcome!.loser);
      expect(gf.status, `${how}: GF1 is still to play`).toBe("scheduled");
      expect(formOf(await resetNow(s.stageId)), `${how}: the reset waits ('if needed')`).toBe("if_needed");
      cases++;
    }
    expect(cases).toBe(2);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-DE-11 the desk's 'Final decided' row shows on a finished double elimination whose reset was not needed", async () => {
    let cases = 0;
    for (const who of ["wb", "lb"] as const) {
      const s = await scene(4);
      await playToGf1(s);
      await decideGf1(s, who);
      const rows = await finalsRows(s.stageId);
      const state = who === "wb" ? "wb_won" : "lb_won";
      const want = expectedFor("reset_if_needed", state);
      expect(bracketAwaitsCompletion("double_elim", rows), `${who} won GF1: nothing left but Complete iff the reset is not owed`).toBe(want.complete);
      // An owed, unplayed reset is the bracket's last line, so the desk still waits on a final (`final_pending`); nothing owed is the "Final decided" row.
      expect(openStageState("double_elim", rows).state, `${who} won GF1: the desk's row`).toBe(want.complete ? "final_decided" : "final_pending");
      cases++;
    }
    expect(cases).toBe(2);
  }, 300_000);

  // ─── no new auto-advance trigger ─────────────────────────────────────────────────────────────────────────────────────

  it.skipIf(!HAS_DB)("X-DE-11 settleReset adds no auto-advance trigger: the asks a write makes are the same whether or not the settle wrote", async () => {
    // PR A's pin "a No result recorded as the last open match leaves the stage running" (open-count-void.test.ts) is chess's and stays in that file;
    // the setting flip is Task 9's. Counted here: the asks (`stageOpenCount`, once per auto-advance ask) a take-back, a withdrawal and Complete's own
    // repair make with the reset ON (the settle writes) against the same route with the reset OFF (no row to settle).
    const openCount = await import("@/server/engine-db/stage-open-count");
    const asksOf = async (run: () => Promise<unknown>, stageId: string): Promise<number> => {
      const spy = vi.spyOn(openCount, "stageOpenCount");
      try {
        await run();
        return spy.mock.calls.filter((c) => c[1] === stageId).length;
      } finally {
        spy.mockRestore();
      }
    };
    const routes: Record<string, (reset: boolean) => Promise<number>> = {
      "take-back": async (reset) => {
        const s = await scene(4, reset);
        await playToGf1(s);
        await decideGf1(s, "lb");
        await sql`update divisions set auto_progress = true where id = ${s.divisionId}`;
        const gf = byKey(await rowsOf(s.stageId), "gf");
        const asks = await asksOf(() => undoLast(s.auth, gf.id), s.stageId);
        expect(await stageStatus(s.stageId), "take-back: the stage keeps running").toBe("active");
        return asks;
      },
      withdrawal: async (reset) => {
        const s = await scene(4, reset);
        await playToGf1(s);
        await sql`update divisions set auto_progress = true where id = ${s.divisionId}`;
        const wb = (await champions(s.stageId)).wb;
        return asksOf(() => withdrawEntrantCascade(s.auth, wb, {}), s.stageId);
      },
      "Complete's repair": async (reset) => {
        const s = await scene(4, reset);
        await playToGf1(s);
        await decideGf1(s, "wb");
        if (reset) await loseTheSettle(s);
        await sql`update divisions set auto_progress = true where id = ${s.divisionId}`;
        const asks = await asksOf(() => completeStage(s.auth, s.stageId), s.stageId);
        expect(await stageStatus(s.stageId), "Complete's repair: the stage completed").toBe("complete");
        return asks;
      },
      // App PR B Task 9 (X-DE-9): the setting flip. ON -> OFF removes the unplayed reset row (nothing left for the settle to write); OFF -> ON inserts it
      // (the settle finds it "if needed" and writes nothing). Either way the flip is no result: it makes NO auto-advance ask, and the two directions agree.
      "setting flip": async (reset) => {
        const s = await scene(4, reset);
        await sql`update divisions set auto_progress = true where id = ${s.divisionId}`;
        const asks = await asksOf(() => patchDoubleElimStage(s.auth, s.stageId, { bracketReset: !reset }), s.stageId);
        expect((await rowsOf(s.stageId)).filter((r) => r.ext_key === RESET_EXT_KEY).length, "the flip really changed the reset row set").toBe(reset ? 0 : 1);
        expect(asks, "a flip asks nothing of auto-advance").toBe(0);
        return asks;
      },
    };
    let routesChecked = 0;
    for (const [name, run] of Object.entries(routes)) {
      const withSettle = await run(true);
      const without = await run(false);
      expect(withSettle, `${name}: asks with the reset ON equal asks with it OFF`).toBe(without);
      routesChecked++;
    }
    expect(routesChecked, "routes asserted").toBe(4);
  }, 900_000);

  // ─── another sport ───────────────────────────────────────────────────────────────────────────────────────────────────

  it.skipIf(!HAS_DB)("X-DE-11 every sport: steps 1-3 of the sequence (void, if needed, owed) through the sport-blind door", async () => {
    let stepsChecked = 0;
    const sports = await forEachSportAsync(async ({ key, module: sportModule }) => {
      const variant = Object.keys(sportModule.variants)[0];
      if (variant === undefined) throw new Error(`${key} declares no variant`);
      const s = await seedBracket({ sport: key, variant: declaredVariant(key, variant), stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
      // every line before GF1 by a walkover of the away side (one loss, so the loser drops): sport-blind
      for (let guard = 0; guard < 40; guard++) {
        const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && notGfOrReset(r));
        if (next === undefined) break;
        await post(s.auth, next.id, "core.forfeit", { by: next.away_entrant_id!, reason: "walkover" });
      }
      const ch = await champions(s.stageId);
      const gf = byKey(await rowsOf(s.stageId), "gf");
      const forfeitBy = (entrant: string) => post(s.auth, gf.id, "core.forfeit", { by: entrant, reason: "walkover" });
      // 1. the LB champion forfeits GF1: the WB champion won - the reset is void.
      await forfeitBy(ch.lb);
      let r = await resetNow(s.stageId);
      expect([r.status, r.outcome, r.home, r.away], `${key} step 1`).toEqual(["abandoned", null, null, null]);
      stepsChecked++;
      // 2. taken back: "if needed".
      await undoAll(s.auth, gf.id);
      r = await resetNow(s.stageId);
      expect([r.status, r.outcome, r.home, r.away], `${key} step 2`).toEqual(["scheduled", null, null, null]);
      stepsChecked++;
      // 3. the WB champion forfeits GF1: the LB champion won - the reset is owed, both finalists seated.
      await forfeitBy(ch.wb);
      r = await resetNow(s.stageId);
      expect([r.status, [r.home, r.away].filter((x) => x !== null).sort()], `${key} step 3`).toEqual(["scheduled", [ch.lb, ch.wb].sort()]);
      stepsChecked++;
    });
    expect(sports, "the registry's whole size").toBe(builtinModules.length);
    expect(stepsChecked, "steps checked: 3 per sport").toBe(builtinModules.length * 3);
  }, 3_600_000);

  it.skipIf(!HAS_DB)("X-DE-11 a HELD level result in GF1 is unsettled: the reset stays 'if needed' (cricket's abandon, football's level full time)", async () => {
    let held = 0;
    for (const sport of ["cricket", "football"] as const) {
      const m = builtinModules.find((x) => x.key === sport);
      expect(m, `${sport} is in the registry`).toBeDefined();
      // football's level full time is held only with the extra time and penalties off (`stageRules: {}`, W2c X-SR-6), as the held rigs elsewhere seed it
      const variant = sport === "football" ? "11-a-side" : Object.keys(m!.variants)[0]!;
      const s = await seedBracket({
        sport,
        variant: declaredVariant(sport, variant),
        stageKind: "double_elim",
        entrants: 4,
        stageConfig: { bracketReset: true },
        ...(sport === "football" ? { stageRules: {} } : {}),
      });
      for (let guard = 0; guard < 40; guard++) {
        const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && notGfOrReset(r));
        if (next === undefined) break;
        await post(s.auth, next.id, "core.forfeit", { by: next.away_entrant_id!, reason: "walkover" });
      }
      const gf = byKey(await rowsOf(s.stageId), "gf");
      if (sport === "cricket") {
        await post(s.auth, gf.id, "core.start");
        await post(s.auth, gf.id, "core.abandon", { reason: "rain" });
      } else {
        await heldFootball(s.auth, gf.id);
      }
      const after = await fixtureRow(gf.id);
      expect(["abandoned", "needs_decision"], `${sport}: premise - GF1 is held, not decided`).toContain(after.status);
      expect(await stageOpenCount0(s), `${sport}: GF1 and the reset are both still open`).toBe(2);
      const r = await resetNow(s.stageId);
      expect([r.status, r.outcome, r.home, r.away], `${sport}: the reset stays 'if needed'`).toEqual(["scheduled", null, null, null]);
      held++;
    }
    expect(held).toBe(2);
  }, 900_000);

  // PR A's hand-over line 5 (`takesNoSlot`, scoped to a double elimination): a Rebuild reads a stored-void reset as taking no slot. A void reset exists
  // only once GF1 is settled, and a bracket settled with NO recorded play settles by walkovers - lines that hold an outcome, which Rebuild's own guard
  // (`fixtureHasResultSql`) refuses by name. This is the state PR B can build with no play, and it is the proof of what the test is titled with.
  it.skipIf(!HAS_DB)("X-RB-2 a Rebuild over a void reset is REFUSED whole (STAGE_HAS_RESULTS): the walkovers that settle GF1 are results, so the void reset's slotless reading is unreachable through Rebuild", async () => {
    const s = await scene(3);
    const given = await giveSlot(s);
    expect(slotOf(given), "premise: the reset held a slot to release").not.toEqual(NO_SLOT);
    const roster = await sql<{ id: string }[]>`select id from entrants where division_id = ${s.divisionId} order by seed`;
    expect(roster.length, "premise: three entrants").toBe(3);
    // Two of the three withdraw before any match is played: every line settles by the withdrawal's own walkovers, GF1 by the resolver.
    await withdrawEntrantCascade(s.auth, roster[0]!.id, {});
    await withdrawEntrantCascade(s.auth, roster[1]!.id, {});

    const reset = await resetNow(s.stageId);
    expect([reset.status, reset.outcome, reset.home, reset.away], "premise: the reset is the stored void").toEqual(["abandoned", null, null, null]);
    expect(slotOf(reset), "premise: the slot it held is released").toEqual(NO_SLOT);
    const rows = await rowsOf(s.stageId);
    expect(rows.filter((r) => r.ext_key === RESET_EXT_KEY && r.status === "abandoned" && r.outcome == null).length, "premise: the count of void resets is 1").toBe(1);
    expect(rows.filter((r) => r.outcome !== null).length, "premise: the lines around it hold walkover results").toBeGreaterThan(0);
    const before = JSON.stringify(rows);

    // The roster cannot grow past a settled first round either (a late entrant is refused by name), so the bracket cannot be rebuilt at 9 by a roster that grew.
    await expect(
      createEntrants(s.auth, s.divisionId, [{ kind: "individual", display_name: "Late", seed: 4, members: [] }] as never),
    ).rejects.toMatchObject({ status: 409, code: "KO_LATE_ENTRY_NO_SLOT" });

    // The Rebuild itself: refused as a whole, the void reset untouched.
    await expect(rebuildStageFixtures(s.auth, s.stageId)).rejects.toMatchObject({ status: 409, code: "STAGE_HAS_RESULTS" });
    expect(JSON.stringify(await rowsOf(s.stageId)), "the refused Rebuild wrote nothing").toBe(before);
    expect(formOf(await resetNow(s.stageId)), "the reset is still the stored void").toBe("not_owed");
  }, 600_000);

  // ─── the call sites, one door each (a guard nothing kills is not tested) ─────────────────────────────────────────────

  /** GF1 played over three games, `finalWinner` taking the first and the last (a decided-to-decided flip is one Correct of the last game). */
  async function playGf1ThreeGames(s: Scene, finalWinner: "wb" | "lb"): Promise<void> {
    const gf = byKey(await rowsOf(s.stageId), "gf");
    const ch = await champions(s.stageId);
    const other: "wb" | "lb" = finalWinner === "wb" ? "lb" : "wb";
    const game = (who: "wb" | "lb") => (gf.home_entrant_id === ch[who] ? { home: 21, away: 10 } : { home: 10, away: 21 });
    await post(s.auth, gf.id, "core.start");
    for (const who of [finalWinner, other, finalWinner]) await post(s.auth, gf.id, "badminton.game.summary", game(who));
  }

  it.skipIf(!HAS_DB)("X-DE-11 a Correct that flips GF1's winner moves the reset owed <-> void in ONE write, with its labels and its slot as the form says", async () => {
    const s = await scene(4);
    await playToGf1(s);
    const given = await giveSlot(s);
    await playGf1ThreeGames(s, "lb");
    let reset = await resetNow(s.stageId);
    expect(formOf(reset), "premise: the LB champion won in three games, so the reset is owed").toBe("owed");
    expect(slotOf(reset), "premise: an owed reset keeps its slot (RB6-G8)").toEqual(slotOf(given));
    const ch = await champions(s.stageId);
    const gf = byKey(await rowsOf(s.stageId), "gf");
    const lastGame = (await activeEvents(gf.id)).filter((e) => e.type === "badminton.game.summary").at(-1)!;
    const game = (who: "wb" | "lb") => (gf.home_entrant_id === ch[who] ? { home: 21, away: 3 } : { home: 3, away: 21 });
    // the Correct: the third game now goes to the WB champion, so the match is decided the other way, with no undecided moment between
    await scoreEvent(s.auth, gf.id, { expected_seq: await tip(gf.id), type: "badminton.game.summary", payload: game("wb"), replaces_event_id: lastGame.id } as never);
    expect((await fixtureRow(gf.id)).outcome?.winner, "the correction flipped GF1's winner").toBe(ch.wb);
    reset = await resetNow(s.stageId);
    expect([reset.status, reset.outcome, reset.home, reset.away, reset.events], "owed -> void: the stored void line").toEqual(["abandoned", null, null, null, 0]);
    expect(slotOf(reset), "owed -> void: the slot is released").toEqual(NO_SLOT);
    expectGeneratedLabels(s, reset, "owed -> void");
    await expectState(s, "reset_if_needed", "wb_won", "after the flip to the WB champion");
    // and back: the third game corrected again, to the LB champion -> owed, both finalists seated, the stage open on the reset
    const third = (await activeEvents(gf.id)).filter((e) => e.type === "badminton.game.summary").at(-1)!;
    await scoreEvent(s.auth, gf.id, { expected_seq: await tip(gf.id), type: "badminton.game.summary", payload: game("lb"), replaces_event_id: third.id } as never);
    expect((await fixtureRow(gf.id)).outcome?.winner, "the second correction flipped it back").toBe(ch.lb);
    expect([formOf(await resetNow(s.stageId)), [(await resetNow(s.stageId)).home, (await resetNow(s.stageId)).away].sort()], "void -> owed: both finalists seated").toEqual([
      "owed",
      [ch.lb, ch.wb].sort(),
    ]);
    await expectState(s, "reset_if_needed", "lb_won", "after the flip back to the LB champion");
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-11 an 'if needed' row that a lost write left seated and unlabelled is put back as generated (rig: the state a lost settle leaves)", async () => {
    const s = await scene(4);
    await playToGf1(s);
    const ch = await champions(s.stageId);
    const reset = await resetNow(s.stageId);
    await sql`update fixtures set home_entrant_id = ${ch.wb}, away_entrant_id = ${ch.lb}, home_slot_label = null, away_slot_label = null where id = ${reset.id}`;
    const wrote = await settle(s);
    expect([wrote.changed, wrote.form], "GF1 is unsettled, so the row is written back to 'if needed'").toEqual([true, "if_needed"]);
    const after = await resetNow(s.stageId);
    expect([after.status, after.home, after.away], "unseated").toEqual(["scheduled", null, null]);
    expectGeneratedLabels(s, after, "restored");
    expect((await settle(s)).changed, "and a second call writes nothing").toBe(false);
  }, 300_000);

  it.skipIf(!HAS_DB)("X-DE-11 a take-back through the engine-db door (no onDecided behind it) revives the reset in the same transaction: the append-event call site", async () => {
    let cases = 0;
    for (const who of ["wb", "lb"] as const) {
      const s = await scene(4);
      await playToGf1(s);
      await decideGf1(s, who);
      const gf = byKey(await rowsOf(s.stageId), "gf");
      expect(formOf(await resetNow(s.stageId)), `${who}: premise - the reset is ${who === "wb" ? "void" : "owed and seated"}`).toBe(who === "wb" ? "not_owed" : "owed");
      const newest = (await activeEvents(gf.id)).at(-1)!;
      // `appendEvent` is the engine's own door: nothing runs after the commit (no resolver pass, no auto-advance), so only the call site inside
      // the append can have put the reset back.
      await appendEvent(s.auth.orgId, gf.id, await tip(gf.id), { type: "core.void", payload: { event_id: newest.id }, voids: newest.id });
      expect((await fixtureRow(gf.id)).outcome, `${who}: the take-back un-decided GF1`).toBeNull();
      const reset = await resetNow(s.stageId);
      expect([reset.status, reset.outcome, reset.home, reset.away], `${who}: 'if needed' again, in the same write`).toEqual(["scheduled", null, null, null]);
      expectGeneratedLabels(s, reset, `${who}: after the take-back`);
      cases++;
    }
    expect(cases, "cases asserted").toBe(2);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-11 a write with no stored decision before it asks settleReset nothing; a decision and a take-back ask it (the gates of the append and refreeze sites)", async () => {
    const s = await scene(4);
    const spy = vi.spyOn(await import("@/server/engine-db/competition/reset-row"), "settleReset");
    try {
      const first = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && notGfOrReset(r))!;
      await post(s.auth, first.id, "core.start");
      await post(s.auth, first.id, "badminton.game.summary", { home: 21, away: 10 });
      expect(spy.mock.calls.length, "a start and a first game (no decision, none taken back) ask nothing").toBe(0);
      const [staff] = await sql<{ id: string }[]>`
        insert into users (email, display_name, is_staff, staff_role)
        values (${`staff-${randomUUID().slice(0, 8)}@example.test`}, 'Staff', true, 'superadmin') returning id`;
      await resnapshotFixtureConfig(staff!.id, first.id, "no decision stored on this line");
      expect(spy.mock.calls.length, "a re-freeze of a line with no stored decision asks nothing").toBe(0);
      await post(s.auth, first.id, "badminton.game.summary", { home: 21, away: 10 });
      const afterDecision = spy.mock.calls.length;
      expect(afterDecision, "the decision asks (the resolver pass)").toBeGreaterThan(0);
      await undoLast(s.auth, first.id);
      expect(spy.mock.calls.length, "the take-back of a stored decision asks again").toBeGreaterThan(afterDecision);
    } finally {
      spy.mockRestore();
    }
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-11 a begun reset is left alone whatever GF1 now says, and so is one an older build left abandoned on the record (rigged by SQL since Task 7; the form reported is the stored one)", async () => {
    let cases = 0;
    for (const how of ["begun", "abandoned"] as const) {
      const s = await scene(4);
      await playToGf1(s);
      await decideGf1(s, "lb");
      const ch = await champions(s.stageId);
      const reset = await resetNow(s.stageId);
      expect(formOf(reset), `${how}: premise - owed and seated`).toBe("owed");
      await post(s.auth, reset.id, "core.start");
      // the rig: the funnel refuses an organiser's abandon of an owed reset since Task 7 (X-DE-12), so the row an older build left is written by SQL
      if (how === "abandoned") await legacyAbandon(reset.id);
      const stored = await resetNow(s.stageId);
      expect(stored.status, `${how}: premise`).toBe(how === "begun" ? "in_play" : "abandoned");
      expect([stored.home, stored.away].filter((x) => x !== null).length, `${how}: premise - both finalists still seated`).toBe(2);
      // The rig: GF1's stored winner is now the WB champion (a state the product never writes under a begun reset) - the reset would NOT be owed.
      const gf = byKey(await rowsOf(s.stageId), "gf");
      await sql`update fixtures set outcome = ${sql.json({ kind: "win", winner: ch.wb, loser: ch.lb } as never)} where id = ${gf.id}`;
      const result = await settle(s);
      expect([result.changed, result.releasedSlot], `${how}: nothing written, nothing released`).toEqual([false, null]);
      expect(result.form, `${how}: the form reported is the stored one`).toBe(how === "begun" ? "owed" : null);
      const after = await resetNow(s.stageId);
      expect([after.xmin, after.status, after.home, after.away, after.events], `${how}: the row is untouched`).toEqual([stored.xmin, stored.status, stored.home, stored.away, stored.events]);
      cases++;
    }
    expect(cases, "cases asserted").toBe(2);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-11 the resolver's bye award never takes the reset: a bye-stamped seat on it is not a bye line (rig: the stamp a departed seat leaves)", async () => {
    const s = await scene(4);
    await playToGf1(s);
    const ch = await champions(s.stageId);
    const reset = await resetNow(s.stageId);
    await sql`update fixtures set home_entrant_id = ${ch.wb}, away_slot_label = ${sql.json({ key: BYE } as never)} where id = ${reset.id}`;
    await withTenant(s.auth.orgId, (tx) => resolveBracketSeats(tx, s.stageId));
    const after = await resetNow(s.stageId);
    expect([after.status, after.outcome], "no walkover credited on the reset").toEqual(["scheduled", null]);
    expect([after.home, after.away], "GF1 is unsettled: the row is put back unseated by the pass's own settle").toEqual([null, null]);
    expectGeneratedLabels(s, after, "after the pass");
  }, 300_000);

  it.skipIf(!HAS_DB)("X-DE-11 both producers of the engine's rows mark the reset conditional (the carry-over's loadBracketFixtures); a stage with the setting off marks nothing", async () => {
    let checked = 0;
    for (const reset of [true, false]) {
      const s = await scene(4, reset);
      const loaded = await withTenant(s.auth.orgId, (tx) => loadBracketFixtures(tx, s.stageId));
      expect(loaded.length, "anti-vacuity: the stage has lines").toBeGreaterThan(0);
      const resetIds = (await rowsOf(s.stageId)).filter((r) => r.ext_key === RESET_EXT_KEY).map((r) => r.id);
      expect(resetIds.length, `reset ${reset}: the stage has ${reset ? "" : "no "}reset row`).toBe(reset ? 1 : 0);
      expect(loaded.filter((f) => f.conditional === true).map((f) => f.id), `reset ${reset}: the conditional lines`).toEqual(resetIds);
      checked++;
    }
    expect(checked, "both settings checked").toBe(2);
  }, 300_000);
});

const stageOpenCount0 = (s: Scene) => sql.begin((tx) => stageOpenCount(tx as never, s.stageId, "double_elim"));
