// Whose name and whose club a public profile may show (spec 2026-12-22 player home and public profile, Part 3 settled item 2 and its
// note of 2026-12-23), where what a club stored is not what a person would expect: a doubles draw read from a spreadsheet, a child in
// an open league, records that were merged, a club that was deleted. The rest of the page is player-profile-public.test.ts's. Real
// Postgres, and the product's own import and merge.
//
// THE SCENE. Riverside imported a badminton doubles draw: the player with Mo, Ann with Ben, Xi with Yu. They won both their matches.
// Hillside: one match won in the generic sport.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The read asks the figures' own check to run after the response (`reconcilePlayerStatsOnRead`): held here, not run.
vi.mock("@/lib/deferred", () => ({ deferred: vi.fn() }));

import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { mergePersons, reverseMerge } from "../person-merge";
import { readPublicPlayerProfile, turnOnMyPlayerProfile } from "../player-profile";
import { endSql, importLeague, makeLeague, makeOrg, makePerson, makeUser, play, tag, type PlayedLeague } from "./_player-profile-scene";

const HAS_DB = !!process.env.DATABASE_URL;

const yearsAgo = (years: number) => new Date(Date.now() - years * 365.25 * 86_400_000).toISOString().slice(0, 10);
const [CHILD, ADULT] = [yearsAgo(14), yearsAgo(30)];

