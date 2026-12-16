// What each division has to show on the hall TV channel (`server/tv/channel/deck.ts`, over the two slide builders). Every
// expected value comes from the stored rows (fixtures, courts, entrants) or from the public table's own rule
// (`divisionQualification`), never from the builder under test. Every write goes through the real usecases.
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn(async () => undefined) }));

import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { buildTemplateStages } from "@/lib/format-templates";
import { getDictionary } from "@/lib/i18n";
import { t } from "@/lib/i18n-runtime";
import { msgFor } from "@/lib/messages-i18n";
import type { MessageKey } from "@/lib/messages";
import type { AuthCtx } from "@/server/api-v1/auth";
import { resolveModule } from "@/server/engine-db/registry";
import { declaredVariant } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { playBadminton, post } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { getPublicDivision } from "@/server/public-site/data";
import { divisionQualification, qualificationFixtures } from "@/server/public-site/division-qualification";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { startDivision } from "@/server/usecases/schedule";
import { completeStage, createStages, generateStageFixtures, getStandings, issueChallenge } from "@/server/usecases/stages";
import { withdrawEntrantCascade } from "@/server/usecases/withdrawal";
import { truthRig } from "@/server/usecases/__tests__/_americano-truth-rig";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { cutLineOf, finishTimesOf, organiserDeck, publicDeck, type DivisionDeck } from "@/server/tv/channel/deck";
import { RESULT_ROWS, UP_NEXT_ROWS, buildPublicDivisionSlides, type BoardScope, type FixtureSlideItem, type Slide } from "@/server/slideshow-data";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

interface Rig {
  auth: AuthCtx;
  scope: BoardScope;
  orgSlug: string;
  compSlug: string;
  division: { id: string; name: string; sport_key: string; status: string };
  stageIds: string[];
}

const VARIANT: Record<string, string> = { badminton: "bwf", football: "11-a-side" };

/** A division built through the real usecases. `template` null: no stage at all. A league_ko / groups_ko gets its knockout as
 *  a second stage (drawn later by nobody: only the cut its progression declares matters here). */
async function rig(o: {
  sport?: "badminton" | "football";
  entrants?: number;
  template?: "league" | "league_ko" | "groups_ko" | "knockout" | "swiss" | "ladder" | null;
  qualified?: number;
  poolCount?: number;
  visibility?: "public" | "private";
  start?: boolean;
  locale?: string;
} = {}): Promise<Rig> {
  const sport = o.sport ?? "badminton";
  const { auth } = await seedOrg("pro");
  if (o.locale !== undefined) await sql`update organizations set default_locale = ${o.locale} where id = ${auth.orgId}`;
  const [org] = await sql<{ slug: string }[]>`select slug from organizations where id = ${auth.orgId}`;
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Deck " + randomUUID().slice(0, 6), visibility: o.visibility ?? "public", branding: {} });
  const variant = declaredVariant(sport, VARIANT[sport]!);
  const module_ = builtinModules.find((m) => m.key === sport)!;
  const div = await createDivision(auth, comp.id, { name: "Open", slug: "open", sport_key: sport, variant_key: variant, config: module_.variants[variant] as Record<string, unknown> });
  const kind = module_.entrantModel?.defaultKind ?? "individual";
  await createEntrants(auth, div.id, Array.from({ length: o.entrants ?? 4 }, (_, i) => ({ kind, display_name: `Zed ${String(i + 1).padStart(2, "0")}`, seed: i + 1, members: [] })));
  const stageIds: string[] = [];
  const template = o.template === undefined ? "league" : o.template;
  if (template !== null) {
    const drafts = buildTemplateStages(template, { qualified: o.qualified ?? 2, poolCount: o.poolCount ?? 2, swissRounds: 3, legs: 1 });
    const stages = await createStages(
      auth,
      div.id,
      drafts.map((d, i) => ({ seq: i + 1, kind: d.kind, name: d.name, config: d.config, progression: d.progression === null ? null : { ...d.progression, timing: "setup" } })) as never,
    );
    stageIds.push(...[...stages].sort((a, b) => a.seq - b.seq).map((s) => s.id));
    await generateStageFixtures(auth, stageIds[0]!);
    if (o.start ?? true) await startDivision(auth, div.id);
  }
  const [row] = await sql<{ id: string; name: string; sport_key: string; status: string }[]>`select id, name, sport_key, status from divisions where id = ${div.id}`;
  return { auth, scope: { orgId: auth.orgId }, orgSlug: org!.slug, compSlug: comp.slug, division: row!, stageIds };
}

const freshDivision = async (r: Rig) =>
  (await sql<{ id: string; name: string; sport_key: string; status: string }[]>`select id, name, sport_key, status from divisions where id = ${r.division.id}`)[0]!;

const organiser = async (r: Rig, opts: Partial<Parameters<typeof organiserDeck>[2]> = {}): Promise<DivisionDeck> =>
  organiserDeck(r.scope, await freshDivision(r), { timeZone: "Europe/London", ...opts });

async function publicData(r: Rig) {
  const data = await getPublicDivision(r.orgSlug, r.compSlug, "open");
  if (!data) throw new Error("rig: the public read answers nothing");
  return data;
}

async function publicOf(r: Rig, locale: "en" | "es" = "en"): Promise<DivisionDeck> {
  const data = await publicData(r);
  return publicDeck(data, { locale, finishedAt: await finishTimesOf(data.fixtures.map((f) => f.id)) });
}

interface Line { id: string; home: string; away: string; home_entrant_id: string; away_entrant_id: string; status: string; scheduled_at: Date | null }

/** The division's seated matches in round order, named as the entrants are stored. */
const lines = (divisionId: string) =>
  sql<Line[]>`
    select f.id, h.display_name as home, a.display_name as away, f.home_entrant_id, f.away_entrant_id, f.status, f.scheduled_at
      from fixtures f
      join entrants h on h.id = f.home_entrant_id
      join entrants a on a.id = f.away_entrant_id
     where f.division_id = ${divisionId}
     order by f.round_no, f.seq_in_round, f.id`;

const pair = (x: { home: string; away: string }) => `${x.home} v ${x.away}`;

const itemsOf = (slides: readonly Slide[], scene: "results" | "upnext"): FixtureSlideItem[] =>
  slides.flatMap((s) => (s.kind === "fixtures" && s.scene === scene ? s.items : []));

