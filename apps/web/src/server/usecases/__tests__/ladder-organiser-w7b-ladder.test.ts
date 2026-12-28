// W7b PR 1 T6: what an organiser does on a ladder, and players who leave and come back (rulebook-W7-americano-mexicano-ladder.md §10,
// RB7-D12, D19, D22 to D26, D30).
//
// The six players are their seeds, 1 to 6, which are also the rungs they start on; "152346" reads the ladder top rung first. Every
// expected order is written by hand from the rulebook. Everything goes through the product's own doors.
//
// Single sport (generic): the ladder lives in the stage, and no sport module reads who is on it.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import type { AuthCtx } from "@/server/api-v1/auth";
import { backendPidOf, waitForParked } from "@/server/tv/__tests__/_row-lock-race";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, deleteEntrant, patchEntrant } from "../entrants";
import { OrganiserLadder } from "@/server/api-v1/schemas";
import { organiserLadder } from "../ladder";
import { publicLadder, type PublicLadder } from "../ladder/public-view";
import {
  cancelLadderChallenge, completeStage, createStages, issueChallenge, patchLadderStage, placeOnLadder, previewReplaceStages, replaceStages, setLadderAway,
} from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { previewWithdrawal } from "../withdrawal-preview";
import { buildDivisionDocModel } from "../exports";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { ladderOrder } from "../../../../../../packages/reference/src/index.ts";
import { withdrawRegistrationPublic } from "../registrations";
import { seedRegistration } from "./_registration-fixtures";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  /** Entrant ids by seed: `ids[0]` is player 1. */
  ids: string[];
}

/** A ladder of `n` seeded players with the rulebook's limits, running unless `start` is false. */
async function ladder({ n = 6, start = true, config = {} }: { n?: number; start?: boolean; config?: Record<string, number> } = {}): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  await setOrgPlan(auth.orgId, "pro");
  await invalidateOrgEntitlements(auth.orgId);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Ladder organiser " + randomUUID().slice(0, 6), visibility: "public", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  const rows = await createEntrants(
    auth,
    division.id,
    Array.from({ length: n }, (_, i) => ({ kind: "individual" as const, display_name: `P${i + 1}`, seed: i + 1, members: [] })),
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "ladder" as never, name: "Club ladder", config });
  if (start) await startDivision(auth, division.id);
  return { auth, divisionId: division.id, stageId: stage!.id, ids: rows.map((r) => r.id) };
}

const id = (r: Rig, seed: number) => r.ids[seed - 1]!;
const digits = (r: Rig, order: readonly string[]) => order.map((e) => String(r.ids.indexOf(e) + 1)).join("");
const issue = async (r: Rig, challenger: number, defender: number) =>
  (await issueChallenge(r.auth, r.stageId, { challenger_id: id(r, challenger), opponent_id: id(r, defender) })).fixture_id;

/** The stored order, as the panel and the API read it. */
async function stored(r: Rig): Promise<string> {
  const [row] = await sql<{ o: string[] | null }[]>`select config->'ladder_order' as o from stages where id = ${r.stageId}`;
  return row!.o === null ? "none" : digits(r, row!.o);
}

/** The stored standings, as seeds; "none" when nothing is stored. */
async function table(r: Rig): Promise<string> {
  const [snap] = await sql<{ rows: { entrantId: string }[] }[]>`select rows from standings_snapshots where stage_id = ${r.stageId} and pool_id is null`;
  return snap === undefined ? "none" : digits(r, snap.rows.map((x) => x.entrantId));
}

/** The refusal a call answers with, as the wire carries it; a call that goes through fails the test. */
async function refusal(call: Promise<unknown>): Promise<{ status: number; code: string; extra: Record<string, unknown> }> {
  try {
    await call;
  } catch (e) {
    const { status, code, extra } = e as { status: number; code: string; extra: Record<string, unknown> };
    return { status, code, extra };
  }
  throw new Error("expected a refusal, the call went through");
}

const nextSeq = async (fixtureId: string) =>
  (await sql<{ n: number }[]>`select coalesce(max(seq), 0)::int as n from score_events where fixture_id = ${fixtureId}`)[0]!.n;
const post = async (r: Rig, fixtureId: string, type: string, payload: unknown = {}) =>
  scoreEvent(r.auth, fixtureId, { expected_seq: await nextSeq(fixtureId), type, payload } as never);

/** The challenge's match is played to a result. */
async function play(r: Rig, fixtureId: string, won: "challenger" | "defender"): Promise<void> {
  if ((await nextSeq(fixtureId)) === 0) await post(r, fixtureId, "core.start");
  await post(r, fixtureId, "generic.result", won === "challenger" ? { p1Score: 21, p2Score: 11 } : { p1Score: 9, p2Score: 21 });
}

