// W6 app PR B, Task 7 (X-DE-12 <- RB6-G7, G9, G10; X-DW-3's reset case <- RB6-F8; owner ruling 298; design §4.2 "Organiser actions on an owed
// reset", call 35): a double elimination's grand-final reset that the losers-lane finalist EARNED (`owed`: GF1 won by the LB champion) has to be
// decided. It cannot be abandoned, voided, cancelled or flagged "No result" - the organiser's ways out are a result, a walkover, joint winners (Task 8)
// or the vacant title (Task 5b) - and once the reset has started the winner of GF1 can no longer change.
//
// THE DOORS (`.superpowers/sdd/2026-11-23-w6-double-elim-app-b/reset-doors.md`, census of every writer that can leave a fixture `abandoned`, `cancelled`
// or voided): every ledger write funnels through `appendEventInTx`, so the census is a list of ENTRANCES to that one funnel, each driven here; the three
// non-ledger writers of `abandoned` (bracket-seats, setup-fixtures, seed-proposal) need empty seats or a not-yet-played draw-dead line and an owed
// reset holds both finalists, and `cancelled` is a league-only quick-match skip. The guard sits at the funnel (`assertResetNotOwed`), reading the
// STORED form through Task 5's `readResetForm` - never re-deriving "owed" from GF1.
//
// EXPECTED VALUES come from the rulebook's oracle in `packages/reference` (`resetOwedRB6`, `stageCompleteRB6`) and from the codes the rulebook names
// (RESET_OWED_NEEDS_A_RESULT, GRAND_FINAL_WINNER_LOCKED); the refusal's status (422: a re-send changes nothing) is the table's convention. Who the
// champions are is read off the stored outcomes of the lanes' last lines, never from seat order.
//
// Sports: badminton carries the bracket cases (the reset reads no sport field); the abandon refusal itself runs over the WHOLE registry through the
// sport-blind door (`core.forfeit` walkovers, `core.abandon`).
//
// Joint winners as the way out (Task 8, X-CH-10 <- RB6-C5): declared on the owed reset it settles it - it is no ledger write, so it never meets the funnel guard; the
// declared-exception scan in `server/__tests__/ledger-single-writer-scan.test.ts` names it. The full door (the sequence, both finalists, the places, the public
// title, the undo) is `joint-winners-double-elim.test.ts`; here is the one fact this file owes: the way out works and the guard stands aside once the reset is settled.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-owed-reset-refusals.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

// `getPublicDivision` / the desk read through the data cache; outside a Next request it is the function itself.
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

import { builtinModules } from "@seazn/engine/sports";
import { forEachSportAsync } from "@seazn/engine/testkit";
import { sql, withTenant } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import type { AuthCtx } from "@/server/api-v1/auth";
import { POST as eventsRoute } from "@/app/api/v1/fixtures/[id]/events/route";
import { POST as importRoute } from "@/app/api/v1/divisions/[id]/events/import/route";
import { RESET_EXT_KEY, resetRowForm, resetRowFormOrNull, type ResetRowForm } from "@/lib/reset-row";
import { stageOpenCount } from "@/server/engine-db/stage-open-count";
import { assertResetNotOwed } from "@/server/engine-db/competition/reset-row";
import { declaredVariant, legacyAbandon, seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { playBadminton, post, rowsOf, tip, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { resetOwedRB6, stageCompleteRB6 } from "../../../../../../packages/reference/src/index.ts";
import { scoreEvent } from "../scoring";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { doubleElimRefusalText } from "@/lib/double-elim-refusals";
import { REFUSAL_KEY, refusalText } from "@/components/v2/scorepad/refusal-copy";
import { declareJointWinners, undoJointWinners } from "../joint-winners";
import { completeStage } from "../stages";
import { createApiKey } from "../api-keys";
import { writeEntrantPatch } from "../entrants";
import { withdrawEntrantCascade } from "../withdrawal";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

// The rulebook's names for the two refusals (ruling 298), typed here - not read from the table under test.
const OWED = "RESET_OWED_NEEDS_A_RESULT";
const LOCKED = "GRAND_FINAL_WINNER_LOCKED";
/** The status of both: the request can never succeed as sent - re-sending it changes nothing (the table's convention). */
const REFUSED_STATUS = 422;

// ─── the rig ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const scene = (n = 4, reset = true) =>
  seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: n, stageConfig: { bracketReset: reset } });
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
const notGfOrReset = (r: FixtureRow) => r.ext_key !== "gf" && r.ext_key !== RESET_EXT_KEY;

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
const playToGf1 = async (s: Scene): Promise<void> => {
  expect(await playRows(s.auth, s.stageId, notGfOrReset), "rig: lines played before GF1").toBeGreaterThan(0);
};

/** The two grand finalists as the rulebook names them: the WB champion won the WB final, the LB champion the LB final. */
async function champions(stageId: string): Promise<{ wb: string; lb: string }> {
  const rows = await rowsOf(stageId);
  const wb = laneFinal(rows, "wb-").outcome?.winner;
  const lb = laneFinal(rows, "lb-").outcome?.winner;
  if (wb === undefined || lb === undefined) throw new Error("rig: the lanes' last lines are not decided");
  return { wb, lb };
}

/** GF1 in THREE games for `who`: the winner takes games 1 and 3 (found by identity, never by which seat is home). Returns the 3rd game's event id,
 *  the one a Correct replaces, and the payloads that keep or flip the winner. */
