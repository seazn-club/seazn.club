// W7a app PR B, T15 fix round 3 (re-review 2, D-2): a merge is undone from a snapshot of what it moved, and an americano or mexicano redraw may have
// deleted some of it since (a pair it left on no court, an open round's matches). Driven through the real doors; rows read back from the database.
// Expected values: an undo has no expiry and puts back every seat that still stands (the rule the absences and presence rows already follow).
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { mergePersons, reverseMerge } from "../person-merge";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, truthRig, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const newPerson = async (r: TruthRig, name: string) => (await sql<{ id: string }[]>`insert into persons (org_id, full_name) values (${r.auth.orgId}, ${name}) returning id`)[0]!.id;

// The americano draw turns on random ids (the engine sorts the persons by id; the draw seed is a hash of the stage id), so a fixed leaver (player 9)
// did not always cost `me` a pair: never their partner, and every partner drawn again. Somebody they partner always does: with the leaver gone, no
// match holds that pair, so the redraw deletes it. Returns the partner's own entry.
const partnerEntry = async (r: TruthRig, me: string) => {
  const [partner] = await sql<{ person_id: string }[]>`
    select theirs.person_id from entrants e
      join entrant_members mine on mine.entrant_id = e.id and mine.person_id = ${me}
      join entrant_members theirs on theirs.entrant_id = e.id and theirs.person_id <> ${me}
     where e.division_id = ${r.divisionId} limit 1`;
  expect(partner, "premise: they have a partner in the draw").toBeDefined();
  return r.ids[r.persons.indexOf(partner!.person_id)]!;
};

describe("D-2 a merge undone after a redraw", () => {
  it.skipIf(!HAS_DB)("the undo goes through: a pair the redraw deleted is not put back, every other seat is", async () => {
    // differential: the snapshot's member row names an entrant that is gone, so the reinsert breaks its foreign key (23503) and the undo is a 500.
    const r = await truthRig({ players: 9, rounds: 4, start: false });
    const [twin] = [await newPerson(r, "Pad 1 twin")];
    const merge = await mergePersons(r.auth, r.persons[0]!, twin, { confirmedBy: r.auth.userId! });
    const held = async () => (await sql<{ id: string }[]>`select e.id from entrants e join entrant_members em on em.entrant_id = e.id where e.division_id = ${r.divisionId} and em.person_id = ${r.persons[0]!}`).map((x) => x.id);
    const before = await held();
    await withdrawEntrantCascade(r.auth, await partnerEntry(r, r.persons[0]!));
    const after = await held();
    expect(before.filter((id) => !after.includes(id)).length, "premise: the redraw deleted a pair of theirs").toBeGreaterThan(0);
    await reverseMerge(r.auth, (merge as { merge_id: string }).merge_id, { confirmedBy: r.auth.userId! });
    expect((await held()).sort(), "the seats they hold now").toEqual([...after].sort());
  });

  for (const table of ["fixture_availability", "lineups"] as const) {
    it.skipIf(!HAS_DB)(`the undo goes through when the redraw deleted the match a ${table} row was on`, async () => {
      // differential: the same break by another row of the snapshot: the match it names is gone with the mexicano's old round.
      const r = await truthRig({ mode: "mexicano", players: 9, rounds: 4, start: false });
      const me = r.persons[0]!;
      const court = (await fixturesOf(r.stageId)).find((f) => f.people.includes(me));
      expect(court, "premise: seated in round 1").toBeDefined();
      if (table === "lineups") await sql`insert into lineups (org_id, fixture_id, entrant_id, person_id, slot) values (${r.auth.orgId}, ${court!.id}, ${r.ids[0]!}, ${me}, 'starting')`; // an entrant that stays, so only the match is gone
      else await sql`insert into fixture_availability (org_id, fixture_id, person_id, status) values (${r.auth.orgId}, ${court!.id}, ${me}, 'out')`;
      const merge = await mergePersons(r.auth, me, await newPerson(r, "Pad 1 twin"), { confirmedBy: r.auth.userId! });
      const leaver = court!.people.find((p) => p !== me)!;
      await withdrawEntrantCascade(r.auth, r.ids[r.persons.indexOf(leaver)]!);
      expect((await fixturesOf(r.stageId)).some((f) => f.id === court!.id), "premise: the match is gone").toBe(false);
      await reverseMerge(r.auth, (merge as { merge_id: string }).merge_id, { confirmedBy: r.auth.userId! });
      expect((await sql`select 1 from ${sql(table)} where person_id = ${me}`).length).toBe(0);
    }, 60_000);
  }

  it.skipIf(!HAS_DB)("the undo goes through when the redraw kept the match and deleted the pair a lineups row was for", async () => {
    const r = await truthRig({ players: 9, rounds: 4, start: false });
    const me = r.persons[0]!;
    const mine = await sql<{ fixture_id: string; entrant_id: string }[]>`
      select f.id as fixture_id, em.entrant_id from fixtures f join entrant_members em on em.entrant_id in (f.home_entrant_id, f.away_entrant_id)
       where f.stage_id = ${r.stageId} and em.person_id = ${me}`;
    for (const m of mine) await sql`insert into lineups (org_id, fixture_id, entrant_id, person_id, slot) values (${r.auth.orgId}, ${m.fixture_id}, ${m.entrant_id}, ${me}, 'starting')`;
    const merge = await mergePersons(r.auth, me, await newPerson(r, "Pad 1 twin"), { confirmedBy: r.auth.userId! });
    await withdrawEntrantCascade(r.auth, await partnerEntry(r, me));
    const left = await sql<{ fixture_id: string; entrant_id: string }[]>`select fixture_id, entrant_id from lineups where person_id = ${me}`;
    const matches = new Set((await fixturesOf(r.stageId)).map((f) => f.id));
    const gone = mine.filter((m) => !left.some((l) => l.entrant_id === m.entrant_id));
    expect(gone.filter((m) => matches.has(m.fixture_id)).length, "premise: a pair of theirs is gone and its match stands").toBeGreaterThan(0);
    await reverseMerge(r.auth, (merge as { merge_id: string }).merge_id, { confirmedBy: r.auth.userId! });
    const key = (x: { fixture_id: string; entrant_id: string }) => `${x.fixture_id}:${x.entrant_id}`;
    const after = await sql<{ fixture_id: string; entrant_id: string }[]>`select fixture_id, entrant_id from lineups where person_id = ${me}`;
    expect(after.map(key).sort()).toEqual(left.map(key).sort());
  }, 60_000);
});