/** A challenge as it stands: its match's status and result, and its own row. */
async function challengeOf(fixtureId: string) {
  const [row] = await sql<{ match: string; result: boolean; challenge: string; reason: string | null; closed: boolean }[]>`
    select f.status as match, f.outcome is not null as result, c.status as challenge, c.cancel_reason as reason, c.closed_at is not null as closed
      from fixtures f join ladder_challenges c on c.fixture_id = f.id where f.id = ${fixtureId}`;
  return row;
}
const place = async (r: Rig, seed: number, rung: number) =>
  digits(r, (await placeOnLadder(r.auth, r.stageId, { entrant_id: id(r, seed), rung })).ladder_order);
const away = async (r: Rig, seed: number, on: boolean) => (await setLadderAway(r.auth, r.stageId, { entrant_id: id(r, seed), away: on })).cancelled_fixture_ids;
const cancel = (r: Rig, fixtureId: string) => cancelLadderChallenge(r.auth, r.stageId, fixtureId);
const withdraw = (r: Rig, seed: number) => withdrawEntrantCascade(r.auth, id(r, seed));
const reinstate = (r: Rig, seed: number) => patchEntrant(r.auth, id(r, seed), { status: "registered" } as never);
/** A newcomer to the running ladder: the next seed. */
async function join(r: Rig): Promise<void> {
  const seed = r.ids.length + 1;
  const [e] = await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: `P${seed}`, seed, members: [] }]);
  r.ids.push(e!.id);
}
const CANCELLED_AS = (reason: string) => ({ match: "cancelled", result: false, challenge: "cancelled", reason, closed: true });

describe("W7b T6: a player leaves the ladder", () => {
  it.skipIf(!HAS_DB)("RB7-D24, RB7-D26: before Start, the others close up, their open challenge is cancelled and the opponent can be challenged at once", async () => {
    const r = await ladder({ start: false });
    const open = await issue(r, 4, 3);
    await withdrawEntrantCascade(r.auth, id(r, 4));
    expect(await challengeOf(open)).toEqual(CANCELLED_AS("left"));
    expect(await stored(r)).toBe("12356");
    expect(await issue(r, 5, 3), "3 holds no challenge any more").toBeTruthy();
  });

  it.skipIf(!HAS_DB)("RB7-D24, RB7-D26: after Start, the same, and a played result stands", async () => {
    const r = await ladder();
    await play(r, await issue(r, 5, 2), "challenger"); // 1 5 2 3 4 6
    const sent = await issue(r, 5, 1);
    const received = await issue(r, 3, 5);
    const out = await withdrawEntrantCascade(r.auth, id(r, 5));
    expect(out).toMatchObject({ policy: "none", walkovers: 0, voided: 0, challenges_cancelled: 2 });
    expect([await challengeOf(sent), await challengeOf(received)]).toEqual([CANCELLED_AS("left"), CANCELLED_AS("left")]);
    // 5's win over 2 stands: 2, 3 and 4 dropped a rung each, and get it back only because 5 is gone.
    expect(await stored(r)).toBe("12346");
    expect(await table(r), "the stored table closes up too").toBe("12346");
    const [won] = await sql<{ status: string }[]>`
      select f.status from fixtures f join ladder_challenges c on c.fixture_id = f.id where f.stage_id = ${r.stageId} and c.status = 'played'`;
    expect(won!.status).toBe("decided");
    expect([await issue(r, 2, 1), await issue(r, 4, 3)].length, "1 and 3 can both be challenged").toBe(2);
  });

  it.skipIf(!HAS_DB)("RB7-D26: a match in play when a player leaves is cancelled with no result, and what was scored stays in its history", async () => {
    const r = await ladder();
    const open = await issue(r, 5, 4);
    await post(r, open, "core.start");
    await withdrawEntrantCascade(r.auth, id(r, 5));
    expect(await challengeOf(open)).toEqual(CANCELLED_AS("left"));
    expect(await nextSeq(open)).toBe(1);
    expect(await stored(r)).toBe("12346");
  });

  it.skipIf(!HAS_DB)("RB7-D24: a disqualified player leaves the same way", async () => {
    const r = await ladder();
    const open = await issue(r, 5, 4);
    await patchEntrant(r.auth, id(r, 5), { status: "disqualified" } as never);
    expect(await challengeOf(open)).toEqual(CANCELLED_AS("left"));
    expect(await stored(r)).toBe("12346");
  });

  it.skipIf(!HAS_DB)("RB7-D24, RB7-D26: a player who withdraws their own registration before Start leaves the same way", async () => {
    const r = await ladder({ start: false });
    const open = await issue(r, 4, 3);
    const [division] = await sql<{ competition_id: string }[]>`select competition_id from divisions where id = ${r.divisionId}`;
    const { registration, access_token } = await seedRegistration(
      division!.competition_id, r.divisionId, { fee_cents: 0, currency: "eur", payment_method: "offline" }, { displayName: "P4", status: "confirmed" },
    );
    await sql`update registrations set entrant_id = ${id(r, 4)} where id = ${registration.id}`;
    await withdrawRegistrationPublic(registration.id, access_token);
    expect(await challengeOf(open)).toEqual(CANCELLED_AS("left"));
    expect(await stored(r)).toBe("12356");
    expect(await issue(r, 5, 3), "3 holds no challenge any more").toBeTruthy();
  });

  it.skipIf(!HAS_DB)("RB7-D24: a player deleted before Start leaves no match behind, and the ladder can still finish", async () => {
    const r = await ladder({ start: false });
    const open = await issue(r, 4, 3);
    await deleteEntrant(r.auth, id(r, 4));
    const [match] = await sql<{ status: string }[]>`select status from fixtures where id = ${open}`;
    expect(match!.status).toBe("cancelled");
    expect(await stored(r)).toBe("12356");
    await startDivision(r.auth, r.divisionId);
    await play(r, await issue(r, 5, 3), "challenger"); // 1 2 5 3 6
    expect((await completeStage(r.auth, r.stageId)).completed).toBe(true);
    expect(await table(r)).toBe("12536");
  });

  it.skipIf(!HAS_DB)("RB7-D26: the Withdraw dialog says what then happens, before Start and after it: challenges cancelled, nothing walked over", async () => {
    for (const start of [false, true]) {
      const r = await ladder({ start });
      const open = await issue(r, 4, 3);
      const preview = await previewWithdrawal(r.auth, id(r, 4), "withdrawn");
      expect(preview, `started ${start}`).toMatchObject({
        started: start,
        cascade: true,
        stages: [{ stage_kind: "ladder", mode: "challenges_cancelled", played: 0, pending: [{ fixture_id: open, opponent: "P3" }], undo: "bottom_rung" }],
      });
      expect(await withdraw(r, 4)).toMatchObject({ walkovers: 0, challenges_cancelled: preview.stages[0]!.pending.length });
    }
  });

  it.skipIf(!HAS_DB)("RB7-D24: a finished ladder ranks nobody who left", async () => {
    const r = await ladder();
    await play(r, await issue(r, 5, 2), "challenger"); // 1 5 2 3 4 6
    await withdrawEntrantCascade(r.auth, id(r, 1));
    expect((await completeStage(r.auth, r.stageId)).completed).toBe(true);
    expect(await table(r)).toBe("52346");
  });
});

