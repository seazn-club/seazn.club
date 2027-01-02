// A drafted post names nobody the public match page hides (privacy fix, 2027-01-02).
//
// A result, a round recap and a weekly digest are written by the server and go public when an organiser presses Publish. They read
// `persons.full_name` and `entrants.display_name` as stored, and in a singles sport the entrant's name IS the player's. So a youth division's
// post held a child's full name on a page beside a match page that says "Hana O.".
//
// Real matches through the scorer's own door on a real database, then the real producers: `draftPostsForDecidedFixture` (what a decided match
// runs) and `generateWeeklyDigest` (what the button runs). The expected names are typed here from the house form, "Arun Kumar" -> "Arun K.".
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { sql, withTenant } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { bankBoard, carromRig } from "@/server/overlay/__tests__/_carrom-rig";
import { write } from "@/server/overlay/__tests__/_db-fixture";
import { replay, seedMirror } from "@/server/overlay/__tests__/_db-replay";
import { AWAY, HOME, PERSON_LEDGERS, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { closeSql } from "@/server/public-site/__tests__/_youth-name-scene";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { mergePersons } from "../person-merge";
import { draftPostsForDecidedFixture, generateWeeklyDigest, listPosts, type OrgPost } from "../org-posts";
import { startDivision } from "../schedule";
import { scoreEvent } from "../scoring";
import { createStages, generateStageFixtures } from "../stages";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

/** `{}` is a player nobody asked (the column is never null). */
type Consent = { public_name?: boolean };
type Kind = "individual" | "pair" | "team";

interface Side {
  name: string;
  people: { full: string; consent: Consent }[];
}

interface Div {
  auth: AuthCtx;
  divisionId: string;
  stageId: string;
  /** The winner of every match played here, and the loser. */
  winner: string;
  loser: string;
  /** Rounds 1, 2 (played) and 3 (two days from now). */
  fixtures: string[];
}

const YES: Consent = { public_name: true };
const NO: Consent = { public_name: false };
const solo = (full: string, consent: Consent = YES): Side => ({ name: full, people: [{ full, consent }] });

const HANA = solo("Hana Okafor");
const MILO = solo("Milo Brandt");
const DEV = solo("Dev Patel");

const everyWord = (p: Pick<OrgPost, "title" | "bodyMd" | "slug">) => `${p.title}\n${p.bodyMd}\n${p.slug}`;

/** One scored point, credited to the side's own player. Badminton, because its player table is the score itself: every line below has a name. */
async function play(auth: AuthCtx, fixtureId: string, points: string[], quits: string): Promise<void> {
  let seq = 0;
  const post = async (type: string, payload: unknown) => {
    await scoreEvent(auth, fixtureId, { expected_seq: seq, type, payload } as never);
    seq += 1;
  };
  await post("core.start", {});
  for (const wonBy of points) await post("badminton.rally", { wonBy });
  await post("core.forfeit", { by: quits, reason: "retired" });
}

/**
 * A league of two over three rounds. Round 1: the loser leads the scoring 2-1 and retires. Round 2: the winner scores 3-1, so they pass the loser
 * in the scorers' table, win twice running and stay first. Round 3 is two days away. The stored table then says the winner was second before.
 */
async function division(
  org: { auth: AuthCtx; competitionId: string },
  name: string,
  policy: { youth?: boolean; display?: string | null },
  kind: Kind,
  winner: Side,
  loser: Side,
): Promise<Div> {
  const { auth } = org;
  const d = await createDivision(auth, org.competitionId, { name, sport_key: "badminton", variant_key: "bwf", config: {} } as never);
  await sql`update divisions set youth = ${policy.youth ?? false}, player_name_display = ${policy.display ?? null} where id = ${d.id}`;
  const made = await createEntrants(
    auth,
    d.id,
    [winner, loser].map((side, i) => ({
      kind,
      display_name: side.name,
      seed: i + 1,
      members: side.people.map((p) => ({
        new_person: { full_name: p.full, dob: null, gender: null },
        squad_number: null,
        default_position_key: null,
        is_captain: false,
        roles: [],
      })),
    })) as never,
  );
  for (const p of [...winner.people, ...loser.people]) {
    await sql`update persons set consent = ${sql.json(p.consent)} where org_id = ${auth.orgId} and full_name = ${p.full}`;
  }
  const [w, l] = [made[0]!.id, made[1]!.id];
  const [stage] = await createStages(auth, d.id, { seq: 1, kind: "league", name: "League", config: { legs: 3 } } as never);
  await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, d.id);
  const fixtures = (await sql<{ id: string }[]>`select id from fixtures where stage_id = ${stage!.id} order by round_no`).map((r) => r.id);
  expect(fixtures, "premise: three rounds of one match").toHaveLength(3);
  await play(auth, fixtures[0]!, [l, l, w], l);
  await play(auth, fixtures[1]!, [w, w, w, l], l);
  await sql`update fixtures set scheduled_at = now() + interval '2 days' where id = ${fixtures[2]!}`;
  await sql`
    update standings_snapshots set previous_rows = ${sql.json([
      { entrantId: l, played: 1, won: 1, drawn: 0, lost: 0, points: 1, metrics: {}, rank: 1 },
      { entrantId: w, played: 1, won: 0, drawn: 0, lost: 1, points: 0, metrics: {}, rank: 2 },
    ])} where stage_id = ${stage!.id} and pool_id is null`;
  return { auth, divisionId: d.id, stageId: stage!.id, winner: w, loser: l, fixtures };
}

