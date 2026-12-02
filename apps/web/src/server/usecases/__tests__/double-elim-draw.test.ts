// W6 follow-up to app PR B (RB6-D2, RB6-P4; owner rulings 268 and 295): a double elimination's winners' bracket DRAWS its unseeded entrants at
// random with the stage's own stored draw seed, exactly as a single knockout does - never in sign-up order - and Rebuild reuses that seed.
//   RB6-D2  the WB draw follows the knockout family's rules unchanged: seeds on the fold, byes to the top seeds first, the unseeded drawn at
//           random with a stored and shown draw seed, and Rebuild reuses it (RB4-D1 to RB4-D6).
//   RB6-P4  Rebuild reuses the stored draw seed (RB4-D5) and is offered only when no result exists.
//
// The defect (found by the field sweep, W6 app B Task 13, I1): Generate drew a ROOT KNOCKOUT only (`knockoutDraws`); a double elimination was
// laid out in `active` order (`seed nulls last, created_at, id`), so the byes went to the earliest registrants and no seed was ever recorded.
//
// EXPECTED VALUES come from `packages/reference` alone. `bracketProgression.draw(entrants, seeds, drawSeed)` is the rulebook's draw (its own
// mulberry32 shuffle and its own fold, written by a separate hand from the product's `knockoutDrawOrder`); it is fed the entrants in the
// order the active select reads them, and the seed the PRODUCT STORED on the Generate's ledger row, read back through `readStageDrawSeed`
// (the one reader). What the product holds in winners'-bracket round 1 must be that draw's slots, line by line. The registration-order layout the
// old code produced is the ENGINE's own `generateDoubleElim` over the same entrants, used only as the premise that the two differ.
//
// single-sport notes: badminton carries the cases (the bracket reads no sport field); every sport of the registry is driven through a drawn
// double elimination by the field sweep (`double-elim-field-sweep.test.ts`, its top-four field, whose rotation covers each sport).
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-draw.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { generateDoubleElim } from "@seazn/engine/scheduling";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { swissDrawSeed } from "@/lib/swiss-draw";
import type { AuthCtx } from "@/server/api-v1/auth";
import { loadStageInputs } from "@/server/engine-db/competition/stage-inputs";
import { readBracketStage } from "@/server/engine-db/competition/bracket-stage";
import { bracketProgression } from "../../../../../../packages/reference/src/index.ts";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { listStageDrawSeeds } from "../knockout-desk";
import { createStages, generateStageFixtures, readStageDrawSeed, rebuildStageFixtures } from "../stages";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

interface Active {
  id: string;
  seed: number | null;
}

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  /** Entrant ids in createEntrants order. */
  ids: string[];
}

/** The field Generate reads, in the order it reads it (`seed nulls last, created_at, id`): "registration order" as the product sees it. */
async function activeOrder(divisionId: string): Promise<Active[]> {
  return sql<Active[]>`
    select id, seed from entrants where division_id = ${divisionId} and status in ('registered', 'confirmed')
     order by seed nulls last, created_at, id`;
}

/** A division of `seeds.length` individuals (seed per entry; null = unseeded) and one double-elimination stage. With `premise`, the stage is
 *  re-created (a fresh server-minted id each time, at most 40 tries) until the premise holds for its id: "a stage id whose draw differs from
 *  registration order" without inventing an id. */
async function rig(opts: {
  seeds: (number | null)[];
  /** `ids` is the created entrants in creation order, for a test whose field changes before Start (the premise judges the FINAL field). */
  premise?: (stageId: string, active: Active[], ids: string[]) => boolean;
}): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 draw " + suffix, visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + suffix, sport_key: "badminton", variant_key: "bwf", config: {} });
  const created =
    opts.seeds.length === 0
      ? []
      : await createEntrants(
          auth,
          division.id,
          opts.seeds.map((seed, i) => ({ kind: "individual" as const, display_name: `P${i + 1}`, seed, members: [] })),
        );
  const active = await activeOrder(division.id);
  let stageId: string | undefined;
  for (let tries = 0; tries < 40; tries++) {
    const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "DE", config: { bracketReset: false }, progression: null });
    if (opts.premise === undefined || opts.premise(stage!.id, active, created.map((e) => e.id))) {
      stageId = stage!.id;
      break;
    }
    await sql`delete from stages where id = ${stage!.id}`;
  }
  if (stageId === undefined) throw new Error("rig: no stage id met the premise in 40 tries");
  return { auth, divisionId: division.id, stageId, ids: created.map((e) => e.id) };
}