async function playGf1ThreeGames(s: Scene, who: "wb" | "lb") {
  const gf = byKey(await rowsOf(s.stageId), "gf");
  const target = (await champions(s.stageId))[who];
  const winnerHome = gf.home_entrant_id === target;
  const win = winnerHome ? { home: 21, away: 10 } : { home: 10, away: 21 };
  const lose = winnerHome ? { home: 10, away: 21 } : { home: 21, away: 10 };
  await post(s.auth, gf.id, "core.start");
  await post(s.auth, gf.id, "badminton.game.summary", win);
  await post(s.auth, gf.id, "badminton.game.summary", lose);
  await post(s.auth, gf.id, "badminton.game.summary", win);
  const decided = byKey(await rowsOf(s.stageId), "gf");
  expect([decided.status, decided.outcome?.winner], "rig: GF1 decided 2-1 for the chosen finalist").toEqual(["decided", target]);
  const thirdGame = (await activeEvents(gf.id)).at(-1)!;
  expect(thirdGame.type, "rig: the last live event is the decisive game").toBe("badminton.game.summary");
  return {
    gfId: gf.id,
    thirdGameId: thirdGame.id,
    /** The decisive game re-scored for the same winner: GF1's score changes, its winner does not (RB6-G9). */
    sameWinner: winnerHome ? { home: 21, away: 15 } : { home: 15, away: 21 },
    /** The decisive game re-scored for the other finalist: 1-2, the winner changes. */
    flipped: lose,
  };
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

/** The reset row as stored, with the row version (`xmin` moves on ANY update, so an unchanged value proves no write) and its event count. */
interface ResetState {
  id: string;
  status: string;
  outcome: unknown;
  home: string | null;
  away: string | null;
  xmin: string;
  events: number;
}
async function resetNow(stageId: string): Promise<ResetState> {
  const [r] = await sql<ResetState[]>`
    select f.id, f.status, f.outcome, f.home_entrant_id as home, f.away_entrant_id as away, f.xmin::text as xmin,
           (select count(*)::int from score_events e where e.fixture_id = f.id) as events
      from fixtures f where f.stage_id = ${stageId} and f.ext_key = ${RESET_EXT_KEY}`;
  if (r === undefined) throw new Error("rig: the stage has no gf-reset row");
  return r;
}
const formOf = (r: ResetState): ResetRowForm => resetRowForm({ status: r.status, outcome: r.outcome, home_entrant_id: r.home, away_entrant_id: r.away });
/** What a Correct may move on the reset: nothing but the row version (a re-decision's fill and `settleReset` rewrite the same values). */
const withoutVersion = (r: ResetState): Omit<ResetState, "xmin"> => {
  const rest: Partial<ResetState> = { ...r };
  delete rest.xmin;
  return rest as Omit<ResetState, "xmin">;
};

/** Every row of a stage with its version and event count: "nothing was written" is one equality over the whole stage. */
const stageSnapshot = (stageId: string) =>
  sql`select f.id, f.status, f.outcome, f.home_entrant_id, f.away_entrant_id, f.xmin::text as xmin,
             (select count(*)::int from score_events e where e.fixture_id = f.id) as events
        from fixtures f where f.stage_id = ${stageId} order by f.id`;

/** GF1 decided for the LB champion: the reset is OWED and seated - the premise every door case starts from, asserted against the oracle and the stored row. */
async function owedScene(n = 4) {
  const s = await scene(n);
  await playToGf1(s);
  const gf = byKey(await rowsOf(s.stageId), "gf");
  const ch = await champions(s.stageId);
  await playBadminton(s.auth, gf.id, gf.home_entrant_id === ch.lb);
  const reset = await resetNow(s.stageId);
  expect(resetOwedRB6("reset_if_needed", "lb_won"), "oracle: the LB champion's GF1 win owes the reset").toBe(true);
  expect(formOf(reset), "premise: the stored reset is owed").toBe("owed");
  expect([reset.status, [reset.home, reset.away].sort()], "premise: scheduled, both finalists seated").toEqual(["scheduled", [ch.wb, ch.lb].sort()]);
  return { s, ch, reset };
}

type Answer = { status: number | null; code: string | null } | "accepted";
/** What a write answered: the refusal's status and code, or "accepted". */
async function answerOf(run: () => Promise<unknown>): Promise<Answer> {
  try {
    await run();
    return "accepted";
  } catch (err) {
    const e = err as { status?: number; httpStatus?: number; code?: string };
    return { status: e.status ?? e.httpStatus ?? null, code: e.code ?? null };
  }
}
const refused = (code: string, status: number = REFUSED_STATUS): Answer => ({ status, code });

/** A `manage` API key for the scene's org - the organiser-only events (`core.abandon`) need it; the plan rows are the SEC1 suite's recipe. */
async function manageKey(s: Scene): Promise<string> {
  for (const feature of ["api.access", "api.write"]) {
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
      values (${s.auth.orgId}, ${feature}, true, 'W6 T7 test')
      on conflict (org_id, feature_key) do update set bool_value = true`;
  }
  await invalidateOrgEntitlements(s.auth.orgId);
  return (await createApiKey(s.auth, { name: "manager", scopes: ["manage"] })).secret;
}
const keyed = (secret: string) => ({ authorization: `Bearer ${secret}`, "content-type": "application/json" });
interface Envelope {
  ok: boolean;
  data?: { results?: { status: string; eventsAppended: number; error?: { code?: string; engineCode?: string } }[]; totals?: { rejected: number; imported: number } };
  error?: { code: string };
}

// ─── the doors ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One entrance to the append funnel that can write a `core.abandon` (reset-doors.md §A). `begun` starts the reset first, as the console's Abandon needs. */
interface Door {
  name: string;
  begun: boolean;
  run: (ctx: { s: Scene; resetId: string; key: string }) => Promise<Answer>;
}
const ABANDON = { reason: "rain" };
const DOORS: readonly Door[] = [
  {
    name: "the console's and the pad's Abandon, before the reset starts (scoreEvent)",
    begun: false,
    run: ({ s, resetId }) => answerOf(async () => post(s.auth, resetId, "core.abandon", ABANDON)),
  },
  {
    name: "the console's Abandon after the Start (scoreEvent on a begun reset)",
    begun: true,
    run: ({ s, resetId }) => answerOf(async () => post(s.auth, resetId, "core.abandon", ABANDON)),
  },
  {
    name: "POST /fixtures/{id}/events (API v1, a manage key)",
    begun: false,
    run: async ({ resetId, key }) => {
      const res = await eventsRoute(
        new Request(`http://test.local/api/v1/fixtures/${resetId}/events`, {
          method: "POST",
          headers: keyed(key),
          body: JSON.stringify({ expected_seq: await tip(resetId), type: "core.abandon", payload: ABANDON }),
        }),
        { params: Promise.resolve({ id: resetId }) },
      );
      const body = (await res.json()) as Envelope;
      return body.ok ? "accepted" : { status: res.status, code: body.error?.code ?? null };
    },
  },
];