describe("W7b T6: a player comes back", () => {
  it.skipIf(!HAS_DB)("RB7-D25: they return to the bottom rung, and can be challenged and challenge at once", async () => {
    const r = await ladder();
    await issue(r, 3, 2);
    await withdrawEntrantCascade(r.auth, id(r, 2));
    expect(await stored(r)).toBe("13456");
    await patchEntrant(r.auth, id(r, 2), { status: "registered" } as never);
    expect(await stored(r)).toBe("134562");
    expect(await issue(r, 2, 6), "no wait: their last match was never played").toBeTruthy();
  });

  it.skipIf(!HAS_DB)("RB7-D25: the organiser may place them until their next match", async () => {
    const r = await ladder();
    await play(r, await issue(r, 2, 1), "defender");
    await withdraw(r, 2);
    await reinstate(r, 2);
    expect(await place(r, 2, 2), "a match from before they left does not count").toBe("123456");
    await play(r, await issue(r, 3, 2), "defender");
    expect(await refusal(place(r, 2, 4))).toMatchObject({ status: 422, code: "LADDER_PLACE_PLAYED" });
  });
});

describe("W7b T6: the organiser puts a player on a rung", () => {
  it.skipIf(!HAS_DB)("RB7-D23: a newcomer goes to any rung before their first match, everyone from it down shifts one, and after it they stay", async () => {
    const r = await ladder();
    await play(r, await issue(r, 3, 2), "defender");
    await join(r);
    expect(await stored(r)).toBe("1234567");
    expect(await place(r, 7, 3)).toBe("1273456");
    expect([await stored(r), await table(r)]).toEqual(["1273456", "1273456"]);
    expect(await place(r, 7, 1), "again, and up to the top").toBe("7123456");
    expect(await refusal(place(r, 7, 8))).toMatchObject({ status: 422, code: "LADDER_RUNG_OUT_OF_RANGE", extra: { max: 7 } });

    const open = await issue(r, 1, 7);
    expect(await refusal(place(r, 7, 4))).toMatchObject({ status: 422, code: "LADDER_PLACE_OPEN_CHALLENGE" });
    await cancel(r, open);
    expect(await place(r, 7, 4), "once it is cancelled").toBe("1237456");
    await play(r, await issue(r, 7, 3), "defender");
    expect(await refusal(place(r, 7, 1))).toMatchObject({ status: 422, code: "LADDER_PLACE_PLAYED" });
  });

  it.skipIf(!HAS_DB)("RB7-D23: a ladder nobody has challenged on starts with the placement, and its rules stay open", async () => {
    const r = await ladder({ start: false });
    expect(await place(r, 6, 1)).toBe("612345");
    expect((await patchLadderStage(r.auth, r.stageId, { challengeRange: 2 })).settings.challengeRange).toBe(2);
    expect(await issue(r, 2, 6)).toBeTruthy();
  });
});