/** The REFERENCE's draw over `active` (in the order given) with `drawSeed`. */
function refDraw(active: readonly Active[], drawSeed: number) {
  const seeds = new Map(active.filter((e) => e.seed !== null).map((e) => [e.id, e.seed as number] as const));
  return bracketProgression.draw(
    active.map((e) => e.id),
    seeds,
    drawSeed,
  );
}

/** A round-1 line as the set of its real seats (a bye line has one; which side is home is not ruled, RB6-D6). */
const pairOf = (a: string | null, b: string | null): string => [a, b].filter((x): x is string => x !== null).sort().join("|");

/** Round 1 of the reference's draw, game by game: `wb-r0-i{g}` -> its seats. */
function refRound1(slots: readonly (string | null)[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let g = 0; g < slots.length / 2; g++) out.set(`wb-r0-i${g}`, pairOf(slots[2 * g] ?? null, slots[2 * g + 1] ?? null));
  return out;
}

/** The ENGINE's own bracket over the entrants in registration order: the layout the old code stored. Only the premise reads it. */
function registrationRound1(active: readonly Active[]): Map<string, string> {
  const seeds = new Map(active.filter((e) => e.seed !== null).map((e) => [e.id, e.seed as number] as const));
  const b = generateDoubleElim({ entrants: active.map((e) => e.id), seeds, bracketReset: false });
  return new Map(b.fixtures.filter((f) => /^wb-r0-/.test(f.id)).map((f) => [f.id, pairOf(f.home ?? null, f.away ?? null)] as const));
}

interface StoredLine {
  ext_key: string;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  outcome: { kind?: string; reason?: string; winner?: string } | null;
}

async function storedRound1(stageId: string): Promise<{ seats: Map<string, string>; byes: string[] }> {
  const rows = await sql<StoredLine[]>`
    select ext_key, home_entrant_id, away_entrant_id, outcome from fixtures where stage_id = ${stageId} and ext_key like 'wb-r0-%' order by ext_key`;
  const byes = rows.flatMap((r) => (r.outcome?.kind === "award" && r.outcome.reason === "bye" && r.outcome.winner ? [r.outcome.winner] : []));
  return { seats: new Map(rows.map((r) => [r.ext_key, pairOf(r.home_entrant_id, r.away_entrant_id)] as const)), byes };
}

/** Every line of the stage as `ext_key -> "home|away"`: the whole bracket's seats, for "the same after a Rebuild". */
async function allSeats(stageId: string): Promise<Map<string, string>> {
  const rows = await sql<{ ext_key: string; home_entrant_id: string | null; away_entrant_id: string | null }[]>`
    select ext_key, home_entrant_id, away_entrant_id from fixtures where stage_id = ${stageId} order by ext_key`;
  return new Map(rows.map((r) => [r.ext_key, `${r.home_entrant_id ?? "-"}|${r.away_entrant_id ?? "-"}`] as const));
}

async function generateAudits(divisionId: string, stageId: string): Promise<Record<string, unknown>[]> {
  const rows = await sql<{ payload: Record<string, unknown> }[]>`
    select payload from division_events
     where division_id = ${divisionId} and type = 'fixtures_generated' and payload->>'stage_id' = ${stageId}
     order by seq`;
  return rows.map((r) => r.payload);
}

/** Judge round 1 against the reference: the stored seed (read back through the one reader) drives the reference's draw over the CURRENT field. */
async function expectRound1IsTheDraw(r: Rig, label: string): Promise<{ lines: number; seed: number; byeHolders: readonly string[] }> {
  const active = await activeOrder(r.divisionId);
  const seed = await readStageDrawSeed(sql as never, r.stageId);
  expect(seed, `${label}: Generate recorded the seed it drew with (RB4-D4)`).not.toBeNull();
  const want = refDraw(active, seed as number);
  const got = await storedRound1(r.stageId);
  let lines = 0;
  for (const [ext, seats] of refRound1(want.slots)) {
    expect(got.seats.get(ext), `${label}: ${ext} holds the reference's pair for the drawn order`).toBe(seats);
    lines++;
  }
  expect(got.seats.size, `${label}: no line beyond the reference's`).toBe(want.slots.length / 2);
  expect([...got.byes].sort(), `${label}: the byes go where the draw puts them (RB4-D2)`).toEqual([...want.byeHolders].sort());
  return { lines, seed: seed as number, byeHolders: want.byeHolders };
}