describe("W6 X-DE-12 an owed reset cannot be settled without a result", () => {
  it.skipIf(!HAS_DB)("X-DE-12 each way of settling an owed reset without a result is refused by name, twice, and nothing is written (every door, counted)", async () => {
    // differential: today every door succeeds - the reset is `abandoned` with its finalists still seated, and the stage waits on a match nobody can play.
    let cases = 0;
    for (const door of DOORS) {
      const { s, reset } = await owedScene();
      const key = await manageKey(s);
      if (door.begun) await post(s.auth, reset.id, "core.start");
      const before = await stageSnapshot(s.stageId);
      for (const attempt of [1, 2]) {
        const answer = await door.run({ s, resetId: reset.id, key });
        expect.soft(answer, `${door.name}: attempt ${attempt} is refused by name`).toEqual(refused(OWED));
        expect(await stageSnapshot(s.stageId), `${door.name}: attempt ${attempt} wrote nothing to the stage`).toEqual(before);
        expect(formOf(await resetNow(s.stageId)), `${door.name}: attempt ${attempt} - the reset is still owed`).toBe("owed");
        cases++;
      }
    }
    expect(DOORS.length, "doors found by the census (reset-doors.md section A)").toBe(3);
    expect(cases, "(door, attempt) cases asserted").toBe(DOORS.length * 2);
  }, 900_000);

  it.skipIf(!HAS_DB)("X-DE-12 the batch import cannot carry a bare abandon to the funnel: the dry run rejects it as not decided, and nothing is written (a non-door, pinned)", async () => {
    // The import's dry-run fold requires a stream that DECIDES (`import.not_decided`), and an abandon with no result does not - so the import is
    // closed before the funnel for every sport whose abandon decides nobody. Where an abandon does decide (a leader's award), it reaches the funnel and
    // meets the same guard. Pinned so a change to the dry run reopens no door unseen.
    const { s, reset } = await owedScene();
    const key = await manageKey(s);
    const before = await stageSnapshot(s.stageId);
    const res = await importRoute(
      new Request(`http://test.local/api/v1/divisions/${s.divisionId}/events/import`, {
        method: "POST",
        headers: keyed(key),
        body: JSON.stringify({ import_id: "t7-import", streams: [{ fixture: { id: reset.id }, events: [{ type: "core.abandon", payload: ABANDON }] }] }),
      }),
      { params: Promise.resolve({ id: s.divisionId }) },
    );
    const body = (await res.json()) as Envelope;
    expect(body.ok, "the call executed").toBe(true);
    expect([body.data?.totals?.rejected, body.data?.results?.[0]?.status, body.data?.results?.[0]?.error?.code], "the stream is rejected before the funnel").toEqual([1, "rejected", "import.not_decided"]);
    expect(await stageSnapshot(s.stageId), "nothing written").toEqual(before);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-12 the organiser's online No result on an owed reset is refused too: the funnel guards the one write, whoever sends it", async () => {
    // The No-result offer refuses a knockout kind itself (`noResultOffer`), so no screen reaches this write for a double elimination; the funnel
    // answers it all the same, so a later caller cannot reopen the door. Driven through the engine-db door with the writer the offer names.
    const { appendEvent } = await import("@/server/engine-db");
    const { s, reset } = await owedScene();
    const before = await stageSnapshot(s.stageId);
    const answer = await answerOf(async () =>
      appendEvent(s.auth.orgId, reset.id, await tip(reset.id), { type: "core.abandon", payload: { ...ABANDON, noResult: true }, writer: "organiser_no_result" }),
    );
    expect(answer).toEqual(refused(OWED));
    expect(await stageSnapshot(s.stageId), "nothing was written").toEqual(before);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-12 the other ledger writes that could close an owed reset have nothing to act on: a finalize and a void are refused by the engine, nothing written (non-doors, pinned)", async () => {
    // Not this guard's: a finalize locks a ledger that decided something (the module refuses an undecided one), and a void needs an event to void
    // (PR A's truth run: `core.void` on a fixture with no events is UNDO_NOOP). Pinned so the census stays true.
    const { s, reset } = await owedScene();
    const before = await stageSnapshot(s.stageId);
    const finalize = await answerOf(() => post(s.auth, reset.id, "core.finalize", {}));
    expect(finalize, "a finalize of the unplayed reset is not accepted").not.toBe("accepted");
    expect(finalize, "and is not this guard's answer").not.toEqual(refused(OWED));
    expect(await answerOf(() => post(s.auth, reset.id, "core.void", {})), "a void of nothing").toMatchObject({ code: "UNDO_NOOP" });
    expect(await stageSnapshot(s.stageId), "nothing written").toEqual(before);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-12 after a refused abandon the stage still waits on the reset: Complete does not crown GF1's winner", async () => {
    const { s, reset } = await owedScene();
    expect(await answerOf(() => post(s.auth, reset.id, "core.abandon", ABANDON))).toEqual(refused(OWED));
    const open = await withTenant(s.auth.orgId, (tx) => stageOpenCount(tx as never, s.stageId, "double_elim"));
    expect(open, "the owed reset is the one line the stage waits on (rulebook: GF1 won by the LB champion, reset unplayed)").toBe(1);
    expect(stageCompleteRB6("reset_if_needed", "lb_won", "unplayed"), "oracle: the stage is not complete").toBe(false);
    expect((await completeStage(s.auth, s.stageId)).completed, "Complete leaves the stage open").toBe(false);
  }, 600_000);
});

describe("W6 X-DE-12 the allowed ways out of an owed reset still work", () => {
  it.skipIf(!HAS_DB)("X-DE-12 a walkover on the owed reset settles it, and the stage completes with the rulebook's answer", async () => {
    const { s, ch, reset } = await owedScene();
    await post(s.auth, reset.id, "core.forfeit", { by: ch.wb, reason: "walkover" });
    const after = await resetNow(s.stageId);
    expect([after.status, (after.outcome as { winner?: string } | null)?.winner], "the LB champion is awarded the reset").toEqual(["forfeited", ch.lb]);
    expect(stageCompleteRB6("reset_if_needed", "lb_won", "walked_over"), "oracle: a walked-over reset completes the stage").toBe(true);
    expect((await completeStage(s.auth, s.stageId)).completed).toBe(true);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-12 after the reset's opponent withdraws the walkover settles it (RB6-C3) - the guard does not stand between a withdrawal and its walkover", async () => {
    const { s, ch } = await owedScene();
    const out = await withdrawEntrantCascade(s.auth, ch.wb, {});
    expect(out.walkovers, "the cascade wrote a walkover").toBeGreaterThan(0);
    const after = await resetNow(s.stageId);
    expect([after.status, (after.outcome as { winner?: string } | null)?.winner], "the reset is awarded to the finalist who stayed").toEqual(["forfeited", ch.lb]);
    expect(await answerOf(() => post(s.auth, after.id, "core.abandon", ABANDON)), "a settled reset is no longer owed: this guard does not answer for it").not.toEqual(refused(OWED));
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-12 both finalists out: the vacant title still settles the reset through Task 5b's door", async () => {
    const { s, ch } = await owedScene();
    await writeEntrantPatch(s.auth, ch.wb, { status: "withdrawn" });
    await withdrawEntrantCascade(s.auth, ch.lb, {});
    const after = await resetNow(s.stageId);
    expect([after.status, after.outcome], "the reset is the vacant match").toEqual(["forfeited", { kind: "double_walkover" }]);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DE-12 joint winners declared on the owed reset settle it: no ledger write, the stage completes, the guard stands aside; the Undo owes it again (the door the guard names)", async () => {
    const { s, ch, reset } = await owedScene();
    const eventsBefore = (await sql<{ n: number }[]>`select count(*)::int as n from score_events e join fixtures f on f.id = e.fixture_id where f.stage_id = ${s.stageId}`)[0]!.n;
    // the guard answers first, on the owed reset: the premise that joint winners is the way OUT
    expect(await answerOf(() => post(s.auth, reset.id, "core.abandon", ABANDON)), "premise: the owed reset refuses an abandon").toEqual(refused(OWED));

    const done = await declareJointWinners(s.auth, reset.id);
    const after = await resetNow(s.stageId);
    expect([after.status, after.outcome, formOf(after)], "the reset is settled by the ruling: decided, no result, the played form").toEqual(["decided", null, "played"]);
    expect([after.home, after.away].sort(), "its two finalists stay seated").toEqual([ch.wb, ch.lb].sort());
    expect(done.stage_completed, "the rulebook (RB6-C5): a settled reset completes the stage").toBe(stageCompleteRB6("reset_if_needed", "lb_won", "settled"));
    expect((await sql<{ n: number }[]>`select count(*)::int as n from score_events e join fixtures f on f.id = e.fixture_id where f.stage_id = ${s.stageId}`)[0]!.n, "no score event was written: not a ledger write").toBe(eventsBefore);
    // GF1 is untouched: the LB champion's win stands, it is no longer the deciding match
    const gf = byKey(await rowsOf(s.stageId), "gf");
    expect([gf.status, gf.outcome?.winner], "GF1 keeps its result").toEqual(["decided", ch.lb]);
    // a settled reset is no longer owed: this guard does not answer for it (the engine's own answer stands)
    expect(await answerOf(() => post(s.auth, after.id, "core.abandon", ABANDON)), "a settled reset is not this guard's").not.toEqual(refused(OWED));

    // the way back: the Undo returns the reset to owed and open, and the guard answers for it again
    await undoJointWinners(s.auth, reset.id);
    const owedAgain = await resetNow(s.stageId);
    expect([formOf(owedAgain), [owedAgain.home, owedAgain.away].sort()], "undone: owed again, both finalists seated").toEqual(["owed", [ch.wb, ch.lb].sort()]);
    expect(await answerOf(() => post(s.auth, owedAgain.id, "core.abandon", ABANDON)), "the guard answers for it again").toEqual(refused(OWED));
  }, 600_000);
});

