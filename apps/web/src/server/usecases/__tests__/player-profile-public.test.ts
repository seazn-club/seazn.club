// What a visitor reads at /p/<slug> (spec 2026-12-22 player home and public profile, Part 3): one filter behind the totals, the
// sports and the results, and each privacy rule on its own. Every rule test changes one fact of a profile that is otherwise whole,
// reads it, and puts the fact back, so nothing but that rule can explain the difference. Real Postgres.
//
// THE SCENE. Riverside: a badminton league (beat Ann, lost to Ben), and a doubles match won with Mo. Hillside: another game, lost
// with a team, the Hawks. Every badminton match is two games to nil. Four matches, two clubs, two sports.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The read asks the figures' own check to run after the response (`reconcilePlayerStatsOnRead`). It is held here, not run: a
// refold landing beside a scene that changes under it is another suite's subject.
vi.mock("@/lib/deferred", () => ({ deferred: vi.fn() }));

import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { readPublicPlayerProfile, turnOffMyPlayerProfile, turnOnMyPlayerProfile } from "../player-profile";
import { endSql, makeLeague, makeOrg, makePerson, makeUser, play, post, refresh, tag, type PlayedLeague } from "./_player-profile-scene";

const HAS_DB = !!process.env.DATABASE_URL;

describe.skipIf(!HAS_DB)("a public profile", () => {
  const email = `hidden-${tag()}@test.local`;
  let userId: string;
  let slug: string;
  let riverside: AuthCtx;
  let hillside: AuthCtx;
  let singles: PlayedLeague;
  let doubles: PlayedLeague;
  let teams: PlayedLeague;
  let atRiverside: string;
  let atHillside: string;
  let ann: string;
  let mo: string;

  const read = () => readPublicPlayerProfile(slug, "en");
  /** What the filter decides, in one line: the totals, and the competitions the results come from. */
  const seen = async () => {
    const p = await read();
    return p && { matches: p.matches, clubs: p.clubs, sports: p.sports.map((s) => [s.key, s.matches]), from: p.results.map((r) => r.competition).sort() };
  };
  const WHOLE = {
    matches: 4, clubs: 2, sports: [["badminton", 3], ["generic", 1]],
    from: ["Riverside Doubles", "Riverside Singles", "Riverside Singles", "Team Cup"],
  };
  const NO_SINGLES = { matches: 2, clubs: 2, sports: [["badminton", 1], ["generic", 1]], from: ["Riverside Doubles", "Team Cup"] };
  const RIVERSIDE_ONLY = {
    matches: 3, clubs: 1, sports: [["badminton", 3]],
    from: ["Riverside Doubles", "Riverside Singles", "Riverside Singles"],
  };

  /** Undone after each test, last first. */
  const undo: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const back of undo.splice(0).reverse()) await back();
  });
  async function consent(person: string, value: Record<string, boolean>): Promise<void> {
    const [{ was }] = await sql<{ was: Record<string, boolean> }[]>`select consent as was from persons where id = ${person}`;
    undo.push(() => sql`update persons set consent = ${sql.json(was)} where id = ${person}`);
    await sql`update persons set consent = ${sql.json(value)} where id = ${person}`;
  }

  beforeAll(async () => {
    [riverside, hillside] = [await makeOrg(`Riverside ${tag()}`), await makeOrg(`Hillside ${tag()}`)];
    userId = await makeUser("Account Name", email);
    atRiverside = await makePerson(riverside, "Listed Riverside", { userId, dob: "1990-02-03" });
    atHillside = await makePerson(hillside, "Listed Hillside", { userId });
    ann = await makePerson(riverside, "Ann Answered-Nothing", { consent: {} });
    const ben = await makePerson(riverside, "Ben Said-No", { consent: { public_name: false } });
    mo = await makePerson(riverside, "Mo Partner");
    const [xi, yu] = [await makePerson(riverside, "Xi"), await makePerson(riverside, "Yu")];
    const [mate, owl] = [await makePerson(hillside, "Mate"), await makePerson(hillside, "Owl", { consent: { public_name: false } })];

    singles = await makeLeague(riverside, "badminton", "Riverside Singles", [
      { name: "Listed Riverside", persons: [atRiverside] }, { name: "Ann Answered-Nothing", persons: [ann] }, { name: "Ben Said-No", persons: [ben] },
    ]);
    doubles = await makeLeague(riverside, "badminton", "Riverside Doubles", [
      { name: "Listed Riverside / Mo Partner", persons: [atRiverside, mo], kind: "pair" }, { name: "Xi / Yu", persons: [xi, yu], kind: "pair" },
    ]);
    teams = await makeLeague(hillside, "generic", "Team Cup", [
      { name: "Hawks", persons: [atHillside, mate], kind: "team" }, { name: "Owls", persons: [owl], kind: "team" },
    ]);
    const beatAnn = await play(singles, "badminton", 0, 1);
    const lostToBen = await play(singles, "badminton", 2, 0);
    const wonPair = await play(doubles, "badminton", 0, 1);
    await play(teams, "generic", 1, 0); // never given a date: it stands by when it was last scored, just now
    for (const [id, at] of [[beatAnn, "2026-01-03T10:00:00Z"], [wonPair, "2026-01-02T10:00:00Z"], [lostToBen, "2026-01-01T10:00:00Z"]] as const) {
      await sql`update fixtures set scheduled_at = ${at} where id = ${id}`;
    }
    slug = (await turnOnMyPlayerProfile(userId, `Chosen Name ${tag()}`)).slug!;
  }, 120_000);
  afterAll(endSql);

  it("shows the chosen name, the totals, each sport's one number, and the results they are made of", async () => {
    const profile = (await read())!;
    expect(profile.name).toMatch(/^Chosen Name /);
    expect(profile).toMatchObject({ photo: null, matches: 4, clubs: 2 });
    expect(profile.sports).toEqual([
      { key: "badminton", label: "Badminton", matches: 3, headline: { kind: "games", won: 4, lost: 2 } },
      // A team's result is no player's own win or loss, so there is nothing to put before the matches.
      { key: "generic", label: "Other games", matches: 1, headline: { kind: "matches", value: 1 } },
    ]);
    expect(profile.results.map(({ competition, side, opponent, result, played_at, tag: why }) => ({ competition, side, opponent, result, played_at, why }))).toEqual([
      { competition: "Team Cup", side: { kind: "team", name: "Hawks" }, opponent: "Owls", result: "lost", played_at: null, why: null },
      { competition: "Riverside Singles", side: { kind: "alone" }, opponent: "Ann Answered-Nothing", result: "won", played_at: "2026-01-03T10:00:00.000Z", why: null },
      { competition: "Riverside Doubles", side: { kind: "pair", partner: "Mo Partner" }, opponent: "Xi / Yu", result: "won", played_at: "2026-01-02T10:00:00.000Z", why: null },
      { competition: "Riverside Singles", side: { kind: "alone" }, opponent: null, result: "lost", played_at: "2026-01-01T10:00:00.000Z", why: null },
    ]);
    expect(await seen()).toEqual(WHOLE);
  });

  it("reads each score from the player's side, home or away", async () => {
    const scores = (await read())!.results.filter((r) => r.sport_key === "badminton").map((r) => [r.result, r.score?.match(/^(\d+)\D+(\d+)/)?.slice(1)]);
    expect(scores).toEqual([["won", ["2", "0"]], ["won", ["2", "0"]], ["lost", ["0", "2"]]]);
    const seats = await sql<{ home: boolean }[]>`select home_entrant_id = ${singles.entrants[0]!} as home from fixtures where division_id = ${singles.divisionId}
      and ${singles.entrants[0]!} in (home_entrant_id, away_entrant_id)`;
    expect(new Set(seats.map((s) => s.home)), "premise: they played one at home and one away").toEqual(new Set([true, false]));
  });

  it("holds no id, no email, no birthday and none of the names the clubs list the player under", async () => {
    const text = JSON.stringify(await read());
    const ids = await sql<{ id: string }[]>`
      select ${userId} as id
      union select id::text from persons where org_id in ${sql([riverside.orgId, hillside.orgId])}
      union select id::text from organizations where id in ${sql([riverside.orgId, hillside.orgId])}
      union select id::text from competitions where org_id in ${sql([riverside.orgId, hillside.orgId])}
      union select id::text from divisions where org_id in ${sql([riverside.orgId, hillside.orgId])}
      union select e.id::text from entrants e join divisions d on d.id = e.division_id where d.org_id in ${sql([riverside.orgId, hillside.orgId])}
      union select id::text from fixtures where org_id in ${sql([riverside.orgId, hillside.orgId])}`;
    expect(ids.length).toBeGreaterThan(20);
    for (const { id } of ids) expect(text).not.toContain(id);
    for (const word of [email, "1990-02-03", "Listed Riverside", "Listed Hillside", "Account Name", "Ben Said-No"]) expect(text, word).not.toContain(word);
  });

  it("does not call an entry named after the player their team: that is the club's name for them", async () => {
    undo.push(() => sql`update entrants set display_name = 'Hawks' where id = ${teams.entrants[0]!}`);
    await sql`update entrants set display_name = 'Listed Hillside' where id = ${teams.entrants[0]!}`;
    const profile = (await read())!;
    expect(profile.results[0]).toMatchObject({ competition: "Team Cup", side: { kind: "alone" } });
    expect(JSON.stringify(profile)).not.toContain("Listed Hillside");
  });

  // One sport: who stood where is the match sheet's, in every team sport alike.
  it("names both teams of a match between the player's team now and their team then, but not one that has the club's name for them", async () => {
    const [kite, crow] = [await makePerson(hillside, "Kite"), await makePerson(hillside, "Crow")];
    const cup = await makeLeague(hillside, "generic", "Moving Cup", [
      { name: "Falcons", persons: [atHillside], kind: "team" }, { name: "Crows", persons: [crow], kind: "team" }, { name: "Kites", persons: [kite], kind: "team" },
    ]);
    undo.push(() => sql`update competitions set status = 'archived' where id = ${cup.competitionId}`);
    const [falcons, crows] = cup.entrants as [string, string];
    const before = await play(cup, "generic", 0, 2);
    await sql`
      insert into lineups (fixture_id, entrant_id, person_id, org_id, slot, position_key, order_no, roles, role)
      values (${before}, ${falcons}, ${atHillside}, ${hillside.orgId}, 'starting', null, 1, ${sql.json([])}, 'player')`;
    await sql`update entrant_members set entrant_id = ${crows} where entrant_id = ${falcons} and person_id = ${atHillside}`;
    await play(cup, "generic", 1, 0);
    const rows = async () =>
      new Set((await read())!.results.filter((r) => r.competition === "Moving Cup").map(({ side, opponent, result }) => JSON.stringify([side, opponent, result])));
    const crowsWin = (over: string | null) => JSON.stringify([{ kind: "team", name: "Crows" }, over, "won"]);
    expect(await rows()).toEqual(new Set([JSON.stringify([{ kind: "team", name: "Falcons" }, "Kites", "won"]), crowsWin("Falcons")]));
    await sql`update entrants set display_name = 'Listed Hillside' where id = ${falcons}`;
    expect(await rows()).toEqual(new Set([JSON.stringify([{ kind: "alone" }, "Kites", "won"]), crowsWin(null)]));
  });

  describe("a club counts while the player's name is public there", () => {
    it.each([["turned off", { public_name: false }], ["never answered", {}]])("not when it is %s", async (_, value) => {
      await consent(atHillside, value as Record<string, boolean>);
      expect(await seen()).toEqual(RIVERSIDE_ONLY);
    });

    it("not when it is off on another player record of theirs there", async () => {
      // An official's record is a player's once it is on a roster, and one login may hold both in a club.
      const second = await makePerson(hillside, "Second Record", { userId, consent: { public_name: false }, lane: "official" });
      undo.push(() => sql`delete from entrant_members where person_id = ${second}`, () => sql`update persons set user_id = null where id = ${second}`);
      expect(await seen(), "not on a roster yet").toEqual(WHOLE);
      await sql`insert into entrant_members (entrant_id, person_id, org_id) values (${teams.entrants[0]!}, ${second}, ${hillside.orgId})`;
      expect(await seen()).toEqual(RIVERSIDE_ONLY);
    });

    it("whatever a coach's record of theirs there says", async () => {
      const coach = await makePerson(hillside, "Coach Record", { userId, consent: { public_name: false }, lane: "coach" });
      undo.push(() => sql`update persons set user_id = null where id = ${coach}`);
      expect(await seen()).toEqual(WHOLE);
    });
  });

  describe("a competition counts while anybody can find it", () => {
    it.each([
      ["private", { visibility: "private" }], ["unlisted", { visibility: "unlisted" }],
      ["a draft", { status: "draft" }], ["archived", { status: "archived" }],
    ])("not when it is %s", async (_, change) => {
      const [was] = await sql`select visibility, status from competitions where id = ${singles.competitionId}`;
      undo.push(() => sql`update competitions set ${sql(was as { visibility: string; status: string })} where id = ${singles.competitionId}`);
      await sql`update competitions set ${sql(change as { visibility: string })} where id = ${singles.competitionId}`;
      expect(await seen()).toEqual(NO_SINGLES);
    });

    it("not when its division is archived", async () => {
      undo.push(() => sql`update divisions set archived_at = null where id = ${singles.divisionId}`);
      await sql`update divisions set archived_at = now() where id = ${singles.divisionId}`;
      expect(await seen()).toEqual(NO_SINGLES);
    });
  });

  it.each([
    ["it is set to", { youth: false, player_name_display: "first_initial" }],
    ["it is a youth division that says nothing", { youth: true, player_name_display: null }],
  ])("leaves out a division that shortens names, because %s", async (_, change) => {
    undo.push(() => sql`update divisions set youth = false, player_name_display = null where id = ${singles.divisionId}`);
    await sql`update divisions set ${sql(change)} where id = ${singles.divisionId}`;
    expect(await seen()).toEqual(NO_SINGLES);
  });

  it("leaves out quick matches", async () => {
    const quick: AuthCtx = { ...riverside, orgId: QUICK_MATCH_SYSTEM_ORG_ID };
    const [me, other] = [await makePerson(quick, "Quick Me", { userId }), await makePerson(quick, "Quick Other")];
    undo.push(() => sql`update persons set user_id = null where id = ${me}`);
    const league = await makeLeague(quick, "generic", `Quick ${tag()}`, [{ name: "Quick Me", persons: [me] }, { name: "Quick Other", persons: [other] }]);
    undo.push(() => sql`update competitions set status = 'archived' where id = ${league.competitionId}`);
    await play(league, "generic", 0, 1);
    expect(await seen()).toEqual(WHOLE);
  });

  it("lists a result only when the total counts it: a walkover nobody played is in neither", async () => {
    const [me, no] = [atRiverside, await makePerson(riverside, "No Show")];
    const league = await makeLeague(riverside, "generic", "Walkover Cup", [{ name: "Listed Riverside", persons: [me] }, { name: "No Show", persons: [no] }]);
    undo.push(() => sql`update competitions set visibility = 'private' where id = ${league.competitionId}`);
    await post(riverside, league.fixture(0, 1), "core.forfeit", { by: league.entrants[1], reason: "walkover" });
    await refresh(league);
    expect(await seen()).toEqual(WHOLE);
  });

  it("counts every match and lists the ten newest", async () => {
    const others = await Promise.all(Array.from({ length: 11 }, (_, i) => makePerson(hillside, `Rival ${i + 1}`)));
    const league = await makeLeague(hillside, "generic", "Long League", [
      { name: "Listed Hillside", persons: [atHillside] }, ...others.map((id, i) => ({ name: `Rival ${i + 1}`, persons: [id] })),
    ]);
    undo.push(() => sql`update competitions set visibility = 'private' where id = ${league.competitionId}`);
    for (let i = 1; i <= 11; i++) {
      const id = await play(league, "generic", 0, i);
      await sql`update fixtures set scheduled_at = ${`2030-03-${String(i).padStart(2, "0")}T10:00:00Z`} where id = ${id}`;
    }
    const profile = (await read())!;
    expect(profile.matches).toBe(15);
    // Eleven wins, and the Hawks' loss, which is no player's own: "11 won, 0 lost" would stand above that loss.
    expect(profile.sports[0]).toEqual({ key: "generic", label: "Other games", matches: 12, headline: { kind: "matches", value: 12 } });
    undo.push(() => sql`update competitions set visibility = 'public' where id = ${teams.competitionId}`);
    await sql`update competitions set visibility = 'private' where id = ${teams.competitionId}`;
    expect((await read())!.sports[0]).toEqual({ key: "generic", label: "Other games", matches: 11, headline: { kind: "results", won: 11, drawn: null, lost: 0 } });
    expect(profile.results.map((r) => r.opponent)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map((n) => `Rival ${n}`));
  }, 120_000);

  it("does not say a player's games won and lost where a match's games were entered as a score, which credits nobody", async () => {
    const league = await makeLeague(riverside, "badminton", "Scores Cup", [
      { name: "Listed Riverside", persons: [atRiverside] }, { name: "Mo Partner", persons: [mo] },
    ]);
    undo.push(() => sql`update competitions set visibility = 'private' where id = ${league.competitionId}`);
    const id = league.fixture(0, 1);
    const [{ home }] = await sql<{ home: boolean }[]>`select home_entrant_id = ${league.entrants[0]!} as home from fixtures where id = ${id}`;
    await post(riverside, id, "core.start", {});
    for (let game = 0; game < 2; game++) await post(riverside, id, "badminton.game.summary", home ? { home: 10, away: 21 } : { home: 21, away: 10 });
    await refresh(league);
    const profile = (await read())!;
    expect(profile.results.filter((r) => r.competition === "Scores Cup").map((r) => r.result)).toEqual(["lost"]);
    // The other three came to four games won and two lost, one loss fewer than the list under it shows.
    expect(profile.sports.find((s) => s.key === "badminton")).toEqual({ key: "badminton", label: "Badminton", matches: 4, headline: { kind: "matches", value: 4 } });
  }, 60_000);

  it("hides an opponent and a partner who turned their public name off, and nobody else", async () => {
    await consent(ann, { public_name: false });
    await consent(mo, { public_name: false });
    const { results } = (await read())!;
    expect(results.map((r) => r.opponent)).toEqual(["Owls", null, "Xi / Yu", null]);
    expect(results.map((r) => r.side)).toEqual([{ kind: "team", name: "Hawks" }, { kind: "alone" }, { kind: "pair", partner: null }, { kind: "alone" }]);
  });

  describe("the photo", () => {
    const path = `orgs/test/persons/${tag()}.webp`;
    const withPhoto = async (value: Record<string, boolean>) => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://storage.test");
      undo.push(async () => vi.unstubAllEnvs());
      undo.push(() => sql`update persons set photo_path = null where id = ${atRiverside}`);
      await sql`update persons set photo_path = ${path} where id = ${atRiverside}`;
      await consent(atRiverside, value);
      return (await read())!.photo;
    };

    it("shows where the player lets the club show it", async () => {
      expect(await withPhoto({ public_name: true, public_photo: true })).toBe(`http://storage.test/storage/v1/object/public/assets/${path}`);
    });
    it("not without that", async () => {
      expect(await withPhoto({ public_name: true })).toBeNull();
    });
    it("not from a club that is off the profile", async () => {
      expect(await withPhoto({ public_name: false, public_photo: true })).toBeNull();
    });
    it("not where one of the club's divisions shortens the player's name", async () => {
      undo.push(() => sql`update divisions set player_name_display = null where id = ${singles.divisionId}`);
      await sql`update divisions set player_name_display = 'first_initial' where id = ${singles.divisionId}`;
      expect(await withPhoto({ public_name: true, public_photo: true })).toBeNull();
    });
  });

  it("is the name alone where nothing counts yet", async () => {
    await consent(atRiverside, {});
    await consent(atHillside, {});
    expect(await read()).toEqual({ name: expect.stringMatching(/^Chosen Name /), photo: null, matches: 0, clubs: 0, sports: [], results: [] });
  });

  describe("is not there at all, in the same words,", () => {
    it("for an address nobody has, or that is no address", async () => {
      const addresses = [`nobody-${tag()}`, "", "No Such", "../me", "a\u0000b", "x".repeat(500)];
      for (const address of addresses) expect(await readPublicPlayerProfile(address, "en"), JSON.stringify(address)).toBeNull();
      expect(addresses).toHaveLength(6);
    });

    it("in capitals either: they open the page while the link is on, and are answered as an unknown address is while it is off", async () => {
      const shouted = slug.toUpperCase();
      expect(shouted).not.toBe(slug);
      const { name } = (await read())!;
      expect(await readPublicPlayerProfile(shouted, "en")).toMatchObject({ name });
      undo.push(() => turnOnMyPlayerProfile(userId, name));
      await turnOffMyPlayerProfile(userId);
      expect([await readPublicPlayerProfile(shouted, "en"), await readPublicPlayerProfile(`NOBODY-${tag()}`, "en")]).toEqual([null, null]);
    });

    it("from the next read after the link is off, and there again once it is on", async () => {
      const { name } = (await read())!;
      undo.push(() => turnOnMyPlayerProfile(userId, name));
      await turnOffMyPlayerProfile(userId);
      expect(await read()).toBeNull();
      expect((await turnOnMyPlayerProfile(userId, name)).slug).toBe(slug);
      expect(await seen()).toEqual(WHOLE);
    });

    it("for a player under 16 at any of their clubs", async () => {
      undo.push(() => sql`update persons set dob = null where id = ${atHillside}`);
      await sql`update persons set dob = current_date - interval '15 years' where id = ${atHillside}`;
      expect(await read()).toBeNull();
    });

    it("for a player whose age no club has on record any more", async () => {
      undo.push(() => sql`update persons set dob = '1990-02-03' where id = ${atRiverside}`);
      await sql`update persons set dob = null where id = ${atRiverside}`;
      expect(await read()).toBeNull();
    });

    it("for a deleted account", async () => {
      undo.push(() => sql`update users set deleted_at = null where id = ${userId}`);
      await sql`update users set deleted_at = now() where id = ${userId}`;
      expect(await read()).toBeNull();
    });
  });
});
