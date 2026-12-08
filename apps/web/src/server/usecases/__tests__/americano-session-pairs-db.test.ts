// W7a app PR B, T15 fix round 3 (re-review 2, D-1): an americano or mexicano draw mints `pair` entrants of its own to seat its players. They are the
// session's rows, not entries anyone made: editing one breaks the round it plays in. An entry the organiser or a registrant made is never one of
// them, whoever is on it. Driven through the entrant doors; rows read back from the database.
// Expected values: the rulings of 2026-12-07 and RB7-O8, never the code under test.
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { readMintedPairIds, readSessionPairIds } from "../americano-session-pairs";
import { createEntrants, deleteEntrant, listEntrants, patchEntrant } from "../entrants";
import { redoDivision, undoDivision } from "../history";
import { planCapNoticesFor } from "../plan-cap-notice";
import { createStages, deleteStage, generateStageFixtures, previewReplaceStages, replaceStages } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, truthRig, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const MODES = ["americano", "mexicano"] as const;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const newPerson = async (r: TruthRig, name: string) => (await sql<{ id: string }[]>`insert into persons (org_id, full_name) values (${r.auth.orgId}, ${name}) returning id`)[0]!.id;
const member = (person_id: string) => ({ person_id, is_captain: false, roles: [] });
const open = async (r: TruthRig) => (await fixturesOf(r.stageId)).filter((f) => f.status !== "cancelled");
const seated = async (r: TruthRig) => new Set((await fixturesOf(r.stageId)).flatMap((f) => [f.home, f.away]));
const exists = async (id: string) => (await sql`select 1 from entrants where id = ${id}`).length === 1;

