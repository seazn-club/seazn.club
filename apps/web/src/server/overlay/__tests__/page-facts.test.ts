// Per-sport overlay groups 1-2 G2 (R37, review-3 I3): `OverlaySide.masked` through BOTH page doors, against a real DB.
//
// The flag is the masking DECISION — `isEntrantNameMasked`, the policy's own answer over the division's columns and the
// entrant's consent — never the name's shape. So the rows run where the shape and the decision DISAGREE: a stored "Arun K."
// in a `full` division is NOT masked though it looks like a mask, and a one-word "Arun" in a `first_initial` division IS
// masked though it is unchanged. Counted per door (anti-vacuity), the doors compared with each other, and the match
// centre's own document (`header.sides`) and the hub's carry the same flag — the public door reads the first, the cards of
// the other two surfaces read the rest.
//
// `unstable_cache` is a PASSTHROUGH here (never a memoising double): caching a division read across two policies would
// hide the very case under test.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { sql } from "@/lib/db";
import { BOX_NAME_MAX_CHARS } from "@/lib/public-site";
import { Side } from "@/server/public-site/match-centre-schema";
import { getPublicFixture } from "@/server/public-site/data";
import { loadCompetitionHub } from "@/server/public-site/competition-hub";
import { publicFixtureSlugs } from "@/server/public-site/data";
import { publicOverlayPageFacts, relayOverlayPageFacts } from "../page-facts";
import { seedFixture, type Rig } from "./_db-fixture";

const HAS_DB = !!process.env.DATABASE_URL;

