// W6 double elimination, app PR B, Task 11 fix round 1 (I1): an "if needed" grand-final reset - its first grand final unsettled, so the row is scheduled with nobody seated -
// is labelled "If needed" on every public surface, not read as an ordinary upcoming match ("Winner of Grand final vs Loser of Grand final", "Scheduled", "0/1"). The ONE marker is
// `header.ifNeeded` (`isIfNeededReset`, lib/reset-row.ts). Driven through the real producer (Generate on a double elimination of four, reset on by default - T9) and the real consumers on
// Postgres, then the real renderers over what they emitted (the seam is proven by the builders' own output, never a typed header):
//   - the hub: the Matches card (`loadCompetitionHub` -> `MatchCard`), the "Upcoming" count, the Knockout rail chip (`KnockoutTab`);
//   - the public match page's document (`getPublicFixture` -> `matchCentre.header` -> `CourtCard`);
//   - /present's "Coming up" list, both builders (`buildPublicDivisionSlides`, `buildDivisionSlides` -> the channel's `UpNextScene`);
//   - the competition poster's draw model (`buildDrawModel`).
// The time the organiser sets on the reset (RB6-G8) is set by SQL and must survive on the card; the sequence flips the same row through its other forms (owed, not needed, and back to
// "if needed") and each reader must follow it - a marker that stuck, or one that never came back, fails here.
// Single-sport (badminton) on purpose: the row's forms are told by stored columns no sport reads, and the marker's builders sweep the whole registry in if-needed-header.test.ts.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: (...args: unknown[]) => unknown) => fn, revalidateTag: vi.fn(), revalidatePath: vi.fn() }));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn(async () => undefined) }));

import { sql } from "@/lib/db";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { hubBucketTotals } from "@/lib/hub-round-paging";
import { buildDrawModel } from "@/lib/poster-draw";
import { msgFor } from "@/lib/messages-i18n";
import { getDictionary, t } from "@/lib/i18n";
import { CompetitionHubDoc, type CompetitionHubDocT } from "../competition-hub-schema";
import { loadCompetitionHub } from "../competition-hub";
import { getPublicDivision, getPublicFixture } from "../data";
import { publicFixture } from "@/server/usecases/public";
import { buildDivisionSlides, buildPublicDivisionSlides } from "@/server/slideshow-data";
import { UpNextScene } from "@/components/tv/channel/up-next-scene";
import { elements } from "@/components/tv/channel/__tests__/_markup";
import { channelWords } from "@/server/slideshow-labels";
import { CourtCard } from "@/components/public-site/match-centre/court-card";
import { MatchCard } from "@/components/public-site/matches-hub/match-card";
import { KnockoutTab } from "@/components/public-site/matches-hub/knockout-tab";
import { Schedule } from "@/components/public-site/schedule";
import EmbedWidgetPage from "@/app/embed/divisions/[id]/[widget]/page";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

