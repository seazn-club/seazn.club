// Per-sport overlay T3 (R40 rule 6, r8-I3) — the fold is BOUNDED at the key it is cached under.
//
// `cachedFold(fixtureId, lastSeq, ns)` is keyed on the ROW's `last_seq`, and folds only the envelopes at or below it. Before
// T3 it folded the whole live ledger under a key that named a shorter one, so two machines holding the same key could serve
// different windows, positions and breaks: a public doc lagging the ledger (or a write landing between the row read and the
// fold) put the ledger's tail into an entry keyed at the row's seq — which a LATER reader at that seq then reused.
//
// The test is the lag itself, through the REAL loader over a REAL ledger (`appendEvent`):
//   1. write to N and record the loader's answer at N;
//   2. write ONE more (N + 1), so the ledger is past the row it will be read through;
//   3. move the ROW back, not mock it: `update match_states set last_seq = N` (both doors read it — the public door off
//      `public_fixtures_v`, the relay door off `fixtures ⋈ match_states` in the module-private `relayFixtureRow`), so each
//      door reads `last_seq` N over a ledger at N + 1, as a lagging doc on another machine would;
//   4. read again with a COLD fold (`unstable_cache` is a non-memoising passthrough here, so every read folds the ledger as
//      it is — a memo keyed at N would hand back the step-1 value and prove nothing) and compare, field by field, with the
//      answer recorded at N: `recent`, `lastClosedOver`, `cricketToss`, `cricketLive`, the plan's airing ids and `fellBack`.
// The pair: `last_seq` put back to N + 1 — the same fixture, the same door — and event N + 1 is in `recent` (and the
// fields the bound held back have moved), so the equality above compared two answers that CAN differ.
//
// The public door's "doc key dropped" step of the plan (`publicFixtureCacheKey`) is not taken: since T2's review m9 the
// loader's public door reads its row UNCACHED off the view (`publicOverlayRow`, `load.ts`), so there is no cached document
// on this path to drop, and the row moving is what the read sees (step 3's `lastSeq` assertion proves the row reads N).
//
// 2 sports × 2 doors × 1 pair = 4 rows, counted. Sports: cricket (positions and breaks: N + 1 is the over's sixth ball — it
// closes the over, so it moves `lastClosedOver`, `cricketLive` and the window; Busy's cooldown keeps the over's break
// uncarded) and badminton (N + 1 is the set-winning rally — a `derived.setWon` the bounded window must not carry, and a
// break the plan must not card). Single pair per cell: the bound is one
// sport-free filter in front of every derivation, so two derivation shapes cover it.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { sql } from "@/lib/db";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { appendEvent } from "@/server/engine-db/append-event";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { putLineup } from "@/server/usecases/fixtures";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { loadOverlayLiveData } from "../load";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

// ---------------------------------------------------------------------------------------------------------------------
// The rig: a PUBLIC competition on a pro org, a started division, ONE fixture, a sponsor and the rotation ON (so the plan
// carries break cards, and the bound is visible in them).
// ---------------------------------------------------------------------------------------------------------------------
interface Rig {
  orgId: string;
  fixtureId: string;
  homeEntrant: string;
  home: string[];
  away: string[];
  tip: number;
}