/** The premise: this stage's draw differs from the registration-order layout, so a test that only checks "some valid bracket" cannot pass. */
const drawDiffersFromRegistration = (stageId: string, active: Active[]): boolean => {
  const drawn = refRound1(refDraw(active, swissDrawSeed(stageId)).slots);
  const registered = registrationRound1(active);
  return [...drawn].some(([k, v]) => registered.get(k) !== v);
};

const UNSEEDED_6 = [null, null, null, null, null, null];

describe("RB6-D2 a double elimination draws its unseeded entrants at random with the stage's seed (the reference's draw, the stored seed)", () => {
  it.skipIf(!HAS_DB)("RB6-D2 six unseeded in a frame of eight: round 1 and the byes are the reference's draw over the stored seed, not registration order", async () => {
    const r = await rig({ seeds: UNSEEDED_6, premise: drawDiffersFromRegistration });
    const active = await activeOrder(r.divisionId);
    expect(active.length, "premise: six active entrants").toBe(6);
    expect(await readStageDrawSeed(sql as never, r.stageId), "nothing generated yet: no seed recorded").toBeNull();
    // premise (asserted, not just chosen): the draw and the old layout hold different pairs, so green here is a draw and not an accident.
    const registered = registrationRound1(active);
    expect(registered.size, "premise: the engine's registration-order layout has four round-1 lines").toBe(4);

    await generateStageFixtures(r.auth, r.stageId);
    const seed = await readStageDrawSeed(sql as never, r.stageId);
    expect(seed, "RB6-D2: the seed is stored").not.toBeNull();
    const want = refRound1(refDraw(active, seed as number).slots);
    expect([...want].some(([k, v]) => registered.get(k) !== v), "premise: the stored seed's draw differs from registration order").toBe(true);
    const judged = await expectRound1IsTheDraw(r, "six unseeded");
    expect(judged.lines, "anti-vacuity: round-1 lines compared").toBe(4);
    expect(judged.byeHolders.length, "RB4-D2: six in a frame of eight leaves two byes").toBe(2);
    // the seed is the stage's own (W3's rule, pinned by swiss-draw.test.ts), recorded on the generate's ledger row and shown by the stage card's read
    expect(judged.seed).toBe(swissDrawSeed(r.stageId));
    const audits = await generateAudits(r.divisionId, r.stageId);
    expect(audits.length, "one generate, one ledger row").toBe(1);
    expect(audits[0]!.draw_seed, "RB4-D4: the seed is on the generate's row").toBe(judged.seed);
    expect(await listStageDrawSeeds(r.auth, r.divisionId), "the card's 'Random draw · #...' reads it").toEqual({ [r.stageId]: judged.seed });
  }, 120_000);

  it.skipIf(!HAS_DB)("RB6-D2 a partly seeded field (top four seeded, the rest drawn): the seeds keep the fold, the rest are drawn", async () => {
    const seeds = [1, 2, 3, 4, null, null, null, null, null, null];
    const r = await rig({ seeds, premise: drawDiffersFromRegistration });
    await generateStageFixtures(r.auth, r.stageId);
    const judged = await expectRound1IsTheDraw(r, "top four seeded of ten");
    expect(judged.lines, "anti-vacuity: a frame of sixteen has eight round-1 lines").toBe(8);
    const active = await activeOrder(r.divisionId);
    const idOfSeed = (s: number) => active.find((e) => e.seed === s)!.id;
    const slots = refDraw(active, judged.seed).slots;
    // RB4-D1 (the rulebook's own words, not the code's): seed 1 on top, seed 2 on the bottom - both ends of the fold, whatever the draw does to the rest.
    expect(slots[0], "RB4-D1: seed 1 is the top slot").toBe(idOfSeed(1));
    expect(slots[slots.length - 1], "RB4-D1: seed 2 is the bottom slot").toBe(idOfSeed(2));
    const got = await storedRound1(r.stageId);
    expect(got.seats.get("wb-r0-i0")?.split("|").includes(idOfSeed(1)), "the product seats seed 1 on the top line").toBe(true);
    expect(got.seats.get(`wb-r0-i${slots.length / 2 - 1}`)?.split("|").includes(idOfSeed(2)), "the product seats seed 2 on the bottom line").toBe(true);
    // six byes (sixteen less ten): the top six of the drawn order hold them - the four seeds first (RB4-D2), then the first two drawn.
    expect(judged.byeHolders.length).toBe(6);
    for (let s = 1; s <= 4; s++) expect(judged.byeHolders, `RB4-D2: seed ${s} holds a bye`).toContain(idOfSeed(s));
  }, 120_000);

  it.skipIf(!HAS_DB)("RB6-D2 a wholly seeded field is not drawn: the fold over the seeds, and no draw seed is recorded", async () => {
    const r = await rig({ seeds: [1, 2, 3, 4, 5, 6, 7, 8] });
    await generateStageFixtures(r.auth, r.stageId);
    const active = await activeOrder(r.divisionId);
    // the reference's draw ignores the shuffle seed when nobody is unseeded: any seed gives the same slots
    const a = refRound1(refDraw(active, 1).slots);
    const b = refRound1(refDraw(active, 2).slots);
    expect(a, "premise: a seeded field ignores the shuffle seed").toEqual(b);
    const got = await storedRound1(r.stageId);
    expect(a.size, "anti-vacuity: four round-1 lines compared").toBe(4);
    for (const [ext, seats] of a) expect(got.seats.get(ext), ext).toBe(seats);
    const audits = await generateAudits(r.divisionId, r.stageId);
    expect(audits.length).toBe(1);
    expect(audits[0]!.draw_seed, "nothing was drawn, so no seed is recorded").toBeUndefined();
    expect(await readStageDrawSeed(sql as never, r.stageId)).toBeNull();
    expect(await listStageDrawSeeds(r.auth, r.divisionId)).toEqual({});
  }, 120_000);
});