const keysOf = (slides: readonly Slide[]) => slides.map((s) => s.key);

/** Take a match's result back: every live event, newest first, as a scorer's Undo does. */
async function undecide(auth: AuthCtx, fixtureId: string): Promise<void> {
  const live = await sql<{ id: string }[]>`
    select e.id from score_events e
     where e.fixture_id = ${fixtureId} and e.type <> 'core.void'
       and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
     order by e.seq desc`;
  expect(live.length, "rig: the match holds events to take back").toBeGreaterThan(0);
  for (const e of live) await post(auth, fixtureId, "core.void", { event_id: e.id });
}

/** One decided result in the sport's own words. */
async function decide(auth: AuthCtx, sport: "badminton" | "football", line: Line): Promise<void> {
  if (sport === "badminton") {
    await playBadminton(auth, line.id, true);
    return;
  }
  await post(auth, line.id, "core.start");
  await post(auth, line.id, "football.goal", { by: line.home_entrant_id });
  await post(auth, line.id, "football.period", { phase: "HT" });
  await post(auth, line.id, "football.period", { phase: "FT" });
}

describe.skipIf(!HAS_DB)("a division's deck: the empty case first", () => {
  it("a division with no stages has no slides, no crown and has not started", async () => {
    const r = await rig({ template: null });
    expect(await organiser(r)).toEqual({
      divisionId: r.division.id, divisionName: "Open", sportKey: "badminton", timeZone: "Europe/London",
      started: false, firstStartsAt: null, slides: [], crown: null,
    });
    const data = await publicData(r);
    expect(await publicDeck(data, { locale: "en", finishedAt: await finishTimesOf([]) })).toEqual({
      divisionId: r.division.id, divisionName: "Open", sportKey: "badminton", timeZone: data.tz,
      started: false, firstStartsAt: null, slides: [], crown: null,
    });
    expect((await finishTimesOf([])).size).toBe(0);
  }, 120_000);

  it("works with an org id alone on a private competition, and answers nothing of another org's", async () => {
    const r = await rig({ visibility: "private" });
    const deck = await organiserDeck({ orgId: r.auth.orgId }, r.division, { timeZone: "UTC" });
    expect(keysOf(deck.slides)).toEqual([`table:${r.stageIds[0]}:-:1`, "upnext"]);
    const other = await seedOrg("pro");
    await expect(organiserDeck({ orgId: other.auth.orgId }, r.division, { timeZone: "UTC" })).rejects.toThrow("division not found");
  }, 120_000);
});