async function seed(sportKey: "cricket" | "badminton", variantKey: string): Promise<Rig> {
  const mod = builtinModules.find((m) => m.key === sportKey);
  if (!mod) throw new Error(`no builtin module ${sportKey}`);
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 6);
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: `Bound Cup ${suffix}`, visibility: "public", branding: {} });
  const division = await createDivision(auth, competition.id, {
    name: "Open",
    sport_key: sportKey,
    variant_key: variantKey,
    config: sportKey === "cricket" ? {} : ((mod.variants as Record<string, unknown>)[variantKey] as Record<string, unknown>),
  } as never);
  const members = (label: string) =>
    sportKey !== "cricket"
      ? []
      : Array.from({ length: 2 }, (_, i) => ({
          new_person: { full_name: `${label}${i + 1} ${suffix}`, dob: null, gender: null },
          squad_number: null, default_position_key: null, is_captain: false, roles: [] as string[],
        }));
  const kind = effectiveEntrantModel(mod.entrantModel).defaultKind;
  await createEntrants(auth, division.id, [
    { kind, display_name: "Harbour", seed: 1, members: members("H") },
    { kind, display_name: "Ridge", seed: 2, members: members("R") },
  ] as never);
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} } as never);
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  const fx = fixtures[0]! as { id: string; home_entrant_id: string; away_entrant_id: string };
  const roster = await sql<{ entrant_id: string; person_id: string }[]>`
    select entrant_id, person_id from entrant_members where entrant_id in ${sql([fx.home_entrant_id, fx.away_entrant_id])} order by person_id`;
  const side = (entrantId: string) => roster.filter((r) => r.entrant_id === entrantId).map((r) => r.person_id);
  if (sportKey === "cricket") {
    for (const entrantId of [fx.home_entrant_id, fx.away_entrant_id]) {
      await putLineup(auth, fx.id, entrantId, { slots: side(entrantId).map((person_id) => ({ person_id, slot: "starting" as const, roles: [] as string[] })) } as never);
    }
  }
  await startDivision(auth, division.id);
  await sql`insert into sponsors (org_id, name, url, tier, on_stream) values (${auth.orgId}, ${"Acme Physio"}, ${"https://example.com/acme"}, 'partner', true)`;
  await sql`insert into sponsor_stream_settings (org_id, enabled, frequency) values (${auth.orgId}, true, 'busy')`;
  return { orgId: auth.orgId, fixtureId: fx.id, homeEntrant: fx.home_entrant_id, home: side(fx.home_entrant_id), away: side(fx.away_entrant_id), tip: 0 };
}

async function append(r: Rig, type: string, payload: unknown) {
  const res = await appendEvent(r.orgId, r.fixtureId, r.tip, { type, payload });
  r.tip = res.seq;
  return res;
}

const BALLS_PER_OVER = 6;
/** One dot ball: the home pair bats, the striker alternates by over (they change ends), the away pair bowls by over. */
const ball = (r: Rig, over: number, ballInOver: number) => ({
  over, ballInOver, striker: r.home[over % 2], nonStriker: r.home[(over + 1) % 2], bowler: r.away[over % 2], runs: { bat: 0 },
});

interface Ledger {
  rig: Rig;
  /** The ledger's tip the answer is recorded at. */
  n: number;
  /** The write the bound must hold back. */
  next: () => Promise<number>;
}

/** Cricket: toss, start, one closed over, then FIVE balls of the next — N. The sixth (N + 1) closes the second over. */
async function cricketAtN(): Promise<Ledger> {
  const r = await seed("cricket", "t20");
  await append(r, "cricket.toss", { wonBy: r.homeEntrant, elected: "bat" });
  await append(r, "core.start", {});
  for (let b = 1; b <= BALLS_PER_OVER; b++) await append(r, "cricket.ball", ball(r, 0, b));
  for (let b = 1; b < BALLS_PER_OVER; b++) await append(r, "cricket.ball", ball(r, 1, b));
  return { rig: r, n: r.tip, next: async () => (await append(r, "cricket.ball", ball(r, 1, BALLS_PER_OVER))).seq };
}

/** Badminton `short` (a game to 11): ten unanswered rallies — N, one rally from the game. The eleventh (N + 1) WINS the set. */
async function badmintonAtN(): Promise<Ledger> {
  const r = await seed("badminton", "short");
  await append(r, "core.start", {});
  for (let i = 0; i < 10; i++) await append(r, "badminton.rally", { wonBy: r.homeEntrant });
  return { rig: r, n: r.tip, next: async () => (await append(r, "badminton.rally", { wonBy: r.homeEntrant })).seq };
}

const CASES = [
  { id: "BF1", sport: "cricket", relay: false, build: cricketAtN },
  { id: "BF2", sport: "cricket", relay: true, build: cricketAtN },
  { id: "BF3", sport: "badminton", relay: false, build: badmintonAtN },
  { id: "BF4", sport: "badminton", relay: true, build: badmintonAtN },
] as const;

/** The fields the bound is judged on — exactly the plan's list, the plan by its airing ids. */
const judged = (a: OverlayLiveData) => ({
  recent: a.recent,
  lastClosedOver: a.lastClosedOver,
  cricketToss: a.cricketToss,
  cricketLive: a.cricketLive,
  airings: (a.sponsorPlan?.airings ?? []).map((x) => x.momentId),
  fellBack: a.fellBack,
});
/** An airing's moment id is `${seq}:sponsor.${kind}` (`sponsorMomentId`): the ones at one break's seq. */
const airedAt = (seq: number) => (momentId: string) => momentId.startsWith(`${seq}:`);
const seqsOf = (a: OverlayLiveData) => (a.recent ?? []).map((e) => e.seq);
const setRow = (fixtureId: string, lastSeq: number) => sql`update match_states set last_seq = ${lastSeq} where fixture_id = ${fixtureId}`;
const rowSeq = async (fixtureId: string) => (await sql<{ last_seq: number }[]>`select last_seq from match_states where fixture_id = ${fixtureId}`)[0]!.last_seq;

