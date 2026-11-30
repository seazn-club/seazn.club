// W6 double elimination, app PR A, Task 10 (RB6-L2 to L6, L7; rulings 263, 271, 296; call 25): late entry into a drawn double elimination, as a
// COUNTED matrix through the real usecases on Postgres. Axes, enumerated and multiplied (the last `it` asserts the product, so a `-t` slice goes red):
//   n      {2, 3, 5, 6, 7, 8}  - the smallest field: no losers' bracket, an empty lock group, no bye (2); one bye with a one-line losers' bye (3),
//                               the rulebook's three byes (5), two (6), one (7), none (8)
//   state  {nothing played, winners'-bracket round 1 played, every bye holder's winners'-bracket next match started}
//          (n=2 has no "next match of a bye holder" to start - its round 1 is the winners' final and there is no bye - so it runs the first two)
//   door   {the organiser's add, the organiser's tap on a waiting arrival}
//   sport  {badminton, football}  - the individual and the team entrant; the placement reads seats, statuses and the ledger
// (5 x 3 + 1 x 2) x 2 x 2 = 68 cells.
//
// Expected values come from the rulebook over the rig's OWN state, never from `decideKnockoutLateEntry`: a field of n in the next power of two
// has (frame - n) byes (RB6-L3), the lowest-seeded holder's bye is taken (RB6-L3, the W4 oracle `rb4L4ExpectedLine` over the STORED byes), a
// bye whose holder has started winners'-bracket round 2 is closed (RB6-L4), nothing left and nothing started offers Rebuild (RB6-L6), nothing
// left after a start is refused by name (RB6-L6). A placed player's only seat is a winners'-bracket round-1 line (RB6-L2).
//
// The tap's arrival is marked by raw SQL (`knockout_waiting_stage_id`): the four doors that WRITE that marker are driven for real in
// double-elim-late-entry.test.ts ("an automatic arrival waits"), so this file proves what the tap DECIDES.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-late-entry-matrix.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { rb4L4ExpectedLine, type StoredByeLine } from "@/lib/__tests__/rb4-l4-oracle";
import type { AuthCtx } from "@/server/api-v1/auth";
import { post, rowsOf, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { placeWaitingKnockoutEntrant } from "../knockout-late-entry";
import { startDivision } from "../schedule";
import { createStages, generateStageFixtures } from "../stages";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const dbIt = HAS_DB ? it : it.skip;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const SIZES = [2, 3, 5, 6, 7, 8] as const;
const STATES = ["nothing_played", "round_one_played", "byes_closed"] as const;
const DOORS = ["organiser_add", "tap_on_arrival"] as const;
const SPORTS = ["badminton", "football"] as const;
/** The states a field of `n` can be put in: n=2 has no bye holder whose next match could start (see the header). */
const statesOf = (n: number): readonly (typeof STATES)[number][] => (n === 2 ? STATES.slice(0, 2) : STATES);
type State = (typeof STATES)[number];
type SportKey = (typeof SPORTS)[number];

/** A played home win, from the line's Start, in each sport's own vocabulary (the sports this file can score). */
const PLAY_HOME_WIN: Record<SportKey, (auth: AuthCtx, f: FixtureRow) => Promise<void>> = {
  badminton: async (auth, f) => {
    await post(auth, f.id, "core.start");
    for (let g = 0; g < 2; g++) await post(auth, f.id, "badminton.game.summary", { home: 21, away: 10 });
  },
  football: async (auth, f) => {
    await post(auth, f.id, "core.start");
    await post(auth, f.id, "football.goal", { by: f.home_entrant_id });
    await post(auth, f.id, "football.period", { phase: "HT" });
    await post(auth, f.id, "football.period", { phase: "FT" });
  },
};

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  kind: string;
  n: number;
}

