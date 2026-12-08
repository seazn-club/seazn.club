// Hall TV slideshow, plan 2026-12-08 Task 1: the `slideshow` screen link of a competition and its division ticks.
//
// Expected values are the brief's and the plan's D1 (`null` means all; a list that names every division is stored as null, so a
// division added later shows; any other list stays explicit), never read from the code under test. A competition here holds two
// sports (a generic division and a football one). Every sweep says how many items it checked.
//
// Until the channel ships (Task 7) a slideshow code opens nothing on the page and the poll, and never reaches the court's reader.
//
// Real Postgres required (skipped without DATABASE_URL; CI runs them).
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sql, withTenant } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { at, place, type Day } from "@/server/usecases/__tests__/_match-day-seed";
import { unavailableCourtView, unavailableWallView } from "../court-view";
import {
  __setTvCodeSourceForTests,
  createQuickMatchTvLink,
  createTvLink,
  ensureTvLink,
  generateTvCode,
  regenerateTvLink,
  resolveTvCode,
  revokeTvLink,
  setScoringQr,
  setSlideshowDivisions,
  slideshowDivisionIds,
  type TvLink,
} from "../links";
import { listTvScreens } from "../screens";
import { tvPage } from "../tv-page";
import { readTvAnswer, tvViewAnswer } from "../view-endpoint";
import { HAS_DB, courtLink, makeQuickMatch, registerCourtViewRig, seedCompetition, seedDay, wallLink } from "./_court-view-rig";

vi.mock("@/server/logger", () => {
  const quiet: Record<string, unknown> = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined, trace: () => undefined, fatal: () => undefined };
  quiet.child = () => quiet;
  return { log: quiet };
});
vi.mock("@/lib/posthog-server", async (orig) => ({ ...(await orig<typeof import("@/lib/posthog-server")>()), captureServer: vi.fn() }));
// The court's and the wall's readers, counted: a slideshow code must reach neither. Both are passed through, so the positive pair is real.
const readers = vi.hoisted(() => ({ court: 0, wall: 0 }));
vi.mock("../court-view", async (orig) => {
  const real = await orig<typeof import("../court-view")>();
  return {
    ...real,
    getCourtView: (...a: Parameters<typeof real.getCourtView>) => ((readers.court += 1), real.getCourtView(...a)),
    getWallView: (...a: Parameters<typeof real.getWallView>) => ((readers.wall += 1), real.getWallView(...a)),
  };
});
// The one door the page reads through, passed through by default: one test hands it a slideshow LINK, as Task 7's reader will.
vi.mock("../view-endpoint", async (orig) => {
  const real = await orig<typeof import("../view-endpoint")>();
  return { ...real, readTvAnswer: vi.fn(real.readTvAnswer) };
});
registerCourtViewRig();
afterEach(() => __setTvCodeSourceForTests(null));

const slideshow = (day: Day): Promise<TvLink> => createTvLink(day.auth, { kind: "slideshow", competitionId: day.comp.id });

/** The stored ticks, straight from the table (never through the service under test). */
const storedTicks = async (linkId: string): Promise<string[] | null> => {
  const [r] = await sql<{ division_ids: string[] | null }[]>`select division_ids from tv_links where id = ${linkId}`;
  if (!r) throw new Error(`precondition: tv link ${linkId} has no row`);
  return r.division_ids;
};
/** The whole row, for "unchanged". */
const rowOf = async (linkId: string): Promise<Record<string, unknown>> => {
  const [r] = await sql<Record<string, unknown>[]>`select * from tv_links where id = ${linkId}`;
  if (!r) throw new Error(`precondition: tv link ${linkId} has no row`);
  return { ...r };
};

/** A second division of the day's competition, in another sport than the seeded one (generic). */
async function footballDivision(day: Day, name = "Football"): Promise<string> {
  const d = await createDivision(day.auth, day.comp.id, { name, sport_key: "football", variant_key: "11-a-side", config: {} });
  return d.id;
}
/** The day's competition with two sports: the seeded generic division and a football one, oldest first. */
async function twoSports(day: Day): Promise<[string, string]> {
  const football = await footballDivision(day);
  const sports = await sql<{ sport_key: string }[]>`select sport_key from divisions where competition_id = ${day.comp.id} order by created_at, id`;
  expect(sports.map((s) => s.sport_key), "premise: two sports, the seeded one first").toEqual(["generic", "football"]);
  return [day.comp.divisionId, football];
}