describe("D-1 the session's own pair rows", () => {
  it.skipIf(!HAS_DB)("RB7-O8 members, status, Withdraw and Delete are refused by name, the name stays editable, and the session still redraws", async () => {
    // differential: deleting a drawn pair empties its side of the court, and the next withdrawal's redraw cannot read the round.
    let checked = 0;
    for (const mode of MODES) {
      const r = await truthRig({ mode, players: 8, rounds: 3, start: false });
      const before = await fixturesOf(r.stageId);
      const pair = before[0]!.home;
      const refusal = { status: 422, code: "AMERICANO_SESSION_PAIR", extra: { entrant_id: pair } };
      await expect(deleteEntrant(r.auth, pair), mode).rejects.toMatchObject(refusal);
      await expect(patchEntrant(r.auth, pair, { members: [member(await newPerson(r, "X"))] } as never), mode).rejects.toMatchObject(refusal);
      for (const status of ["withdrawn", "disqualified", "confirmed"]) await expect(patchEntrant(r.auth, pair, { status } as never), `${mode} ${status}`).rejects.toMatchObject(refusal);
      await expect(withdrawEntrantCascade(r.auth, pair), mode).rejects.toMatchObject(refusal);
      expect(await fixturesOf(r.stageId), `${mode}: nothing moved`).toEqual(before);
      await patchEntrant(r.auth, pair, { display_name: "A and B" } as never);

      // The Entrants tab leaves out exactly the seated pairs; the list itself (the API's) is whole.
      const hidden = await readSessionPairIds(r.auth, r.divisionId);
      expect(hidden, `${mode}: every pair on a court, and nothing else`).toEqual(await seated(r));
      const list = await listEntrants(r.auth, r.divisionId);
      expect(list.filter((e) => !hidden.has(e.id)).map((e) => e.id).sort(), `${mode}: the eight players`).toEqual([...r.ids].sort());

      await withdrawEntrantCascade(r.auth, r.ids[7]!);
      expect((await open(r)).some((f) => f.people.includes(r.persons[7]!)), mode).toBe(false);
      // Once no court seats it (an Undo of the draw leaves the rows and takes the courts), a pair is nobody's: it shows and can be removed.
      const [left] = await seated(r);
      // Nor is one that plays another format (the stage changed after an Undo): it is that format's entrant.
      await sql`update stages set kind = 'league' where id = ${r.stageId}`;
      expect(await readSessionPairIds(r.auth, r.divisionId), `${mode}: a league's line`).toEqual(new Set());
      await sql`update stages set kind = 'americano' where id = ${r.stageId}`;
      await sql`delete from fixtures where stage_id = ${r.stageId}`;
      expect(await readSessionPairIds(r.auth, r.divisionId), mode).toEqual(new Set());
      await deleteEntrant(r.auth, left!);
      expect(await exists(left!), mode).toBe(false);
      checked++;
    }
    expect(checked).toBe(2);
  }, 180_000);

  it.skipIf(!HAS_DB)("a pair somebody entered is never hidden or locked, even when the draw pairs the same two people", async () => {
    // differential: the draw takes any pair of the same two as its own row, so an entry somebody made becomes a court's side.
    const r = await truthRig({ players: 6, rounds: 7, start: false, generate: false });
    const [x, y] = [await newPerson(r, "Xan"), await newPerson(r, "Yve")];
    const [entered] = await createEntrants(r.auth, r.divisionId, [{ kind: "pair", display_name: "Xan & Yve", members: [member(x), member(y)] }] as never);
    await createEntrants(r.auth, r.divisionId, [x, y].map((p, i) => ({ kind: "individual", display_name: `Late ${i}`, members: [member(p)] })) as never);
    await generateStageFixtures(r.auth, r.stageId);
    const together = await sql<{ id: string }[]>`
      select e.id from entrants e where e.division_id = ${r.divisionId} and e.kind = 'pair'
         and (select count(*) from entrant_members em where em.entrant_id = e.id and em.person_id in (${x}, ${y})) = 2`;
    expect(together.length, "premise: eight over seven rounds partner everyone once, so the draw has its own Xan and Yve").toBe(2);
    expect((await seated(r)).has(entered!.id), "the entry is on no court").toBe(false);
    expect((await readSessionPairIds(r.auth, r.divisionId)).has(entered!.id)).toBe(false);

    // And where an earlier draw did put the entry on a court, it is still theirs.
    const own = together.find((e) => e.id !== entered!.id)!.id;
    const [court] = await sql<{ id: string }[]>`update fixtures set home_entrant_id = ${entered!.id} where stage_id = ${r.stageId} and home_entrant_id = ${own} returning id`;
    if (court === undefined) await sql`update fixtures set away_entrant_id = ${entered!.id} where stage_id = ${r.stageId} and away_entrant_id = ${own}`;
    expect((await seated(r)).has(entered!.id), "premise: seated now").toBe(true);
    expect((await readSessionPairIds(r.auth, r.divisionId)).has(entered!.id), "still shown").toBe(false);
    await patchEntrant(r.auth, entered!.id, { status: "confirmed" } as never);
    // The redraw takes the court off it and removes the session's own spare pairs, never the entry.
    await withdrawEntrantCascade(r.auth, r.ids[5]!);
    expect([(await seated(r)).has(entered!.id), await exists(entered!.id)], "off the court, still entered").toEqual([false, true]);
    await patchEntrant(r.auth, entered!.id, { members: [member(await newPerson(r, "Zed")), member(await newPerson(r, "Zia"))] } as never);
    await deleteEntrant(r.auth, entered!.id);
    expect(await exists(entered!.id)).toBe(false);
  }, 120_000);

  it.skipIf(!HAS_DB)("an entered pair an earlier draw seated outlives the redraw that takes its court, in both modes", async () => {
    // differential: the redraw removes every pair row it leaves on no court, by kind alone, so the entry goes with the session's own.
    let checked = 0;
    for (const mode of MODES) {
      const r = await truthRig({ mode, players: 8, rounds: 3, start: false });
      const [court] = await fixturesOf(r.stageId);
      // The state an earlier draw left: court 1's home side is a pair somebody entered, and one of its two players leaves.
      await sql`update entrants set session_pair = false where id = ${court!.home}`;
      const [player] = await sql<{ person_id: string }[]>`select person_id from entrant_members where entrant_id = ${court!.home} order by person_id limit 1`;
      await withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(player!.person_id)]!);
      expect([(await seated(r)).has(court!.home), await exists(court!.home), await exists(court!.away) && !(await seated(r)).has(court!.away)], mode).toEqual([false, true, false]);
      checked++;
    }
    expect(checked).toBe(2);
  }, 120_000);

  it.skipIf(!HAS_DB)("V580 marks the pairs an earlier draw minted, and no pair somebody entered", async () => {
    // A draw writes its pairs and its courts in one transaction, so they share a timestamp; an entry was made in another.
    const file = readFileSync(new URL("../../../../../../db/migration/deltas/V580__w7a_americano_presence.sql", import.meta.url), "utf8");
    const backfill = /^update entrants e\n[\s\S]*?;$/m.exec(file)?.[0];
    expect(backfill, "premise: the migration's own statement").toBeDefined();
    const r = await truthRig({ players: 8, rounds: 3, start: false, generate: false });
    const [entered] = await createEntrants(r.auth, r.divisionId, [{ kind: "pair", display_name: "Ext", members: [member(await newPerson(r, "E1")), member(await newPerson(r, "E2"))] }] as never);
    await generateStageFixtures(r.auth, r.stageId);
    const minted = await seated(r);
    // As an earlier draw could leave it: the entry on a court too.
    const [first] = await fixturesOf(r.stageId);
    await sql`update entrants set session_pair = false where division_id = ${r.divisionId}`;
    await sql`update fixtures set home_entrant_id = ${entered!.id} where id = ${first!.id}`;
    await sql.unsafe(backfill!);
    const marked = (await sql<{ id: string }[]>`select id from entrants where division_id = ${r.divisionId} and session_pair`).map((e) => e.id);
    expect(marked.sort()).toEqual([...minted].filter((id) => id !== first!.home).sort());
  }, 120_000);
});

