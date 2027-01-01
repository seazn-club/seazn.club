// No public answer carries a player's id out of the stored match summary (privacy fix, 2027-01-01).
//
// `match_states.summary.detail` is the engine's own, and eight sports put person ids in it. Six public readers sent it whole, so the id of a
// name-masked player (every player of a youth division) left the server beside the "Arun K." that hides them. A person id is the same in every
// division of the club, which is exactly what the mask is there to withhold (`makePersonOf`, match-centre.ts).
//
// Real loaders on a real database. Each sport's ledger is the overlay's own person-naming one (`PERSON_LEDGERS`, folded by the engine), written
// through the console's door, so what the readers read is what a scorer's taps store. Every door is read twice: as an open division, then with the
// youth switch on. `unstable_cache` is a pass-through, and there is no Redis, so each read is a fresh build.
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { disciplineList } from "@/lib/public-site";
import { embedDivisionData } from "@/server/embed-data";
import { buildPublicDivisionSlides } from "@/server/slideshow-data";
import { readAt } from "@/server/overlay/__tests__/_db-fixture";
import { bankBoard, carromRig } from "@/server/overlay/__tests__/_carrom-rig";
import { replay, seedMirror, type Mirror } from "@/server/overlay/__tests__/_db-replay";
import { AWAY, HOME, newLedger, PERSON_LEDGERS, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { publicOverlayPageFacts } from "@/server/overlay/page-facts";
import { publicSuspensions } from "@/server/usecases/discipline";
import { publicDivisionStats } from "@/server/usecases/player-stats";
import { publicCompetitionHub, publicEntrants, publicFixture, publicSchedule, publicStandings } from "@/server/usecases/public";
import { getPublicCompetition, getPublicDivision, getPublicFixture, publicFixtureSlugs, type PublicFixture } from "../data";
import { closeSql } from "./_youth-name-scene";

const HAS_DB = !!process.env.DATABASE_URL;

/** The sports whose summary names no person, by the engine's own fold (`summary-persons.test.ts` proves the split without a database). */
const NAMES_NOBODY = new Set(["football", "cricket", "generic"]);

/** The overlay's person-naming ledger of `key`. Carrom has its own: a singles entrant seats one player, and the overlay's names two a side. */
function ledgerOf(key: string): LedgerRig {
  if (key !== "carrom") return PERSON_LEDGERS[key]!().rig;
  const rig = carromRig();
  bankBoard(rig, HOME, 3, { queenTo: HOME, breaker: "H-p1", queenBy: "H-p1" });
  rig.add("carrom.game.adjust", { entrantId: AWAY, delta: 1, reason: "foul", person: "A-p1" });
  return rig;
}

type Summary = PublicFixture["summary"];

const json = (v: unknown) => JSON.stringify(v) ?? "";
const people = (m: Mirror) => [...m.db.homePeople, ...m.db.awayPeople].map((p) => p.id);
const idsIn = (m: Mirror, v: unknown) => people(m).filter((id) => json(v).includes(id));

const storedSummary = async (m: Mirror): Promise<Summary> =>
  (await sql<{ summary: Summary }[]>`select summary from match_states where fixture_id = ${m.db.fixtureId}`)[0]?.summary ?? null;

const slugsOf = async (m: Mirror) => {
  const slugs = await publicFixtureSlugs(m.db.fixtureId);
  if (!slugs) throw new Error("premise: the fixture is public");
  return [slugs.orgSlug, slugs.compSlug, slugs.divSlug] as const;
};

/** This fixture's row in a list a door answered. */
const rowOf = (m: Mirror, rows: readonly { id: string; summary: Summary }[]): { summary: Summary } => {
  const row = rows.find((f) => f.id === m.db.fixtureId);
  if (!row) throw new Error("premise: the door lists the fixture");
  return row;
};

/** The doors that answer with a fixture's stored summary: each gives the WHOLE answer and the summary inside it. */
const SUMMARY_DOORS: Record<string, (m: Mirror) => Promise<{ answer: unknown; summary: Summary }>> = {
  "GET /public/fixtures/{id} (the match page's poll)": async (m) => {
    const answer = (await publicFixture(m.db.fixtureId)) as { summary: Summary };
    return { answer, summary: answer.summary };
  },
  "GET /public/.../schedule": async (m) => {
    const answer = (await publicSchedule(...(await slugsOf(m)))) as { fixtures: { id: string; summary: Summary }[] };
    return { answer, summary: rowOf(m, answer.fixtures).summary };
  },
  "the match page's first paint (getPublicFixture)": async (m) => {
    const answer = (await getPublicFixture(...(await slugsOf(m)), m.db.fixtureId))!;
    return { answer, summary: answer.fixture.summary };
  },
  "the division page, its kiosk and the TV channel (getPublicDivision)": async (m) => {
    const answer = (await getPublicDivision(...(await slugsOf(m))))!;
    return { answer, summary: rowOf(m, answer.fixtures).summary };
  },
  "the embed widgets (embedDivisionData)": async (m) => {
    const answer = await embedDivisionData(m.db.divisionId);
    if (!answer.ok) throw new Error(`premise: the club may embed (${answer.reason})`);
    return { answer, summary: rowOf(m, answer.data.fixtures).summary };
  },
};

/** The competition page's "Live now" list holds matches in play only, so it has its own rows below. */
const liveNowDoor = async (m: Mirror) => {
  const [orgSlug, compSlug] = await slugsOf(m);
  const answer = (await getPublicCompetition(orgSlug, compSlug))!;
  return { answer, summary: rowOf(m, answer.liveNow).summary };
};

/** The public answers beside them that were judged clean by reading: run here over the same matches, so the verdict is a run too. */
const OTHER_DOORS: Record<string, (m: Mirror) => Promise<unknown>> = {
  hub: async (m) => {
    const [orgSlug, compSlug] = await slugsOf(m);
    return publicCompetitionHub(orgSlug, compSlug);
  },
  entrants: async (m) => publicEntrants(...(await slugsOf(m))),
  standings: async (m) => publicStandings(...(await slugsOf(m))),
  stats: async (m) => publicDivisionStats(...(await slugsOf(m))),
  suspensions: async (m) => publicSuspensions(...(await slugsOf(m))),
  "overlay answer": (m) => readAt(m.db, "public"),
  "overlay page": (m) => publicOverlayPageFacts(m.db.fixtureId),
  "kiosk and TV slides": async (m) => {
    const data = (await getPublicDivision(...(await slugsOf(m))))!;
    return buildPublicDivisionSlides({ ...data, orgLocale: "en" } as never);
  },
};

const setYouth = (m: Mirror, youth: boolean) => sql`update divisions set youth = ${youth} where id = ${m.db.divisionId}`;

/** `rig`'s ledger on a fixture of its own, all but its last `hold` events. */
async function played(rig: LedgerRig, hold = 0): Promise<Mirror> {
  const m = await seedMirror(rig);
  if (hold === 0) await replay(m);
  else await replay({ ...m, rig: { ...rig, events: rig.events.slice(0, -hold) } });
  return m;
}

afterAll(async () => {
  if (HAS_DB) await closeSql();
});

describe.skipIf(!HAS_DB)("no public answer carries a player's id out of the match summary", () => {
  /** sport -> how many (door, stored id) pairs were looked for. */
  const checked = new Map<string, number>();
  let leaksLookedForElsewhere = 0;

  for (const { key } of builtinModules) {
    it(`${key}: every id the stored summary holds is missing from every door, in an open and in a youth division`, async () => {
      const m = await played(ledgerOf(key));
      const stored = await storedSummary(m);
      const named = idsIn(m, stored);
      if (NAMES_NOBODY.has(key)) expect(named, `premise: ${key}'s summary names nobody`).toEqual([]);
      else expect(named.length, `premise: ${key}'s stored summary names people`).toBeGreaterThan(0);

      const leaks: string[] = [];
      for (const youth of [false, true]) {
        await setYouth(m, youth);
        for (const [door, read] of Object.entries(SUMMARY_DOORS)) {
          const { answer, summary } = await read(m);
          // The score still goes out: this is the stored summary, without the ids.
          expect(summary?.headline, `${door}: the headline`).toBe(stored?.headline);
          expect(summary?.perSide, `${door}: each side's line`).toEqual(stored?.perSide);
          expect(summary?.detail === undefined, `${door}: a detail is there when one is stored`).toBe(stored?.detail === undefined);
          if (idsIn(m, summary).length > 0) leaks.push(`${door}, youth ${youth}: ${idsIn(m, summary).length} in the summary`);
          // A youth division masks everybody, so no player's id may be ANYWHERE in the answer: line-ups, timeline, rosters.
          if (youth && idsIn(m, answer).length > 0) leaks.push(`${door}, youth: ${idsIn(m, answer).length} in the whole answer`);
          checked.set(key, (checked.get(key) ?? 0) + named.length);
        }
      }
      // Still a youth division.
      for (const [door, read] of Object.entries(OTHER_DOORS)) {
        const answer = await read(m);
        expect(answer, `premise: ${door} answers`).toBeTruthy();
        if (idsIn(m, answer).length > 0) leaks.push(`${door}, youth: ${idsIn(m, answer).length} in the whole answer`);
        leaksLookedForElsewhere += people(m).length;
      }
      expect(leaks, leaks.join("; ")).toEqual([]);
    });
  }

  it("counted: ids were looked for in every sport that names people, at every door", () => {
    const sports = builtinModules.map((s) => s.key).filter((k) => !NAMES_NOBODY.has(k));
    expect(sports.length).toBe(8);
    for (const key of sports) expect(checked.get(key) ?? 0, key).toBeGreaterThanOrEqual(2 * Object.keys(SUMMARY_DOORS).length);
    expect(leaksLookedForElsewhere).toBeGreaterThan(0);
    console.info(`checked (door, id) pairs: ${json(Object.fromEntries(checked))}; other doors: ${leaksLookedForElsewhere}`);
  });

  it("the competition page's live list, over every sport: the match in play has its score and nobody's id", async () => {
    let looked = 0;
    const leaks: string[] = [];
    for (const { key } of builtinModules) {
      // A match that is over is not in the list: chess is read before its result, when the pairing card already names both players.
      const m = await played(ledgerOf(key), key === "boardgame" ? 1 : 0);
      await setYouth(m, true);
      const stored = await storedSummary(m);
      const { answer, summary } = await liveNowDoor(m);
      expect(summary?.headline, key).toBe(stored?.headline);
      if (!NAMES_NOBODY.has(key)) expect(idsIn(m, stored).length, `premise: ${key}'s stored summary names people`).toBeGreaterThan(0);
      if (idsIn(m, answer).length > 0) leaks.push(key);
      looked += idsIn(m, stored).length;
    }
    expect(leaks).toEqual([]);
    expect(looked).toBeGreaterThan(0);
    console.info(`live list: ${looked} stored ids looked for`);
  });
});

describe.skipIf(!HAS_DB)("what the match page still needs", () => {
  it("before the first event there is no summary, and every door says so", async () => {
    const m = await played(newLedger("hockey", { variant: "fih-shootout" }));
    expect(await storedSummary(m), "premise: nothing is stored yet").toBeNull();
    let doors = 0;
    for (const [door, read] of Object.entries(SUMMARY_DOORS)) {
      expect((await read(m)).summary, door).toBeNull();
      doors++;
    }
    expect(doors).toBe(5);
  });

  it("hockey: the match document still says who each card was for, and links a player whose name is public", async () => {
    // The strip runs AFTER the document is built: the document reads the cards' people out of the stored summary.
    const m = await played(ledgerOf("hockey"));
    const carded = m.db.awayPeople[2]!.id; // A-p3, both cards
    expect((disciplineList(await storedSummary(m)) ?? []).map((d) => d.person), "premise: the stored rows").toEqual([carded, carded]);

    type Doc = { discipline?: { classKey: string; person: { personId: string; name: string } | null }[] };
    const docs = async (): Promise<Doc[]> => [
      ((await publicFixture(m.db.fixtureId)) as { match_centre: Doc }).match_centre,
      (await getPublicFixture(...(await slugsOf(m)), m.db.fixtureId))!.matchCentre as Doc,
    ];
    for (const doc of await docs()) expect(doc.discipline?.map((d) => d.person?.personId)).toEqual([carded, carded]);

    await setYouth(m, true);
    for (const doc of await docs()) {
      expect(doc.discipline?.map((d) => d.classKey)).toEqual(["yellow", "green"]);
      for (const row of doc.discipline ?? []) {
        expect(row.person, "the card keeps its player, by a stand-in id").not.toBeNull();
        expect(people(m)).not.toContain(row.person!.personId);
      }
    }
  });

  it("a card taken back, then another given: the second read holds no id either", async () => {
    const rig = ledgerOf("hockey");
    const m = await played(rig);
    rig.voidOf(rig.events.find((e) => e.type === "hockey.suspension.start")!);
    rig.add("hockey.suspension.start", { by: AWAY, person: "A-p5", class: "yellow", at: { period: "Q1", elapsed: 700 } });
    await replay(m);
    const named = idsIn(m, await storedSummary(m));
    expect(named, "premise: the new card's player is stored").toContain(m.db.awayPeople[4]!.id);
    for (const [door, read] of Object.entries(SUMMARY_DOORS)) expect(idsIn(m, (await read(m)).summary), door).toEqual([]);
  });
});
