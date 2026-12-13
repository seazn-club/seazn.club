// Hall TV court screens, plan Task 9: what the organiser's Screens panel reads (`listTvScreens`) and the scoping check its link routes make
// (`tvLinkOfCompetition`). The panel's court list answers one question, "which courts could this competition put a screen on?": the
// courts that hold one of its matches (the same set the wall draws, court-view.ts `getWallView`) plus any court that already has a live
// screen link, so a screen is never stranded without a row to revoke it from.
//
// Expected values are typed from what each test PLACES and from the brief (the switch is OFF by default, a revoked link is gone from
// the list, a wall has no switch), never read from the code under test. Every sweep reports how many items it checked.
// Sports: the generic league and a football division (a second sport) share one competition; the list is sport-free, and a sweep over
// both proves a court is listed because of a match, whatever it is played in.
//
// Real Postgres required (skipped without DATABASE_URL; CI runs them).
import { describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { BYE_SLOT_LABEL } from "@/lib/bye-line";
import { createDivision } from "@/server/usecases/divisions";
import { place, iso } from "@/server/usecases/__tests__/_match-day-seed";
import { createQuickMatchTvLink, createTvLink, regenerateTvLink, revokeTvLink, setScoringQr } from "../links";
import { listTvScreens, tvLinkOfCompetition } from "../screens";
import { HAS_DB, courtLink, makeQuickMatch, registerCourtViewRig, seedCompetition, seedDay, wallLink } from "./_court-view-rig";

vi.mock("@/server/logger", () => {
  const quiet: Record<string, unknown> = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined, trace: () => undefined, fatal: () => undefined };
  quiet.child = () => quiet;
  return { log: quiet };
});
vi.mock("@/lib/posthog-server", async (orig) => ({ ...(await orig<typeof import("@/lib/posthog-server")>()), captureServer: vi.fn() }));
registerCourtViewRig();

const DAY_MIN = 24 * 60;
/** The board's own court order: venue sort (Hall A, then Hall B), then court sort. */
const names = (s: { courts: { courtName: string }[] }): string[] => s.courts.map((c) => c.courtName);
/** The seeded competition's one live division, as the seed names it. */
const doubles = (day: { comp: { divisionId: string } }) => [{ id: day.comp.divisionId, name: "Doubles" }];