describe.skipIf(!HAS_DB)("results and up next", () => {
  it("results are newest first by finish time, at most 5", async () => {
    const r = await rig({ entrants: 5 });
    const all = await lines(r.division.id);
    expect(all.length, "rig: a league of five is ten matches").toBe(10);
    const base = Date.UTC(2030, 0, 1, 18, 0, 0);
    // Seven results, each finishing a minute BEFORE the one drawn before it: newest by finish is the opposite of round order.
    for (const [i, line] of all.slice(0, 7).entries()) {
      await playBadminton(r.auth, line.id, true);
      await sql`update fixtures set finished_at = ${new Date(base - i * 60_000)} where id = ${line.id}`;
    }
    const want = (await sql<{ id: string }[]>`
      select id from fixtures where division_id = ${r.division.id} and status = 'decided' order by finished_at desc limit 5`).map((f) => pair(all.find((l) => l.id === f.id)!));
    expect(want, "premise: the newest five are the first five drawn, in that order").toEqual(all.slice(0, 5).map(pair));
    for (const [who, deck] of [["organiser", await organiser(r)], ["public", await publicOf(r)]] as const) {
      expect(itemsOf(deck.slides, "results").map(pair), who).toEqual(want);
      expect(deck.slides.filter((s) => s.key === "results").length, `${who}: one results turn`).toBe(1);
    }
    // The public builder given NO finish times (the old Present pages, until they go): the later of the draw first.
    const undated = await buildPublicDivisionSlides({ ...(await publicData(r)), orgLocale: "en" });
    expect(itemsOf(undated, "results").map(pair), "no finish times").toEqual(all.slice(2, 7).reverse().map(pair));
    expect(RESULT_ROWS).toBe(5);
  }, 180_000);

  it("up next is earliest scheduled first, untimed last, at most 6, each with its time and court", async () => {
    const r = await rig({ entrants: 5 });
    const all = await lines(r.division.id);
    expect(all.length, "rig: ten matches to play").toBe(10);
    const [venue] = await sql<{ id: string }[]>`insert into venues (org_id, name) values (${r.auth.orgId}, 'Hall') returning id`;
    const [court] = await sql<{ id: string }[]>`insert into courts (venue_id, org_id, name) values (${venue!.id}, ${r.auth.orgId}, 'Court 7') returning id`;
    const base = Date.UTC(2030, 0, 1, 9, 0, 0);
    // The last four drawn are the only timed ones, the very last earliest; two of them are on a court.
    for (const [i, line] of [...all].reverse().slice(0, 4).entries()) {
      await sql`update fixtures set scheduled_at = ${new Date(base + i * 3_600_000)} where id = ${line.id}`;
      if (i < 2) await sql`update fixtures set court_id = ${court!.id}, venue_id = ${venue!.id} where id = ${line.id}`;
    }
    const stored = await sql<{ id: string; scheduled_at: Date | null; court: string | null }[]>`
      select f.id, f.scheduled_at, c.name as court from fixtures f left join courts c on c.id = f.court_id
       where f.division_id = ${r.division.id} and f.status = 'scheduled'
       order by f.scheduled_at asc nulls last, f.round_no, f.seq_in_round, f.id`;
    const rows = (list: readonly (typeof stored)[number][]) =>
      list.map((f) => ({ match: pair(all.find((l) => l.id === f.id)!), at: f.scheduled_at?.toISOString(), court: f.court ?? undefined }));
    const want = rows(stored.slice(0, 6));
    expect(want.filter((w) => w.at !== undefined).length, "premise: four timed rows lead").toBe(4);
    expect(want.filter((w) => w.at === undefined).length, "premise: two untimed rows follow").toBe(2);
    expect(want.filter((w) => w.court === "Court 7").length, "premise: two rows name the court").toBe(2);
    const shown = (slides: readonly Slide[]) => itemsOf(slides, "upnext").map((i) => ({ match: pair(i), at: i.at, court: i.court }));
    expect(shown((await organiser(r)).slides), "organiser").toEqual(want);
    expect(shown((await publicOf(r)).slides), "public").toEqual(want);
    expect(UP_NEXT_ROWS).toBe(6);

    // `upNextOnly` picks BEFORE the cap, and is asked in ISO strings.
    const asked: (string | null)[] = [];
    const filtered = await organiser(r, { upNextOnly: (f) => { asked.push(f.scheduled_at); return f.id !== stored[0]!.id; } });
    expect(shown(filtered.slides)).toEqual(rows(stored.slice(1, 7)));
    expect(asked.length, "every scheduled match was asked about").toBe(10);
    expect(asked.filter((a) => a !== null).sort()).toEqual(stored.flatMap((f) => (f.scheduled_at ? [f.scheduled_at.toISOString()] : [])).sort());
    // Nothing left to pick: no up next turn at all.
    const none = await organiser(r, { upNextOnly: () => false });
    expect(keysOf(none.slides)).not.toContain("upnext");
  }, 180_000);

  it.each(["badminton", "football"] as const)("voiding a result takes it out of results and puts the match back in up next (%s)", async (sport) => {
    const r = await rig({ sport, entrants: 4 });
    const target = (await lines(r.division.id))[0]!;
    await sql`update fixtures set scheduled_at = ${new Date(Date.UTC(2030, 0, 1, 9, 0, 0))} where id = ${target.id}`;
    const read = async () => [["organiser", await organiser(r)], ["public", await publicOf(r)]] as const;

    for (const [who, deck] of await read()) {
      expect(itemsOf(deck.slides, "upnext").map(pair)[0], `${who}: before`).toBe(pair(target));
      expect(keysOf(deck.slides), `${who}: no results yet`).not.toContain("results");
    }
    await decide(r.auth, sport, target);
    for (const [who, deck] of await read()) {
      expect(itemsOf(deck.slides, "results").map(pair), `${who}: decided`).toEqual([pair(target)]);
      expect(itemsOf(deck.slides, "upnext").map(pair), `${who}: decided, not up next`).not.toContain(pair(target));
    }
    await undecide(r.auth, target.id);
    expect((await lines(r.division.id))[0]!.status, "premise: the void reopened the match").toBe("scheduled");
    for (const [who, deck] of await read()) {
      expect(keysOf(deck.slides), `${who}: voided, no results turn`).not.toContain("results");
      expect(itemsOf(deck.slides, "upnext").map(pair)[0], `${who}: voided, up next again`).toBe(pair(target));
    }
  }, 180_000);

  it("untimed matches follow the draw: the earlier stage's first, whatever the later stage's rounds are numbered", async () => {
    const r = await rig({ template: "groups_ko", entrants: 8, poolCount: 2, qualified: 4 });
    await generateStageFixtures(r.auth, r.stageIds[1]!);
    const stored = await sql<{ stage_id: string; round_no: number }[]>`
      select stage_id, round_no from fixtures where division_id = ${r.division.id} and status = 'scheduled' and scheduled_at is null`;
    expect(stored.filter((f) => f.stage_id === r.stageIds[0]).length, "premise: more group matches than rows").toBeGreaterThan(UP_NEXT_ROWS);
    expect(stored.filter((f) => f.stage_id === r.stageIds[1] && f.round_no === 1).length, "premise: the knockout is drawn, from round 1").toBeGreaterThan(0);
    for (const [who, deck] of [["organiser", await organiser(r)], ["public", await publicOf(r)]] as const) {
      const rows = itemsOf(deck.slides, "upnext");
      expect(rows.length, who).toBe(UP_NEXT_ROWS);
      expect(rows.filter((x) => !x.home.startsWith("Zed") || !x.away.startsWith("Zed")), `${who}: only group matches`).toEqual([]);
    }
  }, 180_000);

});

describe.skipIf(!HAS_DB)("has the division started, and when is its first match", () => {
  it("not started until its status says so or a match is in play or finished; the first start is the earliest live time", async () => {
    const r = await rig({ entrants: 4, start: false });
    const all = await lines(r.division.id);
    const early = new Date(Date.UTC(2030, 0, 1, 8, 0, 0));
    const cancelled = new Date(Date.UTC(2030, 0, 1, 7, 0, 0));
    await sql`update fixtures set scheduled_at = ${early} where id = ${all[3]!.id}`;
    await sql`update fixtures set scheduled_at = ${new Date(early.getTime() + 3_600_000)} where id = ${all[0]!.id}`;
    await sql`update fixtures set scheduled_at = ${cancelled}, status = 'cancelled' where id = ${all[1]!.id}`;
    const before = await organiser(r);
    expect(["active", "completed"], "premise: the division is not started").not.toContain((await freshDivision(r)).status);
    expect([before.started, before.firstStartsAt]).toEqual([false, early.toISOString()]);

    // D2: any match in play or finished starts it, whatever the status says. Raw rows: no door scores an unstarted division.
    let checked = 0;
    for (const [status, started] of [["in_play", true], ["decided", true], ["finalized", true], ["forfeited", true], ["needs_decision", true], ["cancelled", false], ["scheduled", false]] as const) {
      await sql`update fixtures set status = ${status} where id = ${all[2]!.id}`;
      expect((await organiser(r)).started, status).toBe(started);
      checked++;
    }
    expect(checked).toBe(7);
    // And the status alone is enough.
    for (const status of ["active", "completed"]) {
      await sql`update divisions set status = ${status} where id = ${r.division.id}`;
      expect((await organiser(r)).started, status).toBe(true);
    }
  }, 120_000);
});

