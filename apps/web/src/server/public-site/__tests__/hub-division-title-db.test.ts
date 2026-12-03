// Hub Champions panel (owner 2026-12-02, Option A): `divisions[].title` through the REAL producer - `loadCompetitionHub` over Postgres rows the product's own
// doors wrote (scoring, Withdraw, the joint-winners ruling), never a hand-built document. The pure builder (`hub-division-title.test.ts`) proves the shape;
// only this proves the hub FEEDS it: that the deciding final's seats, its round name and its forfeit tag arrive from the real read.
//
// THE SEQUENCE, not one state: every rig is read BEFORE its title exists (the key is ABSENT, not null), at the moment it is decided, and again (a second
// call answers the same). A double elimination is read with the reset OWED (no champion yet), then PLAYED (the LB champion), and with the reset NOT OWED
// (the stored void: the WB champion). Departures go through the Withdraw door, the joint ruling through its own door.
//
// EXPECTED VALUES come from the rig's own identities (who was told to win, who the generator seated against whom), never from the hub's answer:
// entrants are B1..Bn and every line is played to a result chosen BY IDENTITY (a seat order is a convention, RB6-D6).
//
// SPORTS. Table crowns (a league's rank 1) are read for two sports whose results arrive by different events (badminton games, football goals); a bracket's
// crown reads no sport field, so the knockout and double-elimination rigs run one (badminton) - the engine-blind rule, stated once here.
//
// TO RUN (scoped): cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/public-site/__tests__/hub-division-title-db.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