describe.skipIf(!HAS_DB)("listTvScreens", () => {
  it("EMPTY FIRST: a competition with no match on a court lists no court, no wall and no slideshow (and says so as data, not an error)", async () => {
    const day = await seedDay();
    expect(await listTvScreens(day.auth, day.comp.id)).toEqual({ courts: [], wall: null, slideshow: null, divisions: doubles(day) });
  });

  it("the divisions a slideshow can tick: every one that is not archived, oldest first and by id when two are as old", async () => {
    const day = await seedDay();
    const add = async (name: string) => (await createDivision(day.auth, day.comp.id, { name, sport_key: "football", variant_key: "11-a-side", config: {} })).id;
    const [late, early, archived] = [await add("Late"), await add("Early"), await add("Archived")];
    // Bend the sort key itself, so neither the order they were made in nor their names can pass for it: the seeded division is the
    // youngest, the two added ones are exactly as old as each other.
    await sql`update divisions set created_at = '2026-01-01T00:00:00Z' where id in ${sql([late, early, archived])}`;
    await sql`update divisions set created_at = '2026-02-01T00:00:00Z' where id = ${day.comp.divisionId}`;
    await sql`update divisions set archived_at = now() where id = ${archived}`;
    const tied = [late, early].sort().map((id) => ({ id, name: id === late ? "Late" : "Early" }));
    const screens = await listTvScreens(day.auth, day.comp.id);
    expect(screens.divisions).toEqual([...tied, ...doubles(day)]);
    expect(screens.divisions.length, "three listed of four").toBe(3);
  });

  it("the slideshow row: none until created, the one live link and its ticks after, gone after the Revoke; it is no court row and no wall", async () => {
    const day = await seedDay();
    await place(day, day.comp.fixtures[0]!.id, 0, day.courts.c1);
    expect((await listTvScreens(day.auth, day.comp.id)).slideshow).toBeNull();
    const show = await createTvLink(day.auth, { kind: "slideshow", competitionId: day.comp.id });
    const screens = await listTvScreens(day.auth, day.comp.id);
    expect(screens.slideshow).toEqual({ link: show, divisionIds: null });
    expect(screens.wall, "not the wall").toBeNull();
    expect(screens.courts.map((c) => c.link), "on no court's row").toEqual([null]);
    await revokeTvLink(day.auth, show.id);
    expect((await listTvScreens(day.auth, day.comp.id)).slideshow).toBeNull();
  });

  it("lists exactly the courts that hold one of its matches, in venue then court order, each with no screen yet; positive pair: three matches, two courts", async () => {
    const day = await seedDay();
    const [a, b, c, d] = day.comp.fixtures;
    await place(day, a!.id, 0, day.courts.c3); // Hall B
    await place(day, b!.id, 60, day.courts.c1); // Hall A
    await place(day, c!.id, 120, day.courts.c1); // a second match on Court 1 lists it once
    // d stays unplaced, and Court 2 holds nothing: neither adds a row.
    expect(d, "premise: a fourth fixture left unplaced").toBeDefined();
    const screens = await listTvScreens(day.auth, day.comp.id);
    expect(screens.courts.map((r) => [r.courtId, r.courtName, r.venueName, r.link])).toEqual([
      [day.courts.c1, "Court 1", "Hall A", null],
      [day.courts.c3, "Court 3", "Hall B", null],
    ]);
    expect(screens.wall).toBeNull();
    expect(screens.courts.length, "two courts checked").toBe(2);
  });

  it("reads the switch back from the link: OFF by default, ON after the toggle, the new code after a Regenerate with the switch kept, a gone row after Revoke", async () => {
    const day = await seedDay();
    await place(day, day.comp.fixtures[0]!.id, 0, day.courts.c1);
    const made = await courtLink(day, day.courts.c1);
    const rowOf = async () => (await listTvScreens(day.auth, day.comp.id)).courts.find((r) => r.courtId === day.courts.c1)!;

    expect(made.scoringQr, "the brief: off by default for an organiser's court").toBe(false);
    expect((await rowOf()).link).toMatchObject({ id: made.id, code: made.code, scoringQr: false });

    await setScoringQr(day.auth, made.id, true);
    expect((await rowOf()).link).toMatchObject({ id: made.id, code: made.code, scoringQr: true });

    const regenerated = await regenerateTvLink(day.auth, made.id);
    const after = (await rowOf()).link!;
    expect(after).toMatchObject({ id: regenerated.id, code: regenerated.code, scoringQr: true });
    expect(after.code, "Regenerate gives a new code").not.toBe(made.code);
    expect(JSON.stringify(await listTvScreens(day.auth, day.comp.id)), "the old code is nowhere on the list").not.toContain(made.code);

    await setScoringQr(day.auth, regenerated.id, false);
    expect((await rowOf()).link).toMatchObject({ id: regenerated.id, scoringQr: false });

    await revokeTvLink(day.auth, regenerated.id);
    const gone = await rowOf();
    expect(gone.link, "revoked: the court is still listed (it holds a match) with no screen").toBeNull();
    // Revoke then Regenerate/toggle on the dead link are refused cleanly (404), and the list does not change.
    await expect(setScoringQr(day.auth, regenerated.id, true)).rejects.toMatchObject({ status: 404 });
    await expect(regenerateTvLink(day.auth, regenerated.id)).rejects.toMatchObject({ status: 404 });
    expect((await rowOf()).link).toBeNull();
    // A second screen for the same court mints a NEW code: the revoked one never comes back.
    const second = await courtLink(day, day.courts.c1);
    expect([second.code, second.id].map((v) => [made.code, regenerated.code, made.id, regenerated.id].includes(v))).toEqual([false, false]);
  });

  it("a court with a live screen and no match is listed (so it can be revoked); after the Revoke it is not", async () => {
    const day = await seedDay();
    const link = await courtLink(day, day.courts.c2);
    expect((await listTvScreens(day.auth, day.comp.id)).courts.map((r) => [r.courtId, r.link?.id])).toEqual([[day.courts.c2, link.id]]);
    await revokeTvLink(day.auth, link.id);
    expect((await listTvScreens(day.auth, day.comp.id)).courts).toEqual([]);
  });

  it("a cancelled match, an archived division and another competition's match put no court on the list", async () => {
    const day = await seedDay();
    // Court 2: only a CANCELLED match of this competition.
    await place(day, day.comp.fixtures[0]!.id, 0, day.courts.c2);
    await sql`update fixtures set status = 'cancelled' where id = ${day.comp.fixtures[0]!.id}`;
    // Court 3: a match of a second division that is then ARCHIVED.
    const archived = await seedCompetition(day.auth, "Archived", [], { courts: [day.courts.c3], teams: ["Arc A", "Arc B"], competitionId: day.comp.id });
    await place(day, archived.fixtures[0]!.id, 0, day.courts.c3);
    await sql`update divisions set archived_at = now() where id = ${archived.divisionId}`;
    // Court 1: ANOTHER competition of the same organisation.
    const other = await seedCompetition(day.auth, "Elsewhere", [], { courts: [day.courts.c1], teams: ["Oth A", "Oth B"] });
    await place(day, other.fixtures[0]!.id, 0, day.courts.c1);
    expect(other.id, "premise: a different competition").not.toBe(day.comp.id);

    expect(await listTvScreens(day.auth, day.comp.id)).toEqual({ courts: [], wall: null, slideshow: null, divisions: doubles(day) });
    // Positive pair: the other competition lists its own court.
    expect(names(await listTvScreens(day.auth, other.id))).toEqual(["Court 1"]);
  });

  it("a bracket's bye line and a double elimination's void line on a court are no match: they list no court; a real match beside them does", async () => {
    const day = await seedDay();
    const [bye, voided, real] = day.comp.fixtures;
    for (const [f, court] of [[bye!, day.courts.c1], [voided!, day.courts.c2], [real!, day.courts.c3]] as const) await place(day, f.id, 0, court);
    // The two shapes the SQL twins pin (lib/bye-line.ts): a scheduled row with an empty seat carrying the bye label, and an
    // abandoned row with both seats empty. Typed from those shapes, not read from the predicate.
    await sql`update fixtures set home_entrant_id = null, home_slot_label = ${sql.json(BYE_SLOT_LABEL)} where id = ${bye!.id}`;
    await sql`update fixtures set home_entrant_id = null, away_entrant_id = null, status = 'abandoned', outcome = null where id = ${voided!.id}`;
    const screens = await listTvScreens(day.auth, day.comp.id);
    expect(screens.courts.map((c) => c.courtId)).toEqual([day.courts.c3]);
    expect(screens.courts.length, "one court checked of three placed").toBe(1);
  });

  it("an archived court is not listed, even one that holds a match and one that has a live screen", async () => {
    const day = await seedDay();
    await place(day, day.comp.fixtures[0]!.id, 0, day.courts.c1);
    await place(day, day.comp.fixtures[1]!.id, 0, day.courts.c2);
    const screen = await courtLink(day, day.courts.c2);
    expect(names(await listTvScreens(day.auth, day.comp.id)), "premise: both listed first").toEqual(["Court 1", "Court 2"]);
    await sql`update courts set archived_at = now() where id in ${sql([day.courts.c1, day.courts.c2])}`;
    expect(await listTvScreens(day.auth, day.comp.id)).toEqual({ courts: [], wall: null, slideshow: null, divisions: doubles(day) });
    expect(screen.id, "the link row is untouched; it just has no court to sit on").toBeTruthy();
  });

  it("another sport and divisions on different days: both divisions' courts are listed whatever day they play (the list is not a day view)", async () => {
    const day = await seedDay();
    await place(day, day.comp.fixtures[0]!.id, 0, day.courts.c1); // the generic division, day 0
    const football = await seedCompetition(day.auth, "Football", [], { courts: [day.courts.c3], teams: ["Fb A", "Fb B"], competitionId: day.comp.id });
    await place(day, football.fixtures[0]!.id, 3 * DAY_MIN, day.courts.c3); // a football division, three days later
    const sports = await sql<{ sport_key: string }[]>`select distinct sport_key from divisions where competition_id = ${day.comp.id} order by sport_key`;
    expect(sports.map((s) => s.sport_key), "premise: two sports in the competition").toEqual(["football", "generic"]);
    const [{ days }] = await sql<{ days: number }[]>`
      select count(distinct scheduled_at::date)::int as days from fixtures f join divisions d on d.id = f.division_id
       where d.competition_id = ${day.comp.id} and f.court_id is not null`;
    expect(days, "premise: the two placed matches are on different days").toBe(2);
    expect(iso(3 * DAY_MIN)).not.toBe(iso(0));
    expect(names(await listTvScreens(day.auth, day.comp.id))).toEqual(["Court 1", "Court 3"]);
  });

  it("the wall row: none until created, the one live link after, gone after the Revoke; it never carries a court and is never a court row", async () => {
    const day = await seedDay();
    await place(day, day.comp.fixtures[0]!.id, 0, day.courts.c1);
    expect((await listTvScreens(day.auth, day.comp.id)).wall).toBeNull();
    const wall = await wallLink(day);
    const screens = await listTvScreens(day.auth, day.comp.id);
    expect(screens.wall).toMatchObject({ id: wall.id, code: wall.code, kind: "wall", courtId: null, scoringQr: false });
    expect(screens.courts.every((r) => r.link === null || r.link.kind === "court"), "the wall is not on a court's row").toBe(true);
    await revokeTvLink(day.auth, wall.id);
    expect((await listTvScreens(day.auth, day.comp.id)).wall).toBeNull();
  });

  it("refuses a non-manager (viewer, API key, device link) with 403 and another organisation's competition with 404", async () => {
    const day = await seedDay();
    const other = await seedDay();
    const as = (patch: Partial<AuthCtx>): AuthCtx => ({ ...day.auth, ...patch });
    const refused = [
      as({ role: "viewer" }),
      as({ via: "api_key", keyId: "00000000-0000-4000-8000-000000000001" }),
      as({ via: "device_link", role: null }),
      as({ userId: null }),
    ];
    for (const auth of refused) await expect(listTvScreens(auth, day.comp.id)).rejects.toMatchObject({ status: 403 });
    expect(refused.length, "four refusals checked").toBe(4);
    await expect(listTvScreens(other.auth, day.comp.id)).rejects.toMatchObject({ status: 404 });
    await expect(listTvScreens(day.auth, "not-a-uuid")).rejects.toMatchObject({ status: 404 });
    // Positive pair: the owner reads it.
    await expect(listTvScreens(day.auth, day.comp.id)).resolves.toMatchObject({ wall: null });
  });
});