describe("the cut line's two display rules are the public table's", () => {
  const view = (cutIndex: number) => ({ table: { cutIndex } });
  const rows = (n: number, level: boolean) =>
    Array.from({ length: n }, (_, i) => ({ entrantId: `e${i}`, played: level ? 0 : 1, won: 0, drawn: 0, lost: 0, points: 0, rank: i + 1, metrics: {}, ...(level ? { level: true } : {}) }));
  it("no view, a level table, or a cut under the last row: no line", () => {
    expect(cutLineOf(null, rows(4, false))).toBeNull();
    expect(cutLineOf(view(2), rows(4, true))).toBeNull();
    expect(cutLineOf(view(4), rows(4, false))).toBeNull();
    expect(cutLineOf(view(3), rows(4, false))).toBe(3);
    expect(cutLineOf(view(2), rows(4, false))).toBe(2);
  });

  it("a Swiss slide draws a withdrawn player last, so the line follows its row: the places above it are counted in the drawn order", () => {
    // stored: a, w (withdrawn), c, d with the line after c (3 places above it); drawn: a, c, d, w - the line is after c, 2 places above it
    const swiss = rows(4, false);
    const statuses = { e1: "withdrawn" };
    expect(cutLineOf(view(3), swiss, { stageKind: "swiss", statuses })).toBe(2);
    // a league keeps its stored order, and a Swiss with nobody gone is the stored order too
    expect(cutLineOf(view(3), swiss, { stageKind: "league", statuses })).toBe(3);
    expect(cutLineOf(view(3), swiss, { stageKind: "swiss", statuses: {} })).toBe(3);
  });
});

describe.skipIf(!HAS_DB)("the table's cut is the public table's cut", () => {
  /** The public division page's own assembly (`divisionQualification`), asked per stored table. */
  async function publicCutIndexes(r: Rig): Promise<Map<string, number>> {
    const data = await publicData(r);
    const module_ = resolveModule(data.division.sport_key, data.division.module_version);
    const dict = await getDictionary("en", "public");
    const qualificationFor = divisionQualification({
      module_,
      division: data.division,
      dict,
      locale: "en",
      fixtures: await qualificationFixtures(data.fixtures, module_, data.stages),
      entrantStatuses: Object.fromEntries(data.entrants.map((e) => [e.id, e.status])),
      entrantNames: Object.fromEntries(data.entrants.map((e) => [e.id, e.display_name])),
    });
    const out = new Map<string, number>();
    for (const snap of data.standings) {
      const view = qualificationFor(data.stages.find((s) => s.id === snap.stage_id)!, snap);
      if (view) out.set(`table:${snap.stage_id}:${snap.pool_id ?? "-"}`, view.table.cutIndex);
    }
    return out;
  }

  const cutsOf = (slides: readonly Slide[]) =>
    slides.flatMap((s) => (s.kind === "standings" ? [[s.key, s.cut ?? null] as const] : []));

  /** One result in every pool (or the one table), so no table is level. */
  async function oneResultPerTable(r: Rig): Promise<void> {
    const firsts = await sql<{ id: string }[]>`
      select distinct on (coalesce(pool_id::text, '')) id from fixtures
       where stage_id = ${r.stageIds[0]!} order by coalesce(pool_id::text, ''), round_no, seq_in_round`;
    for (const f of firsts) await playBadminton(r.auth, f.id, true);
  }

  async function both(r: Rig, want: (readonly [string, number | null])[]): Promise<void> {
    expect(want.length, "tables checked").toBeGreaterThan(0);
    const sorted = (x: (readonly [string, number | null])[]) => [...x].sort((a, b) => a[0].localeCompare(b[0]));
    expect(sorted(cutsOf((await organiser(r)).slides)), "organiser").toEqual(sorted(want));
    expect(sorted(cutsOf((await publicOf(r)).slides)), "public").toEqual(sorted(want));
  }

  it("groups to a knockout: every pool's page carries the pool's own cut; none while the table is level", async () => {
    const r = await rig({ template: "groups_ko", entrants: 8, poolCount: 2, qualified: 4 });
    const pools = await sql<{ id: string }[]>`select id from pools where stage_id = ${r.stageIds[0]!} order by key`;
    expect(pools.length).toBe(2);
    const keys = pools.map((p) => `table:${r.stageIds[0]}:${p.id}`);
    // Nobody has played: the public table draws no line on a level table, and neither does the board.
    await both(r, keys.map((k) => [`${k}:1`, null] as const));
    await oneResultPerTable(r);
    const expected = await publicCutIndexes(r);
    expect(keys.map((k) => expected.get(k)), "premise: four through from two pools is two a pool").toEqual([2, 2]);
    await both(r, keys.map((k) => [`${k}:1`, expected.get(k)!] as const));
  }, 180_000);

  it.each([
    { through: 4, page1: 4, page2: 0 },
    { through: 8, page1: 8, page2: 0 },
    { through: 9, page1: null, page2: 1 },
  ])("a table of ten with $through through: the line is on one page, and a page past it has none of its places above", async ({ through, page1, page2 }) => {
    const r = await rig({ template: "league_ko", entrants: 10, qualified: through });
    await oneResultPerTable(r);
    const base = `table:${r.stageIds[0]}:-`;
    expect((await publicCutIndexes(r)).get(base), "premise: the public table cuts after the declared places").toBe(through);
    await both(r, [[`${base}:1`, page1], [`${base}:2`, page2]]);
  }, 180_000);

  it("a league with no later stage has none", async () => {
    const r = await rig({ template: "league", entrants: 4 });
    await oneResultPerTable(r);
    expect((await publicCutIndexes(r)).size, "premise: the public table has no cut").toBe(0);
    await both(r, [[`table:${r.stageIds[0]}:-:1`, null]]);
  }, 120_000);
});