describe.skipIf(!HAS_DB)("a slideshow screen link", () => {
  // Review Focus 1: `resolveTvCode` selects its column list FROM the function `tv_link_by_code`, which the migration does not touch. A
  // new column slipping into that list would stop every code opening, courts and walls included.
  it("every kind still resolves by code after the migration", async () => {
    const day = await seedDay();
    const made = [
      await courtLink(day, day.courts.c1),
      await wallLink(day),
      await createQuickMatchTvLink(await makeQuickMatch()),
      await slideshow(day),
    ];
    // The ticked slideshow too: a stored list changes nothing about how its code resolves.
    await setSlideshowDivisions(day.auth, made[3]!.id, [await footballDivision(day)]);
    let checked = 0;
    for (const link of made) {
      expect(await resolveTvCode(link.code), link.kind).toEqual(link);
      checked += 1;
    }
    expect(checked).toBe(4);
    expect(made.map((l) => [l.kind, l.quickMatchId !== null])).toEqual([["court", false], ["wall", false], ["court", true], ["slideshow", false]]);
  });

  it("a competition has one live slideshow link", async () => {
    const day = await seedDay();
    // The wall first: a "live link" lookup that assumes a wall would answer THIS to a slideshow's create.
    const wall = await wallLink(day);
    const first = await ensureTvLink(day.auth, { kind: "slideshow", competitionId: day.comp.id });
    expect(first.minted).toBe(true);
    expect(first.link).toMatchObject({ kind: "slideshow", competitionId: day.comp.id, courtId: null, quickMatchId: null, scoringQr: false });
    expect(first.link.id).not.toBe(wall.id);
    const second = await ensureTvLink(day.auth, { kind: "slideshow", competitionId: day.comp.id });
    expect(second).toEqual({ link: first.link, minted: false });
    expect(await ensureTvLink(day.auth, { kind: "wall", competitionId: day.comp.id }), "the wall's slot is its own").toEqual({ link: wall, minted: false });

    await revokeTvLink(day.auth, first.link.id);
    const third = await ensureTvLink(day.auth, { kind: "slideshow", competitionId: day.comp.id });
    expect(third.minted).toBe(true);
    expect(third.link.code).not.toBe(first.link.code);
    expect(await resolveTvCode(first.link.code), "the revoked code opens nothing").toBeNull();
  });

  it("two creates at once make one slideshow link: the second waits for the first, and never races it to the insert", async () => {
    const day = await seedDay();
    let arrivals = 0;
    let bothArrived!: () => void;
    const both = new Promise<void>((resolve) => { bothArrived = resolve; });
    // The code source is asked after the "is there a live link" read and before the insert: the one point the slot lock must separate.
    __setTvCodeSourceForTests(async () => {
      arrivals += 1;
      if (arrivals === 2) bothArrived();
      await Promise.race([both, new Promise<void>((resolve) => setTimeout(resolve, 1000))]);
      return generateTvCode();
    });
    const [a, b] = await Promise.all([slideshow(day), slideshow(day)]);
    expect(a.id).toBe(b.id);
    expect(arrivals, "only one create reached the insert").toBe(1);
  });

  it("a slideshow link takes no court and no scoring QR", async () => {
    const day = await seedDay();
    const count = async () => (await sql<{ n: number }[]>`select count(*)::int as n from tv_links where competition_id = ${day.comp.id}`)[0]!.n;
    await expect(createTvLink(day.auth, { kind: "slideshow", competitionId: day.comp.id, courtId: day.courts.c1 })).rejects.toMatchObject({ status: 422 });
    await expect(createTvLink(day.auth, { kind: "slideshow", competitionId: day.comp.id, scoringQr: true })).rejects.toMatchObject({ status: 422 });
    expect(await count(), "neither refusal wrote a row").toBe(0);

    const link = await slideshow(day);
    const before = await rowOf(link.id);
    await expect(setScoringQr(day.auth, link.id, true)).rejects.toMatchObject({ status: 422 });
    expect(await rowOf(link.id)).toEqual(before);
    expect((await setScoringQr(day.auth, link.id, false)).scoringQr, "OFF is a no-op, not a refusal").toBe(false);

    // Past the service: the table itself refuses the switch (the live link is revoked first, so the one-live index is not what refuses).
    await revokeTvLink(day.auth, link.id);
    const raw = (extra: Record<string, unknown>) =>
      sql`insert into tv_links ${sql({ code: generateTvCode(), kind: "slideshow", org_id: day.orgId, competition_id: day.comp.id, ...extra })}`;
    await expect(raw({ scoring_qr: true })).rejects.toMatchObject({ code: "23514", constraint_name: "tv_links_slideshow_no_scoring" });
    await expect(raw({ court_id: day.courts.c1 })).rejects.toMatchObject({ code: "23514", constraint_name: "tv_links_shape" });
    await expect(raw({}), "the control: the same row without them inserts").resolves.toBeDefined();
  });

  it("the table keeps its own rules: one live slideshow a competition, ticks only on a slideshow, and never an empty list", async () => {
    const day = await seedDay();
    const raw = (row: Record<string, unknown>) => sql`insert into tv_links ${sql({ code: generateTvCode(), org_id: day.orgId, competition_id: day.comp.id, ...row })}`;
    await raw({ kind: "slideshow" });
    await expect(raw({ kind: "slideshow" })).rejects.toMatchObject({ code: "23505", constraint_name: "tv_links_one_live_slideshow" });
    const ids = [day.comp.divisionId];
    const refused = [
      { name: "ticks on a wall", row: { kind: "wall", division_ids: ids } },
      { name: "ticks on a court", row: { kind: "court", court_id: day.courts.c1, division_ids: ids } },
      { name: "an empty list", row: { kind: "slideshow", revoked_at: new Date(), division_ids: [] as string[] } },
    ];
    let checked = 0;
    for (const r of refused) {
      await expect(raw(r.row), r.name).rejects.toMatchObject({ code: "23514", constraint_name: "tv_links_division_ids" });
      checked += 1;
    }
    expect(checked).toBe(3);
    await expect(raw({ kind: "slideshow", revoked_at: new Date(), division_ids: ids }), "the control: a revoked slideshow with a list").resolves.toBeDefined();
  });
});