describe("W7b T6: a player is Away", () => {
  it.skipIf(!HAS_DB)("RB7-D19: their open challenge is cancelled, neither side can be them, they keep their rung and count as one, and come back", async () => {
    const r = await ladder();
    const open = await issue(r, 5, 3);
    expect(await away(r, 3, true)).toEqual([open]);
    expect(await challengeOf(open)).toEqual(CANCELLED_AS("away"));
    expect(await stored(r)).toBe("123456");
    expect(await refusal(issue(r, 5, 3))).toMatchObject({ status: 422, code: "LADDER_OPPONENT_AWAY" });
    expect(await refusal(issue(r, 3, 1))).toMatchObject({ status: 422, code: "LADDER_CHALLENGER_AWAY" });
    expect(await refusal(issue(r, 6, 2)), "four rungs, 3's among them").toMatchObject({ code: "LADDER_CHALLENGE_OUT_OF_RANGE" });
    expect(await away(r, 3, true), "said twice").toEqual([]);
    await away(r, 3, false);
    expect(await issue(r, 5, 3)).toBeTruthy();
  });

  it.skipIf(!HAS_DB)("RB7-D19, RB7-D24: leaving ends it", async () => {
    const r = await ladder();
    await away(r, 3, true);
    await issue(r, 2, 1);
    await withdraw(r, 3);
    await reinstate(r, 3);
    expect(await stored(r)).toBe("124563");
    expect(await issue(r, 3, 6)).toBeTruthy();
  });
});

describe("W7b T6: the organiser cancels a challenge", () => {
  it.skipIf(!HAS_DB)("RB7-D12: both players are free at once, the pair does not wait, and the rules stay locked", async () => {
    const r = await ladder();
    const open = await issue(r, 5, 4);
    expect(await refusal(issue(r, 5, 3))).toMatchObject({ code: "LADDER_CHALLENGE_SENT_LIMIT" });
    expect(await cancel(r, open)).toEqual({ fixture_id: open, status: "cancelled" });
    expect(await challengeOf(open)).toEqual(CANCELLED_AS("organiser"));
    expect(await cancel(r, open), "the same press again").toEqual({ fixture_id: open, status: "cancelled" });
    expect(await refusal(patchLadderStage(r.auth, r.stageId, { challengeRange: 5 }))).toMatchObject({ code: "LADDER_SETTINGS_LOCKED" });
    const again = await issue(r, 5, 4);
    await play(r, again, "defender");
    expect(await refusal(cancel(r, again))).toMatchObject({ status: 409, code: "LADDER_CHALLENGE_DECIDED" });
    expect((await completeStage(r.auth, r.stageId)).completed, "a cancelled match owes nothing").toBe(true);
  });

  it.skipIf(!HAS_DB)("RB7-D12: a match in play can be cancelled, and takes no further score", async () => {
    const r = await ladder();
    const open = await issue(r, 5, 4);
    await post(r, open, "core.start");
    await cancel(r, open);
    expect(await refusal(play(r, open, "challenger"))).toMatchObject({ code: "ALREADY_DECIDED" });
    expect(await stored(r)).toBe("123456");
  });

  it.skipIf(!HAS_DB)("a cancelled challenge is not on the printed match sheets", async () => {
    const r = await ladder();
    const open = await issue(r, 5, 4);
    await issue(r, 3, 2);
    const sheets = async () => (await buildDivisionDocModel(r.auth, r.divisionId, "scoresheet", { printedAt: "2026-07-20T09:00:00.000Z" })).sections.length;
    expect(await sheets()).toBe(2);
    await cancel(r, open);
    expect(await sheets()).toBe(1);
  });

  it.skipIf(!HAS_DB)("a finished ladder and a locked schedule refuse all three, as they refuse a challenge", async () => {
    const r = await ladder();
    const open = await issue(r, 5, 4);
    const all = async (): Promise<string[]> => {
      const calls = [() => issue(r, 3, 2), () => place(r, 6, 1), () => away(r, 6, true), () => cancel(r, open)];
      const codes: string[] = [];
      for (const call of calls) codes.push((await refusal(call())).code);
      return codes;
    };
    await sql`update divisions set schedule_locked = true where id = ${r.divisionId}`;
    expect(await all()).toEqual(Array(4).fill("SCHEDULE_LOCKED"));
    await sql`update divisions set schedule_locked = false where id = ${r.divisionId}`;
    await play(r, open, "defender");
    await completeStage(r.auth, r.stageId);
    expect(await all()).toEqual(Array(4).fill("LADDER_FINISHED"));
  });
});