describe("the completion read sees the draw Generate made", () => {
  it.skipIf(!HAS_DB)("RB6-D2 the roster the bracket is ranked over is the reference's drawn order, so a rank never rests on a shuffle Generate did not use", async () => {
    const r = await rig({ seeds: [1, 2, null, null, null, null, null, null, null], premise: drawDiffersFromRegistration });
    await generateStageFixtures(r.auth, r.stageId);
    const active = await activeOrder(r.divisionId);
    const seed = (await readStageDrawSeed(sql as never, r.stageId)) as number;
    expect(seed, "premise: a drawn field stored its seed").not.toBeNull();
    const want = refDraw(active, seed);
    expect(want.order.join(), "premise: the drawn order is not the registration order").not.toBe(active.map((e) => e.id).join());
    const { bracketStage } = await withTenant(r.auth.orgId, async (tx) => {
      const inputs = await loadStageInputs(tx as never, r.stageId);
      return readBracketStage(tx, inputs, r.stageId);
    });
    expect(bracketStage.entrants, "the entrants the stage DREW, in the order it drew them (engine 5.0.0 `BracketStage.entrants`)").toEqual(want.order);
    expect([...(bracketStage.seeds ?? new Map())].map(([id, n]) => `${id}:${n}`), "the draw seeds are the position in that order, 1-based").toEqual(want.order.map((id, i) => `${id}:${i + 1}`));
  }, 120_000);
});