describe("Fix round 4: a format change takes the session's pairs with it", () => {
  const LEAGUE = [{ seq: 1, kind: "league", name: "League", config: {} }] as never;
  const rowsOf = async (r: TruthRig) => (await sql<{ id: string }[]>`select id from entrants where division_id = ${r.divisionId}`).map((e) => e.id).sort();
  const seatsOf = async (divisionId: string) =>
    (await sql<{ id: string }[]>`select distinct e.id from fixtures f join entrants e on e.id in (f.home_entrant_id, f.away_entrant_id) where f.division_id = ${divisionId}`).map((e) => e.id).sort();
  /** Six players and Xan and Yve, who also entered as a pair of their own: 9 entries people made, and the draw's pairs beside them. */
  async function drawn(mode: (typeof MODES)[number]) {
    const r = await truthRig({ mode, players: 6, rounds: 7, start: false, generate: false });
    const [x, y] = [await newPerson(r, "Xan"), await newPerson(r, "Yve")];
    const made = await createEntrants(r.auth, r.divisionId, [
      { kind: "pair", display_name: "Xan & Yve", members: [member(x), member(y)] },
      { kind: "individual", display_name: "Xan", members: [member(x)] },
      { kind: "individual", display_name: "Yve", members: [member(y)] },
    ] as never);
    const entries = [...r.ids, ...made.map((e) => e.id)].sort();
    await generateStageFixtures(r.auth, r.stageId);
    expect((await rowsOf(r)).length, `${mode}: premise - the draw made pairs`).toBeGreaterThan(entries.length);
    return { r, entries };
  }
  const change = async (r: TruthRig, body = LEAGUE) => {
    const { token } = await previewReplaceStages(r.auth, r.divisionId, body);
    return replaceStages(r.auth, r.divisionId, body, token === null ? {} : { clear: token });
  };

  it.skipIf(!HAS_DB)("the league that replaces a drawn session is drawn for the entries people made, an entered pair of the same two included", async () => {
    // differential: the draw's pairs stay registered, so the league seats them too.
    let checked = 0;
    for (const mode of MODES) {
      const { r, entries } = await drawn(mode);
      const all = await rowsOf(r);
      await previewReplaceStages(r.auth, r.divisionId, LEAGUE);
      expect(await rowsOf(r), `${mode}: a preview removes nothing`).toEqual(all);
      await expect(replaceStages(r.auth, r.divisionId, LEAGUE)).rejects.toMatchObject({ code: "FORMAT_CHANGE_CONFIRM" });
      expect(await rowsOf(r), `${mode}: nor does a refused change`).toEqual(all);

      const [league] = await change(r);
      expect(await rowsOf(r), `${mode}: exactly the entries`).toEqual(entries);
      await generateStageFixtures(r.auth, league!.id);
      expect(await seatsOf(r.divisionId), `${mode}: the league's field`).toEqual(entries);
      checked++;
    }
    expect(checked).toBe(2);
  }, 120_000);

  it.skipIf(!HAS_DB)("after an Undo of the draw, the change still takes them, and a Redo brings none back", async () => {
    // differential: nothing is left to clear, so a delete tied to the cleared matches never runs.
    let checked = 0;
    for (const mode of MODES) {
      const { r, entries } = await drawn(mode);
      await undoDivision(r.auth, r.divisionId);
      expect((await fixturesOf(r.stageId)).length, `${mode}: premise - the draw is undone`).toBe(0);
      expect((await rowsOf(r)).length, `${mode}: premise - its pairs are not`).toBeGreaterThan(entries.length);
      const [league] = await change(r);
      expect(await rowsOf(r), mode).toEqual(entries);
      await redoDivision(r.auth, r.divisionId).catch(() => undefined);
      expect([await rowsOf(r), await seatsOf(r.divisionId)], `${mode}: after a Redo`).toEqual([entries, []]);
      await generateStageFixtures(r.auth, league!.id);
      expect(await seatsOf(r.divisionId), `${mode}: the league's field`).toEqual(entries);
      checked++;
    }
    expect(checked).toBe(2);
  }, 120_000);

  it.skipIf(!HAS_DB)("an Undo after the change brings no pair and no match back", async () => {
    const { r, entries } = await drawn("americano");
    await change(r);
    await undoDivision(r.auth, r.divisionId).catch(() => undefined);
    expect([await rowsOf(r), await seatsOf(r.divisionId)]).toEqual([entries, []]);
  }, 60_000);

  it.skipIf(!HAS_DB)("deleting the session's stage takes its pairs, so the stage added next draws the entries alone", async () => {
    // differential: the matches go with the stage and the pairs stay registered.
    let checked = 0;
    for (const mode of MODES) {
      const { r, entries } = await drawn(mode);
      await deleteStage(r.auth, r.stageId);
      expect(await rowsOf(r), mode).toEqual(entries);
      const [league] = await createStages(r.auth, r.divisionId, LEAGUE);
      await generateStageFixtures(r.auth, league!.id);
      expect(await seatsOf(r.divisionId), `${mode}: the league's field`).toEqual(entries);
      checked++;
    }
    expect(checked).toBe(2);
  }, 120_000);

  it.skipIf(!HAS_DB)("deleting a later stage leaves the pairs of an undone draw, and its Redo seats them", async () => {
    const { r } = await drawn("americano");
    const [seats, all] = [await seatsOf(r.divisionId), await rowsOf(r)];
    const [final] = await createStages(r.auth, r.divisionId, [{ seq: 2, kind: "league", name: "Final", config: {} }] as never);
    await undoDivision(r.auth, r.divisionId);
    expect(await seatsOf(r.divisionId), "premise: undone").toEqual([]);
    await deleteStage(r.auth, final!.id);
    expect(await rowsOf(r)).toEqual(all);
    await redoDivision(r.auth, r.divisionId);
    expect(await seatsOf(r.divisionId)).toEqual(seats);
  }, 60_000);

  it.skipIf(!HAS_DB)("a marked pair another format already plays keeps its matches when a later stage is deleted", async () => {
    // The state a format change left before this fix: a league drawn over the draw's pairs.
    const r = await truthRig({ players: 4, rounds: 3, start: false });
    await sql`update stages set kind = 'league' where id = ${r.stageId}`;
    const seats = await seatsOf(r.divisionId);
    const [final] = await createStages(r.auth, r.divisionId, [{ seq: 2, kind: "league", name: "Final", config: {} }] as never);
    await deleteStage(r.auth, final!.id);
    expect(await seatsOf(r.divisionId)).toEqual(seats);
  }, 60_000);

  it.skipIf(!HAS_DB)("the Format card's read names every pair a draw made, seated or not, and no entry", async () => {
    const { r, entries } = await drawn("americano");
    const uncounted = async () => {
      const made = await readMintedPairIds(r.auth, r.divisionId);
      return (await listEntrants(r.auth, r.divisionId)).filter((e) => !made.has(e.id)).map((e) => e.id).sort();
    };
    expect(await uncounted(), "drawn").toEqual(entries);
    await undoDivision(r.auth, r.divisionId);
    expect(await uncounted(), "the draw undone").toEqual(entries);
  }, 60_000);
});