async function rig(n: number, sport: SportKey): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 matrix " + suffix, visibility: "private", branding: {} });
  const m = builtinModules.find((x) => x.key === sport);
  if (m === undefined) throw new Error(`premise: the engine registry has no ${sport}`);
  const variant = Object.keys(m.variants)[0]!;
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + suffix,
    sport_key: sport,
    variant_key: variant,
    config: m.variants[variant] as Record<string, unknown>,
  });
  const kind = m.entrantModel?.defaultKind ?? "individual";
  await createEntrants(auth, division.id, Array.from({ length: n }, (_, i) => ({ kind, display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "DE", config: {}, progression: null });
  await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, division.id);
  return { auth, divisionId: division.id, stageId: stage!.id, kind, n };
}

/** The smallest power of two that holds `n` (the draw's frame). */
const frameOf = (n: number): number => 2 ** Math.ceil(Math.log2(n));

const storedByes = (rows: readonly FixtureRow[]): StoredByeLine[] =>
  rows
    .filter((f) => f.round_no === 1 && f.outcome?.kind === "award" && f.outcome.reason === "bye" && f.outcome.winner)
    .map((f) => ({ lineId: f.id, holderId: f.outcome!.winner!, seq: f.seq_in_round }));

async function seedsOf(divisionId: string): Promise<Map<string, number | null>> {
  const rows = await sql<{ id: string; seed: number | null }[]>`select id, seed from entrants where division_id = ${divisionId}`;
  return new Map(rows.map((r) => [r.id, r.seed]));
}
const entrantCount = async (divisionId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${divisionId}`)[0]!.n;
const waitingOn = async (entrantId: string) =>
  (await sql<{ w: string | null }[]>`select knockout_waiting_stage_id as w from entrants where id = ${entrantId}`)[0]!.w;

/** Arrange `state`: play every two-sided round-1 line (home wins), then - for `byes_closed` - start the winners'-bracket next match of every
 *  bye holder (a field with no bye starts a round-2 line: the same "the next match has started"). */
async function arrange(r: Rig, sport: SportKey, state: State): Promise<void> {
  if (state === "nothing_played") return;
  const rows = await rowsOf(r.stageId);
  const real = rows.filter((f) => f.round_no === 1 && f.ext_key!.startsWith("wb-") && f.home_entrant_id !== null && f.away_entrant_id !== null);
  for (const f of real) await PLAY_HOME_WIN[sport](r.auth, f);
  if (state === "round_one_played") return;
  const byeLines = storedByes(await rowsOf(r.stageId));
  const byId = new Map((await rowsOf(r.stageId)).map((f) => [f.id, f]));
  const targets = byeLines.length > 0 ? new Set(byeLines.map((b) => byId.get(b.lineId)!.winner_to_fixture!)) : new Set([byId.size > 0 ? [...byId.values()].find((f) => f.ext_key === "wb-r1-i0")!.id : ""]);
  expect(targets.size, "premise: there is a next match to start").toBeGreaterThan(0);
  for (const id of targets) {
    const next = (await rowsOf(r.stageId)).find((f) => f.id === id)!;
    expect(next.home_entrant_id && next.away_entrant_id, `premise: ${next.ext_key} is seated, so it can start`).toBeTruthy();
    await post(r.auth, id, "core.start");
  }
}

async function refusedAs<T>(p: Promise<T>): Promise<HttpError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "the add is refused").toBeInstanceOf(HttpError);
  return err as HttpError;
}

/** A newcomer with no seat: a raw entrant row (the product's own add would place or keep them, which is the door under test). */
async function bareEntrant(r: Rig): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into entrants (division_id, kind, display_name, seed, status)
    select division_id, kind, 'Arrival ' || ${randomUUID().slice(0, 6)}, null, status from entrants where division_id = ${r.divisionId} limit 1
    returning id`;
  return row!.id;
}

let cellsRun = 0;
let placedCells = 0;

