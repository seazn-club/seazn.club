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
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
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
  template?: "league" | "league_ko" | "groups_ko" | null;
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

const itemsOf = (slides: readonly Slide[], scene: "results" | "upnext" | "live"): FixtureSlideItem[] =>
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

  it("a match in play is the live turn, keyed by page", async () => {
    const r = await rig({ entrants: 4 });
    const target = (await lines(r.division.id))[0]!;
    await post(r.auth, target.id, "core.start");
    for (const [who, deck] of [["organiser", await organiser(r)], ["public", await publicOf(r)]] as const) {
      expect(itemsOf(deck.slides, "live").map(pair), who).toEqual([pair(target)]);
      expect(keysOf(deck.slides), who).toContain("live:1");
    }
  }, 120_000);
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
    { through: 4, page1: 4, page2: null },
    { through: 8, page1: 8, page2: null },
    { through: 9, page1: null, page2: 1 },
  ])("a table of ten with $through through: the line is on one page only", async ({ through, page1, page2 }) => {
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
    expect(keysOf(deck.slides).filter((k) => k === "results" || k === "upnext" || k === "live:1").length, "premise: all three match turns").toBe(3);
    expect(deck.slides.some((s) => s.kind === "bracket"), "premise: a bracket turn").toBe(true);

    const publicWords = async (locale: "en" | "es" | "fr") => {
      const dict = await getDictionary(locale, "public");
      const ui = (key: MessageKey, vars?: Record<string, string | number>) => msgFor(locale, key, vars);
      return [
        ui("slideshow.slide.inPlay"), ui("slideshow.slide.latestResults"), ui("slideshow.slide.comingUp"),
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
      for (const key of ["slideshow.slide.inPlay", "slideshow.slide.latestResults", "slideshow.slide.comingUp"] as const) {
        expect(found, `${who}: ${key}`).toContain(msgFor("es", key));
      }
      expect(found.some((s) => s.endsWith(t(dict, "table.poolLabel", { key: "A" }))), `${who}: a Spanish pool caption`).toBe(true);
      expect(itemsOf(one.slides, "results").map((i) => i.statusTag?.word ?? i.tag).filter(Boolean).sort(), who).toEqual(
        [msgFor("es", "forfeit.tag.doubleWalkover"), msgFor("es", "forfeit.tag.walkover")].sort(),
      );
      // Round names, not codes: every match row names its round.
      const rowsShown = [...itemsOf(one.slides, "results"), ...itemsOf(one.slides, "upnext"), ...itemsOf(one.slides, "live")];
      expect(rowsShown.length, `${who}: match rows checked`).toBeGreaterThan(0);
      for (const row of rowsShown) expect(row.roundName, `${who}: ${pair(row)}`).toBeTruthy();
      decks++;
    }
    expect(decks, "decks checked").toBe(2);

    // Without the option the board keeps the words it had: English titles, the org's own captions and tags, no round name.
    const plain = await organiser(r);
    expect(plain.slides.flatMap((s) => (s.kind === "fixtures" ? [s.title] : []))).toEqual(["In play", "Latest results", "Coming up"]);
    const french = await getDictionary("fr", "public");
    expect(strings(plain.slides).some((s) => s.endsWith(t(french, "table.poolLabel", { key: "A" }))), "the org's captions").toBe(true);
    expect(itemsOf(plain.slides, "upnext").filter((i) => i.roundName !== undefined)).toEqual([]);
  }, 240_000);
});
