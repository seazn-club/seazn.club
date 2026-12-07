// W7a app PR B, T15 fix round 3 (re-review 2, D-1): an americano or mexicano draw mints `pair` entrants of its own to seat its players. They are the
// session's rows, not entries anyone made: editing one breaks the round it plays in. An entry the organiser or a registrant made is never one of
// them, whoever is on it. Driven through the entrant doors; rows read back from the database.
// Expected values: the rulings of 2026-12-07 and RB7-O8, never the code under test.
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { readSessionPairIds } from "../americano-session-pairs";
import { createEntrants, deleteEntrant, listEntrants, patchEntrant } from "../entrants";
import { generateStageFixtures } from "../stages";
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

  it.skipIf(!HAS_DB)("V578 marks the pairs an earlier draw minted, and no pair somebody entered", async () => {
    // A draw writes its pairs and its courts in one transaction, so they share a timestamp; an entry was made in another.
    const file = readFileSync(new URL("../../../../../../db/migration/deltas/V578__w7a_americano_presence.sql", import.meta.url), "utf8");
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