describe.skipIf(!HAS_DB)("whose name and club a public profile shows", () => {
  let slug: string;
  let organiser: string;
  let riverside: AuthCtx;
  let hillside: AuthCtx;
  let doubles: PlayedLeague;
  let atHillside: string;
  let who: Map<string, string>;
  const person = (name: string) => who.get(name)!;

  const read = async () => (await readPublicPlayerProfile(slug, "en"))!;
  /** The doubles matches: who stood with the player, and against whom. */
  const doublesMatches = async () => {
    const rows = (await read()).results.filter((r) => r.competition === "Imported Doubles");
    expect(rows).toHaveLength(2);
    return { sides: rows.map((r) => r.side), opponents: rows.map((r) => r.opponent).sort() };
  };
  const WITH_MO = { kind: "pair", partner: "Mo Jones" };
  const WITH_SOMEBODY = { kind: "pair", partner: null };

  /** Undone after each test, last first. */
  const undo: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const back of undo.splice(0).reverse()) await back();
  });
  const saysNo = async (id: string) => {
    undo.push(() => sql`update persons set consent = '{"public_name": true}' where id = ${id}`);
    await sql`update persons set consent = '{"public_name": false}' where id = ${id}`;
  };
  const born = async (id: string, dob: string) => {
    undo.push(() => sql`update persons set dob = null where id = ${id}`);
    await sql`update persons set dob = ${dob} where id = ${id}`;
  };
  const merged = async (keep: string, duplicate: string) => {
    const { merge_id } = await mergePersons(riverside, keep, duplicate, { confirmedBy: organiser });
    return () => reverseMerge(riverside, merge_id, { confirmedBy: organiser });
  };

  beforeAll(async () => {
    organiser = await makeUser("Organiser");
    const userId = await makeUser("Account Name");
    [riverside, hillside] = [await makeOrg(`Riverside ${tag()}`), await makeOrg(`Hillside ${tag()}`)];
    ({ league: doubles, people: who } = await importLeague(riverside, "badminton", "Imported Doubles", [
      { name: "Listed Name / Mo Jones", players: ["Listed Name", "Mo Jones"] },
      { name: "Ann Smith / Ben Jones", players: ["Ann Smith", "Ben Jones"] },
      { name: "Xi / Yu", players: ["Xi", "Yu"] },
    ]));
    await sql`update persons set user_id = ${userId} where id = ${person("Listed Name")}`;
    atHillside = await makePerson(hillside, "Hillside Name", { userId, dob: ADULT });
    const rival = await makePerson(hillside, "Rival");
    const singles = await makeLeague(hillside, "generic", "Hillside Cup", [{ name: "Hillside Name", persons: [atHillside] }, { name: "Rival", persons: [rival] }]);
    await play(doubles, "badminton", 0, 1);
    await play(doubles, "badminton", 0, 2);
    await play(singles, "generic", 0, 1);
    slug = (await turnOnMyPlayerProfile(userId, `Chosen ${tag()}`)).slug!;
    const kinds = await sql<{ kind: string }[]>`select kind from entrants where division_id = ${doubles.divisionId}`;
    expect(kinds.map((e) => e.kind), "premise: the import stores a pair as a team").toEqual(["team", "team", "team"]);
  }, 180_000);
  afterAll(endSql);

  describe("a pair the directory import stored as a team", () => {
    it("reads as two people: the player's partner, and never the club's name for the player", async () => {
      expect(await doublesMatches()).toEqual({ sides: [WITH_MO, WITH_MO], opponents: ["Ann Smith / Ben Jones", "Xi / Yu"] });
      expect(JSON.stringify(await read())).not.toContain("Listed Name");
    });

    it("is hidden, as any pair is, when one of the two said no", async () => {
      await saysNo(person("Ben Jones"));
      await saysNo(person("Mo Jones"));
      const { sides, opponents } = await doublesMatches();
      expect({ sides, opponents: new Set(opponents) }).toEqual({ sides: [WITH_SOMEBODY, WITH_SOMEBODY], opponents: new Set([null, "Xi / Yu"]) });
    });

    it("is one too in a division that takes teams beside pairs, as volleyball does", async () => {
      undo.push(() => sql`update divisions set config = config - 'entrants' where id = ${doubles.divisionId}`);
      await sql`update divisions set config = config || '{"entrants": {"kinds": ["team", "pair"]}}' where id = ${doubles.divisionId}`;
      await saysNo(person("Ben Jones"));
      const { sides, opponents } = await doublesMatches();
      expect({ sides, opponents: new Set(opponents) }).toEqual({ sides: [WITH_MO, WITH_MO], opponents: new Set([null, "Xi / Yu"]) });
    });

    /** Somebody more in an entry of the doubles draw. */
    const joins = async (entrant: string, name: string) => {
      const id = await makePerson(riverside, name);
      undo.push(() => sql`delete from entrant_members where person_id = ${id}`);
      await sql`insert into entrant_members (entrant_id, person_id, org_id) values (${entrant}, ${id}, ${riverside.orgId})`;
      return id;
    };

    it("goes by what each of them said with a third in it too, in a division that takes no teams", async () => {
      const third = await joins(doubles.entrants[1]!, "Third Player");
      await joins(doubles.entrants[0]!, "Fay Reserve");
      const WITH_BOTH = { kind: "pair", partner: "Fay Reserve / Mo Jones" };
      expect(await doublesMatches()).toEqual({ sides: [WITH_BOTH, WITH_BOTH], opponents: ["Ann Smith / Ben Jones", "Xi / Yu"] });
      expect(JSON.stringify(await read())).not.toContain("Listed Name");
      await saysNo(third);
      await saysNo(person("Mo Jones"));
      const { sides, opponents } = await doublesMatches();
      const WITH_FAY = { kind: "pair", partner: "Fay Reserve" };
      expect({ sides, opponents: new Set(opponents) }).toEqual({ sides: [WITH_FAY, WITH_FAY], opponents: new Set([null, "Xi / Yu"]) });
    });

    it("but a team is named whatever its players say: where the division takes teams alone, or beside pairs and it has more than two", async () => {
      await saysNo(person("Ben Jones"));
      undo.push(() => sql`update divisions set config = config - 'entrants' where id = ${doubles.divisionId}`);
      await sql`update divisions set config = config || '{"entrants": {"kinds": ["team"]}}' where id = ${doubles.divisionId}`;
      expect((await doublesMatches()).opponents).toEqual(["Ann Smith / Ben Jones", "Xi / Yu"]);
      await sql`update divisions set config = config || '{"entrants": {"kinds": ["team", "pair"]}}' where id = ${doubles.divisionId}`;
      await joins(doubles.entrants[1]!, "Third Player");
      expect((await doublesMatches()).opponents).toEqual(["Ann Smith / Ben Jones", "Xi / Yu"]);
    });
  });

  describe("somebody under 16 is not named, though they never said no", () => {
    it("as an opponent or a partner, and an adult is", async () => {
      await born(person("Ann Smith"), CHILD);
      await born(person("Mo Jones"), CHILD);
      await born(person("Xi"), ADULT);
      const { sides, opponents } = await doublesMatches();
      expect({ sides, opponents: new Set(opponents) }).toEqual({ sides: [WITH_SOMEBODY, WITH_SOMEBODY], opponents: new Set([null, "Xi / Yu"]) });
      await sql`update persons set dob = ${ADULT} where id in ${sql([person("Ann Smith"), person("Mo Jones")])}`;
      expect(await doublesMatches()).toEqual({ sides: [WITH_MO, WITH_MO], opponents: ["Ann Smith / Ben Jones", "Xi / Yu"] });
    });

    it("nor when only another club has their date of birth, on the same login", async () => {
      const login = await makeUser("Mo");
      undo.push(() => sql`update persons set user_id = null where user_id = ${login}`);
      await sql`update persons set user_id = ${login} where id = ${person("Mo Jones")}`;
      expect((await doublesMatches()).sides).toEqual([WITH_MO, WITH_MO]);
      await makePerson(hillside, "Mo at Hillside", { userId: login, dob: CHILD });
      expect((await doublesMatches()).sides).toEqual([WITH_SOMEBODY, WITH_SOMEBODY]);
    });
  });

  describe("after two records are merged", () => {
    it("the player's own count once, with the matches of both, until it is undone", async () => {
      const twin = await makePerson(riverside, "Listed Twin");
      const cup = await makeLeague(riverside, "badminton", "Twin Cup", [{ name: "Listed Twin", persons: [twin] }, { name: "Xi", persons: [person("Xi")] }]);
      await play(cup, "badminton", 0, 1);
      const seen = async () => {
        const { matches, clubs, results } = await read();
        return { matches, clubs, listed: results.length };
      };
      expect(await seen()).toEqual({ matches: 3, clubs: 2, listed: 3 });
      const back = await merged(person("Listed Name"), twin);
      undo.push(back);
      expect(await seen()).toEqual({ matches: 4, clubs: 2, listed: 4 });
    });

    it("an opponent keeps the no, and a partner the age, that only the duplicate had", async () => {
      const [no, child] = [await makePerson(riverside, "Ann Again", { consent: { public_name: false } }), await makePerson(riverside, "Mo Again", { dob: CHILD })];
      undo.push(await merged(person("Ann Smith"), no));
      undo.push(await merged(person("Mo Jones"), child));
      const { sides, opponents } = await doublesMatches();
      expect({ sides, opponents: new Set(opponents) }).toEqual({ sides: [WITH_SOMEBODY, WITH_SOMEBODY], opponents: new Set([null, "Xi / Yu"]) });
      for (const back of undo.splice(0).reverse()) await back();
      expect(await doublesMatches()).toEqual({ sides: [WITH_MO, WITH_MO], opponents: ["Ann Smith / Ben Jones", "Xi / Yu"] });
    });
  });

  describe("a deleted club", () => {
    const closeHillside = async () => {
      undo.push(() => sql`update organizations set deleted_at = null where id = ${hillside.orgId}`);
      await sql`update organizations set deleted_at = now() where id = ${hillside.orgId}`;
    };

    it("takes its matches off the profile", async () => {
      expect(await read()).toMatchObject({ matches: 3, clubs: 2 });
      await closeHillside();
      const profile = await read();
      expect(profile).toMatchObject({ matches: 2, clubs: 1 });
      expect(new Set(profile.results.map((r) => r.competition))).toEqual(new Set(["Imported Doubles"]));
    });

    it("takes its photo off too", async () => {
      const path = `orgs/test/persons/${tag()}.webp`;
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://storage.test");
      undo.push(async () => vi.unstubAllEnvs(), () => sql`update persons set photo_path = null, consent = '{"public_name": true}' where id = ${atHillside}`);
      await sql`update persons set photo_path = ${path}, consent = '{"public_name": true, "public_photo": true}' where id = ${atHillside}`;
      expect((await read()).photo, "premise: shown while the club stands").toContain(path);
      await closeHillside();
      expect((await read()).photo).toBeNull();
    });
  });
});