describe.skipIf(!HAS_DB)("a locale option writes every builder word in that language", () => {
  /** Every string a deck carries, keys left out. */
  const strings = (x: unknown, out: string[] = []): string[] => {
    if (typeof x === "string") out.push(x);
    else if (Array.isArray(x)) for (const v of x) strings(v, out);
    else if (x !== null && typeof x === "object") for (const v of Object.values(x)) strings(v, out);
    return out;
  };

  it("es: scene titles, pool captions, seats, round names and result tags", async () => {
    // The org itself speaks French, so an English word that survives is neither the option's nor the org's, and a French
    // one is the org's leaking past the option.
    const r = await rig({ template: "groups_ko", entrants: 8, poolCount: 2, qualified: 4, locale: "fr" });
    await generateStageFixtures(r.auth, r.stageIds[1]!);
    const all = (await lines(r.division.id)).filter((l) => l.status === "scheduled");
    await playBadminton(r.auth, all[0]!.id, true);
    await post(r.auth, all[1]!.id, "core.forfeit", { by: all[1]!.away_entrant_id, reason: "walkover" });
    await post(r.auth, all[2]!.id, "core.forfeit", { by: "both", reason: "walkover" });
    await post(r.auth, all[3]!.id, "core.start");

    const deck = await organiser(r, { locale: "es", roundNames: true });
    expect(keysOf(deck.slides).filter((k) => k === "results" || k === "upnext").length, "premise: both match turns").toBe(2);
    expect(deck.slides.some((s) => s.kind === "bracket"), "premise: a bracket turn").toBe(true);

    const publicWords = async (locale: "en" | "es" | "fr") => {
      const dict = await getDictionary(locale, "public");
      const ui = (key: MessageKey, vars?: Record<string, string | number>) => msgFor(locale, key, vars);
      return [
        ui("slideshow.slide.latestResults"), ui("slideshow.slide.comingUp"),
        ui("forfeit.tag.walkover"), ui("forfeit.tagFull.walkover"), ui("forfeit.tag.doubleWalkover"),
        ui("schedule.tbd"), ui("slot.winner_group", { g: "A" }), t(dict, "table.poolLabel", { key: "A" }),
      ];
    };
    const spanish = await publicWords("es");
    const dict = await getDictionary("es", "public");
    let decks = 0;
    for (const [who, one] of [["organiser", deck], ["public", await publicOf(r, "es")]] as const) {
      const found = strings(one.slides);
      expect(found.length, `${who}: strings scanned`).toBeGreaterThan(0);
      for (const locale of ["en", "fr"] as const) {
        const others = (await publicWords(locale)).filter((w, i) => w !== spanish[i]);
        expect(others.length, `${locale}: words that differ from Spanish`).toBeGreaterThan(4);
        for (const word of others) {
          const at = new RegExp(`(^|[^\\p{L}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`, "u");
          expect(found.filter((s) => at.test(s)), `${who}: ${locale} "${word}"`).toEqual([]);
        }
      }
      // The positive pair: the Spanish words are what the board says.
      for (const key of ["slideshow.slide.latestResults", "slideshow.slide.comingUp"] as const) {
        expect(found, `${who}: ${key}`).toContain(msgFor("es", key));
      }
      expect(found.some((s) => s.endsWith(t(dict, "table.poolLabel", { key: "A" }))), `${who}: a Spanish pool caption`).toBe(true);
      expect(itemsOf(one.slides, "results").map((i) => i.statusTag?.word ?? i.tag).filter(Boolean).sort(), who).toEqual(
        [msgFor("es", "forfeit.tag.doubleWalkover"), msgFor("es", "forfeit.tag.walkover")].sort(),
      );
      // Round names, not codes: every match row names its round.
      const rowsShown = [...itemsOf(one.slides, "results"), ...itemsOf(one.slides, "upnext")];
      expect(rowsShown.length, `${who}: match rows checked`).toBeGreaterThan(0);
      for (const row of rowsShown) expect(row.roundName, `${who}: ${pair(row)}`).toBeTruthy();
      decks++;
    }
    expect(decks, "decks checked").toBe(2);

    // Without the option the board keeps the words it had: English titles, the org's own captions and tags, no round name.
    const plain = await organiser(r);
    expect(plain.slides.flatMap((s) => (s.kind === "fixtures" ? [s.title] : []))).toEqual(["Latest results", "Coming up"]);
    const french = await getDictionary("fr", "public");
    expect(strings(plain.slides).some((s) => s.endsWith(t(french, "table.poolLabel", { key: "A" }))), "the org's captions").toBe(true);
    expect(itemsOf(plain.slides, "upnext").filter((i) => i.roundName !== undefined)).toEqual([]);
  }, 240_000);
});

// The hall TV bracket draws a waiting side short where its sentence cannot stand: both decks carry the short form, and only there.
describe.skipIf(!HAS_DB)("a bracket side waiting on a numbered match carries its short form", () => {
  it("both decks, a knockout of eight in Spanish: the semi-finals say QF and the match, the final SF; a seated side has none", async () => {
    const r = await rig({ template: "knockout", entrants: 8, locale: "es" });
    const word = (round: "quarter" | "semi", seq: number) =>
      msgFor("es", "slot.winner_match", { ext: `${msgFor("es", `bracket.roundShort.${round}`)}·${seq}` });
    const want = [word("quarter", 1), word("quarter", 2), word("quarter", 3), word("quarter", 4), word("semi", 1), word("semi", 2)].sort();
    let decks = 0;
    for (const [who, deck] of [["organiser", await organiser(r, { locale: "es", roundNames: true })], ["public", await publicOf(r, "es")]] as const) {
      const rows = deck.slides.flatMap((s) => (s.kind === "bracket" ? s.fixtures : []));
      expect(rows.length, `${who}: a draw of eight`).toBe(7);
      expect(rows.flatMap((f) => [f.home_short, f.away_short]).filter((x) => x !== undefined).sort(), who).toEqual(want);
      const seated = rows.filter((f) => f.round_no === 1);
      expect(seated.length, `${who}: the seated matches`).toBe(4);
      expect(seated.filter((f) => f.home_short !== undefined || f.away_short !== undefined), `${who}: seated`).toEqual([]);
      decks++;
    }
    expect(decks, "decks checked").toBe(2);
  }, 120_000);
});