describe.skipIf(!HAS_DB)("the slideshow's division ticks", () => {
  it("no ticks means all: a new link stores null", async () => {
    const day = await seedDay();
    const link = await slideshow(day);
    expect(await storedTicks(link.id)).toBeNull();
    expect(await withTenant(day.orgId, (tx) => slideshowDivisionIds(tx, link.id))).toBeNull();
    expect((await listTvScreens(day.auth, day.comp.id)).slideshow).toEqual({ link, divisionIds: null });
  });

  it("a competition with no division: ticks stay all; any list is refused", async () => {
    const day = await seedDay();
    const empty = await createCompetition(day.auth, { ends_on: "2030-12-31", name: `Empty ${randomUUID().slice(0, 6)}`, visibility: "private", branding: {} });
    const link = await createTvLink(day.auth, { kind: "slideshow", competitionId: empty.id });
    expect(await listTvScreens(day.auth, empty.id)).toEqual({ courts: [], wall: null, slideshow: { link, divisionIds: null }, divisions: [] });
    expect(await setSlideshowDivisions(day.auth, link.id, null)).toEqual({ link, divisionIds: null });
    await expect(setSlideshowDivisions(day.auth, link.id, [day.comp.divisionId])).rejects.toMatchObject({ status: 422 });
    expect(await storedTicks(link.id)).toBeNull();
  });

  it("a list covering every division is stored as null, and a division added afterwards is included", async () => {
    const day = await seedDay();
    const [generic, football] = await twoSports(day);
    // An archived third division is not one of "every division": the two live ones cover the competition without it.
    const gone = await footballDivision(day, "Withdrawn");
    await sql`update divisions set archived_at = now() where id = ${gone}`;
    const link = await slideshow(day);
    expect(await setSlideshowDivisions(day.auth, link.id, [football, generic])).toEqual({ link, divisionIds: null });
    expect(await storedTicks(link.id)).toBeNull();

    const added = await footballDivision(day, "Late entry");
    const screens = await listTvScreens(day.auth, day.comp.id);
    expect(screens.divisions.map((d) => d.id)).toEqual([generic, football, added]);
    expect(screens.slideshow?.divisionIds, "all, so the new one shows").toBeNull();
  });

  it("an explicit list stays explicit when a division is added", async () => {
    const day = await seedDay();
    const [generic, football] = await twoSports(day);
    const link = await slideshow(day);
    expect(await setSlideshowDivisions(day.auth, link.id, [football])).toEqual({ link, divisionIds: [football] });
    expect(await storedTicks(link.id)).toEqual([football]);
    const added = await footballDivision(day, "Late entry");
    expect(await storedTicks(link.id)).toEqual([football]);
    expect((await listTvScreens(day.auth, day.comp.id)).slideshow?.divisionIds).toEqual([football]);

    // A second choice replaces the first, in the competition's own order whatever order it was sent in, and a division named twice
    // counts once (so it cannot pass for covering every one). An upper-case id is the same division.
    expect((await setSlideshowDivisions(day.auth, link.id, [added, generic.toUpperCase()])).divisionIds).toEqual([generic, added]);
    expect((await setSlideshowDivisions(day.auth, link.id, [generic, generic, generic])).divisionIds).toEqual([generic]);
    // The same choice again changes nothing; null goes back to all.
    expect((await setSlideshowDivisions(day.auth, link.id, [generic])).divisionIds).toEqual([generic]);
    expect((await setSlideshowDivisions(day.auth, link.id, null)).divisionIds).toBeNull();
    expect(await storedTicks(link.id)).toBeNull();
  });

  it("a ticked division archived afterwards leaves the division list, and the ticks never widen to all", async () => {
    const day = await seedDay();
    const [, football] = await twoSports(day);
    const link = await slideshow(day);
    await setSlideshowDivisions(day.auth, link.id, [football]);
    await sql`update divisions set archived_at = now() where id = ${football}`;
    const screens = await listTvScreens(day.auth, day.comp.id);
    expect(screens.divisions.map((d) => d.id)).toEqual([day.comp.divisionId]);
    expect(screens.slideshow?.divisionIds, "still the choice that was made, never null (all)").toEqual([football]);
  });

  it("refuses an empty list, a division of another competition, an archived division, and ticks on a court link", async () => {
    const day = await seedDay();
    const [generic, football] = await twoSports(day);
    const archived = await footballDivision(day, "Withdrawn");
    await sql`update divisions set archived_at = now() where id = ${archived}`;
    const sibling = await seedCompetition(day.auth, "Sibling", [], { courts: [day.courts.c1], teams: ["Sib A", "Sib B"] });
    const stranger = await seedDay();
    const link = await slideshow(day);
    await setSlideshowDivisions(day.auth, link.id, [football]);
    const court = await courtLink(day, day.courts.c1);
    const wall = await wallLink(day);
    const cases: { name: string; linkId: string; ids: string[] | null }[] = [
      { name: "an empty list", linkId: link.id, ids: [] },
      { name: "another competition's division", linkId: link.id, ids: [generic, sibling.divisionId] },
      { name: "another organisation's division", linkId: link.id, ids: [stranger.comp.divisionId] },
      { name: "an archived division", linkId: link.id, ids: [generic, archived] },
      { name: "an unknown division", linkId: link.id, ids: [randomUUID()] },
      { name: "a string that is no id", linkId: link.id, ids: ["not-a-uuid"] },
      { name: "ticks on a court link", linkId: court.id, ids: [generic] },
      { name: "all (null) on a court link", linkId: court.id, ids: null },
      { name: "ticks on a wall link", linkId: wall.id, ids: [generic] },
    ];
    let checked = 0;
    for (const c of cases) {
      const before = await rowOf(c.linkId);
      await expect(setSlideshowDivisions(day.auth, c.linkId, c.ids), c.name).rejects.toMatchObject({ status: 422 });
      expect(await rowOf(c.linkId), `${c.name}: row unchanged`).toEqual(before);
      checked += 1;
    }
    expect(checked).toBe(9);

    // Another organisation's link is nothing to this session, and a revoked or unknown one is gone: 404, whatever the list says.
    const before = await rowOf(link.id);
    await expect(setSlideshowDivisions(stranger.auth, link.id, [stranger.comp.divisionId])).rejects.toMatchObject({ status: 404 });
    await expect(setSlideshowDivisions(stranger.auth, link.id, null)).rejects.toMatchObject({ status: 404 });
    await expect(setSlideshowDivisions(day.auth, randomUUID(), null)).rejects.toMatchObject({ status: 404 });
    await expect(setSlideshowDivisions(day.auth, "not-a-uuid", null)).rejects.toMatchObject({ status: 404 });
    expect(await rowOf(link.id)).toEqual(before);
    await revokeTvLink(day.auth, link.id);
    const revoked = await rowOf(link.id);
    await expect(setSlideshowDivisions(day.auth, link.id, [generic])).rejects.toMatchObject({ status: 404 });
    expect(await rowOf(link.id)).toEqual(revoked);
  });

  it("only an owner or admin session chooses: a viewer, an API key, a device link and a user-less session are 403, row unchanged", async () => {
    const day = await seedDay();
    const link = await slideshow(day);
    const before = await rowOf(link.id);
    const refused: AuthCtx[] = [
      { ...day.auth, role: "viewer" },
      { ...day.auth, via: "api_key", keyId: randomUUID() },
      { ...day.auth, via: "device_link", role: null },
      { ...day.auth, userId: null },
    ];
    for (const auth of refused) await expect(setSlideshowDivisions(auth, link.id, [day.comp.divisionId])).rejects.toMatchObject({ status: 403 });
    expect(refused.length).toBe(4);
    expect(await rowOf(link.id)).toEqual(before);
    await expect(setSlideshowDivisions({ ...day.auth, role: "admin" }, link.id, null)).resolves.toMatchObject({ divisionIds: null });
  });

  it("asking a court's, a wall's or an unknown link for its ticks is a 404, never an answer of all", async () => {
    const day = await seedDay();
    const ids = [(await courtLink(day, day.courts.c1)).id, (await wallLink(day)).id, randomUUID()];
    for (const id of ids) await expect(withTenant(day.orgId, (tx) => slideshowDivisionIds(tx, id))).rejects.toMatchObject({ status: 404 });
    expect(ids.length).toBe(3);
  });

  it("regenerate carries the ticks to the new code", async () => {
    const day = await seedDay();
    const [, football] = await twoSports(day);
    const link = await slideshow(day);
    await setSlideshowDivisions(day.auth, link.id, [football]);
    const fresh = await regenerateTvLink(day.auth, link.id);
    expect(fresh).toMatchObject({ kind: "slideshow", competitionId: day.comp.id, scoringQr: false });
    expect(fresh.code).not.toBe(link.code);
    expect(await storedTicks(fresh.id)).toEqual([football]);
    expect((await listTvScreens(day.auth, day.comp.id)).slideshow).toEqual({ link: fresh, divisionIds: [football] });
    // All stays all through a regenerate too.
    await setSlideshowDivisions(day.auth, fresh.id, null);
    expect(await storedTicks((await regenerateTvLink(day.auth, fresh.id)).id)).toBeNull();
  });
});