describe("RB6-P4 Rebuild reuses the stored draw seed (RB4-D5)", () => {
  it.skipIf(!HAS_DB)("RB6-P4 a Rebuild and a second Rebuild seat every line as the first draw did, with the same seed on every ledger row", async () => {
    const r = await rig({ seeds: UNSEEDED_6, premise: drawDiffersFromRegistration });
    await generateStageFixtures(r.auth, r.stageId);
    const first = await allSeats(r.stageId);
    expect(first.size, "anti-vacuity: the stage's lines were read").toBeGreaterThan(8);
    await expectRound1IsTheDraw(r, "after Generate");
    await rebuildStageFixtures(r.auth, r.stageId);
    expect(await allSeats(r.stageId), "RB4-D5: a Rebuild with the roster unchanged seats every line as before").toEqual(first);
    await rebuildStageFixtures(r.auth, r.stageId);
    expect(await allSeats(r.stageId), "a second Rebuild: the same again (the sequence, not one call)").toEqual(first);
    const judged = await expectRound1IsTheDraw(r, "after two Rebuilds");
    const audits = await generateAudits(r.divisionId, r.stageId);
    expect(audits.length, "one Generate and two Rebuilds, three ledger rows").toBe(3);
    for (const a of audits) expect(a.draw_seed, "every row carries the one seed").toBe(judged.seed);
  }, 240_000);

  it.skipIf(!HAS_DB)("RB6-P4 a Generate pressed again over an unchanged field changes nothing", async () => {
    const r = await rig({ seeds: UNSEEDED_6, premise: drawDiffersFromRegistration });
    await generateStageFixtures(r.auth, r.stageId);
    const first = await allSeats(r.stageId);
    await generateStageFixtures(r.auth, r.stageId);
    expect(await allSeats(r.stageId)).toEqual(first);
    expect(first.size, "anti-vacuity").toBeGreaterThan(8);
    await expectRound1IsTheDraw(r, "after a second Generate");
  }, 240_000);
});

describe("a field that changes before Start is drawn again with the same seed over the NEW field", () => {
  it.skipIf(!HAS_DB)("4 -> 5: the frame grows, the stage is drawn again: round 1 is the reference's draw over five, the seed unchanged", async () => {
    // The premise judges the field the stage is finally drawn over: the four plus the fifth, who registers last (a later created_at).
    const r = await rig({ seeds: [null, null, null, null], premise: (id, active) => drawDiffersFromRegistration(id, [...active, { id: "late-fifth", seed: null }]) });
    await generateStageFixtures(r.auth, r.stageId);
    const seedBefore = await readStageDrawSeed(sql as never, r.stageId);
    expect(seedBefore, "four unseeded were drawn").toBe(swissDrawSeed(r.stageId));
    await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "P5", seed: null, members: [] }]);
    // the rig predicted the final field (a fifth who registers last): the premise is asserted on the REAL one, so a wrong prediction fails here
    const finalField = await activeOrder(r.divisionId);
    expect(finalField.length, "premise: five entrants").toBe(5);
    expect(drawDiffersFromRegistration(r.stageId, finalField), "premise: over the five, the draw differs from registration order").toBe(true);
    await generateStageFixtures(r.auth, r.stageId);
    expect(await readStageDrawSeed(sql as never, r.stageId), "the same seed over the new field").toBe(seedBefore);
    const judged = await expectRound1IsTheDraw(r, "four then five");
    expect(judged.lines, "anti-vacuity: a frame of eight has four round-1 lines").toBe(4);
    expect(judged.byeHolders.length, "three byes: five in a frame of eight").toBe(3);
  }, 240_000);

  it.skipIf(!HAS_DB)("8 -> 5: three withdraw before Start and the stage is drawn again over the five who remain, the seed unchanged", async () => {
    // The premise judges the field the stage is finally drawn over: the eight minus the three who leave (the last three created).
    const r = await rig({
      seeds: [null, null, null, null, null, null, null, null],
      premise: (id, active, ids) => drawDiffersFromRegistration(id, active.filter((e) => !ids.slice(5).includes(e.id))),
    });
    await generateStageFixtures(r.auth, r.stageId);
    const seedBefore = await readStageDrawSeed(sql as never, r.stageId);
    expect(seedBefore).toBe(swissDrawSeed(r.stageId));
    const leavers = r.ids.slice(5);
    expect(leavers.length, "premise: three entrants leave").toBe(3);
    for (const id of leavers) await patchEntrant(r.auth, id, { status: "withdrawn" });
    await generateStageFixtures(r.auth, r.stageId);
    const judged = await expectRound1IsTheDraw(r, "eight then five");
    expect(judged.seed).toBe(seedBefore);
    const seated = (await storedRound1(r.stageId)).seats;
    const everyone = [...seated.values()].join("|");
    for (const id of leavers) expect(everyone.includes(id), `the withdrawn ${id} holds no round-1 seat`).toBe(false);
    const finalField = await activeOrder(r.divisionId);
    expect(finalField.length, "premise: five remain").toBe(5);
    expect(drawDiffersFromRegistration(r.stageId, finalField), "premise: over the five who remain, the draw differs from registration order").toBe(true);
    // a Rebuild over the five is the same bracket again (RB6-P4 after a field change)
    const before = await allSeats(r.stageId);
    await rebuildStageFixtures(r.auth, r.stageId);
    expect(await allSeats(r.stageId), "Rebuild over the changed field reuses the seed").toEqual(before);
  }, 240_000);
});