// A bye is stored as a walkover (`forfeited`, and the database stamps its finish time) or waits as a `scheduled` line with
// nobody to play. Neither is a match: no result, no up next, no start. Every premise is read off the stored rows.
describe.skipIf(!HAS_DB)("a bye is not a match", () => {
  const decksOf = async (r: Rig) => [["organiser", await organiser(r)], ["public", await publicOf(r)]] as const;
  const resultsOf = (d: DivisionDeck) => itemsOf(d.slides, "results").map(pair).sort();
  const byesOf = (divisionId: string) =>
    sql<{ round_no: number; status: string; finished_at: Date | null }[]>`
      select round_no, status, finished_at from fixtures where division_id = ${divisionId} and outcome->>'reason' = 'bye' order by round_no`;

  it("a knockout with byes: drawn, it has not started and has no result; a withdrew walkover is one", async () => {
    const r = await rig({ template: "knockout", entrants: 5, start: false });
    const byes = await byesOf(r.division.id);
    expect(byes.length, "premise: five into a draw of eight is three byes").toBe(3);
    expect(byes.filter((b) => b.status === "forfeited" && b.finished_at !== null).length, "premise: each a finished walkover").toBe(3);
    for (const [who, deck] of await decksOf(r)) {
      expect(deck.started, `${who}: drawn is not started`).toBe(false);
      expect(keysOf(deck.slides), `${who}: no results turn`).not.toContain("results");
      expect(itemsOf(deck.slides, "upnext").length, `${who}: the four matches of a five-player draw`).toBe(4);
    }
    await startDivision(r.auth, r.division.id);
    const open = (await lines(r.division.id)).filter((l) => l.status === "scheduled");
    expect(open.length, "premise: one first-round match and one semi-final are seated").toBe(2);
    const [first, semi] = [open[0]!, open[1]!];
    await playBadminton(r.auth, first.id, true);
    for (const [who, deck] of await decksOf(r)) expect(resultsOf(deck), `${who}: the one match played`).toEqual([pair(first)]);

    await withdrawEntrantCascade(r.auth, semi.away_entrant_id, {});
    const [walked] = await sql<{ status: string; reason: string }[]>`select status, outcome->>'reason' as reason from fixtures where id = ${semi.id}`;
    expect(walked!.status, "premise: the withdrawal walked the semi-final over").toBe("forfeited");
    expect(walked!.reason, "premise: and not as a bye").not.toBe("bye");
    for (const [who, deck] of await decksOf(r)) {
      expect(resultsOf(deck), `${who}: the walkover is a result`).toEqual([pair(first), pair(semi)].sort());
    }
  }, 240_000);

  it("a bracket still waiting for its field: its bye line is not up next", async () => {
    const r = await rig({ template: "league_ko", entrants: 4, qualified: 3 });
    await generateStageFixtures(r.auth, r.stageIds[1]!);
    const [waiting] = await sql<{ total: number; bye: number }[]>`
      select count(*)::int as total,
             count(*) filter (where home_slot_label->>'key' = 'bracket.slot.bye' or away_slot_label->>'key' = 'bracket.slot.bye')::int as bye
        from fixtures where stage_id = ${r.stageIds[1]!} and status = 'scheduled'`;
    expect(waiting, "premise: three through is two semi-finals, one of them a bye line, and a final").toEqual({ total: 3, bye: 1 });
    for (const line of await lines(r.division.id)) await playBadminton(r.auth, line.id, true);
    for (const [who, deck] of await decksOf(r)) {
      expect(itemsOf(deck.slides, "upnext").length, `${who}: the other semi-final and the final`).toBe(2);
    }
  }, 240_000);

  it("a Swiss round with a bye: neither the awarded bye nor a waiting round's bye line is listed", async () => {
    const r = await rig({ template: "swiss", entrants: 5 });
    const waitingByes = () =>
      sql<{ round_no: number }[]>`
        select round_no from fixtures where division_id = ${r.division.id} and status = 'scheduled' and ext_key like '%bye%' order by round_no`;
    const rounds = async () => (await decksOf(r)).map(([who, d]) => [who, itemsOf(d.slides, "upnext").map((x) => x.round)] as const);

    await generateStageFixtures(r.auth, r.stageIds[0]!); // pair round 1
    expect((await byesOf(r.division.id)).map((b) => [b.round_no, b.status, b.finished_at !== null]), "premise: round 1's bye is awarded").toEqual([[1, "forfeited", true]]);
    expect((await waitingByes()).map((b) => b.round_no), "premise: rounds 2 and 3 hold a bye line each").toEqual([2, 3]);
    for (const [who, deck] of await decksOf(r)) expect(keysOf(deck.slides), `${who}: nothing played`).not.toContain("results");
    for (const [who, got] of await rounds()) expect(got, `${who}: two matches a round`).toEqual([1, 1, 2, 2, 3, 3]);

    const roundOne = (await lines(r.division.id)).filter((l) => l.status === "scheduled");
    expect(roundOne.length, "premise: two matches to play").toBe(2);
    for (const line of roundOne) await playBadminton(r.auth, line.id, true);
    await generateStageFixtures(r.auth, r.stageIds[0]!); // pair round 2, a new bye
    expect((await byesOf(r.division.id)).map((b) => b.round_no), "premise: round 2's bye is awarded too").toEqual([1, 2]);
    for (const [who, deck] of await decksOf(r)) expect(resultsOf(deck), `${who}: the two matches played`).toEqual(roundOne.map(pair).sort());
    for (const [who, got] of await rounds()) expect(got, `${who}: round 2 and round 3`).toEqual([2, 2, 3, 3]);
  }, 240_000);
});