describe.skipIf(!HAS_DB)("a slideshow code before the channel ships", () => {
  const neutral = () => ({ ...unavailableCourtView(), ...unavailableWallView(), state: "unavailable" });

  it("opens nothing on the poll and the page, and never reaches the court's or the wall's reader; a court's code does", async () => {
    const day = await seedDay();
    await place(day, day.comp.fixtures[0]!.id, 0, day.courts.c1);
    const show = await slideshow(day);
    expect(await resolveTvCode(show.code), "premise: the code is live").toEqual(show);
    readers.court = 0;
    readers.wall = 0;
    const poll = await tvViewAnswer(new Request("https://test.local/api/tv/x/view"), show.code, at(0));
    expect(poll).toEqual({ view: neutral(), scoring: null, serverTime: at(0).toISOString() });
    expect(await tvPage(new Headers(), show.code, { now: at(0) })).toEqual({ kind: "unavailable" });
    expect(readers, "no reader was asked about a slideshow code").toEqual({ court: 0, wall: 0 });

    const court = await courtLink(day, day.courts.c1);
    expect((await tvPage(new Headers(), court.code, { now: at(0) })).kind).toBe("court");
    expect(readers.court, "the counter does see a court's read").toBeGreaterThan(0);
  });

  // Task 7 will have the reader answer a slideshow link. Until the page draws it, the page says unavailable and does not read the link
  // as a court's (which would throw: its view is not a court's).
  it("the page answers unavailable even when the reader hands it a slideshow link", async () => {
    const day = await seedDay();
    const show = await slideshow(day);
    vi.mocked(readTvAnswer).mockResolvedValueOnce({ answer: { view: neutral() as never, scoring: null, serverTime: at(0).toISOString() }, link: show });
    expect(await tvPage(new Headers(), show.code, { now: at(0) })).toEqual({ kind: "unavailable" });
  });
});