describe("W6 X-DE-12 the guard answers for the owed reset only", () => {
  it.skipIf(!HAS_DB)("X-DE-12 a reset that is 'if needed' or not owed is not refused by this guard (the engine's own answer stands), and neither is a settled one", async () => {
    let cases = 0;
    // "if needed": GF1 not decided yet.
    {
      const s = await scene(4);
      await playToGf1(s);
      const reset = await resetNow(s.stageId);
      expect(formOf(reset), "premise: if needed").toBe("if_needed");
      expect(resetOwedRB6("reset_if_needed", "unsettled"), "oracle: not owed while GF1 is unsettled").toBe(false);
      const answer = await answerOf(() => post(s.auth, reset.id, "core.abandon", ABANDON));
      expect(answer, "if needed: refused by the engine (an unseated line), not by this guard").toMatchObject({ code: "WRONG_PHASE" });
      cases++;
    }
    // not owed: the WB champion won GF1.
    {
      const s = await scene(4);
      await playToGf1(s);
      const gf = byKey(await rowsOf(s.stageId), "gf");
      const ch = await champions(s.stageId);
      await playBadminton(s.auth, gf.id, gf.home_entrant_id === ch.wb);
      const reset = await resetNow(s.stageId);
      expect(formOf(reset), "premise: not owed").toBe("not_owed");
      expect(resetOwedRB6("reset_if_needed", "wb_won"), "oracle: the WB champion's win owes nothing").toBe(false);
      const answer = await answerOf(() => post(s.auth, reset.id, "core.abandon", ABANDON));
      expect(answer, "not owed: refused by the engine (an unseated line), not by this guard").toMatchObject({ code: "WRONG_PHASE" });
      cases++;
    }
    // settled: an owed reset the organiser settled by a walkover.
    {
      const { s, ch, reset } = await owedScene();
      await post(s.auth, reset.id, "core.forfeit", { by: ch.wb, reason: "walkover" });
      expect(formOf(await resetNow(s.stageId)), "premise: played").toBe("played");
      const answer = await answerOf(() => post(s.auth, reset.id, "core.abandon", ABANDON));
      expect(answer, "played: the engine's own answer stands - a decided match cannot be abandoned (positive pair)").toMatchObject({ code: "ALREADY_DECIDED" });
      expect(answer, "played: not this guard's answer").not.toEqual(refused(OWED));
      cases++;
    }
    // no stored form: the row an older build left (abandoned, both finalists still seated, no outcome) is not `owed` either - the guard answers for the
    // stored form `owed` and nothing wider, so the engine's own answer to a second abandon stands (a mutant that widens the predicate reds here).
    {
      const { s, reset } = await owedScene();
      await post(s.auth, reset.id, "core.start");
      await legacyAbandon(reset.id);
      const stored = await resetNow(s.stageId);
      expect(
        resetRowFormOrNull({ status: stored.status, outcome: stored.outcome, home_entrant_id: stored.home, away_entrant_id: stored.away }),
        "premise: abandoned and seated has no stored form",
      ).toBeNull();
      const answer = await answerOf(() => post(s.auth, reset.id, "core.abandon", ABANDON));
      expect(answer, "no stored form: the engine's own answer stands - an abandoned match is in the wrong phase for a second abandon (positive pair)").toMatchObject({ code: "WRONG_PHASE" });
      expect(answer, "no stored form: not this guard's answer").not.toEqual(refused(OWED));
      cases++;
    }
    expect(cases, "states asserted: if needed, not owed, played, no stored form").toBe(4);
  }, 900_000);

  it.skipIf(!HAS_DB)("X-DE-12 other fixtures of the stage are not swallowed: an ordinary line and GF1 itself can still be abandoned", async () => {
    // the guard reads the reset's ext_key, not the stage: the abandon of any other line is the engine's call
    const s = await scene(4);
    const rows = await rowsOf(s.stageId);
    const line = rows.find((r) => r.ext_key !== null && r.ext_key.startsWith("wb-") && r.home_entrant_id !== null && r.away_entrant_id !== null && r.status === "scheduled");
    expect(line, "premise: a seated winners-lane line").toBeDefined();
    await post(s.auth, line!.id, "core.start");
    expect(await answerOf(() => post(s.auth, line!.id, "core.abandon", ABANDON)), "an ordinary line: accepted").toBe("accepted");
    expect((await rowsOf(s.stageId)).find((r) => r.id === line!.id)!.status).toBe("abandoned");
    const t = await scene(4);
    await playToGf1(t);
    const gf = byKey(await rowsOf(t.stageId), "gf");
    await post(t.auth, gf.id, "core.start");
    expect(await answerOf(() => post(t.auth, gf.id, "core.abandon", ABANDON)), "GF1 (the reset is 'if needed'): accepted").toBe("accepted");
    expect(byKey(await rowsOf(t.stageId), "gf").status).toBe("abandoned");
    // The same writes in a stage whose reset IS owed: every other line is already decided, so the engine answers each one itself - but never with this
    // guard's refusal, which names the reset (a mutant that reads the stage instead of the line's own ext_key reds on the first).
    const { s: o, reset: owedReset } = await owedScene();
    const others = (await rowsOf(o.stageId)).filter((r) => r.id !== owedReset.id);
    expect(others.length, "premise: the owed stage has other lines to ask").toBeGreaterThan(1);
    for (const row of others) {
      expect(await answerOf(() => post(o.auth, row.id, "core.abandon", ABANDON)), `${row.ext_key}: not this guard's answer`).not.toEqual(refused(OWED));
    }
  }, 900_000);

  it.skipIf(!HAS_DB)("X-DE-12 the guard reads the stored row every time: GF1 taken back un-owes the reset, re-decided it is owed again and refused again", async () => {
    const { s, ch, reset } = await owedScene();
    expect(await answerOf(() => post(s.auth, reset.id, "core.abandon", ABANDON)), "owed: refused").toEqual(refused(OWED));
    // Take back GF1's deciding game: GF1 is undecided, the reset is 'if needed' (unseated) - not this guard's.
    const gfId = byKey(await rowsOf(s.stageId), "gf").id;
    await undoLast(s.auth, gfId);
    expect(formOf(await resetNow(s.stageId)), "premise: GF1 taken back, the reset reads 'if needed'").toBe("if_needed");
    expect(await answerOf(() => post(s.auth, reset.id, "core.abandon", ABANDON)), "if needed: the engine's answer, not this guard's").toMatchObject({ code: "WRONG_PHASE" });
    // GF1 decided again for the LB champion: owed again, refused again.
    const gf = byKey(await rowsOf(s.stageId), "gf");
    const winnerHome = gf.home_entrant_id === ch.lb;
    await post(s.auth, gfId, "badminton.game.summary", winnerHome ? { home: 21, away: 10 } : { home: 10, away: 21 });
    expect(formOf(await resetNow(s.stageId)), "premise: owed again").toBe("owed");
    expect(await answerOf(() => post(s.auth, reset.id, "core.abandon", ABANDON)), "owed again: refused again").toEqual(refused(OWED));
  }, 900_000);
});

