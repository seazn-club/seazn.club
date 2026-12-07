// W7a app PR B, T15 fix round 3 (re-review 2: N-2, N-1): who a draw is for. A player swapped before Start is one change of the field, and the next
// mexicano draw takes players no round has recorded yet. Driven through the real doors; the rows are read back from the database.
// Expected values: the rulebook (RB7-O5, O7, O8, B7, B9, E14), never the code under test.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { patchEntrant } from "../entrants";
import { createOfficial, patchFixtureOfficials } from "../officials";
import { generateStageFixtures } from "../stages";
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
const one = (person_id: string) => [{ person_id, is_captain: false, roles: [] }];
const open = async (r: TruthRig) => (await fixturesOf(r.stageId)).filter((f) => f.status !== "cancelled");
const redraws = async (r: TruthRig) => (await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${r.divisionId} and type = 'americano_redraw'`)[0]!.n;

describe("N-2 a player swapped before Start is one redraw", () => {
  it.skipIf(!HAS_DB)("RB7-O5 O8 the last court keeps its time, its court and its official, in both modes, with and without a stored court count", async () => {
    // differential: the leave is drawn first, over seven (one court), so court 2 is deleted and comes back bare; with no stored count it never comes back.
    let checked = 0;
    for (const mode of MODES) {
      for (const stored of [true, false]) {
        const at = `${mode}, courtCount ${stored ? "stored" : "absent"}`;
        const r = await truthRig({ mode, players: 8, rounds: 3, start: false, generate: false });
        if (!stored) await sql`update stages set config = config - 'courtCount' where id = ${r.stageId}`;
        await generateStageFixtures(r.auth, r.stageId);
        await sql`update fixtures set scheduled_at = timestamptz '2030-06-01 10:00+00' + seq_in_round * interval '15 minutes', venue = 'Hall',
                                      court_label = 'Court ' || seq_in_round, schedule_source = 'auto', schedule_locked = (seq_in_round = 2)
                   where stage_id = ${r.stageId}`;
        const ref = await createOfficial(r.auth, { display_name: "Ref", role_keys: ["referee"] });
        const court2 = (await fixturesOf(r.stageId)).find((f) => f.round_no === 1 && f.seq_in_round === 2);
        expect(court2, `${at}: premise - eight on two courts`).toBeDefined();
        await patchFixtureOfficials(r.auth, court2!.id, { set: [{ official_id: ref.id, role_key: "referee", locked: true }] });
        const slots = async () => [...(await sql`
          select f.round_no, f.seq_in_round, f.status, to_json(f.scheduled_at) #>> '{}' as at, f.venue, f.court_label, f.schedule_source, f.schedule_locked,
                 (select json_agg(json_build_object('o', fo.official_id, 'role', fo.role_key, 'locked', fo.locked)) from fixture_officials fo where fo.fixture_id = f.id) as officials
            from fixtures f where f.stage_id = ${r.stageId} order by f.round_no, f.seq_in_round`)];
        const before = await slots();
        const next = await newPerson(r, "Bea New");
        await patchEntrant(r.auth, r.ids[7]!, { members: one(next) } as never);
        expect(await slots(), `${at}: every court as it was`).toEqual(before);
        const rows = await open(r);
        expect([rows.some((f) => f.people.includes(r.persons[7]!)), rows.filter((f) => f.round_no === 1).flatMap((f) => f.people).includes(next)], `${at}: out, in`).toEqual([false, true]);
        expect(await redraws(r), `${at}: one redraw`).toBe(1);
        checked++;
      }
    }
    expect(checked).toBe(4);
  }, 180_000);

  it.skipIf(!HAS_DB)("RB7-O8 an entry emptied before Start still owes its leave's redraw", async () => {
    let checked = 0;
    for (const mode of MODES) {
      const r = await truthRig({ mode, players: 8, rounds: 3, start: false });
      await patchEntrant(r.auth, r.ids[7]!, { members: [] } as never);
      expect((await open(r)).some((f) => f.people.includes(r.persons[7]!)), mode).toBe(false);
      expect(await redraws(r), mode).toBe(1);
      checked++;
    }
    expect(checked).toBe(2);
  });
});