async function rig() {
  const m = builtinModules.find((x) => x.key === "badminton")!;
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 if needed " + suffix, visibility: "public", branding: {} });
  const variant = Object.keys(m.variants)[0]!;
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + suffix,
    sport_key: "badminton",
    variant_key: variant,
    config: m.variants[variant] as Record<string, unknown>,
  });
  const entrants = await createEntrants(
    auth,
    division.id,
    Array.from({ length: 4 }, (_, i) => ({ kind: m.entrantModel?.defaultKind ?? "individual", display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never,
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "Finals", config: {}, progression: null });
  await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, division.id);
  const [org] = await sql<{ slug: string }[]>`select slug from organizations where id = ${auth.orgId}`;
  const [reset] = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${stage!.id} and ext_key = 'gf-reset'`;
  expect(reset, "premise: the generated division holds the reset row").toBeDefined();
  return { auth, comp, division, stageId: stage!.id, orgSlug: org!.slug, resetId: reset!.id, entrants };
}

type Rig = Awaited<ReturnType<typeof rig>>;
const FORMS = {
  ifNeeded: (id: string) => sql`update fixtures set status = 'scheduled', outcome = null, home_entrant_id = null, away_entrant_id = null where id = ${id}`,
  owed: (id: string, r: Rig) =>
    sql`update fixtures set status = 'scheduled', outcome = null, home_entrant_id = ${r.entrants[0]!.id}, away_entrant_id = ${r.entrants[1]!.id} where id = ${id}`,
  notNeeded: (id: string) => sql`update fixtures set status = 'abandoned', outcome = null, home_entrant_id = null, away_entrant_id = null where id = ${id}`,
};

/** Everything a spectator reads about the reset, from every surface, off the real builders' output. */
async function read(r: Rig) {
  const hub: CompetitionHubDocT = CompetitionHubDoc.parse(await loadCompetitionHub(r.orgSlug, r.comp.slug, new Date(), { uncached: true }));
  const card = hub.matches.find((x) => x.fixtureId === r.resetId) ?? null;
  const dict = await getDictionary("en", "public");
  const cardHtml = card === null ? null : renderToStaticMarkup(createElement(MatchCard, { match: card, dict, locale: "en", now: Date.now() }));
  const railHtml = renderToStaticMarkup(createElement(KnockoutTab, { doc: hub, dict, locale: "en", now: Date.now() }));

  const page = await getPublicFixture(r.orgSlug, r.comp.slug, r.division.slug, r.resetId);
  // A stored void line (the reset nobody owes) has no public page: `getPublicFixture` answers null, as the route's 404.
  const courtHtml = page === null ? null : renderToStaticMarkup(createElement(CourtCard, { header: page.matchCentre.header, dict }));

  const data = await getPublicDivision(r.orgSlug, r.comp.slug, r.division.slug);
  // The screen: every Up next scene the builder made, drawn by the channel's own scene in the English words.
  const slideHtml = (slides: Awaited<ReturnType<typeof buildPublicDivisionSlides>>) =>
    slides
      .flatMap((slide) => (slide.kind === "fixtures" && slide.scene === "upnext" ? [slide] : []))
      .map((slide) => renderToStaticMarkup(createElement(UpNextScene, { slide, words: channelWords("en"), locale: "en", timeZone: "UTC" })))
      .join("");
  const publicSlides = await buildPublicDivisionSlides({ ...data!, orgLocale: data!.org.default_locale });
  const boardSlides = await buildDivisionSlides(r.auth, r.division.id, "Open");
  const comingUp = (slides: typeof publicSlides) => slides.filter((s) => s.kind === "fixtures" && s.title.toLowerCase().includes("coming"));
  const items = (slides: typeof publicSlides) => comingUp(slides).flatMap((s) => (s.kind === "fixtures" ? s.items : []));

  const lookup = (k: Parameters<typeof msgFor>[1], v?: Record<string, string | number>) => msgFor("en", k, v);
  const draw = buildDrawModel(
    { stages: data!.stages, pools: data!.pools, fixtures: data!.fixtures, entrantNames: Object.fromEntries(data!.entrants.map((e) => [e.id, e.display_name])), poolText: (k) => k },
    lookup,
  );
  const drawRow = draw.flatMap((g) => g.pools.flatMap((p) => p.rounds.flatMap((rd) => rd.fixtures))).find((f) => f.id === r.resetId) ?? null;

  return { hub, card, cardHtml, railHtml, page, courtHtml, publicItems: items(publicSlides), boardItems: items(boardSlides), publicSlideHtml: slideHtml(comingUp(publicSlides)), boardSlideHtml: slideHtml(comingUp(boardSlides)), drawRow, dict };
}
const has = (html: string | null, testid: string) => html !== null && html.includes(`data-testid="${testid}"`);
/** The match page's header, with the premise that the page exists (the reset is a match, not the void line). */
const headerOf = (s: { page: Awaited<ReturnType<typeof getPublicFixture>> }) => {
  expect(s.page, "premise: the reset has a public match page").not.toBeNull();
  return s.page!.matchCentre.header;
};

describe.runIf(HAS_DB)("W6 T11 fix round 1 (I1) - every public surface labels an 'if needed' reset", () => {
  it("if needed: the card, the rail chip, the match page, /present's list (both builders) and the poster draw all say so - and the time the organiser set stays", async () => {
    const r = await rig();
    const at = new Date(Date.now() + 2 * 86_400_000);
    at.setUTCHours(15, 30, 0, 0);
    await sql`update fixtures set scheduled_at = ${at.toISOString()} where id = ${r.resetId}`;
    const s = await read(r);

    // Premise: the stored row is the "if needed" form, by the rulebook's own columns.
    const [row] = await sql<{ status: string; outcome: unknown; home_entrant_id: string | null; away_entrant_id: string | null }[]>`select status, outcome, home_entrant_id, away_entrant_id from fixtures where id = ${r.resetId}`;
    expect([row!.status, row!.outcome, row!.home_entrant_id, row!.away_entrant_id], "premise: scheduled, no outcome, nobody seated").toEqual(["scheduled", null, null, null]);

    // 1. The hub's Matches card.
    expect(s.card, "the reset is a hub card").not.toBeNull();
    expect(s.card!.header.ifNeeded).toBe(true);
    expect(s.card!.bucket, "still an upcoming match").toBe("upcoming");
    expect(Date.parse(s.card!.scheduledAt!), "the time the organiser set is on the card").toBe(at.getTime());
    expect(has(s.cardHtml, "mh-match-if-needed"), "the card reads the word").toBe(true);
    expect(s.cardHtml, "no slot label").not.toMatch(/Winner of|Loser of/);
    const marked = s.hub.matches.filter((x) => x.header.ifNeeded === true).map((x) => x.fixtureId);
    expect(marked, "no other card is marked").toEqual([r.resetId]);
    // The "Upcoming" count: counted, marked (the decision). Expected from the rows, not from the builder: every scheduled, non-void
    // line, less those with no time AND a seat nobody is in (#142, owner 2026-12-13; a 4-field bracket has no bye line).
    const scheduled = (await sql<{ id: string }[]>`select id from fixtures where division_id = ${r.division.id} and status = 'scheduled'`).map((x) => x.id);
    const listed = (await sql<{ id: string }[]>`select id from fixtures where division_id = ${r.division.id} and status = 'scheduled'
      and (scheduled_at is not null or (home_entrant_id is not null and away_entrant_id is not null))`).map((x) => x.id);
    expect(listed, "premise: the reset has a time, so it is listed").toContain(r.resetId);
    expect(listed.length, "premise: the untimed waiting lines are left out").toBeLessThan(scheduled.length);
    expect(hubBucketTotals({ matches: s.hub.matches }).upcoming, "the reset is counted in Upcoming").toBe(listed.length);
    // 2. The Knockout rail chip.
    expect(has(s.railHtml, "knockout-round-if-needed"), "the rail chip reads the word").toBe(true);
    expect((s.railHtml.match(/data-testid="knockout-round-if-needed"/g) ?? []).length, "exactly one chip").toBe(1);
    // 3. The match page's document and court card.
    expect(headerOf(s).ifNeeded).toBe(true);
    expect(headerOf(s).status, "the status stays scheduled").toBe("scheduled");
    expect(headerOf(s).statusLine?.key, "and the time stays: 'Starts ...'").toBe("matchCentre.status.startsAt");
    expect(has(s.courtHtml, "mc-if-needed")).toBe(true);
    expect(has(s.courtHtml, "mc-result-chip"), "no 'Scheduled' chip").toBe(false);
    expect(s.courtHtml).not.toMatch(/Winner of|Loser of/);
    // 4. /present's "Coming up" list, from both builders.
    for (const [which, items, html] of [["public", s.publicItems, s.publicSlideHtml], ["board", s.boardItems, s.boardSlideHtml]] as const) {
      expect(items.length, `${which}: anti-vacuity: the list has rows`).toBeGreaterThan(1);
      expect(items.filter((x) => x.ifNeeded === true).length, `${which}: exactly the reset's row is marked`).toBe(1);
      expect(has(html, "slide-row-if-needed"), `${which}: the slide reads the word`).toBe(true);
      // The list holds other waiting lines (GF1's own slot labels read "Winner of ..."), so the reset's ROW is the unit: no slot label in it.
      const resetRow = elements(html, "tvc-up-row").find((row) => row.includes('data-testid="slide-row-if-needed"'));
      expect(resetRow, `${which}: the marked row is in the markup`).toBeDefined();
      expect(resetRow, `${which}: no slot label in the reset's row`).not.toMatch(/Winner of|Loser of/);
      expect(resetRow, `${which}: no 'Scheduled' word in it`).not.toContain(channelWords("en").status.scheduled);
    }
    // 5. The poster's draw model.
    expect(s.drawRow, "the reset has a row in the draw").not.toBeNull();
    expect(s.drawRow).toEqual({ id: r.resetId, home: "If needed", away: "", ifNeeded: true });
    expect(await t(s.dict, "matchCentre.status.ifNeeded"), "the public word").toBe("If needed");
  }, 240_000);

  it("the sequence: owed -> an ordinary match everywhere; not needed -> no card at all; back to if needed -> the marker returns on every surface", async () => {
    const r = await rig();
    // "Coming up" holds six of this draw's seven lines, earliest first: the reset's time puts it among them, in every form.
    await sql`update fixtures set scheduled_at = ${new Date(Date.UTC(2030, 5, 1, 15, 30)).toISOString()} where id = ${r.resetId}`;
    await FORMS.owed(r.resetId, r);
    const owed = await read(r);
    expect([owed.publicItems, owed.boardItems].map((l) => l.filter((x) => x.round === 10).length), "premise: both lists hold the reset's row").toEqual([1, 1]);
    expect(owed.card, "premise: an owed reset is a card").not.toBeNull();
    expect(owed.card!.header.ifNeeded, "owed: no marker").toBeUndefined();
    expect(has(owed.cardHtml, "mh-match-if-needed"), "owed: the card is ordinary").toBe(false);
    expect(has(owed.cardHtml, "mh-match-side-0"), "owed: it has its two sides").toBe(true);
    expect(has(owed.railHtml, "knockout-round-if-needed"), "owed: the chip keeps its count").toBe(false);
    expect(headerOf(owed).ifNeeded, "owed: the page has no marker").toBeUndefined();
    expect(has(owed.courtHtml, "mc-result-chip"), "owed: 'Scheduled' is back").toBe(true);
    expect([...owed.publicItems, ...owed.boardItems].filter((x) => x.ifNeeded !== undefined), "owed: no list row is marked").toEqual([]);
    expect(owed.drawRow, "owed: the poster prints the two names (the seats FORMS.owed wrote: entrants 0 and 1)").toEqual({ id: r.resetId, home: r.entrants[0]!.display_name, away: r.entrants[1]!.display_name });

    await FORMS.notNeeded(r.resetId);
    const gone = await read(r);
    expect(gone.page, "not needed: the void line has no match page (a 404)").toBeNull();
    expect(gone.card, "not needed: no hub card").toBeNull();
    expect(gone.hub.matches.filter((x) => x.header.ifNeeded === true), "not needed: nothing is marked").toEqual([]);
    expect(has(gone.railHtml, "knockout-round-if-needed"), "not needed: no chip").toBe(false);
    expect([...gone.publicItems, ...gone.boardItems].filter((x) => x.ifNeeded !== undefined), "not needed: no list row is marked").toEqual([]);
    expect(gone.drawRow, "not needed: the poster prints no row for it").toBeNull();

    await FORMS.ifNeeded(r.resetId);
    const back = await read(r);
    expect(back.card!.header.ifNeeded, "back to if needed: the marker is back").toBe(true);
    expect(has(back.cardHtml, "mh-match-if-needed")).toBe(true);
    expect(has(back.railHtml, "knockout-round-if-needed")).toBe(true);
    expect(headerOf(back).ifNeeded).toBe(true);
    expect([...back.publicItems, ...back.boardItems].filter((x) => x.ifNeeded === true).length, "both lists mark it again").toBe(2);
    expect(back.drawRow?.ifNeeded).toBe(true);
  }, 240_000);
});