describe("W6 X-DE-12 once the reset has started, GF1's winner is locked (RB6-G9)", () => {
  const STARTS = ["begun", "decided by play", "walkover"] as const;
  type Start = (typeof STARTS)[number];
  /** GF1 in three games for the LB champion (so the reset is owed), then the reset taken to `how`: a Start, a played result, a walkover to the LB champion. */
  async function startedScene(how: Start) {
    const s = await scene(4);
    await playToGf1(s);
    const gf1 = await playGf1ThreeGames(s, "lb");
    const ch = await champions(s.stageId);
    const reset = await resetNow(s.stageId);
    expect(formOf(reset), `${how}: premise - owed`).toBe("owed");
    if (how === "begun") await post(s.auth, reset.id, "core.start");
    else if (how === "decided by play") await playBadminton(s.auth, reset.id, true);
    else await post(s.auth, reset.id, "core.forfeit", { by: ch.wb, reason: "walkover" });
    const started = await resetNow(s.stageId);
    expect(started.status, `${how}: premise - the reset has started`).not.toBe("scheduled");
    return { s, ch, gf1, started };
  }
  /** A Correct of GF1's decisive game to `payload`, at the ledger's tip. */
  const correct = (s: Scene, g: { gfId: string; thirdGameId: string }, payload: unknown) =>
    answerOf(async () =>
      scoreEvent(s.auth, g.gfId, { expected_seq: await tip(g.gfId), type: "badminton.game.summary", payload, replaces_event_id: g.thirdGameId } as never),
    );

  it.skipIf(!HAS_DB)("X-DE-12 a GF1 correction that changes its winner is refused by name once the reset has started - a Correct and a Take back, twice, nothing written", async () => {
    // differential: today the same write is refused as NEXT_MATCH_STARTED (409) by `hasStarted` - the refusal exists, only its name and copy are owed.
    let cases = 0;
    for (const how of STARTS) {
      const { s, gf1 } = await startedScene(how);
      const before = await stageSnapshot(s.stageId);
      for (const attempt of [1, 2]) {
        expect(await correct(s, gf1, gf1.flipped), `${how}: attempt ${attempt} - a Correct that flips the winner is refused by name`).toEqual(refused(LOCKED));
        expect(await answerOf(() => undoLast(s.auth, gf1.gfId)), `${how}: attempt ${attempt} - a Take back of the deciding game is refused by name`).toEqual(refused(LOCKED));
        expect(await stageSnapshot(s.stageId), `${how}: attempt ${attempt} wrote nothing`).toEqual(before);
        cases++;
      }
    }
    expect(cases, "(start, attempt) cases asserted").toBe(STARTS.length * 2);
  }, 1_800_000);

  it.skipIf(!HAS_DB)("X-DE-12 a same-winner score fix on GF1 is allowed once the reset has started: GF1's score changes, nothing on the reset does (RB6-G9)", async () => {
    let cases = 0;
    for (const how of STARTS) {
      const { s, gf1, started } = await startedScene(how);
      const eventsBefore = (await activeEvents(gf1.gfId)).length;
      expect(await correct(s, gf1, gf1.sameWinner), `${how}: the same-winner Correct is accepted`).toBe("accepted");
      const live = await activeEvents(gf1.gfId);
      expect(live.length, `${how}: GF1 keeps the same number of live events (the decisive game replaced)`).toBe(eventsBefore);
      expect(live.at(-1)!.id, `${how}: GF1's decisive game is the replacement`).not.toBe(gf1.thirdGameId);
      expect(withoutVersion(await resetNow(s.stageId)), `${how}: nothing on the reset moved`).toEqual(withoutVersion(started));
      cases++;
    }
    expect(cases, "starts asserted").toBe(STARTS.length);
  }, 1_800_000);

  it.skipIf(!HAS_DB)("X-DE-12 through API v1 the locked winner is a 422 GRAND_FINAL_WINNER_LOCKED that names the reset as next_match, twice, and writes nothing (what the OpenAPI summary promises)", async () => {
    // fix round 1 (M3): the scoreEvent-level cases above never saw the wire; the route's envelope is what an API-key client reads.
    const { s, gf1 } = await startedScene("begun");
    const key = await manageKey(s);
    const resetRow = byKey(await rowsOf(s.stageId), RESET_EXT_KEY);
    const before = await stageSnapshot(s.stageId);
    let asked = 0;
    for (const attempt of [1, 2]) {
      const res = await eventsRoute(
        new Request(`http://test.local/api/v1/fixtures/${gf1.gfId}/events`, {
          method: "POST",
          headers: keyed(key),
          body: JSON.stringify({ expected_seq: await tip(gf1.gfId), type: "badminton.game.summary", payload: gf1.flipped, replaces_event_id: gf1.thirdGameId }),
        }),
        { params: Promise.resolve({ id: gf1.gfId }) },
      );
      const body = (await res.json()) as { ok: boolean; error?: { code?: string; next_match?: { fixture_id?: string; round?: number; seq?: number } } };
      expect([res.status, body.ok, body.error?.code], `attempt ${attempt}: 422, refused, by name`).toEqual([422, false, LOCKED]);
      expect(body.error?.next_match, `attempt ${attempt}: the reset is named as next_match (its id, round and seq are the row's own)`).toMatchObject({
        fixture_id: resetRow.id,
        round: resetRow.round_no,
        seq: resetRow.seq_in_round,
      });
      expect(await stageSnapshot(s.stageId), `attempt ${attempt}: nothing written`).toEqual(before);
      asked++;
    }
    expect(asked, "attempts asserted").toBe(2);
  }, 900_000);

  it.skipIf(!HAS_DB)("X-DE-12 a JOINT-ruled reset locks GF1's winner too, and the refusal names the way back - Undo joint winners, in all four locales; voiding the reset is no way back; following the remedy lets the correction through", async () => {
    // differential: today the refusal says "the reset has started ... Void the reset first", and a void of a ruled reset is refused (it holds no event to void) - the sentence
    // sent the organiser to a door that is shut. The way back is the ruling's own Undo.
    const LOCALES: Record<string, Record<string, string>> = { en, es, fr, nl };
    const JOINT_LOCKED = "GRAND_FINAL_WINNER_LOCKED_JOINT";
    const s = await scene(4);
    await playToGf1(s);
    const gf1 = await playGf1ThreeGames(s, "lb");
    const reset = await resetNow(s.stageId);
    expect(formOf(reset), "premise: the reset is owed").toBe("owed");
    await declareJointWinners(s.auth, reset.id);
    const ruled = await resetNow(s.stageId);
    expect([ruled.status, ruled.outcome], "premise: the reset is joint-ruled (decided, no result)").toEqual(["decided", null]);
    const before = await stageSnapshot(s.stageId);

    const errorOf = async (run: () => Promise<unknown>) => {
      try {
        await run();
      } catch (err) {
        return err as { status?: number; code?: string; message: string; extra?: { next_match?: { fixture_id?: string } } };
      }
      throw new Error("rig: the write was accepted");
    };
    let texts = 0;
    // the wire error itself (code, status, the reset as next_match): the Correct and the Take back, straight through their doors
    const viaCorrect = await errorOf(async () => scoreEvent(s.auth, gf1.gfId, { expected_seq: await tip(gf1.gfId), type: "badminton.game.summary", payload: gf1.flipped, replaces_event_id: gf1.thirdGameId } as never));
    const viaTakeBack = await errorOf(() => undoLast(s.auth, gf1.gfId));
    for (const [what, err] of [["a Correct that flips the winner", viaCorrect], ["a Take back of the deciding game", viaTakeBack]] as const) {
      expect([err.status, err.code], `${what}: refused by the joint case's own name`).toEqual([REFUSED_STATUS, JOINT_LOCKED]);
      expect(err.extra?.next_match?.fixture_id, `${what}: the reset is named as next_match`).toBe(reset.id);
      for (const [locale, dict] of Object.entries(LOCALES)) {
        const bound = ((key: string) => dict[key] ?? `MISSING:${key}`) as never;
        const undoLabel = dict["jointWinners.undo"]!;
        const text = doubleElimRefusalText(err.code as never, err.extra ?? {}, bound);
        expect(text, `${what}: ${locale} says the family's sentence`).toBe(dict[`doubleElim.refusal.${JOINT_LOCKED}`]);
        expect(text, `${what}: ${locale} names the locale's own "${undoLabel}" button`).toContain(undoLabel);
        const pad = refusalText({ code: JOINT_LOCKED, message: "the server's English" }, bound);
        expect(REFUSAL_KEY[JOINT_LOCKED], "the pad routes it through REFUSAL_KEY").toBe("scorepad.refusal.grandFinalWinnerLockedJoint");
        expect(pad, `${what}: the ${locale} pad says its own sentence`).toBe(dict["scorepad.refusal.grandFinalWinnerLockedJoint"]);
        expect(pad, `${what}: the ${locale} pad names the button too`).toContain(undoLabel);
        const lead = dict["scorepad.refusal.nextMatchStarted"]!.split(/[—:]/)[0]!.trim();
        expect(pad!.startsWith(lead), `${what}: the ${locale} pad leads with "${lead}"`).toBe(true);
        texts++;
      }
      expect(en[`doubleElim.refusal.${JOINT_LOCKED}` as keyof typeof en], `${what}: the English does not send the organiser to void the reset`).not.toMatch(/void the reset/i);
    }
    expect(texts, "(refusal, locale) pairs asserted").toBe(2 * 4);
    expect(await stageSnapshot(s.stageId), "both refusals wrote nothing").toEqual(before);

    // the sentence it replaces sent the organiser to a shut door: a void of the ruled reset is refused and writes nothing
    expect(await answerOf(() => post(s.auth, reset.id, "core.void", {})), "voiding the ruled reset is no way back").not.toBe("accepted");
    expect(await stageSnapshot(s.stageId), "and writes nothing").toEqual(before);

    // the way back: Undo joint winners, then the same Correct goes through and the reset follows the rulebook (the WB champion won: not owed)
    await undoJointWinners(s.auth, reset.id);
    expect(formOf(await resetNow(s.stageId)), "undone: the reset is owed again and unplayed").toBe("owed");
    expect(await correct(s, gf1, gf1.flipped), "after the Undo the winner can change").toBe("accepted");
    expect(formOf(await resetNow(s.stageId)), "and the reset follows: not owed").toBe("not_owed");
  }, 900_000);

  it.skipIf(!HAS_DB)("X-DE-12 before the reset starts, a GF1 correction is allowed in both directions and the reset follows the rulebook", async () => {
    const s = await scene(4);
    await playToGf1(s);
    const gf1 = await playGf1ThreeGames(s, "lb");
    const ch = await champions(s.stageId);
    expect(formOf(await resetNow(s.stageId)), "premise: owed").toBe("owed");
    // LB champion -> WB champion: the reset is no longer owed (the stored void row).
    expect(await correct(s, gf1, gf1.flipped), "the winner flips: accepted before the reset starts").toBe("accepted");
    let r = await resetNow(s.stageId);
    expect(resetOwedRB6("reset_if_needed", "wb_won"), "oracle: the WB champion's win owes nothing").toBe(false);
    expect([formOf(r), r.home, r.away], "the reset follows: not owed, unseated").toEqual(["not_owed", null, null]);
    // and back: WB champion -> LB champion, owed again, both finalists seated.
    const third = { gfId: gf1.gfId, thirdGameId: (await activeEvents(gf1.gfId)).at(-1)!.id };
    expect(await correct(s, third, gf1.flipped.home === 21 ? { home: 10, away: 21 } : { home: 21, away: 10 }), "and back again: accepted").toBe("accepted");
    r = await resetNow(s.stageId);
    expect(resetOwedRB6("reset_if_needed", "lb_won"), "oracle: the LB champion's win owes the reset").toBe(true);
    expect([formOf(r), [r.home, r.away].sort()], "the reset follows: owed, both finalists seated").toEqual(["owed", [ch.wb, ch.lb].sort()]);
  }, 900_000);
});