describe("W6 late entry matrix: double elimination, n x state x door x sport", () => {
  for (const sport of SPORTS) {
    for (const n of SIZES) {
      for (const state of statesOf(n)) {
        for (const door of DOORS) {
          dbIt(`X-LE-15 W6 late entry matrix: ${sport} n=${n} ${state} via ${door}`, async () => {
            const r = await rig(n, sport);
            await arrange(r, sport, state);
            const rows = await rowsOf(r.stageId);
            const byeCount = frameOf(n) - n; // RB6-L3: the frame's spare places are the byes
            const stored = storedByes(rows);
            expect(stored.length, "premise: the draw's byes are the frame's spare places").toBe(byeCount);
            // RB6-L3 to L6 over this cell's own state: which byes are open, and whether anything started.
            const started = state !== "nothing_played";
            const byesOpen = byeCount > 0 && state !== "byes_closed";
            const want: "bye" | "refused" | "rebuild_offered" = byesOpen ? "bye" : started ? "refused" : "rebuild_offered";
            const wantLine = byesOpen ? rb4L4ExpectedLine(stored, await seedsOf(r.divisionId), rows.filter((f) => f.round_no === 1).length) : null;
            const count = await entrantCount(r.divisionId);
            const before = JSON.stringify(await rowsOf(r.stageId));

            let newcomer: string | null = null;
            let answer: { case: string; fixture_id?: string; reason?: string } | null = null;
            if (door === "organiser_add") {
              const add = createEntrants(r.auth, r.divisionId, [{ kind: r.kind, display_name: "Late", seed: null, members: [] }] as never);
              if (want === "refused") {
                const err = await refusedAs(add);
                expect(err, "RB6-L6: after a start, no slot is a refusal by name").toMatchObject({ status: 409, code: "KO_LATE_ENTRY_NO_SLOT", extra: { can_rebuild: false } });
                expect(await entrantCount(r.divisionId), "the refused entrant is rolled back").toBe(count);
                expect(JSON.stringify(await rowsOf(r.stageId)), "no line changed").toBe(before);
              } else {
                const [created] = await add;
                newcomer = created!.id;
                answer = (created!.late_entry ?? null) as typeof answer;
              }
            } else {
              newcomer = await bareEntrant(r);
              await sql`update entrants set knockout_waiting_stage_id = ${r.stageId} where id = ${newcomer}`;
              answer = await placeWaitingKnockoutEntrant(r.auth, r.stageId, newcomer);
            }

            if (newcomer !== null) {
              expect(answer?.case, `${sport} n=${n} ${state} ${door}`).toBe(want);
              if (want === "bye") {
                expect(answer!.fixture_id, "RB6-L3: the lowest-seeded holder's bye").toBe(wantLine);
                const seats = (await rowsOf(r.stageId)).filter((f) => f.home_entrant_id === newcomer || f.away_entrant_id === newcomer);
                expect(seats.map((f) => f.ext_key), "RB6-L2: one seat, on a winners'-bracket round-1 line").toHaveLength(1);
                expect(seats[0]!.ext_key!.startsWith("wb-r0-"), "RB6-L2").toBe(true);
                expect(seats[0]!.id).toBe(wantLine);
                expect(await waitingOn(newcomer), "a placed player waits no more").toBeNull();
                placedCells++;
              } else {
                expect(answer!.fixture_id, "nothing was placed").toBeUndefined();
                if (want === "refused") expect(answer!.reason).toBe("KO_LATE_ENTRY_NO_SLOT");
                expect(await waitingOn(newcomer), "the player keeps waiting").toBe(r.stageId);
                expect(JSON.stringify(await rowsOf(r.stageId)), "no line changed").toBe(before);
              }
            }
            cellsRun++;
          }, 240_000);
        }
      }
    }
  }

  dbIt("X-LE-15 W6 late entry matrix: every cell ran (the product of the axes), and some placed", () => {
    const product = SIZES.reduce((sum, n) => sum + statesOf(n).length, 0) * DOORS.length * SPORTS.length;
    expect(product, "the product of the axes: (5 sizes x 3 states + n=2 x 2 states) x 2 doors x 2 sports").toBe(68);
    expect(cellsRun, "cells run (a `-t` slice goes red here)").toBe(68);
    expect(placedCells, "cells that placed a player (n=8 and the closed states place none)").toBe(4 * 2 * 2 * 2);
  });
});