// Fix round 2 (I1): the match page's 15 s POLL (`publicFixture`, `usecases/public.ts`) builds its own `match_centre` from its own select, and `use-live-fixture` replaces the first paint with it,
// so a poll whose header lacks the marker turns "If needed" back into "Scheduled" + the two slot labels after 15 s. Driven through the real loader on Postgres, never a typed header.
describe.runIf(HAS_DB)("W6 T11 fix round 2 (I1) - the match page's live poll keeps 'If needed'", () => {
  type Poll = { match_centre: { header: { ifNeeded?: true; status: string } } } & Record<string, unknown>;
  const poll = async (id: string) => (await publicFixture(id)) as Poll;

  it("an if-needed reset's poll carries header.ifNeeded; GF1 and an owed reset do not; the poll's body does not grow an ext_key; and it follows the reset back to if needed", async () => {
    const r = await rig();
    const [gf1] = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${r.stageId} and ext_key = 'gf'`;
    expect(gf1, "premise: the generated bracket holds GF1 (a normal grand-final fixture)").toBeDefined();

    const ifNeeded = await poll(r.resetId);
    expect(ifNeeded.match_centre.header.status, "premise: the reset is scheduled").toBe("scheduled");
    expect(ifNeeded.match_centre.header.ifNeeded, "the poll marks the reset").toBe(true);
    expect(Object.keys(ifNeeded), "the poll's documented body is unchanged: no ext_key on it").not.toContain("ext_key");

    // The differential: the same loader over a normal grand-final fixture (scheduled, unseated, ext_key 'gf') carries no marker.
    const gf = await poll(gf1!.id);
    expect(gf.match_centre.header.status, "premise: GF1 is scheduled and unseated, the same shape as the reset").toBe("scheduled");
    expect(gf.match_centre.header.ifNeeded, "GF1 is not the reset").toBeUndefined();

    await FORMS.owed(r.resetId, r);
    expect((await poll(r.resetId)).match_centre.header.ifNeeded, "owed: an ordinary scheduled match").toBeUndefined();
    await FORMS.ifNeeded(r.resetId);
    expect((await poll(r.resetId)).match_centre.header.ifNeeded, "back to if needed: the marker returns").toBe(true);

    // The poll and the first paint agree (what the hook swaps in is what the page was served).
    const page = await getPublicFixture(r.orgSlug, r.comp.slug, r.division.slug, r.resetId);
    expect(page!.matchCentre.header.ifNeeded).toBe((await poll(r.resetId)).match_centre.header.ifNeeded);
  }, 240_000);
});

// Task 16 fix round 2 (T27; the e2e X-DE-11 red): the EMBED schedule widget - the real page, rendered fresh against Postgres - follows the reset through its forms. A fresh render is
// what the route makes once its ISR window turns over (the window itself is pinned in embed/.../page-schedule-copy.test.ts and read off a real server by the e2e): the red was a CACHED
// render served inside that window, never the widget's filter. Driven through the real producer (Generate) and the real loader (`embedDivisionData`), the form written by SQL as above.
describe.runIf(HAS_DB)("W6 task 16 fix round 2 - the embed schedule widget lists the reset only while it is a match", () => {
  /** Every element of the page's tree, so the page's own `Schedule` is found whatever wraps it. */
  function elementsOf(node: unknown, out: ReactElement[] = []): ReactElement[] {
    if (Array.isArray(node)) {
      for (const n of node) elementsOf(n, out);
      return out;
    }
    if (!isValidElement(node)) return out;
    out.push(node);
    elementsOf((node.props as { children?: unknown }).children, out);
    return out;
  }
  const embedRows = async (r: Rig) => {
    const root = await EmbedWidgetPage({ params: Promise.resolve({ id: r.division.id, widget: "schedule" }) });
    const schedules = elementsOf(root).filter((el) => el.type === Schedule);
    expect(schedules, "the embed draws one Schedule").toHaveLength(1);
    const html = renderToStaticMarkup(schedules[0]!);
    const links = (html.match(/href="[^"]*\/fixtures\/[0-9a-f-]{36}"/g) ?? []).length;
    return { resetRows: html.split(`/fixtures/${r.resetId}"`).length - 1, links, html };
  };

  it("if needed -> owed -> not needed -> if needed: one row, one row, none, one - and the other matches stay listed throughout", async () => {
    const r = await rig();
    const forms = [
      ["if needed", () => FORMS.ifNeeded(r.resetId), 1],
      ["owed", () => FORMS.owed(r.resetId, r), 1],
      ["not needed", () => FORMS.notNeeded(r.resetId), 0],
      ["back to if needed", () => FORMS.ifNeeded(r.resetId), 1],
    ] as const;
    // Every row of the four-draw's double elimination the SQL has not rewritten: the same set on every read, so the void's absence is the reset's alone.
    const [{ n }] = await sql<{ n: string }[]>`select count(*)::text as n from fixtures where division_id = ${r.division.id}`;
    const rowsInDivision = Number(n);
    expect(rowsInDivision, "premise: the division holds a bracket's worth of rows").toBeGreaterThan(4);
    let checked = 0;
    for (const [name, write, want] of forms) {
      await write();
      const seen = await embedRows(r);
      expect(seen.resetRows, `${name}: rows for the reset on the embed`).toBe(want);
      expect(seen.links, `${name}: every other row is listed (the reset is the one that moves)`).toBe(rowsInDivision - 1 + want);
      if (name === "if needed") expect(seen.html, "the word, never the slot labels").toContain("If needed");
      checked++;
    }
    expect(checked, "anti-vacuity: every form was read").toBe(forms.length);
  }, 240_000);
});