describe("W6 X-DW-3 a double walkover on a grand final or its reset is refused and the match stays open (RB6-F8, ruling 84)", () => {
  const BOTH = { by: "both", reason: "walkover" };

  it.skipIf(!HAS_DB)("X-DW-3 a double walkover on GF1 is refused and GF1 stays open", async () => {
    const s = await scene(4);
    await playToGf1(s);
    const gf = byKey(await rowsOf(s.stageId), "gf");
    const open = () => withTenant(s.auth.orgId, (tx) => stageOpenCount(tx as never, s.stageId, "double_elim"));
    const [beforeRows, beforeOpen] = [await stageSnapshot(s.stageId), await open()];
    expect(beforeOpen, "premise: GF1 and its reset are open").toBeGreaterThan(0);
    expect(await answerOf(() => post(s.auth, gf.id, "core.forfeit", BOTH)), "refused: a grand final has no next match to send nobody to").toMatchObject({ code: "DOUBLE_WALKOVER_NO_NEXT_MATCH" });
    expect(await stageSnapshot(s.stageId), "nothing written").toEqual(beforeRows);
    expect(await open(), "the stage still waits on the same lines").toBe(beforeOpen);
  }, 600_000);

  it.skipIf(!HAS_DB)("X-DW-3 a double walkover on the owed reset is refused and the reset stays open (the new proof)", async () => {
    const { s, reset } = await owedScene();
    const open = () => withTenant(s.auth.orgId, (tx) => stageOpenCount(tx as never, s.stageId, "double_elim"));
    const [beforeRows, beforeOpen] = [await stageSnapshot(s.stageId), await open()];
    for (const attempt of [1, 2]) {
      expect(await answerOf(() => post(s.auth, reset.id, "core.forfeit", BOTH)), `attempt ${attempt}: refused`).toMatchObject({ code: "DOUBLE_WALKOVER_NO_NEXT_MATCH" });
    }
    expect(await stageSnapshot(s.stageId), "nothing written").toEqual(beforeRows);
    expect(beforeOpen, "premise: the owed reset is open").toBe(1);
    expect(await open(), "the stage still waits on the reset").toBe(1);
    expect(formOf(await resetNow(s.stageId)), "and it is still owed").toBe("owed");
  }, 600_000);
});