const ran: string[] = [];

describe.skipIf(!HAS_DB)("per-sport overlay T3 (R40 rule 6): the fold is bounded at its key — a row lagging the ledger is served the answer for its own seq", () => {
  for (const c of CASES) {
    it(`${c.id} ${c.sport} on the ${c.relay ? "relay" : "public"} door: last_seq N over a ledger at N + 1 answers what N answered; last_seq put back to N + 1 lets event N + 1 in`, async () => {
      const { rig, n, next } = await c.build();
      const door = c.relay ? { relay: true as const } : {};

      // 1. The answer at N.
      const atN = await loadOverlayLiveData(rig.fixtureId, door);
      expect(atN.lastSeq, "premise: the row read N").toBe(n);
      expect("fellBack" in atN, "premise: nothing fell back at N").toBe(false);
      expect(seqsOf(atN).at(-1), "premise: the window ends at N").toBe(n);
      expect(atN.recent?.length, "premise: the window has events").toBeGreaterThan(0);

      // 2. One more write: the ledger is past the row it will be read through.
      const plusOne = await next();
      expect(plusOne, "premise: N + 1 is the next seq").toBe(n + 1);

      // 3. The ROW moves back to N. Nothing is mocked: both doors read this column.
      await setRow(rig.fixtureId, n);
      expect(await rowSeq(rig.fixtureId), "premise: the stored row reads N").toBe(n);

      // 4. A cold fold over the ledger at N + 1, keyed at N.
      const back = await loadOverlayLiveData(rig.fixtureId, door);
      expect(back.lastSeq, "the row really read N").toBe(n);
      expect(seqsOf(back), "event N + 1 is not in the window").not.toContain(plusOne);
      expect(judged(back), "every judged field equals the answer recorded at N").toEqual(judged(atN));
      expect("fellBack" in back, "and nothing fell back").toBe(false);

      // The pair: the row put back to N + 1 reads the whole ledger, and event N + 1 is in the window.
      await setRow(rig.fixtureId, plusOne);
      const whole = await loadOverlayLiveData(rig.fixtureId, door);
      expect(whole.lastSeq).toBe(plusOne);
      expect(seqsOf(whole), "N + 1 is in recent when the row reads N + 1").toContain(plusOne);
      expect(seqsOf(whole)).not.toEqual(seqsOf(back));

      // Anti-vacuity: N + 1 moved something the bound held back, in this sport's own shape.
      if (c.sport === "cricket") {
        expect(whole.lastClosedOver, "premise: N + 1 closed the second over").not.toEqual(atN.lastClosedOver);
        expect(whole.cricketLive, "premise: and moved the crease band").not.toEqual(atN.cricketLive);
        // (Busy's cooldown leaves the second over's break uncarded, so the plan's equality is witnessed on badminton below.)
      } else {
        const closing = whole.recent?.find((e) => e.seq === plusOne);
        expect(closing?.derived?.setWon, "premise: N + 1 is the set-winning rally").toBeDefined();
        expect(back.recent?.find((e) => e.seq === n)?.derived?.setWon, "and the bounded window carries no set won").toBeUndefined();
        // The break the set-winning rally opens is carded in the whole answer — and in the bounded one it does not exist.
        expect(judged(whole).airings.filter(airedAt(plusOne)), "premise: N + 1 opens a carded break").toHaveLength(1);
        expect(judged(back).airings.filter(airedAt(plusOne)), "the bounded plan has no card for it").toEqual([]);
      }
      ran.push(c.id);
    });
  }

  it("the block ran every cell: 2 sports x 2 doors = 4 of 4 (zero checked is a failure)", () => {
    expect(CASES.map((c) => `${c.sport}/${c.relay ? "relay" : "public"}`).sort()).toEqual(["badminton/public", "badminton/relay", "cricket/public", "cricket/relay"]);
    expect(ran).toEqual(CASES.map((c) => c.id));
    expect(ran.length).toBe(4);
  });
});