describe.skipIf(!HAS_DB)("both decks draw the same tables", () => {
  const tablesOf = (d: DivisionDeck) => d.slides.flatMap((s) => (s.kind === "standings" ? [{ key: s.key, names: s.rows.map((x) => x.name) }] : []));

  /** The stored table's entrants by rank, named as stored. */
  async function storedNames(stageId: string): Promise<string[]> {
    const [snap] = await sql<{ rows: { entrantId: string; rank: number }[] }[]>`select rows from standings_snapshots where stage_id = ${stageId}`;
    const named = new Map(
      (await sql<{ id: string; n: string }[]>`select id, display_name as n from entrants where id = any(${snap!.rows.map((x) => x.entrantId)}::uuid[])`).map((e) => [e.id, e.n]),
    );
    return [...snap!.rows].sort((a, b) => a.rank - b.rank).map((x) => named.get(x.entrantId)!);
  }

  // The case with no champion to show instead: everybody level on top after the only round.
  it("an americano tied for first has no crown, and shows its final table", async () => {
    const a = await truthRig({ players: 4, rounds: 1 });
    const [match] = await sql<{ id: string }[]>`select id from fixtures where division_id = ${a.divisionId}`;
    await post(a.auth, match!.id, "core.start");
    await post(a.auth, match!.id, "generic.result", { p1Score: 10, p2Score: 10 });
    await completeStage(a.auth, a.stageId);
    await sql`update competitions set visibility = 'public' where id = (select competition_id from divisions where id = ${a.divisionId})`;
    const [d] = await sql<{ id: string; name: string; sport_key: string; status: string; org: string; comp: string; div: string }[]>`
      select d.id, d.name, d.sport_key, d.status, o.slug as org, c.slug as comp, d.slug as div
        from divisions d join competitions c on c.id = d.competition_id join organizations o on o.id = c.org_id where d.id = ${a.divisionId}`;
    const data = await getPublicDivision(d!.org, d!.comp, d!.div);
    const decks = [
      ["organiser", await organiserDeck({ orgId: a.auth.orgId }, d!, { timeZone: "UTC" })],
      ["public", await publicDeck(data!, { locale: "en", finishedAt: await finishTimesOf(data!.fixtures.map((f) => f.id)) })],
    ] as const;
    const want = [{ key: `table:${a.stageId}:-:1`, names: await storedNames(a.stageId) }];
    expect(want[0]!.names.length, "premise: four players in the table").toBe(4);
    for (const [who, deck] of decks) {
      expect(deck.crown, `${who}: four share first`).toBeNull();
      expect(tablesOf(deck), who).toEqual(want);
    }
  }, 180_000);

  // A ladder's order lives on the stage while it plays: a table is stored only once a standings read computes one, or when the
  // stage completes, and that one is the finishing order with nothing counted (`placementTable`).
  it("a completed ladder's table is its finishing order: both decks mark it places only", async () => {
    const r = await rig({ template: "ladder", entrants: 4 });
    const seeds = await sql<{ id: string }[]>`select id from entrants where division_id = ${r.division.id} order by seed`;
    const { fixture_id } = await issueChallenge(r.auth, r.stageIds[0]!, { challenger_id: seeds[1]!.id, opponent_id: seeds[0]!.id });
    await playBadminton(r.auth, fixture_id, true);
    const flags = (d: DivisionDeck) => d.slides.flatMap((s) => (s.kind === "standings" ? [s.placesOnly ?? false] : []));
    await getStandings(r.auth, r.stageIds[0]!);
    expect(flags(await organiser(r)), "in play: the computed table counts the challenge").toEqual([false]);
    await completeStage(r.auth, r.stageIds[0]!);
    const [snap] = await sql<{ rows: { played: number; points: number }[] }[]>`
      select rows from standings_snapshots where stage_id = ${r.stageIds[0]!}`;
    expect(snap!.rows.map((x) => [x.played, x.points]), "premise: completion stored places alone").toEqual([[0, 0], [0, 0], [0, 0], [0, 0]]);
    expect(flags(await organiser(r)), "organiser").toEqual([true]);
    expect(flags(await publicOf(r)), "public").toEqual([true]);
  }, 180_000);

  it("a ladder shows its table on both decks once one is stored, and a screen's read stores none", async () => {
    const r = await rig({ template: "ladder", entrants: 4 });
    const seeds = await sql<{ id: string }[]>`select id from entrants where division_id = ${r.division.id} order by seed`;
    const { fixture_id } = await issueChallenge(r.auth, r.stageIds[0]!, { challenger_id: seeds[1]!.id, opponent_id: seeds[0]!.id });
    await playBadminton(r.auth, fixture_id, true);
    const stored = async () => (await sql`select 1 from standings_snapshots where stage_id = ${r.stageIds[0]!}`).length;
    expect(await stored(), "premise: a ladder result stores no table").toBe(0);
    expect(tablesOf(await organiser(r)), "organiser, none stored").toEqual([]);
    expect(tablesOf(await publicOf(r)), "public, none stored").toEqual([]);
    expect(await stored(), "the screens' reads stored none").toBe(0);
    await getStandings(r.auth, r.stageIds[0]!); // the console's own standings read computes and stores one
    const want = [{ key: `table:${r.stageIds[0]}:-:1`, names: await storedNames(r.stageIds[0]!) }];
    expect(want[0]!.names.length, "premise: the ladder's table is stored").toBeGreaterThan(1);
    expect(tablesOf(await organiser(r)), "organiser").toEqual(want);
    expect(tablesOf(await publicOf(r)), "public").toEqual(want);
  }, 180_000);
});