/** An owed reset in a stage of ANY sport, built sport-blind: every line before GF1 by a walkover of the away side (one loss, so the loser drops), then GF1 by
 *  the WB champion's forfeit - the LB champion won, so the reset is owed with both finalists seated. `divisionConfig` names the division's rules (an abandon policy). */
async function owedSceneForSport(key: string, sportModule: (typeof builtinModules)[number], divisionConfig?: Record<string, unknown>) {
  const variant = Object.keys(sportModule.variants)[0];
  if (variant === undefined) throw new Error(`${key} declares no variant`);
  const s = await seedBracket({
    sport: key,
    variant: declaredVariant(key, variant),
    stageKind: "double_elim",
    entrants: 4,
    stageConfig: { bracketReset: true },
    ...(divisionConfig === undefined ? {} : { divisionConfig }),
  });
  for (let guard = 0; guard < 40; guard++) {
    const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && notGfOrReset(r));
    if (next === undefined) break;
    await post(s.auth, next.id, "core.forfeit", { by: next.away_entrant_id!, reason: "walkover" });
  }
  const ch = await champions(s.stageId);
  const gf = byKey(await rowsOf(s.stageId), "gf");
  await post(s.auth, gf.id, "core.forfeit", { by: ch.wb, reason: "walkover" });
  const reset = await resetNow(s.stageId);
  expect([formOf(reset), [reset.home, reset.away].sort()], `${key}: premise - owed, both seated`).toEqual(["owed", [ch.lb, ch.wb].sort()]);
  return { s, ch, reset };
}

describe("W6 X-DE-12 every sport: the owed reset's abandon is refused through the sport-blind door", () => {
  it.skipIf(!HAS_DB)("X-DE-12 every sport: an abandon of the owed reset is refused by name and nothing is written (registry swept, counted)", async () => {
    let refusals = 0;
    const sports = await forEachSportAsync(async ({ key, module: sportModule }) => {
      const { s, reset } = await owedSceneForSport(key, sportModule);
      const before = await stageSnapshot(s.stageId);
      expect(await answerOf(() => post(s.auth, reset.id, "core.abandon", ABANDON)), `${key}: refused by name`).toEqual(refused(OWED));
      expect(await stageSnapshot(s.stageId), `${key}: nothing written`).toEqual(before);
      refusals++;
    });
    expect(sports, "the registry's whole size").toBe(builtinModules.length);
    expect(refusals, "refusals asserted: one per sport").toBe(builtinModules.length);
  }, 3_600_000);
});