beforeAll(() => {
  vi.stubEnv("REALTIME_PUBLISH", "off");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

/** The two page doors' sides for one fixture — the public door's, then the relay door's. */
async function bothDoors(r: Rig) {
  const pub = await publicOverlayPageFacts(r.fixtureId);
  const relay = await relayOverlayPageFacts(r.fixtureId);
  expect(pub, "premise: the public door found the fixture").not.toBeNull();
  expect(relay, "premise: the relay door found the fixture").not.toBeNull();
  return { pub: pub!, relay: relay! };
}

describe.skipIf(!HAS_DB)("`OverlaySide.masked` — the decision, on both doors", () => {
  let checked = 0;

  /** The assertion every row repeats, counted: both doors answer `expected` for both sides, and equal each other. */
  const expectMasked = async (why: string, r: Rig, expected: [boolean, boolean]) => {
    const { pub, relay } = await bothDoors(r);
    expect(pub.sides.map((s) => s.masked), `${why}: public door`).toEqual(expected);
    expect(relay.sides.map((s) => s.masked), `${why}: relay door`).toEqual(expected);
    expect(pub.sides.map((s) => s.masked), `${why}: the two doors agree`).toEqual(relay.sides.map((s) => s.masked));
    for (const s of [...pub.sides, ...relay.sides]) expect(typeof s.masked, `${why}: never absent`).toBe("boolean");
    checked += 4;
    return { pub, relay };
  };

  it("a team side is never masked — not even in a youth division — on either door", async () => {
    const r = await seedFixture("football", { youth: true });
    const { pub, relay } = await expectMasked("youth football teams", r, [false, false]);
    expect(pub.sides.map((s) => s.name), "the team name is the declared one, whole").toEqual(["Harbour", "Ridge"]);
    expect(relay.sides.map((s) => s.name)).toEqual(["Harbour", "Ridge"]);
  }, 120_000);

  it("a youth division masks its individual sides, and the flag is the decision behind the name", async () => {
    const r = await seedFixture("badminton", { youth: true, entrantNames: ["Arun Kumar", "Bela Rao"], homeNames: ["Arun Kumar"], awayNames: ["Bela Rao"] });
    const { pub, relay } = await expectMasked("youth badminton singles", r, [true, true]);
    expect(pub.sides.map((s) => s.name)).toEqual(["Arun K.", "Bela R."]);
    expect(relay.sides.map((s) => s.name)).toEqual(["Arun K.", "Bela R."]);
  }, 120_000);

  it("a stored \"Arun K.\" in a FULL-mode division is NOT masked: the decision, never the string's shape", async () => {
    const r = await seedFixture("badminton", { youth: false, playerNameDisplay: "full", entrantNames: ["Arun K.", "Bela Rao"], homeNames: ["Arun K."], awayNames: ["Bela Rao"] });
    const { pub, relay } = await expectMasked("full-mode singles", r, [false, false]);
    expect(pub.sides[0]!.name, "the stored name is carried as it was").toBe("Arun K.");
    expect(relay.sides[0]!.name).toBe("Arun K.");
  }, 120_000);

  it("a one-word name in a FIRST-INITIAL division IS masked though the string is unchanged", async () => {
    const r = await seedFixture("badminton", { youth: false, playerNameDisplay: "first_initial", entrantNames: ["Arun", "Bela Rao"], homeNames: ["Arun"], awayNames: ["Bela Rao"] });
    const { pub, relay } = await expectMasked("first-initial one-word", r, [true, true]);
    expect(pub.sides[0]!.name, "the string is unchanged — masking a one-word name returns it").toBe("Arun");
    expect(relay.sides[0]!.name).toBe("Arun");
  }, 120_000);

  it("a person who opted out masks their side in a FULL division — and only theirs", async () => {
    const r = await seedFixture("badminton", { youth: false, playerNameDisplay: "full", entrantNames: ["Arun Kumar", "Bela Rao"], homeNames: ["Arun Kumar"], awayNames: ["Bela Rao"] });
    await expectMasked("nobody opted out", r, [false, false]);
    await sql`update persons set consent = ${sql.json({ public_name: false })} where id = ${r.homePeople[0]!.id}`;
    const { pub, relay } = await expectMasked("the home player opted out", r, [true, false]);
    expect(pub.sides.map((s) => s.name)).toEqual(["Arun K.", "Bela Rao"]);
    expect(relay.sides.map((s) => s.name)).toEqual(["Arun K.", "Bela Rao"]);
  }, 120_000);

  it("a pair masks as a side when any partner opted out (stricter wins), on both doors", async () => {
    const r = await seedFixture("badminton", {
      kind: "pair",
      youth: false,
      playerNameDisplay: "full",
      entrantNames: ["Arun Kumar / Cara Nair", "Bela Rao / Dev Shah"],
      homeNames: ["Arun Kumar", "Cara Nair"],
      awayNames: ["Bela Rao", "Dev Shah"],
    });
    await expectMasked("pair, nobody opted out", r, [false, false]);
    await sql`update persons set consent = ${sql.json({ public_name: false })} where id = ${r.awayPeople[1]!.id}`;
    const { pub } = await expectMasked("one away partner opted out", r, [false, true]);
    expect(pub.sides[1]!.name).toBe("Bela R. / Dev S.");
  }, 120_000);

  it("the match centre's own document carries the same flag, and the hub's cards do too; a Side without it does not parse", async () => {
    const r = await seedFixture("badminton", { youth: true, entrantNames: ["Arun Kumar", "Bela Rao"], homeNames: ["Arun Kumar"], awayNames: ["Bela Rao"] });
    const slugs = await publicFixtureSlugs(r.fixtureId);
    expect(slugs, "premise: public").not.toBeNull();
    const doc = await getPublicFixture(slugs!.orgSlug, slugs!.compSlug, slugs!.divSlug, r.fixtureId);
    expect(doc!.matchCentre.header.sides.map((s) => s.masked)).toEqual([true, true]);
    const { pub } = await bothDoors(r);
    expect(pub.sides.map((s) => s.masked), "the overlay door reads the match centre's").toEqual(doc!.matchCentre.header.sides.map((s) => s.masked));

    const hub = await loadCompetitionHub(slugs!.orgSlug, slugs!.compSlug);
    const cards = hub!.matches.filter((m) => m.fixtureId === r.fixtureId);
    expect(cards.length, "premise: the fixture is a card on the hub").toBe(1);
    expect(cards[0]!.header.sides.map((s) => s.masked)).toEqual([true, true]);

    const bare: Record<string, unknown> = { ...doc!.matchCentre.header.sides[0]! };
    delete bare.masked;
    expect(Side.safeParse(bare).success, "a Side literal without `masked` is refused").toBe(false);
    expect(Side.safeParse({ ...bare, masked: false }).success).toBe(true);
    checked += 3;
  }, 120_000);

  it("a team division's hub card and match centre carry `false`", async () => {
    const r = await seedFixture("football", { youth: true });
    const slugs = await publicFixtureSlugs(r.fixtureId);
    const doc = await getPublicFixture(slugs!.orgSlug, slugs!.compSlug, slugs!.divSlug, r.fixtureId);
    expect(doc!.matchCentre.header.sides.map((s) => s.masked)).toEqual([false, false]);
    const hub = await loadCompetitionHub(slugs!.orgSlug, slugs!.compSlug);
    expect(hub!.matches.find((m) => m.fixtureId === r.fixtureId)!.header.sides.map((s) => s.masked)).toEqual([false, false]);
  }, 120_000);

  it("anti-vacuity: the rows above checked something", () => {
    expect(checked).toBeGreaterThan(20);
  });
});

// Per-sport overlay groups 1-2 G2b (R49, R51): the side's LABEL (`Side.short` / `OverlaySideInput.short`) on EVERY surface that
// reads it, from the one function (`disambiguatedShorts`) — the overlay's two doors, the match centre's document and the hub's
// card. The inputs are the producers' own (`kind`, the division's policy, the consent column), so a producer that forgets
// `pair` or `masked` reads the wrong ladder and a row below goes red; each producer's flag is exercised on its own.
describe.skipIf(!HAS_DB)("R49/R51 side labels — the same pair of strings on every surface", () => {
  let checked = 0;

  /** Both overlay doors', the match centre's and the hub's `short` for both sides of the fixture. */
  async function surfaces(r: Rig) {
    const { pub, relay } = await bothDoors(r);
    const slugs = await publicFixtureSlugs(r.fixtureId);
    const doc = await getPublicFixture(slugs!.orgSlug, slugs!.compSlug, slugs!.divSlug, r.fixtureId);
    const hub = await loadCompetitionHub(slugs!.orgSlug, slugs!.compSlug);
    const cards = hub!.matches.filter((m) => m.fixtureId === r.fixtureId);
    expect(cards.length, "premise: the fixture is one card on the hub").toBe(1);
    return {
      publicDoor: pub.sides.map((x) => x.short),
      relayDoor: relay.sides.map((x) => x.short),
      matchCentre: doc!.matchCentre.header.sides.map((x) => x.short),
      hub: cards[0]!.header.sides.map((x) => x.short),
    };
  }

  /** Every surface answers `expected`, and (the point) they agree with each other. */
  async function expectEverywhere(why: string, r: Rig, expected: [string, string]) {
    const got = await surfaces(r);
    for (const [door, shorts] of Object.entries(got)) {
      expect(shorts, `${why}: ${door}`).toEqual(expected);
      checked += 2;
    }
    expect(got.publicDoor[0], `${why}: never equal`).not.toBe(got.publicDoor[1]);
    return got;
  }

  it("a PAIR reads its partners' initials on every surface — O/P, never the second partner's surname PAT (kind -> pair)", async () => {
    const r = await seedFixture("badminton", {
      kind: "pair",
      youth: false,
      playerNameDisplay: "full",
      entrantNames: ["Nadira Okonkwo / Priya Patel", "Bela Rao / Dev Shah"],
      homeNames: ["Nadira Okonkwo", "Priya Patel"],
      awayNames: ["Bela Rao", "Dev Shah"],
    });
    await expectEverywhere("full-mode pairs", r, ["O/P", "R/S"]);
  }, 120_000);

  it("a MASKED pair reads O/P too: the partners' last words are one-letter initials, and the code is still the initials", async () => {
    const r = await seedFixture("badminton", {
      kind: "pair",
      youth: true,
      entrantNames: ["Nadira Okonkwo / Priya Patel", "Bela Rao / Dev Shah"],
      homeNames: ["Nadira Okonkwo", "Priya Patel"],
      awayNames: ["Bela Rao", "Dev Shah"],
    });
    const got = await expectEverywhere("youth pairs", r, ["O/P", "R/S"]);
    expect((await bothDoors(r)).pub.sides.map((x) => x.name), "premise: the pairs are masked").toEqual(["Nadira O. / Priya P.", "Bela R. / Dev S."]);
    expect(got.hub.length).toBe(2);
  }, 120_000);

  it("a MASKED individual's code is the first name on every surface — 'Alexandra K.' -> ALE, 'Bartholomew R.' -> BAR, never K / R", async () => {
    const r = await seedFixture("badminton", { youth: true, entrantNames: ["Alexandra Kumar", "Bartholomew Rao"], homeNames: ["Alexandra Kumar"], awayNames: ["Bartholomew Rao"] });
    await expectEverywhere("youth singles", r, ["ALE", "BAR"]);
    expect((await bothDoors(r)).pub.sides.map((x) => x.name), "premise: both names are masked").toEqual(["Alexandra K.", "Bartholomew R."]);
  }, 120_000);

  it("a FULL-mode division with a stored 'Alexandra K.' is NOT masked: the decision, never the string — the surname rule reads the last word K.", async () => {
    const r = await seedFixture("badminton", { youth: false, playerNameDisplay: "full", entrantNames: ["Alexandra K.", "Bartholomew R."], homeNames: ["Alexandra K."], awayNames: ["Bartholomew R."] });
    const { pub, relay } = await bothDoors(r);
    expect(pub.sides.map((x) => x.masked), "premise: not masked").toEqual([false, false]);
    expect(relay.sides.map((x) => x.masked)).toEqual([false, false]);
    await expectEverywhere("full-mode stored mask-shaped names", r, ["K.", "R."]);
  }, 120_000);

  it("a team shows its NAME when it fits BOX_NAME_MAX_CHARS and its code when it does not, on every surface", async () => {
    const fits = await seedFixture("football", {});
    await expectEverywhere("Harbour / Ridge", fits, ["HARBOUR", "RIDGE"]);
    const long = await seedFixture("football", { entrantNames: ["Hawthorn Athletic Wanderers", "Ridge"] });
    expect(Array.from("Hawthorn Athletic Wanderers").length, "premise: past the bound").toBeGreaterThan(BOX_NAME_MAX_CHARS);
    await expectEverywhere("long team v short team", long, ["HAW", "RIDGE"]);
  }, 120_000);

  it("a masked individual shows the masked name whole when it fits ('ARUN K.'), an unmasked one the surname ('RAO')", async () => {
    const youth = await seedFixture("badminton", { youth: true, entrantNames: ["Arun Kumar", "Bela Rao"], homeNames: ["Arun Kumar"], awayNames: ["Bela Rao"] });
    await expectEverywhere("youth singles", youth, ["ARUN K.", "BELA R."]);
    const full = await seedFixture("badminton", { youth: false, playerNameDisplay: "full", entrantNames: ["Arun Kumar", "Bela Rao"], homeNames: ["Arun Kumar"], awayNames: ["Bela Rao"] });
    await expectEverywhere("full-mode singles", full, ["KUMAR", "RAO"]);
  }, 120_000);

  it("anti-vacuity: the label rows checked something", () => {
    expect(checked).toBeGreaterThanOrEqual(8 * 7);
  });
});

// Groups 1-2 G4a (R37): `OverlaySide.kind` — what the side's ENTRANT is, on both doors, from the entrant's own row. A card draws a
// team in full and a person or pair initial + surname; it must read that off the row, never off the name's shape (a one-word team
// name and a one-word person look alike). Counted, the two doors compared.
describe.skipIf(!HAS_DB)("`OverlaySide.kind` — the entrant's kind, on both doors", () => {
  let checked = 0;
  const kinds = async (r: Rig) => {
    const { pub, relay } = await bothDoors(r);
    checked += 2;
    return { pub: pub.sides.map((s) => s.kind), relay: relay.sides.map((s) => s.kind) };
  };

  it("a team fixture reads team / team; singles read person / person; a pair reads pair / pair — and the doors agree", async () => {
    const team = await kinds(await seedFixture("football", {}));
    expect(team.pub, "team: public door").toEqual(["team", "team"]);
    expect(team.relay, "team: relay door").toEqual(["team", "team"]);
    const single = await kinds(await seedFixture("badminton", { youth: false, playerNameDisplay: "full", entrantNames: ["Arun Kumar", "Bela Rao"], homeNames: ["Arun Kumar"], awayNames: ["Bela Rao"] }));
    expect(single.pub, "singles: public door").toEqual(["person", "person"]);
    expect(single.relay, "singles: relay door").toEqual(["person", "person"]);
    const pair = await kinds(
      await seedFixture("badminton", { kind: "pair", youth: false, playerNameDisplay: "full", entrantNames: ["Arun Kumar / Cara Nair", "Bela Rao / Dev Shah"], homeNames: ["Arun Kumar", "Cara Nair"], awayNames: ["Bela Rao", "Dev Shah"] }),
    );
    expect(pair.pub, "pair: public door").toEqual(["pair", "pair"]);
    expect(pair.relay, "pair: relay door").toEqual(["pair", "pair"]);
  }, 180_000);

  it("anti-vacuity: the kind rows checked something", () => {
    expect(checked).toBeGreaterThanOrEqual(6);
  });
});

describe.skipIf(!HAS_DB)("the stage's name beside the competition's, on both doors", () => {
  it("a stage of its own name is there; one that repeats the competition's name (a quick match) is left out", async () => {
    const r = await seedFixture("football", {});
    const names = async () => {
      const { pub, relay } = await bothDoors(r);
      return [pub.stageName, relay.stageName];
    };
    await sql`update stages set name = 'Semi-finals' where id = (select stage_id from fixtures where id = ${r.fixtureId})`;
    expect(await names()).toEqual(["Semi-finals", "Semi-finals"]);
    const { relay } = await bothDoors(r);
    await sql`update stages set name = ${relay.competition.name} where id = (select stage_id from fixtures where id = ${r.fixtureId})`;
    expect(await names()).toEqual([null, null]);
  }, 180_000);
});