// A match idle for 24 hours (#240): `in_play`, its `match_states` row last written over 24 hours ago. The public pages file it under
// Results as "Not finished"; the TV decks do the same, from BOTH builders: the organiser's asks the rule in SQL (`liveStaleSql`), the
// public one takes the public view's own `live_stale`. Expected values come from the events posted and the stored rows.
describe.skipIf(!HAS_DB)("a match idle for 24 hours is filed with the results, flagged, never live (#240)", () => {
  /** In play for real, through the console's door: started, game 1 closed 21-10, game 2 open at 2-1 (the home side wins two rallies, the away side one). */
  async function inPlay(r: Rig, line: Line): Promise<void> {
    await post(r.auth, line.id, "core.start");
    await post(r.auth, line.id, "badminton.game.summary", { home: 21, away: 10 });
    for (const wonBy of [line.home_entrant_id, line.home_entrant_id, line.away_entrant_id]) await post(r.auth, line.id, "badminton.rally", { wonBy });
    const [row] = await sql<{ status: string }[]>`select status from fixtures where id = ${line.id}`;
    expect(row!.status, "premise: the match is in play").toBe("in_play");
  }
  const writtenAgo = (fixtureId: string, hours: number) =>
    sql`update match_states set updated_at = now() - make_interval(hours => ${hours}) where fixture_id = ${fixtureId}`;
  const both = async (r: Rig) => [["organiser", await organiser(r)], ["public", await publicOf(r)]] as const;
  const kinds = (item: FixtureSlideItem) => (item.score?.kind === "board" ? item.score.columns.map((c) => c.kind) : []);
  const cells = (item: FixtureSlideItem) => (item.score?.kind === "board" ? item.score.columns.map((c) => c.cells.map((x) => x.value)) : []);

  it("the empty case first: a division with nothing played flags nothing on either deck", async () => {
    const r = await rig();
    for (const [who, deck] of await both(r)) {
      const items = deck.slides.flatMap((s) => (s.kind === "fixtures" ? s.items : []));
      expect(items.length, `${who}: premise, the up-next list is drawn`).toBeGreaterThan(0);
      expect(items.filter((i) => i.notFinished), who).toEqual([]);
    }
  }, 120_000);

  it("a stale match is a Results row with the stopped score, not on Up next; scored again, it is live and listed nowhere", async () => {
    const r = await rig();
    const [line] = await lines(r.division.id);
    await inPlay(r, line!);

    // Recently written: live. The live scene draws it, so no list does.
    for (const [who, deck] of await both(r)) {
      expect(itemsOf(deck.slides, "results"), `${who}: live is on no Results row`).toEqual([]);
      expect(itemsOf(deck.slides, "upnext").map(pair), `${who}: nor on Up next`).not.toContain(pair(line!));
    }

    await writtenAgo(line!.id, 25);
    for (const [who, deck] of await both(r)) {
      const results = itemsOf(deck.slides, "results");
      expect(results.map(pair), `${who}: the stale match is a Results row`).toEqual([pair(line!)]);
      expect(results[0], who).toMatchObject({ status: "in_play", notFinished: true });
      expect(itemsOf(deck.slides, "upnext").map(pair), `${who}: never Up next`).not.toContain(pair(line!));
      // The score as stored: game 1 21-10, the open game 2-1, and the open game is a STOPPED game, not live points.
      expect(cells(results[0]!), who).toEqual([["21", "10"], ["2", "1"]]);
      expect(kinds(results[0]!), `${who}: no live column on a stale match`).toEqual(["set", "set"]);
    }

    // A second read is the same; the next score event makes it live again.
    expect(itemsOf((await organiser(r)).slides, "results").length).toBe(1);
    await writtenAgo(line!.id, 1);
    for (const [who, deck] of await both(r)) expect(itemsOf(deck.slides, "results"), `${who}: scored again, live`).toEqual([]);
  }, 180_000);

  it("in play with no state row is not stale: it is live", async () => {
    const r = await rig();
    const [line] = await lines(r.division.id);
    await sql`update fixtures set status = 'in_play' where id = ${line!.id}`;
    expect((await sql`select 1 from match_states where fixture_id = ${line!.id}`).length, "premise: no state row").toBe(0);
    for (const [who, deck] of await both(r)) expect(itemsOf(deck.slides, "results"), who).toEqual([]);
  }, 120_000);

  it("Results stay newest first: dated results, then the stale match; five dated results cut it", async () => {
    const r = await rig({ entrants: 5 });
    const all = await lines(r.division.id);
    const base = Date.UTC(2030, 0, 1, 18, 0, 0);
    // Two results (the second the newer), then a stale match.
    for (const [i, line] of all.slice(0, 2).entries()) {
      await playBadminton(r.auth, line.id, true);
      await sql`update fixtures set finished_at = ${new Date(base + i * 60_000)} where id = ${line.id}`;
    }
    await inPlay(r, all[2]!);
    await writtenAgo(all[2]!.id, 30);
    for (const [who, deck] of await both(r)) {
      expect(itemsOf(deck.slides, "results").map(pair), who).toEqual([pair(all[1]!), pair(all[0]!), pair(all[2]!)]);
    }
    // Five more dated results: the cap holds the five newest, and the stale one is no longer among them.
    for (const [i, line] of all.slice(3, 8).entries()) {
      await playBadminton(r.auth, line.id, true);
      await sql`update fixtures set finished_at = ${new Date(base + (10 + i) * 60_000)} where id = ${line.id}`;
    }
    for (const [who, deck] of await both(r)) {
      const items = itemsOf(deck.slides, "results");
      expect(items.length, who).toBe(RESULT_ROWS);
      expect(items.some((i) => i.notFinished), `${who}: cut like any other row`).toBe(false);
    }
  }, 240_000);

  it("a stale match counts for no result in the table; the division still counts as started", async () => {
    const r = await rig();
    const [line] = await lines(r.division.id);
    await inPlay(r, line!);
    await writtenAgo(line!.id, 25);
    for (const [who, deck] of await both(r)) {
      const table = deck.slides.find((s) => s.kind === "standings");
      expect(table, `${who}: premise, a table is drawn`).toBeDefined();
      if (table?.kind !== "standings") throw new Error("premise");
      expect(table.rows.every((row) => row.results.every((c) => c === "0")), `${who}: nobody has played`).toBe(true);
      expect(deck.started, who).toBe(true);
    }
  }, 120_000);

  it("a knockout node of a stale match is flagged and stopped; its live neighbour keeps its live points", async () => {
    const r = await rig({ template: "knockout", entrants: 4 });
    const semis = (await lines(r.division.id)).slice(0, 2);
    expect(semis.length, "premise: two semi-finals").toBe(2);
    for (const line of semis) await inPlay(r, line);
    await writtenAgo(semis[0]!.id, 25);
    for (const [who, deck] of await both(r)) {
      const nodes = deck.slides.flatMap((s) => (s.kind === "bracket" ? s.fixtures : []));
      const [stale, live] = [nodes.find((n) => n.id === semis[0]!.id)!, nodes.find((n) => n.id === semis[1]!.id)!];
      expect([stale.status, stale.notFinished], `${who}: the stale node`).toEqual(["in_play", true]);
      expect([live.status, live.notFinished], `${who}: the live node`).toEqual(["in_play", undefined]);
      const columns = (n: typeof stale) => (n.score?.kind === "board" ? n.score.columns.map((c) => c.kind) : []);
      expect(columns(stale), `${who}: stopped`).toEqual(["set", "set"]);
      expect(columns(live), `${who}: the open game is live points`).toContain("points");
      expect(itemsOf(deck.slides, "results").map((i) => i.notFinished), `${who}: only the stale one is on Results`).toEqual([true]);
    }
  }, 240_000);

  it("a division whose only match in play is stale has started all the same", async () => {
    // The division's own status says "scheduled" (an organiser's rewind), so only the fixtures say it has started.
    const r = await rig();
    const [line] = await lines(r.division.id);
    await inPlay(r, line!);
    await writtenAgo(line!.id, 25);
    await sql`update divisions set status = 'scheduled' where id = ${r.division.id}`;
    expect((await organiser(r)).started, "organiser").toBe(true);
    await sql`update fixtures set status = 'scheduled' where id = ${line!.id}`;
    expect((await organiser(r)).started, "the pair: nothing in play and a scheduled division has not").toBe(false);
  }, 120_000);
});