describe("W7b T6: a score meets a leave or a cancel on one match", () => {
  /** `first` and `second` both under way before either can write the match: the test holds its row, waits until the database says that each is
   *  parked behind it (or behind the other), then lets go. */
  async function meet(fixtureId: string, first: () => Promise<unknown>, second: () => Promise<unknown>) {
    const held = Promise.withResolvers<number>();
    const gate = Promise.withResolvers<void>();
    const holding = sql.begin(async (tx) => {
      await tx`select id from fixtures where id = ${fixtureId} for update`;
      held.resolve(await backendPidOf(tx));
      await gate.promise;
    });
    const holder = await held.promise;
    const running: Promise<string>[] = [];
    try {
      for (const call of [first, second]) {
        running.push(call().then(() => "done", (e: unknown) => (e as { code?: string }).code ?? String(e)));
        await waitForParked(running.length, holder);
      }
    } finally {
      gate.resolve();
      await holding;
    }
    return Promise.all(running);
  }
  const logged = async (r: Rig) =>
    (await sql<{ kind: string }[]>`select kind from ladder_events where stage_id = ${r.stageId} order by seq`).map((e) => e.kind).join(" ");
  const ROUNDS = 3;

  /** 5 has challenged 3 and the match is in play. `other` and 5's winning score meet on it, `ROUNDS` times each way round. */
  async function meetings(other: (r: Rig, fixtureId: string) => Promise<unknown>, expected: Record<"score first" | "score second", unknown>): Promise<number> {
    let checked = 0;
    for (const order of ["score first", "score second"] as const) {
      for (let round = 1; round <= ROUNDS; round++) {
        const r = await ladder();
        const match = await issue(r, 5, 3);
        await post(r, match, "core.start");
        const score = () => post(r, match, "generic.result", { p1Score: 21, p2Score: 11 });
        const calls = [score, () => other(r, match)];
        const answers = order === "score first" ? await meet(match, calls[0]!, calls[1]!) : (await meet(match, calls[1]!, calls[0]!)).reverse();
        const now = { score: answers[0], other: answers[1], order: await stored(r), log: await logged(r), ...(await challengeOf(match)) };
        expect(now, `${order}, round ${round}`).toEqual(expected[order]);
        checked++;
      }
    }
    return checked;
  }

  it.skipIf(!HAS_DB)("RB7-D24, RB7-D26: a score and a leave: whichever is first stands, and the order, the log, the challenge and the match agree", async () => {
    const checked = await meetings((r) => withdraw(r, 3), {
      "score first": { score: "done", other: "done", order: "12546", log: "start result leave", match: "decided", result: true, challenge: "played", reason: null, closed: true },
      "score second": { score: "ALREADY_DECIDED", other: "done", order: "12456", log: "start leave", ...CANCELLED_AS("left") },
    });
    expect(checked).toBe(2 * ROUNDS);
  }, 120_000);

  it.skipIf(!HAS_DB)("RB7-D12: a score and a cancel: whichever is first stands, and the other is refused", async () => {
    const checked = await meetings((r, match) => cancel(r, match), {
      "score first": { score: "done", other: "LADDER_CHALLENGE_DECIDED", order: "125346", log: "start result", match: "decided", result: true, challenge: "played", reason: null, closed: true },
      "score second": { score: "ALREADY_DECIDED", other: "done", order: "123456", log: "start", ...CANCELLED_AS("organiser") },
    });
    expect(checked).toBe(2 * ROUNDS);
  }, 120_000);
});

describe("W7b T6: the format is saved again", () => {
  const LADDER = { seq: 1, kind: "ladder", name: "Club ladder", config: {} } as never;
  const LEAGUE = { seq: 1, kind: "league", name: "League", config: {} } as never;
  /** Saves the format, with the confirm it asks for when it clears matches; the rig then holds the new stage. */
  async function save(r: Rig, format: never): Promise<{ cleared: number }> {
    const { fixtures, token } = await previewReplaceStages(r.auth, r.divisionId, format);
    const [stage] = await replaceStages(r.auth, r.divisionId, format, token === null ? {} : { clear: token });
    expect(stage!.id, "a new stage").not.toBe(r.stageId);
    r.stageId = stage!.id;
    return { cleared: fixtures };
  }
  const awayNow = async (r: Rig) => (await organiserLadder(r.auth, r.stageId)).rungs.flatMap((x) => (x.away ? [x.name] : []));

  it.skipIf(!HAS_DB)("RB7-D19, RB7-D23: the same format keeps the order with its placements, and who is Away; a player who left is in neither", async () => {
    const r = await ladder({ start: false });
    await place(r, 6, 1); // 6 1 2 3 4 5
    await away(r, 1, true);
    await away(r, 3, true);
    await withdraw(r, 3);
    expect(await save(r, LADDER)).toEqual({ cleared: 0 });
    expect([await stored(r), await awayNow(r)]).toEqual(["61245", ["P1"]]);
    // It is a ladder like the one before: a leaver closes it up, a returner joins at the bottom.
    await withdraw(r, 2);
    await reinstate(r, 3);
    expect(await stored(r)).toBe("61453");
    // Behind the confirm too, which clears the challenge and nothing else.
    await issue(r, 4, 6);
    expect(await save(r, LADDER)).toEqual({ cleared: 1 });
    expect([await stored(r), await awayNow(r), (await organiserLadder(r.auth, r.stageId)).challenges]).toEqual(["61453", ["P1"], []]);
  });

  it.skipIf(!HAS_DB)("RB7-D6: a ladder that has not started still starts from its seeds, with who is Away; another format keeps nothing", async () => {
    const r = await ladder({ start: false });
    await away(r, 2, true);
    await save(r, LADDER);
    expect([await stored(r), await awayNow(r)]).toEqual(["none", ["P2"]]);
    await place(r, 6, 1);
    await save(r, LEAGUE);
    await save(r, LADDER);
    expect([await stored(r), await awayNow(r)]).toEqual(["none", []]);
  });
});