async function club(): Promise<{ auth: AuthCtx; competitionId: string }> {
  const { auth } = await seedOrg("pro");
  const c = await createCompetition(auth, { ends_on: "2030-12-31", name: "Cup " + randomUUID().slice(0, 6), visibility: "public", branding: {} });
  return { auth, competitionId: c.id };
}

/** What a decided match drafts, asked again: the posts of `fixtureId` are thrown away first, so each call is a fresh draft. */
async function draftsOf(auth: AuthCtx, divisionId: string, fixtureId: string): Promise<{ result: OrgPost; recap: OrgPost }> {
  await sql`delete from org_posts where division_id = ${divisionId}`;
  await sql`update divisions set auto_posts = true where id = ${divisionId}`;
  await withTenant(auth.orgId, (tx) => draftPostsForDecidedFixture(tx, fixtureId, true));
  const posts = (await listPosts(auth, auth.orgId)).filter((p) => p.divisionId === divisionId);
  const result = posts.find((p) => p.kind === "result");
  const recap = posts.find((p) => p.kind === "round_recap");
  if (!result || !recap || posts.length !== 2) throw new Error(`premise: one result and one recap, got ${posts.map((p) => p.kind).join()}`);
  return { result, recap };
}

/** Gives the player an account, which is what makes them a candidate for "Your player of the week". */
async function claim(auth: AuthCtx, fullName: string): Promise<void> {
  const [u] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified) values (${`claim-${randomUUID()}@test.local`}, 'Player', true) returning id`;
  await sql`update persons set user_id = ${u!.id} where org_id = ${auth.orgId} and full_name = ${fullName}`;
}

/** Every line of each draft kind that names somebody, for a winner and a loser. `lines` are the post's own words, so a source that stopped
 *  writing its line fails here instead of passing with nobody named. */
const RESULT_LINES = (w: string, l: string): Record<string, string> => ({
  "scorers, the winner": `- ${w} (3)`,
  "scorers, the loser": `- ${l}\n`,
  "the winner's place": `${w} moves up to 1st.`,
  "top performers, the winner": `- ${w} — 3 `,
  "top performers, the loser": `- ${l} — 1 `,
  "the scorers' table, up": `${w} moved to #1 in`,
  "the scorers' table, down": `${l} moved to #2 in`,
  "the winning run": `${w} have now won 2 in a row.`,
});
const RECAP_LINES = (w: string, l: string): Record<string, string> => ({
  "the table, first": `1. ${w} — `,
  "the table, second": `2. ${l} — `,
  "the leading scorer": `: ${w} (4)`,
  "the climber": `${w} climbed from 2 to 1.`,
});
const DIGEST_LINES = (div: string, w: string, l: string): Record<string, string> => ({
  "the table, first": `1. ${w} — `,
  "the table, second": `2. ${l} — `,
  "the climber": `Biggest climber: ${w} (2 → 1)`,
  "the leading scorer": `${div} — `,
  "the leading scorer's name": `: ${w} (4)`,
});