// Review m3 (RB6-P4 / RB4-D5 as it really behaves): Rebuild keeps the SEED, not the pairings. A newcomer inside the frame is placed in place into a bye
// (reconcile, no redraw); a Rebuild after it draws again over the NEW field with the same seed. So the promise is "same seed, same draw for the same
// field" - never "same pairings" once the field moved. The same case as the knockout's, `knockout-draw.test.ts`.
describe("Rebuild after an in-frame late add draws the new field again with the same seed", () => {
  it.skipIf(!HAS_DB)("six drawn, a seventh added inside the frame and placed in place, then Rebuild: the seed is unchanged and round 1 is the reference's draw over seven", async () => {
    // a round-1 line holds two entrant ids joined by "|" (`pairOf`); a bye line holds one
    const realPairs = (seats: Iterable<string>) => new Set([...seats].filter((v) => v.includes("|")));
    // premise (selected here, asserted on the real field below): over the six the reference draws real pairs the draw over seven does not hold, so a
    // Rebuild that merely kept the in-place layout would fail. The seventh registers last, hence the placeholder at the end of the field.
    const r = await rig({
      seeds: UNSEEDED_6,
      premise: (stageId, active) => {
        const six = realPairs(refRound1(refDraw(active, swissDrawSeed(stageId)).slots).values());
        const seven = realPairs(refRound1(refDraw([...active, { id: "late-seventh", seed: null }], swissDrawSeed(stageId)).slots).values());
        return [...six].some((pair) => !seven.has(pair));
      },
    });
    await generateStageFixtures(r.auth, r.stageId);
    const seed = await readStageDrawSeed(sql as never, r.stageId);
    expect(seed, "premise: the six were drawn with the stage's own seed").toBe(swissDrawSeed(r.stageId));
    const sixPairs = realPairs((await storedRound1(r.stageId)).seats.values());
    expect(sixPairs.size, "anti-vacuity: six unseeded in a frame of eight hold two real round-1 lines").toBe(2);

    const [late] = await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "P7", seed: null, members: [] }]);
    await generateStageFixtures(r.auth, r.stageId);
    const inPlace = (await storedRound1(r.stageId)).seats;
    const inPlacePairs = realPairs(inPlace.values());
    expect([...sixPairs].every((pair) => inPlacePairs.has(pair)), "the newcomer was placed in place: every earlier real pair still stands").toBe(true);
    expect([...inPlace.values()].some((v) => v.split("|").includes(late!.id)), "the newcomer holds a round-1 seat").toBe(true);
    expect(inPlacePairs.size, "three real lines now: the newcomer took a bye").toBe(3);

    await rebuildStageFixtures(r.auth, r.stageId);
    expect((await activeOrder(r.divisionId)).length, "premise: seven entrants").toBe(7);
    const judged = await expectRound1IsTheDraw(r, "Rebuild over seven");
    expect(judged.seed, "the seed is unchanged").toBe(seed);
    expect(judged.lines, "a frame of eight: four round-1 lines").toBe(4);
    expect((await storedRound1(r.stageId)).seats, "premise held: the pairings are NOT the in-place layout").not.toEqual(inPlace);
  }, 240_000);
});

describe("the empty case: a field too small to draw records no draw", () => {
  it.skipIf(!HAS_DB)("no entrants, and one entrant: Generate refuses by name, writes no line and records no seed", async () => {
    let refused = 0;
    for (const seeds of [[], [null]] as (number | null)[][]) {
      const r = await rig({ seeds });
      const err = await generateStageFixtures(r.auth, r.stageId).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err, `${seeds.length} entrant(s): refused`).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(422);
      const [lines] = await sql<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${r.stageId}`;
      expect(lines!.n, `${seeds.length} entrant(s): no line was written`).toBe(0);
      expect(await readStageDrawSeed(sql as never, r.stageId), `${seeds.length} entrant(s): a refused draw recorded no seed`).toBeNull();
      refused++;
    }
    expect(refused, "anti-vacuity: both empty cases ran").toBe(2);
  }, 240_000);
});