describe("W7b T6: everything together", () => {
  it.skipIf(!HAS_DB)("RB7-D30: whatever happens, the ladder is every player in the field once, and the reference model reads the same order", async () => {
    const r = await ladder();
    const script: [string, () => Promise<unknown>, string][] = [
      ["5 beats 2", async () => play(r, await issue(r, 5, 2), "challenger"), "152346"],
      ["7 joins", () => join(r), "1523467"],
      ["7 is placed on rung 2", () => place(r, 7, 2), "1752346"],
      ["4 is Away", () => away(r, 4, true), "1752346"],
      ["1 withdraws", () => withdraw(r, 1), "752346"],
      ["3 beats 7", async () => play(r, await issue(r, 3, 7), "challenger"), "375246"],
      ["5 is disqualified", () => patchEntrant(r.auth, id(r, 5), { status: "disqualified" } as never), "37246"],
      ["1 comes back", () => reinstate(r, 1), "372461"],
      ["1 is placed on rung 4", () => place(r, 1, 4), "372146"],
      ["6 holds off nobody: 6 loses to 2", async () => play(r, await issue(r, 6, 2), "defender"), "372146"],
      ["4 is back and withdraws", async () => { await away(r, 4, false); await withdraw(r, 4); }, "37216"],
    ];
    let checked = 0;
    for (const [what, step, expected] of script) {
      await step();
      const now = await stored(r);
      expect(now, what).toBe(expected);
      const live = await sql<{ id: string }[]>`select id from entrants where division_id = ${r.divisionId} and status in ('registered', 'confirmed')`;
      expect([...now].sort().join(""), what).toBe([...digits(r, live.map((e) => e.id))].sort().join(""));
      expect(await table(r), `${what}: the stored table`).toBe(expected);
      checked++;
    }
    expect(checked).toBe(11);
    // The same script as the rulebook states it, by seed. 1 joins again after leaving, and a placement names a player already on the ladder.
    const model = ladderOrder(
      ["1", "2", "3", "4", "5", "6"],
      [
        { kind: "result", challenger: "5", defender: "2", outcome: "challenger" },
        { kind: "join", entrant: "7" },
        { kind: "place", entrant: "7", rung: 2 },
        { kind: "leave", entrant: "1" },
        { kind: "result", challenger: "3", defender: "7", outcome: "challenger" },
        { kind: "leave", entrant: "5" },
        { kind: "join", entrant: "1" },
        { kind: "place", entrant: "1", rung: 4 },
        { kind: "result", challenger: "6", defender: "2", outcome: "defender" },
        { kind: "leave", entrant: "4" },
      ],
    );
    expect(model.join("")).toBe("37216");
  });
});