describe("the session's own pair rows take no place under an entrant limit", () => {
  it.skipIf(!HAS_DB)("eight players drawn over seven rounds, not started: eight places held, nobody to remove, and the ninth player is let in", async () => {
    // differential: the limits count every live entrants row, so the 28 pairs the draw made fill a division of eight. The desk says to remove four before
    // Start (the format's 32, on every plan), and where the plan has a limit (the organisation moved down since) the add is its 402.
    let checked = 0;
    for (const mode of MODES) {
      const r = await truthRig({ mode, players: 8, rounds: 7, start: false });
      const rows = (await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${r.divisionId} and status in ('registered', 'confirmed')`)[0]!.n;
      // A mexicano draws one round at a time, so its first draw makes four pairs; an americano's whole session is past 32 in rows.
      expect(rows, `${mode}: premise`).toBe(mode === "americano" ? 36 : 12);
      const desk = async (viewerPlan: "pro" | "community") =>
        (await planCapNoticesFor({ orgId: r.auth.orgId, competitionId: r.competitionId, viewerPlan, divisions: [{ id: r.divisionId, status: "setup", online: false }] })).get(r.divisionId);
      expect(await desk("pro"), `${mode}: Pro`).toMatchObject({ held: 8, notice: { limit: { kind: "none" } } });

      await setOrgPlan(r.auth.orgId, "community");
      await invalidateOrgEntitlements(r.auth.orgId);
      const cap = await getLimit(r.auth.orgId, "entrants.per_division.max", r.competitionId);
      expect(cap, "premise: Community has a limit").not.toBeNull();
      if (mode === "americano") expect(rows, "premise: past it in rows").toBeGreaterThan(cap!);
      expect(await desk("community"), `${mode}: Community`).toMatchObject({ held: 8, notice: { limit: { kind: "none" } } });
      const [ninth] = await createEntrants(r.auth, r.divisionId, [{ kind: "individual", display_name: "Nine", members: [member(await newPerson(r, "Nine"))] }] as never);
      expect(await exists(ninth!.id), mode).toBe(true);
      checked++;
    }
    expect(checked).toBe(2);
  }, 120_000);
});