let linesChecked = 0;
function expectLines(post: OrgPost, lines: Record<string, string>): void {
  for (const [what, line] of Object.entries(lines)) {
    expect.soft(post.bodyMd, `${post.kind}: ${what}`).toContain(line);
    linesChecked += 1;
  }
}
/** The score line names both sides, whichever is at home. */
const expectSides = (text: string, a: string, b: string) => {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  expect.soft(text).toMatch(new RegExp(`(${esc(a)} \\S+–\\S+ ${esc(b)}|${esc(b)} \\S+–\\S+ ${esc(a)})`));
  linesChecked += 1;
};

afterAll(async () => {
  if (HAS_DB) await closeSql();
});

describe.skipIf(!HAS_DB)("a drafted post prints the names the public match page prints", () => {
  it("result and round recap, a youth division: every line says Hana O., and nobody's surname is in the title, the text or the address", async () => {
    const d = await division(await club(), "Juniors", { youth: true }, "individual", HANA, MILO);
    const { result, recap } = await draftsOf(d.auth, d.divisionId, d.fixtures[1]!);
    expectSides(result.title, "Hana O.", "Milo B.");
    expectLines(result, RESULT_LINES("Hana O.", "Milo B."));
    expectSides(recap.bodyMd, "Hana O.", "Milo B.");
    expectLines(recap, RECAP_LINES("Hana O.", "Milo B."));
    for (const p of [result, recap]) expect(everyWord(p)).not.toMatch(/okafor|brandt/i);
  });

  it("result and round recap, an adult division: a player who agreed keeps the full name, one who opted out does not", async () => {
    const d = await division(await club(), "Seniors", {}, "individual", DEV, solo("Ruth Lindqvist", NO));
    const { result, recap } = await draftsOf(d.auth, d.divisionId, d.fixtures[1]!);
    expectSides(result.title, "Dev Patel", "Ruth L.");
    expectLines(result, RESULT_LINES("Dev Patel", "Ruth L."));
    expectSides(recap.bodyMd, "Dev Patel", "Ruth L.");
    expectLines(recap, RECAP_LINES("Dev Patel", "Ruth L."));
    for (const p of [result, recap]) expect(everyWord(p)).not.toMatch(/lindqvist/i);
  });

  it("the weekly digest, one of each: the youth division is masked, the adult one is in full, in one post", async () => {
    const org = await club();
    await division(org, "Juniors", { youth: true }, "individual", HANA, MILO);
    await division(org, "Seniors", {}, "individual", DEV, solo("Ruth Lindqvist", NO));
    await claim(org.auth, "Hana Okafor");

    const first = await generateWeeklyDigest(org.auth, org.auth.orgId);
    expectLines(first, DIGEST_LINES("Juniors", "Hana O.", "Milo B."));
    expectLines(first, DIGEST_LINES("Seniors", "Dev Patel", "Ruth L."));
    expect(first.bodyMd, "next 7 days, youth").toMatch(/(Hana O\. v Milo B\.|Milo B\. v Hana O\.) \(/);
    expect(first.bodyMd, "next 7 days, adults").toMatch(/(Dev Patel v Ruth L\.|Ruth L\. v Dev Patel) \(/);
    expect(first.bodyMd, "player of the week, youth").toMatch(/Your player of the week\*\*\n+(- )?Hana O\. — 4 /);
    expect(everyWord(first)).not.toMatch(/okafor|brandt|lindqvist/i);

    // The same press again, with an adult as the only player who has an account.
    await sql`update persons set user_id = null where org_id = ${org.auth.orgId}`;
    await claim(org.auth, "Dev Patel");
    const second = await generateWeeklyDigest(org.auth, org.auth.orgId);
    expect(second.bodyMd, "player of the week, adult").toMatch(/Your player of the week\*\*\n+(- )?Dev Patel — 4 /);
  });

  it("the division's own 'shorten names' setting masks adults, and 'full' names a youth division in full, as on the match page", async () => {
    const org = await club();
    const short = await division(org, "Short", { display: "first_initial" }, "individual", DEV, MILO);
    const posts = await draftsOf(short.auth, short.divisionId, short.fixtures[1]!);
    expectLines(posts.result, RESULT_LINES("Dev P.", "Milo B."));
    for (const p of [posts.result, posts.recap]) expect(everyWord(p)).not.toMatch(/patel|brandt/i);

    const full = await division(org, "Full", { youth: true, display: "full" }, "individual", solo("Ana Silva"), solo("Eli Ward"));
    const inFull = await draftsOf(full.auth, full.divisionId, full.fixtures[1]!);
    expectLines(inFull.result, RESULT_LINES("Ana Silva", "Eli Ward"));
  });

  it("a player nobody asked about their name is named in full, as on the match page", async () => {
    const d = await division(await club(), "Open", {}, "individual", solo("Ana Silva", {}), solo("Eli Ward", {}));
    const { result, recap } = await draftsOf(d.auth, d.divisionId, d.fixtures[1]!);
    expectLines(result, RESULT_LINES("Ana Silva", "Eli Ward"));
    expectLines(recap, RECAP_LINES("Ana Silva", "Eli Ward"));
  });

  it("a pair: one partner who opted out masks the whole pair, and the other pair keeps its name", async () => {
    const pair = (a: string, b: string, consentB: Consent): Side => ({ name: `${a} & ${b}`, people: [{ full: a, consent: YES }, { full: b, consent: consentB }] });
    const d = await division(await club(), "Doubles", {}, "pair", pair("Dev Patel", "Ruth Lindqvist", NO), pair("Ana Silva", "Eli Ward", YES));
    const { result, recap } = await draftsOf(d.auth, d.divisionId, d.fixtures[1]!);
    for (const p of [result, recap]) {
      expectSides(`${p.title}\n${p.bodyMd}`, "Dev P. & Ruth L.", "Ana Silva & Eli Ward");
      expect(everyWord(p)).not.toMatch(/lindqvist/i);
    }
  });

  it("an opt-out between two drafts counts from the next draft, and taking it back counts too", async () => {
    const d = await division(await club(), "Open", {}, "individual", DEV, MILO);
    const titles: string[] = [];
    for (const consent of [YES, NO, YES]) {
      await sql`update persons set consent = ${sql.json(consent)} where org_id = ${d.auth.orgId} and full_name = 'Dev Patel'`;
      const { result, recap } = await draftsOf(d.auth, d.divisionId, d.fixtures[1]!);
      const shown = consent === NO ? "Dev P." : "Dev Patel";
      expectLines(result, RESULT_LINES(shown, "Milo Brandt"));
      expectLines(recap, RECAP_LINES(shown, "Milo Brandt"));
      titles.push(result.title);
    }
    expect(titles[1]).not.toContain("Patel");
    expect(titles[2]).toBe(titles[0]);
  });

  it("a scorer whose record was merged into a player who opted out: the old record's full name is not printed", async () => {
    // Ice hockey, because its goals name the scorer's own record and the match keeps that record's id after a merge.
    const m = await seedMirror(ledgerOf("icehockey"));
    const { auth, divisionId, fixtureId, homePeople, awayPeople } = m.db;
    await replay(m);
    await write(m.db, "core.forfeit", { by: m.db.away, reason: "retired" });
    const before = await draftsOf(auth, divisionId, fixtureId);
    const scorer = [...homePeople, ...awayPeople].find((p) => before.result.bodyMd.includes(`- ${p.fullName}`));
    if (!scorer) throw new Error("premise: the result names a scorer");

    const [kept] = await sql<{ id: string }[]>`
      insert into persons (org_id, full_name, consent) values (${auth.orgId}, 'Robin Lindqvist', ${sql.json({ public_name: false })}) returning id`;
    await mergePersons(auth, kept!.id, scorer.id, { confirmedBy: auth.userId! });
    const { result, recap } = await draftsOf(auth, divisionId, fixtureId);
    for (const p of [result, recap]) {
      expect(everyWord(p), p.kind).not.toContain(scorer.fullName);
      expect(everyWord(p), p.kind).not.toMatch(/lindqvist/i);
    }
  });

  it("a match nobody played: the walkover's title still hides both youth players", async () => {
    const org = await club();
    const d = await division(org, "Juniors", { youth: true }, "individual", HANA, MILO);
    await scoreEvent(d.auth, d.fixtures[2]!, { expected_seq: 0, type: "core.forfeit", payload: { by: d.loser, reason: "walkover" } } as never);
    const { result, recap } = await draftsOf(d.auth, d.divisionId, d.fixtures[2]!);
    expectSides(result.title, "Hana O.", "Milo B.");
    expect(result.bodyMd, "premise: no scorers to name").not.toContain("Scorers");
    expect(result.bodyMd).toContain("Hana O. have now won 3 in a row.");
    for (const p of [result, recap]) expect(everyWord(p)).not.toMatch(/okafor|brandt/i);
  });

  it("counted: the lines above were looked for", () => {
    expect(linesChecked).toBeGreaterThanOrEqual(80);
    console.info(`lines checked: ${linesChecked}`);
  });
});

/** The overlay's person-naming ledger of `key`; carrom's own seats one player a side. */
function ledgerOf(key: string): LedgerRig {
  if (key !== "carrom") return PERSON_LEDGERS[key]!().rig;
  const rig = carromRig();
  bankBoard(rig, HOME, 3, { queenTo: HOME, breaker: "H-p1", queenBy: "H-p1" });
  rig.add("carrom.game.adjust", { entrantId: AWAY, delta: 1, reason: "foul", person: "A-p1" });
  return rig;
}

describe.skipIf(!HAS_DB)("every sport: a youth division's posts are the open division's posts with every player's name shortened", () => {
  /** sport -> how many times a full name stood in the open division's three posts. */
  const named = new Map<string, number>();
  const SURNAME = / Okafor/g;
  const shorten = (s: string) => s.replace(SURNAME, " O.");

  for (const mod of builtinModules) {
    it(`${mod.key}: same match, same posts, no surname`, async () => {
      const m = await seedMirror(ledgerOf(mod.key));
      const { auth, divisionId, fixtureId } = m.db;
      const single = effectiveEntrantModel(mod.entrantModel).defaultKind === "individual";
      if (single) {
        // As an entry form stores it: a singles entrant is called what the player is called.
        for (const [entrant, people] of [[m.db.home, m.db.homePeople], [m.db.away, m.db.awayPeople]] as const) {
          await sql`update entrants set display_name = ${people[0]!.fullName} where id = ${entrant}`;
        }
      }
      await replay(m);
      const status = async () => (await sql<{ status: string }[]>`select status from fixtures where id = ${fixtureId}`)[0]!.status;
      if (!["decided", "finalized", "forfeited"].includes(await status())) await write(m.db, "core.forfeit", { by: m.db.away, reason: "retired" });
      expect(["decided", "finalized", "forfeited"], "premise: the match is over").toContain(await status());

      const posts = async () => {
        const { result, recap } = await draftsOf(auth, divisionId, fixtureId);
        const digest = await generateWeeklyDigest(auth, auth.orgId);
        return [result, recap, digest].map(({ kind, title, bodyMd, slug }) => ({ kind, title, bodyMd, slug }));
      };
      const open = await posts();
      await sql`update divisions set youth = true where id = ${divisionId}`;
      const youth = await posts();

      const text = (p: { title: string; bodyMd: string }) => `${p.title}\n${p.bodyMd}`;
      named.set(mod.key, open.reduce((n, p) => n + (text(p).match(SURNAME)?.length ?? 0), 0));
      expect(youth.map(text)).toEqual(open.map(text).map(shorten));
      for (const p of youth) expect(everyWord(p), p.kind).not.toMatch(/okafor/i);
    });
  }

  it("counted: every sport's open posts named somebody, so the youth posts had somebody to hide", () => {
    console.info(`full names in the open posts: ${JSON.stringify(Object.fromEntries(named))}`);
    expect(named.size).toBe(builtinModules.length);
    expect([...named].filter(([, n]) => n === 0).map(([k]) => k)).toEqual([]);
  });
});