describe("W6 X-DE-12 an abandon the policy DECIDES is a result, so the owed reset takes it (fix round 1, I1)", () => {
  // "Without a result" (X-DE-12): the guard answers for the RESULTING state. An abandon that decided nobody leaves the fixture `abandoned` and is refused; an
  // abandon the division's policy turns into a win ("Result stands") is a result and goes through. The sports are the registry's own: the ones whose module
  // declares `award` among its `abandonOptions`; the leader is the side that scored, so the expected winner is the policy's own rule, never read from the code.
  const AWARD_SPORTS = builtinModules.filter((m) => m.abandonOptions?.includes("award"));
  /** A goal for `by`. A sport whose preset requires the goal's type (field hockey: `GOAL_KIND_REQUIRED`, strict on write) refuses the bare event BY NAME, and
   *  the retry carries `fg`, the open-play kind that sport declares (`goalKinds: fg | pc | stroke | og`; an untyped goal is read as one) - nothing else is asked of it. */
  async function goal(s: Scene, fixtureId: string, sportKey: string, by: string): Promise<void> {
    try {
      await post(s.auth, fixtureId, `${sportKey}.goal`, { by });
    } catch (err) {
      if ((err as { code?: string }).code !== "GOAL_KIND_REQUIRED") throw err;
      await post(s.auth, fixtureId, `${sportKey}.goal`, { by, kind: "fg" });
    }
  }
  const withPolicy = (m: (typeof builtinModules)[number], abandonPolicy: "award" | "replay") => ({
    ...(m.variants[declaredVariant(m.key, Object.keys(m.variants)[0]!)] as Record<string, unknown>),
    abandonPolicy,
  });

  it.skipIf(!HAS_DB)("X-DE-12 award policy: a leader's abandon of the owed reset decides it for the leader (either side), and the stage completes; the same abandon under the replay policy, and a level one under award, are still refused", async () => {
    expect(AWARD_SPORTS.length, "the registry's award-policy sports (the module's own abandonOptions) - zero would sweep nothing").toBeGreaterThan(0);
    let decided = 0;
    let level = 0;
    let replay = 0;
    for (const m of AWARD_SPORTS) {
      // award + a leader: the abandon is a result, for whichever side leads
      for (const lead of ["home", "away"] as const) {
        const { s, reset } = await owedSceneForSport(m.key, m, withPolicy(m, "award"));
        const leader = (lead === "home" ? reset.home : reset.away)!;
        const trailer = (lead === "home" ? reset.away : reset.home)!;
        await post(s.auth, reset.id, "core.start");
        await goal(s, reset.id, m.key, leader);
        expect(await answerOf(() => post(s.auth, reset.id, "core.abandon", ABANDON)), `${m.key}/${lead}: award policy, a leader - the abandon is a result, accepted`).toBe("accepted");
        const after = await resetNow(s.stageId);
        expect(after.status, `${m.key}/${lead}: the reset is decided`).toBe("decided");
        expect(after.outcome, `${m.key}/${lead}: the side that was ahead wins (the policy's rule)`).toMatchObject({ kind: "win", winner: leader, loser: trailer });
        expect(formOf(after), `${m.key}/${lead}: a decided reset reads played`).toBe("played");
        expect((await completeStage(s.auth, s.stageId)).completed, `${m.key}/${lead}: the stage completes`).toBe(true);
        decided++;
      }
      // award + level: no winner to award, so the abandon decides nobody - refused, twice, nothing written
      {
        const { s, reset } = await owedSceneForSport(m.key, m, withPolicy(m, "award"));
        await post(s.auth, reset.id, "core.start");
        await goal(s, reset.id, m.key, reset.home!);
        await goal(s, reset.id, m.key, reset.away!);
        const before = await stageSnapshot(s.stageId);
        for (const attempt of [1, 2]) {
          expect(await answerOf(() => post(s.auth, reset.id, "core.abandon", ABANDON)), `${m.key}: award policy, level - attempt ${attempt} is refused by name`).toEqual(refused(OWED));
          expect(await stageSnapshot(s.stageId), `${m.key}: attempt ${attempt} wrote nothing`).toEqual(before);
        }
        expect(formOf(await resetNow(s.stageId)), `${m.key}: still owed`).toBe("owed");
        level++;
      }
      // replay + a leader: the SAME events as the first case, only the policy differs - the abandon decides nobody
      {
        const { s, reset } = await owedSceneForSport(m.key, m, withPolicy(m, "replay"));
        await post(s.auth, reset.id, "core.start");
        await goal(s, reset.id, m.key, reset.home!);
        const before = await stageSnapshot(s.stageId);
        expect(await answerOf(() => post(s.auth, reset.id, "core.abandon", ABANDON)), `${m.key}: replay policy, a leader - refused by name`).toEqual(refused(OWED));
        expect(await stageSnapshot(s.stageId), `${m.key}: nothing written`).toEqual(before);
        replay++;
      }
    }
    expect([decided, level, replay], "cases asserted: leader x2 sides, level, replay - per award sport").toEqual([AWARD_SPORTS.length * 2, AWARD_SPORTS.length, AWARD_SPORTS.length]);
  }, 3_600_000);
});

describe("W6 X-DE-12 assertResetNotOwed answers for the stored form `owed` of the stage's reset row, at its own interface (fix round 1)", () => {
  // The funnel asks it only after the fold, and the fold refuses every non-owed reset first (unseated, decided, abandoned), so the predicate's other
  // direction cannot be driven through a write. It is driven here, at the module's own interface, in one transaction per ask.
  const ask = (fixtureId: string) => sql.begin(async (tx) => assertResetNotOwed(tx as never, fixtureId)).then(() => "passes" as const, (e: unknown) => (e as { code?: string }).code ?? "threw");

  it.skipIf(!HAS_DB)("X-DE-12 it refuses the owed reset only: every other stored form, every other line of the stage and an unknown id pass (each form positively reached)", async () => {
    const seen: string[] = [];
    // owed: refused by name (the positive); the same stage's other lines pass (a mutant reading the stage instead of the line's own ext_key reds here)
    const { s, ch, reset } = await owedScene();
    expect(await ask(reset.id), "owed: refused by name").toBe(OWED);
    seen.push("owed");
    const others = (await rowsOf(s.stageId)).filter((r) => r.id !== reset.id);
    expect(others.length, "premise: the owed stage has other lines").toBeGreaterThan(1);
    for (const row of others) expect(await ask(row.id), `${row.ext_key}: an ordinary line of an owed stage passes`).toBe("passes");
    expect(await ask("00000000-0000-4000-8000-000000000000"), "an unknown id passes (the funnel's own not-found stands)").toBe("passes");
    // played: a walkover settled it
    await post(s.auth, reset.id, "core.forfeit", { by: ch.wb, reason: "walkover" });
    expect(formOf(await resetNow(s.stageId)), "premise: played").toBe("played");
    expect(await ask(reset.id), "played passes").toBe("passes");
    seen.push("played");
    // if needed: GF1 not decided yet
    {
      const t = await scene(4);
      await playToGf1(t);
      const r = await resetNow(t.stageId);
      expect(formOf(r), "premise: if needed").toBe("if_needed");
      expect(await ask(r.id), "if needed passes").toBe("passes");
      seen.push("if_needed");
    }
    // not owed: the WB champion won GF1 (the stored void line)
    {
      const t = await scene(4);
      await playToGf1(t);
      const gf = byKey(await rowsOf(t.stageId), "gf");
      const c = await champions(t.stageId);
      await playBadminton(t.auth, gf.id, gf.home_entrant_id === c.wb);
      const r = await resetNow(t.stageId);
      expect(formOf(r), "premise: not owed").toBe("not_owed");
      expect(await ask(r.id), "not owed passes").toBe("passes");
      seen.push("not_owed");
    }
    // no stored form: the row an older build left (abandoned, both finalists still seated, no outcome)
    {
      const { s: t, reset: r } = await owedScene();
      await post(t.auth, r.id, "core.start");
      await legacyAbandon(r.id);
      const stored = await resetNow(t.stageId);
      expect(resetRowFormOrNull({ status: stored.status, outcome: stored.outcome, home_entrant_id: stored.home, away_entrant_id: stored.away }), "premise: no stored form").toBeNull();
      expect(await ask(r.id), "no stored form passes").toBe("passes");
      seen.push("unreadable");
    }
    expect(seen, "forms reached, each one by a premise assertion").toEqual(["owed", "played", "if_needed", "not_owed", "unreadable"]);
  }, 1_800_000);
});