describe("W7b T6: what the screens read", () => {
  it.skipIf(!HAS_DB)("the organiser's ladder says of every pair what a challenge then answers", async () => {
    const r = await ladder({ n: 7, config: { challengeRange: 4 } });
    await play(r, await issue(r, 6, 5), "defender"); // 5 and 6 wait
    await issue(r, 4, 3); // 4 has sent one, 3 has received one
    await away(r, 2, true);
    await withdraw(r, 7);
    const view = await organiserLadder(r.auth, r.stageId);
    expect(view.rungs.map((x) => [x.rung, x.name, x.away])).toEqual([[1, "P1", false], [2, "P2", true], [3, "P3", false], [4, "P4", false], [5, "P5", false], [6, "P6", false]]);
    const seen = { allowed: 0, refused: new Set<string>() };
    let pairs = 0;
    for (const from of view.rungs) {
      for (const to of view.rungs) {
        if (from === to) continue;
        const shown = from.reach.find((x) => x.entrant_id === to.entrant_id);
        const outOfReach = { code: to.rung > from.rung ? "LADDER_CHALLENGE_NOT_UPWARD" : "LADDER_CHALLENGE_OUT_OF_RANGE" };
        const says = shown === undefined ? outOfReach : shown.blocked;
        const answer = await issueChallenge(r.auth, r.stageId, { challenger_id: from.entrant_id, opponent_id: to.entrant_id }).catch((e: unknown) => e);
        if (answer instanceof Error) {
          const { code, extra } = answer as unknown as { code: string; extra?: unknown };
          expect(says, `${from.name} on ${to.name}`).toMatchObject(shown === undefined ? { code } : { code, extra: extra ?? null });
          seen.refused.add(code);
        } else {
          expect(says, `${from.name} on ${to.name}`).toBeNull();
          await cancel(r, (answer as { fixture_id: string }).fixture_id);
          seen.allowed++;
        }
        pairs++;
      }
    }
    expect(pairs).toBe(30);
    // 3 on 1; 5 on 1 and 4; 6 on 4. The rest are refused, for each of these reasons at least once.
    expect(seen.allowed).toBe(4);
    expect([...seen.refused].sort()).toEqual([
      "LADDER_CHALLENGER_AWAY", "LADDER_CHALLENGE_ALREADY_OPEN", "LADDER_CHALLENGE_NOT_UPWARD", "LADDER_CHALLENGE_OUT_OF_RANGE",
      "LADDER_CHALLENGE_RECEIVED_LIMIT", "LADDER_CHALLENGE_SENT_LIMIT", "LADDER_OPPONENT_AWAY", "LADDER_REMATCH_COOLDOWN",
    ]);
    expect(view.rungs[3]!.reach[2]!.blocked, "4 on 1: whose limit it is").toEqual({ code: "LADDER_CHALLENGE_SENT_LIMIT", extra: { max: 1 }, side: "challenger" });
  });

  it.skipIf(!HAS_DB)("the organiser's ladder: who left and when, the open challenges with their dates, who can be placed, the rules in force", async () => {
    const r = await ladder({ config: { replyDays: 5 } });
    const before = await organiserLadder(r.auth, r.stageId);
    expect(digits(r, before.rungs.map((x) => x.entrant_id)), "nobody has challenged yet: the seeds").toBe("123456");
    expect([before.started, before.settings_locked, before.finished, before.schedule_locked, before.challenges, before.left]).toEqual([false, false, false, false, [], []]);

    const open = await issue(r, 5, 3);
    await play(r, await issue(r, 6, 4), "challenger"); // 1 2 3 6 4 5
    await withdraw(r, 2);
    await sql`update ladder_challenges set reply_due_at = now() - interval '1 hour' where fixture_id = ${open}`;
    const view = await organiserLadder(r.auth, r.stageId);
    expect(OrganiserLadder.strict().parse(view), "the API's own shape").toEqual(view);
    expect(digits(r, view.rungs.map((x) => x.entrant_id))).toBe("13645");
    expect(view.settings).toEqual({ challengeRange: 3, maxOpenSent: 1, maxOpenReceived: 1, replyDays: 5, playDays: 14, rematchCooldownDays: 7 });
    expect([view.started, view.settings_locked]).toEqual([true, true]);
    expect(view.challenges).toEqual([
      {
        fixture_id: open, status: "open", match_status: "scheduled", live_stale: false, reply_overdue: true,
        challenger: { entrant_id: id(r, 5), name: "P5", rung: 5 }, opponent: { entrant_id: id(r, 3), name: "P3", rung: 2 },
        issued_at: expect.any(String), reply_due_at: expect.any(String), play_due_at: null, reported_by_entrant_id: null,
      },
    ]);
    expect(view.left).toEqual([{ entrant_id: id(r, 2), name: "P2", status: "withdrawn", left_at: expect.any(String) }]);
    expect(view.rungs.map((x) => x.place_blocked?.code ?? null), "1 may be placed; 3 and 5 hold a challenge, 6 and 4 have played").toEqual([
      null, "LADDER_PLACE_OPEN_CHALLENGE", "LADDER_PLACE_PLAYED", "LADDER_PLACE_PLAYED", "LADDER_PLACE_OPEN_CHALLENGE",
    ]);
  });

  it.skipIf(!HAS_DB)("the organiser's ladder: who is new on it, and whether it has started", async () => {
    const r = await ladder();
    const read = async () => {
      const { started, rungs } = await organiserLadder(r.auth, r.stageId);
      return { started, order: digits(r, rungs.map((x) => x.entrant_id)), newcomers: digits(r, rungs.filter((x) => x.newcomer).map((x) => x.entrant_id)) };
    };
    // Before the first challenge a player put back stands where their seed says, and nobody is newer than the rest.
    await withdraw(r, 1);
    await reinstate(r, 1);
    expect(await read()).toEqual({ started: false, order: "123456", newcomers: "" });
    await play(r, await issue(r, 5, 4), "defender");
    await join(r);
    await withdraw(r, 4);
    await reinstate(r, 4);
    expect(await read(), "4 has played, and has come back since").toEqual({ started: true, order: "1235674", newcomers: "74" });
    await play(r, await issue(r, 7, 6), "defender");
    expect(await read(), "one result, and they are new no more").toEqual({ started: true, order: "1235674", newcomers: "4" });
  });

  it.skipIf(!HAS_DB)("the organiser's ladder: late replies first, then by reply date; a match left open for a day; a locked schedule", async () => {
    const r = await ladder({ n: 8 });
    const due = async (fixtureId: string, days: number) => sql`update ladder_challenges set reply_due_at = now() + make_interval(days => ${days}) where fixture_id = ${fixtureId}`;
    const [far, near, late] = [await issue(r, 2, 1), await issue(r, 4, 3), await issue(r, 6, 5)];
    await due(far, 9);
    await due(near, 2);
    await due(late, -1);
    expect((await organiserLadder(r.auth, r.stageId)).challenges.map((c) => c.fixture_id)).toEqual([late, near, far]);
    await post(r, near, "core.start");
    const playing = async () => (await organiserLadder(r.auth, r.stageId)).challenges.filter((c) => c.match_status === "in_play").map((c) => c.live_stale);
    expect(await playing()).toEqual([false]);
    await sql`update match_states set updated_at = now() - interval '30 hours' where fixture_id = ${near}`;
    expect(await playing()).toEqual([true]);
    await sql`update divisions set schedule_locked = true where id = ${r.divisionId}`;
    expect((await organiserLadder(r.auth, r.stageId)).schedule_locked).toBe(true);
    expect(await refusal(issue(r, 8, 7)), "what the lock then refuses").toMatchObject({ status: 422, code: "SCHEDULE_LOCKED" });
  });

  it.skipIf(!HAS_DB)("the public ladder: last results from each player's side, the rungs they moved, masked names, and nothing private", async () => {
    const r = await ladder();
    await play(r, await issue(r, 5, 2), "challenger"); // up 3, down 1: 1 5 2 3 4 6
    await play(r, await issue(r, 4, 3), "defender");
    const open = await issue(r, 6, 3);
    await away(r, 1, true);
    const view = (await publicLadder(r.stageId))!;
    const row = (seed: number) => view.rungs.find((x) => x.entrant_id === id(r, seed))!;
    expect(view.rungs.map((x) => [x.rung, x.name, x.away])).toEqual([[1, "P1", true], [2, "P5", false], [3, "P2", false], [4, "P3", false], [5, "P4", false], [6, "P6", false]]);
    const told = (last: PublicLadder["rungs"][number]["last"]) => last && [last.result, last.opponent!.name, last.moved, last.score];
    expect(told(row(5).last)).toEqual(["won", "P2", 3, "21 — 11"]);
    expect(told(row(2).last)).toEqual(["lost", "P5", -1, "11 — 21"]);
    expect(told(row(3).last)).toEqual(["won", "P4", 0, "21 — 9"]);
    expect(told(row(4).last)).toEqual(["lost", "P3", 0, "9 — 21"]);
    expect([row(1).last, row(6).last]).toEqual([null, null]);
    expect(view.challenges.map((c) => [c.fixture_id, c.challenger.name, c.opponent.name])).toEqual([[open, "P6", "P3"]]);
    expect(view.settings.challengeRange).toBe(3);

    const wire = JSON.stringify(view);
    const [org] = await sql<{ created_by: string }[]>`select created_by from ladder_events where stage_id = ${r.stageId} and created_by is not null limit 1`;
    expect(org!.created_by, "the log does hold a user id").toBeTruthy();
    expect([wire.includes(org!.created_by), wire.includes("@"), wire.includes(r.auth.orgId)]).toEqual([false, false, false]);

    await sql`update entrants set display_name = 'Bianca Rossi' where id = ${id(r, 5)}`;
    await sql`update divisions set player_name_display = 'first_initial' where id = ${r.divisionId}`;
    const masked = JSON.stringify(await publicLadder(r.stageId));
    expect([masked.includes("Bianca R."), masked.includes("Rossi")]).toEqual([true, false]);
    await sql`update divisions set archived_at = now() where id = ${r.divisionId}`;
    expect(await publicLadder(r.stageId), "nor has an archived division").toBeNull();
    await sql`update divisions set archived_at = null where id = ${r.divisionId}`;
    expect(await publicLadder(r.stageId)).not.toBeNull();
    await sql`update competitions set visibility = 'private' where id = (select competition_id from divisions where id = ${r.divisionId})`;
    expect(await publicLadder(r.stageId), "a private competition has no public ladder").toBeNull();
  });
});