describe.skipIf(!HAS_DB)("tvLinkOfCompetition", () => {
  it("answers the link of THIS competition, live or already revoked; refuses another competition's, another organisation's and a quick match's with 404", async () => {
    const day = await seedDay();
    const sibling = await seedCompetition(day.auth, "Sibling", [], { courts: [day.courts.c1], teams: ["Sib A", "Sib B"] });
    const foreign = await seedDay();
    const own = await courtLink(day, day.courts.c1);
    const siblingLink = await createTvLink(day.auth, { kind: "court", competitionId: sibling.id, courtId: day.courts.c1 });
    const foreignLink = await createTvLink(foreign.auth, { kind: "wall", competitionId: foreign.comp.id });
    const qm = await makeQuickMatch();
    const qmLink = await createQuickMatchTvLink(qm);

    expect(await tvLinkOfCompetition(day.auth, day.comp.id, own.id)).toEqual(own);
    // The sibling's link is the SAME ORGANISATION's and its owner may manage both competitions, yet through THIS competition's door it is nothing.
    await expect(tvLinkOfCompetition(day.auth, day.comp.id, siblingLink.id)).rejects.toMatchObject({ status: 404 });
    await expect(tvLinkOfCompetition(day.auth, sibling.id, siblingLink.id)).resolves.toMatchObject({ id: siblingLink.id });
    await expect(tvLinkOfCompetition(day.auth, day.comp.id, foreignLink.id)).rejects.toMatchObject({ status: 404 });
    await expect(tvLinkOfCompetition(foreign.auth, day.comp.id, own.id)).rejects.toMatchObject({ status: 404 });
    await expect(tvLinkOfCompetition(day.auth, day.comp.id, qmLink.id)).rejects.toMatchObject({ status: 404 });
    await expect(tvLinkOfCompetition(day.auth, day.comp.id, "not-a-uuid")).rejects.toMatchObject({ status: 404 });
    await expect(tvLinkOfCompetition(day.auth, day.comp.id, "00000000-0000-4000-8000-000000000009")).rejects.toMatchObject({ status: 404 });

    await revokeTvLink(day.auth, own.id);
    expect(await tvLinkOfCompetition(day.auth, day.comp.id, own.id), "a revoked link is still this competition's (Revoke twice is a no-op)").toMatchObject({ id: own.id });
    expect((await tvLinkOfCompetition(day.auth, day.comp.id, own.id)).revokedAt).toBeInstanceOf(Date);
  });

  it("refuses a non-manager with 403 before it reads anything", async () => {
    const day = await seedDay();
    const own = await courtLink(day, day.courts.c1);
    for (const auth of [{ ...day.auth, role: "viewer" as const }, { ...day.auth, via: "api_key" as const }]) {
      await expect(tvLinkOfCompetition(auth, day.comp.id, own.id)).rejects.toMatchObject({ status: 403 });
    }
  });
});