import { sql } from "@/lib/db";
import { RESET_EXT_KEY } from "@/lib/reset-row";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { declareJointWinners } from "@/server/usecases/joint-winners";
import { startDivision } from "@/server/usecases/schedule";
import { completeStage, createStages, generateStageFixtures } from "@/server/usecases/stages";
import { withdrawEntrantCascade } from "@/server/usecases/withdrawal";
import { declaredVariant, seedBracket, type SeededBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { fixtureRow, playBadminton, post, rowsOf, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { CompetitionHubDoc, type CompetitionHubDocT } from "../competition-hub-schema";
import { loadCompetitionHub } from "../competition-hub";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const byKey = (rows: readonly FixtureRow[], key: string): FixtureRow => {
  const r = rows.find((x) => x.ext_key === key);
  if (r === undefined) throw new Error(`rig: no line ${key}`);
  return r;
};
const laneFinal = (rows: readonly FixtureRow[], prefix: "wb-" | "lb-"): FixtureRow =>
  [...rows.filter((r) => r.ext_key?.startsWith(prefix))].sort((a, b) => b.round_no - a.round_no || b.seq_in_round - a.seq_in_round)[0]!;
const notGfOrReset = (r: FixtureRow) => r.ext_key !== "gf" && r.ext_key !== RESET_EXT_KEY;

/** Play every seated, scheduled line `pick` accepts (the home side wins) until none is left. */
async function playLines(s: SeededBracket, pick: (r: FixtureRow) => boolean): Promise<void> {
  for (let guard = 0; guard < 80; guard++) {
    const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && pick(r));
    if (next === undefined) return;
    await playBadminton(s.auth, next.id, true);
  }
  throw new Error("rig: the bracket did not finish in 80 lines");
}

/** A stage's public slugs, made readable by the public (a competition is private until it says otherwise). */
async function publicSlugs(s: SeededBracket): Promise<{ org: string; comp: string; div: string }> {
  const [slugs] = await sql<{ org: string; comp: string; div: string }[]>`
    select o.slug as org, c.slug as comp, d.slug as div from divisions d
      join competitions c on c.id = d.competition_id join organizations o on o.id = d.org_id where d.id = ${s.divisionId}`;
  await sql`update competitions set visibility = 'public' where id = ${s.competitionId}`;
  return slugs!;
}

type Slugs = { org: string; comp: string; div: string };
const load = async (slugs: Slugs): Promise<CompetitionHubDocT> => {
  const doc = await loadCompetitionHub(slugs.org, slugs.comp);
  expect(doc, "the public hub reads").not.toBeNull();
  expect(CompetitionHubDoc.safeParse(doc).error?.issues ?? [], "the hub document parses").toEqual([]);
  return doc!;
};
const titleOf = (doc: CompetitionHubDocT, divSlug: string) => {
  const d = doc.divisions.find((x) => x.slug === divSlug);
  expect(d, `the hub lists ${divSlug}`).toBeDefined();
  return d!;
};
const nameOfEntrant = async (id: string) => (await sql<{ n: string }[]>`select display_name as n from entrants where id = ${id}`)[0]!.n;
/** The round name the deciding final's own card carries on the hub - the string the Knockout rail chip prints too. */
const cardRound = (doc: CompetitionHubDocT, fixtureId: string) => doc.matches.find((m) => m.fixtureId === fixtureId)?.roundLabel ?? null;

describe.runIf(HAS_DB)("hub divisions[].title off real rows", () => {
  it("EMPTY first: a competition with no division, and a division whose bracket has not been decided, carry NO title key (absent, never null)", async () => {
    // a started single-elimination, semis played, final still to play
    const s = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "knockout", entrants: 4 });
    const slugs = await publicSlugs(s);
    const before = await load(slugs);
    expect(before.divisions.length, "premise: one division").toBe(1);
    expect("title" in titleOf(before, slugs.div), "a bracket nobody has played has no title key").toBe(false);
    await playLines(s, (r) => !r.ext_key?.includes("final") && r.round_no === 1);
    const semisDone = await load(slugs);
    expect((await rowsOf(s.stageId)).filter((r) => r.status === "decided").length, "premise: the semi-finals are played").toBeGreaterThan(0);
    expect("title" in titleOf(semisDone, slugs.div), "semi-finals played, final not: still no title key").toBe(false);
    // a competition with no division at all
    const [empty] = await sql<{ id: string }[]>`
      insert into competitions (org_id, name, slug, visibility, ends_on) values (${s.auth.orgId}, 'Empty cup', ${"empty-" + slugs.comp}, 'public', '2030-12-31') returning id`;
    expect(empty).toBeDefined();
    const doc = (await loadCompetitionHub(slugs.org, "empty-" + slugs.comp))!;
    expect(doc.divisions, "a competition with no division").toEqual([]);
  }, 600_000);

  it("a single-elimination champion: the winner, the beaten finalist and the final's OWN round name; a second call answers the same (4 entrants, home sides win)", async () => {
    const s = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "knockout", entrants: 4 });
    const slugs = await publicSlugs(s);
    await playLines(s, (r) => r.round_no === 1);
    const rows = await rowsOf(s.stageId);
    const final = rows.find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null)!;
    expect(final, "premise: the final is seated").toBeDefined();
    // the AWAY side wins: the differential against any "home = champion" shortcut
    await playBadminton(s.auth, final.id, false);
    const doc = await load(slugs);
    const title = titleOf(doc, slugs.div).title;
    expect(title, "a decided final carries a title").toBeDefined();
    expect(title).toEqual({
      kind: "champion",
      name: await nameOfEntrant(final.away_entrant_id!),
      beat: { name: await nameOfEntrant(final.home_entrant_id!), round: cardRound(doc, final.id)!, walkover: false },
    });
    expect(cardRound(doc, final.id), "premise: the final's card names its round").toBeTruthy();
    // the Knockout tab's own view of the same stage names the same entrant (the hub's other authority)
    expect(doc.knockouts[0]!.title).toEqual({ kind: "champion", champion: final.away_entrant_id });
    expect(doc.knockouts[0]!.championFixtureId).toBe(final.id);
    // a second call, and a second load of the same rows, say the same thing
    expect(titleOf(await load(slugs), slugs.div).title).toEqual(title);
    // no entrant id leaks: the title is names, resolved server-side
    expect(JSON.stringify(title)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  }, 600_000);

  it("a champion nobody can NAME loses its row at the loader (the key stays absent, the document still parses) - and a blank beaten finalist drops only the line", async () => {
    const s = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "knockout", entrants: 4 });
    const slugs = await publicSlugs(s);
    // EMPTY first: nothing decided, so nothing to lose a row from - the key is absent before any name is touched.
    const undecided = await load(slugs);
    expect("title" in titleOf(undecided, slugs.div), "premise: undecided, no title key").toBe(false);
    await playLines(s, (r) => r.round_no === 1);
    const final = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null)!;
    await playBadminton(s.auth, final.id, false); // the AWAY side wins
    const champion = final.away_entrant_id!;
    const beaten = final.home_entrant_id!;
    // The positive pair: with both named, the row and its line are there.
    const named = titleOf(await load(slugs), slugs.div).title;
    expect(named?.kind, "premise: a named champion has a title").toBe("champion");
    expect(named && named.kind === "champion" ? named.beat?.name : undefined, "premise: and its line").toBe(await nameOfEntrant(beaten));
    // The beaten finalist's name goes blank: the champion keeps the row, the "Beat X" line is dropped - never "Beat  in the Final".
    await sql`update entrants set display_name = '   ' where id = ${beaten}`;
    const lineless = titleOf(await load(slugs), slugs.div).title;
    expect(lineless, "a blank loser: the champion alone").toEqual({ kind: "champion", name: await nameOfEntrant(champion) });
    expect(lineless && "beat" in lineless, "no beat key at all, not an empty one").toBe(false);
    // The champion's own name goes blank: no row - the division reads as undecided on the panel, and the document still parses (`load` re-parses it).
    await sql`update entrants set display_name = '   ' where id = ${champion}`;
    const nameless = await load(slugs);
    expect("title" in titleOf(nameless, slugs.div), "a champion nobody can name has no title key").toBe(false);
    expect(nameless.divisions.length, "the division itself is still listed").toBe(1);
    expect(nameless.matches.some((m) => m.fixtureId === final.id), "and the final's card still is").toBe(true);
  }, 600_000);

  it("a double elimination: no champion while the reset is OWED, the LB champion once it is PLAYED, the WB champion when it is NOT owed (the stored void)", async () => {
    // owed: the LB champion wins GF1 -> a reset is owed -> nobody is crowned yet; then the reset is played
    const a = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
    await playLines(a, notGfOrReset);
    const aSlugs = await publicSlugs(a);
    const aRows = await rowsOf(a.stageId);
    const wb = laneFinal(aRows, "wb-").outcome!.winner!;
    const lb = laneFinal(aRows, "lb-").outcome!.winner!;
    const gf = byKey(aRows, "gf");
    expect("title" in titleOf(await load(aSlugs), aSlugs.div), "GF1 unplayed: no title").toBe(false);
    await playBadminton(a.auth, gf.id, gf.home_entrant_id === lb);
    const owed = await load(aSlugs);
    expect("title" in titleOf(owed, aSlugs.div), "the LB champion won GF1: a reset is OWED, so no champion yet (not the WB champion, not the LB champion)").toBe(false);
    expect(owed.knockouts[0]!.title, "the Knockout tab agrees: withheld").toBeNull();
    const reset = byKey(await rowsOf(a.stageId), RESET_EXT_KEY);
    expect([reset.home_entrant_id !== null, reset.away_entrant_id !== null], "premise: the owed reset seats both finalists").toEqual([true, true]);
    await playBadminton(a.auth, reset.id, reset.home_entrant_id === lb);
    const played = await load(aSlugs);
    expect(titleOf(played, aSlugs.div).title, "the reset played: the champion is the LB champion by the RESET").toEqual({
      kind: "champion",
      name: await nameOfEntrant(lb),
      beat: { name: await nameOfEntrant(wb), round: cardRound(played, reset.id)!, walkover: false },
    });
    expect(cardRound(played, reset.id), "premise: the reset's card names its round").toBeTruthy();
    expect(cardRound(played, reset.id), "the line names the RESET's round, not GF1's").not.toBe(cardRound(played, gf.id));

    // not owed: the WB champion wins GF1, the reset is the stored void (no card, no seats)
    const b = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
    await playLines(b, notGfOrReset);
    const bSlugs = await publicSlugs(b);
    const bRows = await rowsOf(b.stageId);
    const bWb = laneFinal(bRows, "wb-").outcome!.winner!;
    const bLb = laneFinal(bRows, "lb-").outcome!.winner!;
    const bGf = byKey(bRows, "gf");
    await playBadminton(b.auth, bGf.id, bGf.home_entrant_id === bWb);
    const voided = await load(bSlugs);
    const voidReset = byKey(await rowsOf(b.stageId), RESET_EXT_KEY);
    expect([voidReset.status, voidReset.outcome, voidReset.home_entrant_id], "premise: the reset is the stored void").toEqual(["abandoned", null, null]);
    expect(voided.matches.some((m) => m.fixtureId === voidReset.id), "premise: the void line is no card").toBe(false);
    expect(titleOf(voided, bSlugs.div).title).toEqual({
      kind: "champion",
      name: await nameOfEntrant(bWb),
      beat: { name: await nameOfEntrant(bLb), round: cardRound(voided, bGf.id)!, walkover: false },
    });
  }, 1_800_000);

  it("a FINALIST withdrawn: the final is a walkover - the champion is the one still in, the line reads as a walkover against the departed finalist (named, not blank); both out is a vacant title", async () => {
    const s = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "knockout", entrants: 4 });
    const slugs = await publicSlugs(s);
    await playLines(s, (r) => r.round_no === 1);
    const final = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null)!;
    const [stays, leaves] = [final.home_entrant_id!, final.away_entrant_id!];
    await withdrawEntrantCascade(s.auth, leaves, {});
    const settled = await fixtureRow(final.id);
    expect([settled.status, settled.outcome?.winner], "premise: the withdrawal walked the final over to the finalist still in").toEqual(["forfeited", stays]);
    const doc = await load(slugs);
    const title = titleOf(doc, slugs.div).title;
    expect(title).toEqual({
      kind: "champion",
      name: await nameOfEntrant(stays),
      beat: { name: await nameOfEntrant(leaves), round: cardRound(doc, final.id)!, walkover: true },
    });
    expect(cardRound(doc, final.id), "premise: the final's card names its round").toBeTruthy();

    // both finalists out: nobody is crowned, and the row says so
    const v = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "knockout", entrants: 4 });
    const vSlugs = await publicSlugs(v);
    await playLines(v, (r) => r.round_no === 1);
    const vFinal = (await rowsOf(v.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null)!;
    await withdrawEntrantCascade(v.auth, vFinal.home_entrant_id!, {});
    await withdrawEntrantCascade(v.auth, vFinal.away_entrant_id!, {});
    const after = await fixtureRow(vFinal.id);
    expect([after.status, after.outcome], "premise: both out is the departure double walkover").toEqual(["forfeited", { kind: "double_walkover" }]);
    expect(titleOf(await load(vSlugs), vSlugs.div).title).toEqual({ kind: "vacant" });
  }, 1_200_000);

  it("joint winners: the organiser's ruling on the final crowns BOTH, named; a vacant or champion title is not one", async () => {
    const s = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "knockout", entrants: 4 });
    const slugs = await publicSlugs(s);
    await playLines(s, (r) => r.round_no === 1);
    const final = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null)!;
    expect("title" in titleOf(await load(slugs), slugs.div), "premise: undecided before the ruling").toBe(false);
    await declareJointWinners(s.auth, final.id);
    const title = titleOf(await load(slugs), slugs.div).title;
    expect(title?.kind).toBe("joint");
    const names = title && title.kind === "joint" ? [...title.names].sort() : [];
    expect(names).toEqual([await nameOfEntrant(final.home_entrant_id!), await nameOfEntrant(final.away_entrant_id!)].sort());
    expect(names.length, "two winners named").toBe(2);
  }, 600_000);

  /** A LEAGUE of 3 with every line played to a result chosen by identity: `winner` takes both of its lines (the sole 2-win entrant, rank 1 whatever the draw's seat order).
   *  `leave` says which line stays unplayed: "last" (the draw's last line - it may involve the winner), "winnerless" (the ONE line the winner is not in: the winner has then
   *  won both of its lines, so rank 1 is the same whatever seat the other two sit in), or "none". */
  async function leagueDecided(sport: "badminton" | "football", opts: { leave: "none" | "last" | "winnerless" }) {
    const s = await seedBracket({ sport, variant: declaredVariant(sport, sport === "badminton" ? "bwf" : "11-a-side"), stageKind: "league", entrants: 3 });
    const slugs = await publicSlugs(s);
    const lines = await rowsOf(s.stageId);
    const entrants = await sql<{ id: string; display_name: string }[]>`select id, display_name from entrants where division_id = ${s.divisionId} order by seed`;
    const winner = entrants[1]!.id; // B2: not seed 1, so "top seed" is not the answer
    const play = async (r: FixtureRow) => {
      const win = r.home_entrant_id === winner || r.away_entrant_id === winner ? winner : r.home_entrant_id!;
      if (sport === "badminton") await playBadminton(s.auth, r.id, r.home_entrant_id === win);
      else {
        await post(s.auth, r.id, "core.start");
        await post(s.auth, r.id, "football.goal", { by: win, minute: 12 });
        await post(s.auth, r.id, "football.period", { phase: "HT" });
        await post(s.auth, r.id, "football.period", { phase: "FT" });
      }
      expect((await fixtureRow(r.id)).status, `${sport}: the line is decided`).toBe("decided");
    };
    const winnerless = lines.filter((r) => r.home_entrant_id !== winner && r.away_entrant_id !== winner);
    expect(winnerless.length, "premise: 3 entrants, 3 lines - exactly one line the winner is not in").toBe(1);
    const left = opts.leave === "none" ? null : opts.leave === "last" ? lines[lines.length - 1]! : winnerless[0]!;
    for (const r of lines) if (r.id !== left?.id) await play(r);
    return { s, slugs, winnerName: entrants[1]!.display_name, lines, left, play };
  }

  it("a points table's champion (two sports): no title while a line is open, the rank-1 entrant's NAME once every line is decided - and no `beat`, a table has no final", async () => {
    let read = 0;
    for (const sport of ["badminton", "football"] as const) {
      const r = await leagueDecided(sport, { leave: "last" });
      expect(r.lines.length, `${sport}: premise - 3 entrants, 3 lines`).toBe(3);
      const open = await load(r.slugs);
      expect("title" in titleOf(open, r.slugs.div), `${sport}: a line still to play, no title`).toBe(false);
      await r.play(r.left!);
      const done = await load(r.slugs);
      expect(titleOf(done, r.slugs.div).title, `${sport}: the table's rank 1`).toEqual({ kind: "champion", name: r.winnerName });
      expect("beat" in (titleOf(done, r.slugs.div).title as object), `${sport}: no beat line for a table`).toBe(false);
      expect(done.tables.length, `${sport}: premise - the hub publishes the league's table`).toBeGreaterThan(0);
      expect(done.tables[0]!.rows.find((x) => x.rank === 1)?.name, `${sport}: the Table tab crowns the same name`).toBe(r.winnerName);
      read++;
    }
    expect(read, "sports read").toBe(2);
  }, 1_800_000);

  it("a league ended by the organiser (Complete) with a line unplayed still crowns its rank 1 - the table's own rule, not 'every line decided'", async () => {
    // The line left unplayed is the one the winner is NOT in (the winner has won both of its lines), so rank 1 is decided by identity - cancelling
    // the draw's last line instead involved the winner in 6 of 6 probed runs, and rank 1 then rode on the other line's random home seat.
    const r = await leagueDecided("badminton", { leave: "winnerless" });
    expect(r.left!.home_entrant_id !== null && r.left!.away_entrant_id !== null, "premise: the cancelled line is a real pairing").toBe(true);
    expect("title" in titleOf(await load(r.slugs), r.slugs.div), "premise: open").toBe(false);
    await sql`update fixtures set status = 'cancelled' where id = ${r.left!.id}`;
    const done = (await completeStage(r.s.auth, r.s.stageId)).completed;
    expect(done, "premise: the stage completed").toBe(true);
    const title = titleOf(await load(r.slugs), r.slugs.div).title;
    expect(title).toEqual({ kind: "champion", name: r.winnerName });
  }, 900_000);

  it("a competition of three divisions: only the DECIDED one has a title, in division order; a private competition is not served at all", async () => {
    const s = await seedBracket({ sport: "badminton", variant: declaredVariant("badminton", "bwf"), stageKind: "knockout", entrants: 4 });
    // private until it says otherwise: the hub (and so any title) is not served
    const [slugsBefore] = await sql<{ org: string; comp: string }[]>`
      select o.slug as org, c.slug as comp from competitions c join organizations o on o.id = c.org_id where c.id = ${s.competitionId}`;
    expect(await loadCompetitionHub(slugsBefore!.org, slugsBefore!.comp), "a private competition publishes nothing").toBeNull();
    const slugs = await publicSlugs(s);
    const auth: AuthCtx = s.auth;
    // a second division with a league nobody has played, a third with no stage at all
    const second = await createDivision(auth, s.competitionId, { name: "Second", slug: "second", sport_key: "badminton", variant_key: declaredVariant("badminton", "bwf"), config: {} });
    await createEntrants(auth, second.id, [1, 2, 3].map((i) => ({ kind: "individual" as const, display_name: `S${i}`, seed: i, members: [] })));
    const [lg] = await createStages(auth, second.id, { seq: 1, kind: "league", name: "League", config: {}, progression: null });
    await generateStageFixtures(auth, lg!.id);
    await startDivision(auth, second.id);
    await createDivision(auth, s.competitionId, { name: "Third", slug: "third", sport_key: "badminton", variant_key: declaredVariant("badminton", "bwf"), config: {} });
    await playLines(s, notGfOrReset);
    const unplayed = (await rowsOf(s.stageId)).filter((r) => r.status === "scheduled" && r.home_entrant_id !== null);
    expect(unplayed, "premise: the knockout is played out by the home-wins sweep").toEqual([]);
    const doc = await load(slugs);
    expect(doc.divisions.map((d) => d.slug), "premise: three divisions").toEqual(expect.arrayContaining([slugs.div, "second", "third"]));
    expect(doc.divisions.length).toBe(3);
    const titled = doc.divisions.filter((d) => d.title !== undefined).map((d) => d.slug);
    expect(titled, "only the decided division carries a title").toEqual([slugs.div]);
    expect(doc.divisions.find((d) => d.slug === "second")!.title, "an unplayed league: none").toBeUndefined();
    expect(doc.divisions.find((d) => d.slug === "third")!.title, "a division with no stage: none").toBeUndefined();
  }, 900_000);
});
