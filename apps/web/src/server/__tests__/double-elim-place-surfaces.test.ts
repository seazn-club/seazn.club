// W6 app PR B, Task 3 (X-FR-6 to X-FR-9; rulebook RB6-R3, R4, R5, R7, R10; owner 297, 305(d), 306(b), 306(c); ST-G33): a finished
// DOUBLE ELIMINATION shares its places by exit round - an 8-draw ends 1, 2, 3, 4, 5, 5, 7, 7 - and THREE or more may share one (a double
// walkover in a losers' round: 1, 2, 3, 4, 4, 4, 7, 7). Every reader of a bracket's places is asked through its own exported function.
// `shared-place-surfaces.test.ts` is the knockout's (two at most) twin and is left as it was.
//
// EXPECTED VALUES come from the rulebook's oracle `placesRB6` (packages/reference), fed the EXITS read off the played fixtures' own
// outcomes (who lost where, by the stored `ext_key` lane and the generator's per-lane round) - never from the `places` on the
// stage_completed event, never from `bracketRanks`, never from a stored snapshot, never typed. The oracle's own table is pinned
// separately in lib/__tests__/bracket-places-oracle.test.ts and the reference package's tests.
//
// SPORTS: every census/correction/shape test below drives badminton through the real scorer (the places are sport-blind). The one
// sweep across the registry (`every sport: ...`) writes each fixture's DECISION onto its row and runs the real `onDecided` hook,
// because no scorer door is both sport-blind and yields a win with a LOSER in a double elimination before Task 4 (a forfeit
// there kills the loser edge, `killsLoserEdge`). It asserts the registry's size, cricket and boardgame in.
import { afterAll, describe, expect, it, vi } from "vitest";

// `getPublicDivision` reads through Next's data cache, which does not exist outside a request; the public API's cache-aside has no
// Redis here and a hit would hand back an earlier call's document (public-site/__tests__/standings-order.test.ts's own pair).
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));
vi.mock("@/lib/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/cache")>()),
  cacheGet: async () => null,
  cacheSet: async () => undefined,
}));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { builtinModules } from "@seazn/engine/sports";
import { forEachSportAsync } from "@seazn/engine/testkit";
import type { StandingsRow } from "@seazn/engine/competition";
import en from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { bracketPlaceLabels, isBracketPlacement } from "@/lib/bracket-places";
import { inStageThenPoolOrder } from "@/lib/pool-order";
import {
  placesRB6,
  vacatedLbRoundRB6,
  type DoubleElimTitle,
} from "../../../../../packages/reference/src/index.ts";
import type { AuthCtx } from "@/server/api-v1/auth";
import { serialiseLevelRanks, serialiseLevelRanksPerPool } from "@/server/api-v1/level-rank";
import { CreateStage } from "@/server/api-v1/schemas";
import { embedDivisionData } from "@/server/embed-data";
import { engineRoundOf, laneDepthOf } from "@/server/engine-db/bracket-rounds";
import { loadStageInputs } from "@/server/engine-db/competition/stage-inputs";
import { readBracketStage } from "@/server/engine-db/competition/bracket-stage";
import { parseExtKey, refreshCompletedBracketPlacement } from "@/server/engine-db/competition";
import { declaredVariant, seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { fixtureRow, playBadminton, post, rowsOf, tip, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { StandingsTable } from "@/components/public-site/standings-table";
import { getPublicDivision } from "@/server/public-site/data";
import { buildTableView } from "@/server/public-site/standings-view";
import { buildPublicDivisionSlides } from "@/server/slideshow-data";
import { standingsCardModel } from "@/server/og/model";
import { draftPostsForDecidedFixture } from "@/server/usecases/org-posts";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { buildDivisionDocModel } from "@/server/usecases/exports";
import { sourceOfficials } from "@/server/usecases/officials";
import { publicStandings } from "@/server/usecases/public";
import { startDivision } from "@/server/usecases/schedule";
import { onDecided, scoreEvent } from "@/server/usecases/scoring";
import { getStageStandings } from "@/server/usecases/stage-standings-api";
import { readSingleTableSnapshot } from "@/server/usecases/stage-table-snapshot";
import {
  completeStage,
  computeSeedProposal,
  createStages,
  generateStageFixtures,
  getSeedProposal,
  getStandings,
  loadBracketFixtures,
} from "@/server/usecases/stages";
import { seedOrg } from "@/server/usecases/__tests__/_seed";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The rulebook's reading of a played double elimination, taken off the STORED fixtures.
// ---------------------------------------------------------------------------------------------------------------------------------

const laneOf = (r: FixtureRow) => parseExtKey(r.ext_key).bracket;
/** The generator's OWN 0-based round within the losers' lane: `lb-r{k}-i{j}` (bracket.ts mints it). */
const lbIndexOf = (extKey: string): number => {
  const m = /^lb-r(\d+)-i\d+$/.exec(extKey);
  if (m === null) throw new Error(`rig: ${extKey} is not a losers' bracket key`);
  return Number(m[1]);
};

interface Vacated {
  entrantId: string;
  /** The lane and the 1-BASED round of the seat they were in when they left (RB6-R7). */
  lane: "WB" | "LB";
  round: number;
}

interface Reading {
  title: DoubleElimTitle;
  places: ReadonlyMap<string, number>;
  /** How many losers'-bracket lines the reading consulted, and how many exits it found (anti-vacuity). */
  lbLines: number;
  exits: number;
}

/**
 * Who went out where, from the played lines alone. A loser of a played losers'-bracket line is out in THAT line's round (the stored
 * `round_no` less its lane's offset: the test reads the stored `round_no` and lane, and pins the per-lane round against the generator's
 * own `ext_key` round); both sides of a double walkover are out in its round; a bye has no loser. The deciding match is the reset when
 * it was played, else the grand final; its winner is the champion and its loser (null when it was won unopposed, RB6-R10) the runner-up.
 */
function readRulebook(rows: readonly FixtureRow[], entrantIds: readonly string[], vacated: readonly Vacated[] = []): Reading {
  const depth = laneDepthOf(rows.map((r) => ({ lane: laneOf(r), roundNo: r.round_no })));
  const exits: { entrantId: string; lbRound: number | "deciding" }[] = [];
  let lbLines = 0;
  for (const r of rows) {
    if (laneOf(r) !== "LB" || r.outcome === null) continue;
    lbLines++;
    // Two numberings, both pinned. The ENGINE's double-elimination rows number their rounds on from the winners' side (the first
    // losers' round of an 8-draw is the engine's round 3, after winners' rounds 0 to 2) and the store adds the lane's offset again
    // (round_no = offset + round + 1 = 3 + 3 + 1 = 7). The rulebook counts the LOSERS' rounds from 1: lb-r{k} is LB round k + 1.
    const engineRound = engineRoundOf(r.round_no, "LB", depth);
    expect(engineRound - depth, `${r.ext_key}: stored round_no ${r.round_no} -> the engine's round ${engineRound} -> the losers' own index`).toBe(lbIndexOf(r.ext_key!));
    const lbRound = lbIndexOf(r.ext_key!) + 1;
    if (r.outcome.kind === "win" && typeof r.outcome.loser === "string") exits.push({ entrantId: r.outcome.loser, lbRound });
    if (r.outcome.kind === "double_walkover") {
      for (const id of [r.home_entrant_id, r.away_entrant_id]) if (id !== null) exits.push({ entrantId: id, lbRound });
    }
  }
  for (const v of vacated) exits.push({ entrantId: v.entrantId, lbRound: vacatedLbRoundRB6({ lane: v.lane, round: v.round }) });
  const reset = rows.find((r) => r.ext_key === "gf-reset");
  const deciding = reset?.outcome ? reset : rows.find((r) => r.ext_key === "gf");
  if (deciding?.outcome == null || typeof deciding.outcome.winner !== "string") throw new Error("rig: the deciding match has no winner");
  const title: DoubleElimTitle = { kind: "champion", champion: deciding.outcome.winner, runnerUp: typeof deciding.outcome.loser === "string" ? deciding.outcome.loser : null };
  const finalists = [title.champion, ...(title.runnerUp === null ? [] : [title.runnerUp])];
  const places = placesRB6({ title, exits: [...exits, ...finalists.map((entrantId) => ({ entrantId, lbRound: "deciding" as const }))] });
  expect([...places.keys()].sort(), "rig: the rulebook placed every entrant exactly once").toEqual([...entrantIds].sort());
  return { title, places, lbLines, exits: exits.length };
}

/** The ids at a shared place: every entrant whose rank somebody else holds. */
const sharedIn = (places: ReadonlyMap<string, number>): string[] =>
  [...places].filter(([, rank]) => [...places.values()].filter((x) => x === rank).length > 1).map(([id]) => id).sort();
const ranksList = (places: ReadonlyMap<string, number>) => [...places.values()].sort((a, b) => a - b);

// ---------------------------------------------------------------------------------------------------------------------------------
// The rig
// ---------------------------------------------------------------------------------------------------------------------------------

/** Play every seated, scheduled line `pick` accepts, round by round, until none is left; home wins unless `homeWins` says otherwise. */
async function playRows(
  auth: AuthCtx,
  stageId: string,
  pick: (r: FixtureRow) => boolean = () => true,
  homeWins: (r: FixtureRow) => boolean = () => true,
): Promise<number> {
  let played = 0;
  for (let guard = 0; guard < 40; guard++) {
    const next = (await rowsOf(stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null && pick(r));
    if (next === undefined) return played;
    await playBadminton(auth, next.id, homeWins(next));
    played++;
  }
  throw new Error("rig: the bracket did not finish in 40 lines");
}

const doubleWalkover = (auth: AuthCtx, id: string) => post(auth, id, "core.forfeit", { by: "both", reason: "walkover" });

interface Scene {
  auth: AuthCtx;
  competitionId: string;
  divisionId: string;
  stageId: string;
  /** The destination stage of a cut, when the scene was built with one. */
  destId: string | null;
  ids: string[];
  names: Map<string, string>;
  orgSlug: string;
  compSlug: string;
  divSlug: string;
}

/** A division of `n` badminton entrants with a double elimination (and, with `cut`, a league seeded from its places `from`..`to`), STARTED. */
async function deScene(opts: { n: number; reset?: boolean; cut?: { from: number; to: number } }): Promise<Scene> {
  const { auth } = await seedOrg("pro");
  const slug = Math.random().toString(36).slice(2, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "DEP " + slug, visibility: "public", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + slug, sport_key: "badminton", variant_key: "bwf", config: {} });
  const made = await createEntrants(
    auth,
    division.id,
    Array.from({ length: opts.n }, (_, i) => ({ kind: "individual" as const, display_name: `B${i + 1}`, seed: i + 1, members: [] })),
  );
  const [de] = await createStages(
    auth,
    division.id,
    CreateStage.parse({ seq: 1, kind: "double_elim", name: "Double", config: opts.reset === true ? { bracketReset: true } : {}, progression: null }),
  );
  let destId: string | null = null;
  if (opts.cut !== undefined) {
    const [dest] = await createStages(
      auth,
      division.id,
      CreateStage.parse({
        seq: 2,
        kind: "league",
        name: "Placement league",
        config: {},
        progression: { timing: "setup", placement: "rank_order", sources: [{ stage: "previous", take: [{ kind: "rankRange", from: opts.cut.from, to: opts.cut.to }] }] },
      }),
    );
    destId = dest!.id;
  }
  await generateStageFixtures(auth, de!.id);
  await startDivision(auth, division.id);
  if (destId !== null) await generateStageFixtures(auth, destId);
  const [meta] = await sql<{ o: string; c: string; d: string }[]>`
    select o.slug as o, c.slug as c, d.slug as d
      from divisions d join competitions c on c.id = d.competition_id join organizations o on o.id = c.org_id where d.id = ${division.id}`;
  return {
    auth,
    competitionId: comp.id,
    divisionId: division.id,
    stageId: de!.id,
    destId,
    ids: made.map((e) => e.id),
    names: new Map(made.map((e) => [e.id, e.display_name])),
    orgSlug: meta!.o,
    compSlug: meta!.c,
    divSlug: meta!.d,
  };
}

const rank = (rows: readonly { entrantId: string; rank?: number | null }[]) => new Map(rows.map((r) => [r.entrantId, r.rank ?? null]));

/** The stored placement snapshot (`pool_id is null`), in its stored row order. */
async function storedRows(stageId: string): Promise<{ entrantId: string; rank: number }[]> {
  const [snap] = await sql<{ rows: { entrantId: string; rank: number }[] }[]>`select rows from standings_snapshots where stage_id = ${stageId} and pool_id is null`;
  expect(snap, "the placement snapshot is stored").toBeDefined();
  return snap!.rows;
}

async function complete(s: Scene) {
  const done = await completeStage(s.auth, s.stageId);
  expect(done.completed, "rig: the double elimination completed").toBe(true);
  return done;
}

/** The whole 8-draw, home wins every line, completed. */
async function finished8(opts: { reset?: boolean; cut?: { from: number; to: number } } = {}): Promise<Scene & { want: ReadonlyMap<string, number>; reading: Reading; rows: FixtureRow[] }> {
  const s = await deScene({ n: 8, ...opts });
  await playRows(s.auth, s.stageId);
  await complete(s);
  const rows = await rowsOf(s.stageId);
  const reading = readRulebook(rows, s.ids);
  return { ...s, want: reading.places, reading, rows };
}

const storedOrderOf = (rows: readonly { entrantId: string }[]) => rows.map((r) => r.entrantId);

// ---------------------------------------------------------------------------------------------------------------------------------
// The readers (P2 to P13, P17 to P21 of the task's table), each asked through its own exported function.
// ---------------------------------------------------------------------------------------------------------------------------------

type Census = Awaited<ReturnType<typeof finished8>>;

interface Asked {
  /** Entrants this reader answered for; the table reads 8, the pins say what they read in their own words. */
  checked: number;
}

const sharedCell = (rank: number) => t(en as Dict, "table.sharedRank", { rank });

const READERS: { id: string; what: string; ask: (c: Census) => Promise<Asked> }[] = [
  {
    id: "P2",
    what: "StandingsTable: the chip on exactly the holders of a shared place",
    async ask(c) {
      const rows = (await getStandings(c.auth, c.stageId)).rows as StandingsRow[];
      const names = Object.fromEntries([...c.names]);
      const html = renderToStaticMarkup(createElement(StandingsTable, { rows, metricSpecs: [], cascade: [], entrantNames: names, dict: en as Dict, stageKind: "double_elim" }));
      const chips = [...html.matchAll(/data-testid="standings-shared-place-([0-9a-f-]+)"/g)].map((m) => m[1]).sort();
      expect(chips, "the chip is worn by the holders of 5th and of 7th, and nobody else").toEqual(sharedIn(c.want));
      return { checked: rows.length };
    },
  },
  {
    id: "P3",
    what: "the standings export: the shared place in the dictionary's own words",
    async ask(c) {
      const model = await buildDivisionDocModel(c.auth, c.divisionId, "standings", { printedAt: "2030-01-01T00:00:00.000Z" });
      const cells = model.sections.flatMap((s) => s.table?.rows ?? []).map((r) => String(r[0]));
      const held = (rank: number) => ranksList(c.want).filter((x) => x === rank).length;
      expect(cells.sort()).toEqual(ranksList(c.want).map((r) => (held(r) > 1 ? sharedCell(r) : String(r))).sort());
      return { checked: cells.length };
    },
  },
  {
    id: "P4",
    what: "getStageStandings (GET /stages/{id}/standings)",
    async ask(c) {
      const out = await getStageStandings(c.auth, c.stageId);
      expect(rank(out.rows as { entrantId: string; rank?: number }[])).toEqual(c.want);
      return { checked: out.rows.length };
    },
  },
  {
    id: "P5",
    what: "publicStandings (the public API's document)",
    async ask(c) {
      const doc = (await publicStandings(c.orgSlug, c.compSlug, c.divSlug)) as { standings: { stage_id: string; rows: { entrantId: string; rank?: number }[] }[] };
      const snap = doc.standings.find((s) => s.stage_id === c.stageId);
      expect(snap, "the bracket's placement snapshot is public").toBeDefined();
      expect(rank(snap!.rows)).toEqual(c.want);
      return { checked: snap!.rows.length };
    },
  },
  {
    id: "P6",
    what: "buildTableView (the hub's table model)",
    async ask(c) {
      const rows = (await getStandings(c.auth, c.stageId)).rows as StandingsRow[];
      const view = buildTableView({
        id: "t", division: { id: c.divisionId, slug: c.divSlug, name: "Open" }, caption: "Double", fullHref: "/", rows, metricSpecs: [], cascade: [],
        entrantNames: Object.fromEntries([...c.names]), entrantLogos: {}, entrantColours: {}, championIds: [], updatedAt: "2030-01-01T00:00:00.000Z",
        msg: (key, vars) => t(en as Dict, key as never, vars), rules: null, dateOf: () => null, stageKind: "double_elim",
      });
      expect(rank(view.rows.map((r) => ({ entrantId: r.entrantId, rank: r.rank })))).toEqual(c.want);
      return { checked: view.rows.length };
    },
  },
  {
    id: "P7",
    what: "/present: a finished bracket is its bracket slide, never a table of places (pin, ST-G7)",
    async ask(c) {
      const data = await getPublicDivision(c.orgSlug, c.compSlug, c.divSlug);
      expect(data, "the public division").not.toBeNull();
      const slides = await buildPublicDivisionSlides({ division: data!.division, stages: data!.stages, pools: data!.pools, fixtures: data!.fixtures, standings: data!.standings, entrants: data!.entrants });
      const mine = data!.standings.find((s) => s.stage_id === c.stageId);
      expect(slides.filter((s) => s.kind === "standings"), "no table of places on the kiosk").toEqual([]);
      expect(slides.filter((s) => s.kind === "bracket").length, "the bracket is drawn").toBeGreaterThan(0);
      return { checked: (mine?.rows as unknown[]).length };
    },
  },
  {
    id: "P8",
    what: "the OG card: the route hands it no bracket snapshot; handed one, it prints the STORED rank, never the position",
    async ask(c) {
      const data = await getPublicDivision(c.orgSlug, c.compSlug, c.divSlug);
      const stageKinds = new Map(data!.stages.map((st) => [st.id, st.kind]));
      const table = data!.standings.find((s) => !isBracketPlacement(stageKinds.get(s.stage_id) ?? ""));
      expect(table, "the card's table pick (the route's own predicate) finds no table in a bracket-only division").toBeUndefined();
      const rows = (await getStandings(c.auth, c.stageId)).rows as StandingsRow[];
      const model = standingsCardModel({
        orgName: "Org", competitionName: "Cup", divisionName: "Open", logo: null, branding: [null, null], youth: false, entrantKind: "individual",
        rows: rows.map((r) => ({ rank: r.rank ?? null, entrantId: r.entrantId, played: r.played, points: r.points })),
        names: Object.fromEntries([...c.names]), rules: null, title: null, joinNames: (a, b) => `${a} & ${b}`,
      });
      // The card's own top six: 1, 2, 3, 4, 5, 5 - the sixth row reads 5, where a positional label would read 6.
      expect(model.rows.map((r) => r.rank)).toEqual(ranksList(c.want).slice(0, 6).map(String));
      return { checked: model.rows.length };
    },
  },
  {
    id: "P9",
    what: "news posts: the top of a table is a TABLE stage's reader - a double elimination's decided line drafts a result and no standings (pin)",
    async ask(c) {
      await sql`update divisions set auto_posts = true where id = ${c.divisionId}`;
      const gf = c.rows.find((r) => r.ext_key === "gf")!;
      const drafts = await withTenant(c.auth.orgId, (tx) => draftPostsForDecidedFixture(tx, gf.id, true));
      expect(drafts.length, "the one result post, no round recap").toBe(1);
      expect(JSON.stringify(drafts)).not.toMatch(/moves up|top of the table|standings/i);
      return { checked: c.ids.length };
    },
  },
  {
    id: "P10",
    what: "sourceOfficials: a shared rank names the share instead of picking one",
    async ask(c) {
      const out = await sourceOfficials(c.auth, c.stageId, { sources: [{ kind: "rank", fromStage: c.stageId, take: [{ rank: 1 }, { rank: 4 }, { rank: 5 }, { rank: 7 }] }] });
      const holder = (rank: number) => [...c.want].filter(([, r]) => r === rank).map(([id]) => id);
      expect(out.resolved.map((r) => r.entrant_id).sort()).toEqual([...holder(1), ...holder(4)].sort());
      expect(out.pending.map((p) => ({ code: p.code, rank: (p as { rank?: number }).rank, holders: (p as { holders?: number }).holders }))).toEqual([
        { code: "shared_rank", rank: 5, holders: 2 },
        { code: "shared_rank", rank: 7, holders: 2 },
      ]);
      return { checked: out.resolved.length + out.pending.length };
    },
  },
  {
    id: "P11",
    what: "computeSeedProposal: a cut 5-8 seats the four, and each shared place is a shared_place tie by name",
    async ask(c) {
      expect(c.destId, "this scene was built with a destination").not.toBeNull();
      const proposal = await computeSeedProposal(c.auth, c.destId!);
      const q = proposal.computed.qualifiers;
      expect(q.map((x) => x.source.rank).sort(), "the qualifier's source reads the rank held, never a slot").toEqual([5, 5, 7, 7]);
      expect(q.map((x) => x.entrantId).sort()).toEqual([...c.want].filter(([, r]) => r >= 5).map(([id]) => id).sort());
      const ties = proposal.computed.ties;
      expect(ties.map((x) => x.reason), "one tie per shared place").toEqual(["shared_place", "shared_place"]);
      expect(ties.map((x) => [...x.entrantIds].sort()).sort()).toEqual(
        [5, 7].map((r) => [...c.want].filter(([, x]) => x === r).map(([id]) => id).sort()).sort(),
      );
      return { checked: q.length };
    },
  },
  {
    id: "P12",
    what: "getStandings (the completion read of the stored places)",
    async ask(c) {
      const out = await getStandings(c.auth, c.stageId);
      expect(rank(out.rows as { entrantId: string; rank?: number }[])).toEqual(c.want);
      return { checked: out.rows.length };
    },
  },
  {
    id: "P13",
    what: "the writer: the placement snapshot and the stage_completed event's places",
    async ask(c) {
      const rows = await storedRows(c.stageId);
      expect(rank(rows)).toEqual(c.want);
      const [ev] = await sql<{ payload: { places?: { entrantId: string; rank: number }[] } }[]>`
        select payload from division_events where division_id = ${c.divisionId} and type = 'stage_completed' order by seq desc limit 1`;
      expect(rank(ev!.payload.places ?? [])).toEqual(c.want);
      return { checked: rows.length };
    },
  },
  {
    id: "P17",
    what: "serialiseLevelRanks / serialiseLevelRanksPerPool: a decided table keeps every rank, none nulled",
    async ask(c) {
      const rows = (await getStageStandings(c.auth, c.stageId)).rows as { entrantId: string; rank?: number; level?: boolean; pool: string | null }[];
      for (const out of [serialiseLevelRanks(rows), serialiseLevelRanksPerPool(rows)]) expect(rank(out)).toEqual(c.want);
      return { checked: rows.length };
    },
  },
  {
    id: "P18",
    what: "readSingleTableSnapshot: the placement snapshot (pool_id is null) comes back whole",
    async ask(c) {
      const snap = await withTenant(c.auth.orgId, (tx) => readSingleTableSnapshot<{ entrantId: string; rank?: number }[]>(tx, c.stageId));
      expect(snap, "the stage's single table").toBeDefined();
      expect(rank(snap!.rows)).toEqual(c.want);
      return { checked: snap!.rows.length };
    },
  },
  {
    id: "P19",
    what: "embedDivisionData (the embed widget's input)",
    async ask(c) {
      const out = await embedDivisionData(c.divisionId);
      expect(out.ok, "the embed resolves (Pro, public)").toBe(true);
      if (!out.ok) throw new Error("unreachable");
      const snap = out.data.standings.find((s) => s.stage_id === c.stageId);
      expect(snap).toBeDefined();
      expect(rank(snap!.rows as { entrantId: string; rank?: number }[])).toEqual(c.want);
      return { checked: (snap!.rows as unknown[]).length };
    },
  },
  {
    id: "P20",
    what: "getPublicDivision (the public division page's table input)",
    async ask(c) {
      const data = await getPublicDivision(c.orgSlug, c.compSlug, c.divSlug);
      const snap = data!.standings.find((s) => s.stage_id === c.stageId);
      expect(snap).toBeDefined();
      expect(rank(snap!.rows as { entrantId: string; rank?: number }[])).toEqual(c.want);
      return { checked: (snap!.rows as unknown[]).length };
    },
  },
  {
    id: "P21",
    what: "inStageThenPoolOrder: orders snapshots, never the rows inside one - two rows sharing 5th keep their stored order",
    async ask(c) {
      const stored = await storedRows(c.stageId);
      const [only] = inStageThenPoolOrder([{ stage_id: c.stageId, pool_id: null, rows: stored }], [{ id: c.stageId, seq: 1 }], []);
      expect(storedOrderOf(only!.rows)).toEqual(storedOrderOf(stored));
      // and every reader that hands the table on in stored order keeps the two 5th-place rows in it
      const read = ((await getStandings(c.auth, c.stageId)).rows as { entrantId: string }[]).map((r) => r.entrantId);
      expect(read).toEqual(storedOrderOf(stored));
      const fifth = [...c.want].filter(([, r]) => r === 5).map(([id]) => id);
      expect(read.filter((id) => fifth.includes(id)), "the two 5ths, in the order stored").toEqual(storedOrderOf(stored).filter((id) => fifth.includes(id)));
      return { checked: stored.length };
    },
  },
];

// ---------------------------------------------------------------------------------------------------------------------------------
// The tests
// ---------------------------------------------------------------------------------------------------------------------------------

describe.runIf(HAS_DB)("X-FR-7 an 8-draw played out: two at 5 and two at 7 on every reader", () => {
  it("the rulebook's places for the played draw are 1, 2, 3, 4, 5, 5, 7, 7 (the oracle, off the exits), not the by-seed 1..8", async () => {
    const c = await finished8({ cut: { from: 5, to: 8 } });
    // differential: today a positional label would read 5, 6, 7, 8 for the four who went out in LB rounds 2 and 1
    expect(ranksList(c.want)).toEqual([1, 2, 3, 4, 5, 5, 7, 7]);
    expect(c.reading.lbLines, "anti-vacuity: the six losers'-bracket lines (2 + 2 + 1 + 1) were read").toBe(6);
    expect(c.reading.exits, "six entrants went out in the losers' bracket; the two finalists are named by the title").toBe(6);
    const lbRoundOf = (id: string) => c.rows.filter((r) => laneOf(r) === "LB" && r.outcome?.loser === id).map((r) => lbIndexOf(r.ext_key!) + 1)[0];
    const holders = (rank: number) => [...c.want].filter(([, r]) => r === rank).map(([id]) => id);
    expect(holders(5).map(lbRoundOf).sort(), "rank 5 = the two losers of LB round 2").toEqual([2, 2]);
    expect(holders(7).map(lbRoundOf).sort(), "rank 7 = the two losers of LB round 1").toEqual([1, 1]);
    expect([5, 7].flatMap((r) => holders(r)).length).toBe(4);

    const asked: string[] = [];
    let entrants = 0;
    const perReader: Record<string, number> = { P8: 6, P10: 4, P11: 4 };
    for (const reader of READERS) {
      const out = await reader.ask(c);
      expect(out.checked, `${reader.id} ${reader.what}`).toBe(perReader[reader.id] ?? 8);
      asked.push(reader.id);
      entrants += out.checked;
    }
    // readers asked = 17: P2 to P13 (twelve) and P17 to P21 (five). Each of the table readers read all eight entrants.
    expect(asked).toEqual(["P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10", "P11", "P12", "P13", "P17", "P18", "P19", "P20", "P21"]);
    expect(asked.length).toBe(17);
    // Eight entrants each, bar the three readers that answer for fewer by construction: the card's own top six, the cut's four
    // (places 5 to 8) and the officials' four (ranks 1 and 4 resolved, ranks 5 and 7 named as shared).
    const expected: Record<string, number> = { P8: 6, P10: 4, P11: 4 };
    expect(entrants).toBe(asked.reduce((sum, id) => sum + (expected[id] ?? 8), 0));
  }, 600_000);

  it("every sport: the 8-draw ends 1, 2, 3, 4, 5, 5, 7, 7 whatever the sport (decisions written on the rows, the real onDecided, then Complete)", async () => {
    let swept = 0;
    const checked = await forEachSportAsync(async ({ key, module: sportModule }) => {
      const variant = Object.keys(sportModule.variants)[0];
      if (variant === undefined) throw new Error(`${key} declares no variant`);
      const s = await seedBracket({ sport: key, variant: declaredVariant(key, variant), stageKind: "double_elim", entrants: 8 });
      for (let guard = 0; guard < 40; guard++) {
        const next = (await rowsOf(s.stageId)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null);
        if (next === undefined) break;
        await sql`
          update fixtures set status = 'decided', outcome = ${sql.json({ kind: "win", winner: next.home_entrant_id, loser: next.away_entrant_id })}
           where id = ${next.id}`;
        await onDecided(s.auth, next.id, { autoAdvance: false });
      }
      const done = await completeStage(s.auth, s.stageId);
      expect(done.completed, `${key}: completed`).toBe(true);
      const rows = await rowsOf(s.stageId);
      const ids = [...new Set(rows.flatMap((r) => [r.home_entrant_id, r.away_entrant_id]).filter((x): x is string => x !== null))];
      const reading = readRulebook(rows, ids);
      expect(rank(await storedRows(s.stageId)), `${key}: the stored places are the rulebook's`).toEqual(reading.places);
      expect(ranksList(reading.places), key).toEqual([1, 2, 3, 4, 5, 5, 7, 7]);
      swept++;
    });
    expect(checked, "the registry's whole size, cricket and boardgame in").toBe(builtinModules.length);
    expect(swept).toBe(builtinModules.length);
    expect(builtinModules.some((m) => m.key === "cricket") && builtinModules.some((m) => m.key === "boardgame")).toBe(true);
  }, 900_000);
});

describe.runIf(HAS_DB)("X-FR-9 three share 4th: every reader renders, none throws", () => {
  it("n = 8, a double walkover in LB 2.1: 1, 2, 3, 4, 4, 4, 7, 7 - nobody 5th or 6th", async () => {
    const s = await deScene({ n: 8 });
    // WB, then LB round 1 (the stored lb-r0), then the double walkover on LB round 2's first line (lb-r1-i0), then the rest.
    await playRows(s.auth, s.stageId, (r) => laneOf(r) === "WB" || r.ext_key?.startsWith("lb-r0-") === true);
    const target = (await rowsOf(s.stageId)).find((r) => r.ext_key === "lb-r1-i0")!;
    expect(target.home_entrant_id !== null && target.away_entrant_id !== null, "rig: LB 2.1 is seated").toBe(true);
    await doubleWalkover(s.auth, target.id);
    await playRows(s.auth, s.stageId);
    await complete(s);
    const rows = await rowsOf(s.stageId);
    const reading = readRulebook(rows, s.ids);
    // differential: today bracketPlaceLabels throws "rank 4 is held by 3 rows; a bracket shares a place between two at most"
    expect(ranksList(reading.places)).toEqual([1, 2, 3, 4, 4, 4, 7, 7]);
    expect(sharedIn(reading.places).length, "three share 4th and two share 7th").toBe(5);

    const stored = await storedRows(s.stageId);
    expect(rank(stored), "the writer stores what the rulebook says").toEqual(reading.places);
    const names = Object.fromEntries([...s.names]);
    // P2: the page's table markup renders (it threw), wearing the chip on all five
    const html = renderToStaticMarkup(createElement(StandingsTable, { rows: stored as unknown as StandingsRow[], metricSpecs: [], cascade: [], entrantNames: names, dict: en as Dict, stageKind: "double_elim" }));
    expect([...html.matchAll(/data-testid="standings-shared-place-([0-9a-f-]+)"/g)].map((m) => m[1]).sort()).toEqual(sharedIn(reading.places));
    // P3: the export renders the share in the dictionary's words, three times at 4
    const model = await buildDivisionDocModel(s.auth, s.divisionId, "standings", { printedAt: "2030-01-01T00:00:00.000Z" });
    const cells = model.sections.flatMap((sec) => sec.table?.rows ?? []).map((r) => String(r[0])).sort();
    expect(cells).toEqual(["1", "2", "3", sharedCell(4), sharedCell(4), sharedCell(4), sharedCell(7), sharedCell(7)].sort());
    // P4, P12, P20: the other table readers carry the same ranks
    expect(rank((await getStageStandings(s.auth, s.stageId)).rows as { entrantId: string; rank?: number }[])).toEqual(reading.places);
    expect(rank((await getStandings(s.auth, s.stageId)).rows as { entrantId: string; rank?: number }[])).toEqual(reading.places);
    const data = await getPublicDivision(s.orgSlug, s.compSlug, s.divSlug);
    expect(rank(data!.standings.find((x) => x.stage_id === s.stageId)!.rows as { entrantId: string; rank?: number }[])).toEqual(reading.places);
    // P10: rank 4 names the share of three instead of picking one; 5 and 6 are held by nobody
    const out = await sourceOfficials(s.auth, s.stageId, { sources: [{ kind: "rank", fromStage: s.stageId, take: [{ rank: 4 }, { rank: 5 }] }] });
    expect(out.pending.find((p) => (p as { rank?: number }).rank === 4)).toMatchObject({ code: "shared_rank", holders: 3 });
    // the label authority itself, on the stored rows
    expect(bracketPlaceLabels(stored, "double_elim").size).toBe(8);
  }, 300_000);

  it("a double walkover in the LB final: two at 2nd, shared, nobody 3rd; the winners'-side champion won the grand final unopposed (ruling 306(c), RB6-R10)", async () => {
    const s = await deScene({ n: 8 });
    await playRows(s.auth, s.stageId, (r) => r.ext_key !== "lb-r3-i0" && r.ext_key !== "gf");
    const lbFinal = (await rowsOf(s.stageId)).find((r) => r.ext_key === "lb-r3-i0")!;
    expect(lbFinal.home_entrant_id !== null && lbFinal.away_entrant_id !== null, "rig: the losers' final is seated").toBe(true);
    await doubleWalkover(s.auth, lbFinal.id);
    await playRows(s.auth, s.stageId);
    await complete(s);
    const rows = await rowsOf(s.stageId);
    const reading = readRulebook(rows, s.ids);
    expect(reading.title.kind === "champion" && reading.title.runnerUp, "the grand final had one side").toBeNull();
    // differential: before this, the two walkover sides would rank 3rd and 4th
    expect(ranksList(reading.places)).toEqual([1, 2, 2, 4, 5, 5, 7, 7]);
    expect([...reading.places.values()].includes(3), "nobody is 3rd").toBe(false);
    const stored = await storedRows(s.stageId);
    expect(rank(stored)).toEqual(reading.places);
    const html = renderToStaticMarkup(createElement(StandingsTable, { rows: stored as unknown as StandingsRow[], metricSpecs: [], cascade: [], entrantNames: Object.fromEntries([...s.names]), dict: en as Dict, stageKind: "double_elim" }));
    const chips = [...html.matchAll(/data-testid="standings-shared-place-([0-9a-f-]+)"/g)].map((m) => m[1]).sort();
    expect(chips, "the two walkover sides share 2nd, the 5ths and the 7ths wear the chip").toEqual(sharedIn(reading.places));
    expect(sharedIn(reading.places).length).toBe(6);
    const doubleWalkedOver = [lbFinal.home_entrant_id!, lbFinal.away_entrant_id!].sort();
    expect([...reading.places].filter(([, r]) => r === 2).map(([id]) => id).sort(), "the two at 2nd are the losers' final's two seats").toEqual(doubleWalkedOver);
  }, 300_000);
});

describe.runIf(HAS_DB)("X-FR-7 odd fields", () => {
  const SHAPES: { n: number; ranks: number[]; why: string }[] = [
    { n: 5, ranks: [1, 2, 3, 4, 5], why: "n = 5: one 5th" },
    { n: 6, ranks: [1, 2, 3, 4, 5, 5], why: "n = 6: no 7th" },
    { n: 7, ranks: [1, 2, 3, 4, 5, 5, 7], why: "n = 7: one 7th" },
  ];
  it("n = 7, 6 and 5 played out: the shared places the rulebook leaves (n = 4 is never the only case: every place there is single)", async () => {
    let checked = 0;
    for (const shape of SHAPES) {
      const s = await deScene({ n: shape.n });
      await playRows(s.auth, s.stageId);
      await complete(s);
      const rows = await rowsOf(s.stageId);
      const reading = readRulebook(rows, s.ids);
      expect(ranksList(reading.places), `${shape.why}: the oracle`).toEqual(shape.ranks);
      expect(rank(await storedRows(s.stageId)), shape.why).toEqual(reading.places);
      expect(rank((await getStageStandings(s.auth, s.stageId)).rows as { entrantId: string; rank?: number }[]), shape.why).toEqual(reading.places);
      const html = renderToStaticMarkup(createElement(StandingsTable, { rows: (await storedRows(s.stageId)) as unknown as StandingsRow[], metricSpecs: [], cascade: [], entrantNames: Object.fromEntries([...s.names]), dict: en as Dict, stageKind: "double_elim" }));
      expect([...html.matchAll(/data-testid="standings-shared-place-([0-9a-f-]+)"/g)].map((m) => m[1]).sort(), `${shape.why}: the chip`).toEqual(sharedIn(reading.places));
      checked++;
    }
    expect(checked).toBe(3);
    // n = 5 holds one place only on its own: the share is absent (nobody shares), which is itself a shape the chip must not invent
    expect(SHAPES[0]!.ranks.length).toBe(new Set(SHAPES[0]!.ranks).size);
  }, 600_000);
});

describe.runIf(HAS_DB)("X-FR-6 the reset changes only 1st and 2nd (RB6-R4)", () => {
  it("the same 8-draw results with the reset played and with it off: places 3 to 8 identical, the two finalists exchanged", async () => {
    // Both runs: home wins every line except the grand final, which the losers' champion (the away side) wins. With the reset off
    // that decides the title; with it on, the winners' champion then wins the reset and the title goes back.
    const run = async (reset: boolean) => {
      const s = await deScene({ n: 8, reset });
      await playRows(s.auth, s.stageId, (r) => r.ext_key !== "gf-reset", (r) => r.ext_key !== "gf");
      if (reset) {
        const all = await rowsOf(s.stageId);
        const resetLine = all.find((r) => r.ext_key === "gf-reset")!;
        expect(resetLine.home_entrant_id !== null && resetLine.away_entrant_id !== null, "rig: the reset is owed and seated").toBe(true);
        const wbChampion = all.find((r) => r.ext_key === "wb-r2-i0")!.outcome!.winner;
        await playBadminton(s.auth, resetLine.id, resetLine.home_entrant_id === wbChampion);
      }
      await complete(s);
      const rows = await rowsOf(s.stageId);
      const reading = readRulebook(rows, s.ids);
      expect(rank(await storedRows(s.stageId)), `reset ${reset}: the stored places are the rulebook's`).toEqual(reading.places);
      return { reading, byName: new Map([...reading.places].map(([id, r]) => [s.names.get(id)!, r] as const)) };
    };
    const off = await run(false);
    const on = await run(true);
    for (let seed = 1; seed <= 8; seed++) {
      const name = `B${seed}`;
      if ([1, 2].includes(off.byName.get(name)!)) continue;
      expect(on.byName.get(name), `${name}: a place from 3rd down does not move with the reset`).toBe(off.byName.get(name));
    }
    const finalists = (m: Map<string, number>) => [...m].filter(([, r]) => r <= 2).sort(([, a], [, b]) => a - b).map(([n]) => n);
    expect(finalists(on.byName), "differential: with the reset the winners' champion takes the title back").toEqual([...finalists(off.byName)].reverse());
    expect([...off.byName].filter(([, r]) => r >= 3).length, "anti-vacuity: six places compared").toBe(6);
  }, 600_000);
});

describe.runIf(HAS_DB)("X-FR-8 a withdrawn entrant shares the place of the LB round of the seat they vacate (RB6-R7)", () => {
  it("withdrawn from a winners' round-2 seat, they share LB round 2 with the losers' bracket's own round-2 exit", async () => {
    const { withdrawEntrantCascade } = await import("@/server/usecases/withdrawal");
    const s = await deScene({ n: 8 });
    await playRows(s.auth, s.stageId, (r) => r.ext_key?.startsWith("wb-r0-") === true);
    // wb-r1-i0 (winners' round 2, 1-based) is seated by two winners; one withdraws before it is played.
    const wb2 = (await rowsOf(s.stageId)).find((r) => r.ext_key === "wb-r1-i0")!;
    expect(wb2.home_entrant_id !== null && wb2.away_entrant_id !== null, "rig: the winners' round-2 line is seated").toBe(true);
    const leaver = wb2.away_entrant_id!;
    await withdrawEntrantCascade(s.auth, leaver);
    await playRows(s.auth, s.stageId);
    await complete(s);
    const rows = await rowsOf(s.stageId);
    const reading = readRulebook(rows, s.ids, [{ entrantId: leaver, lane: "WB", round: engineRoundOf(wb2.round_no, "WB", 0) + 1 }]);
    expect(reading.places.get(leaver), "the leaver is out in LB round 2: they share that round's place").toBe(
      [...reading.places].filter(([id]) => id !== leaver && rows.some((r) => laneOf(r) === "LB" && r.ext_key?.startsWith("lb-r1-") && r.outcome?.loser === id)).map(([, r]) => r)[0],
    );
    expect(sharedIn(reading.places), "the leaver is at a shared place").toContain(leaver);
    expect(rank(await storedRows(s.stageId)), "the writer agrees with the rulebook").toEqual(reading.places);
    expect(rank((await getStageStandings(s.auth, s.stageId)).rows as { entrantId: string; rank?: number }[])).toEqual(reading.places);
  }, 300_000);
});

describe.runIf(HAS_DB)("X-FR-7 rounds: the stored round_no and lane, and the engine row built from them", () => {
  it("the engine rows carry the per-lane round and the lane, on every row the stage stores (F1: toBracketFixture's `bracket`)", async () => {
    const c = await finished8();
    const { bracketFixtures } = await withTenant(c.auth.orgId, async (tx) => {
      const inputs = await loadStageInputs(tx as never, c.stageId);
      return readBracketStage(tx, inputs, c.stageId);
    });
    const depth = laneDepthOf(c.rows.map((r) => ({ lane: laneOf(r), roundNo: r.round_no })));
    expect(depth, "an 8-draw's winners' side has three rounds, so the losers' lane's offset is 3").toBe(3);
    let lb = 0;
    for (const r of c.rows) {
      const built = bracketFixtures.find((b) => b.id === r.id);
      expect(built, `${r.ext_key}: the engine row`).toBeDefined();
      expect(built!.bracket, `${r.ext_key}: the engine requires the lane on every row`).toBe(laneOf(r));
      if (laneOf(r) === "LB") {
        // stored round_no 7..10 = the losers' offset (3) + the engine's round (3..6) + 1; the engine's round counts on from the
        // winners' rounds (0..2), so the losers' own index (the rulebook's LB round less 1) is the engine's round less 3.
        expect(r.round_no, `${r.ext_key}: stored`).toBe(depth + built!.round + 1);
        expect(built!.round - depth, `${r.ext_key}: engine`).toBe(lbIndexOf(r.ext_key!));
        lb++;
      }
    }
    expect(lb, "anti-vacuity: the six losers' rows were compared").toBe(6);
    expect(bracketFixtures.length).toBe(c.rows.length);
  }, 300_000);

  it("the carry-over rows (F2 loadBracketFixtures) carry the lane on every row, and their round losers are the oracle's exits", async () => {
    const c = await finished8();
    const loaded = await withTenant(c.auth.orgId, (tx) => loadBracketFixtures(tx, c.stageId));
    expect(loaded.length).toBe(c.rows.length);
    expect(loaded.every((f) => f.bracket !== undefined), "a row without `bracket` would be refused lane_missing").toBe(true);
    const depth = laneDepthOf(c.rows.map((r) => ({ lane: laneOf(r), roundNo: r.round_no })));
    const extKeyOf = new Map(c.rows.map((r) => [r.id, r.ext_key!]));
    const exitsByRound = new Map<number, string[]>();
    for (const f of loaded.filter((x) => x.bracket === "LB")) {
      // the rulebook's LB round (1-based) of a row = the generator's own index + 1, which is the engine's round less the winners' depth, plus 1
      expect(f.round - depth, `${extKeyOf.get(f.id)}: the engine row's round counts on from the winners' rounds`).toBe(lbIndexOf(extKeyOf.get(f.id)!));
      const lbRound = f.round - depth + 1;
      if (f.loser !== undefined) exitsByRound.set(lbRound, [...(exitsByRound.get(lbRound) ?? []), f.loser]);
    }
    // the oracle's: the entrants out in each LB round, from the ranks (rank 7 = round 1, 5 = round 2, 4 = round 3, 3 = round 4)
    const holders = (rank: number) => [...c.want].filter(([, r]) => r === rank).map(([id]) => id).sort();
    expect([1, 2, 3, 4].map((round) => (exitsByRound.get(round) ?? []).sort())).toEqual([holders(7), holders(5), holders(4), holders(3)]);
    expect([...exitsByRound.values()].flat().length, "anti-vacuity: six exits").toBe(6);
  }, 300_000);
});

describe.runIf(HAS_DB)("X-FR-7 a double elimination feeding a next stage", () => {
  it("places 5 to 8 seed a following stage through the real computeSeedProposal; the rows it reads carry the lane", async () => {
    const c = await finished8({ cut: { from: 5, to: 8 } });
    const loaded = await withTenant(c.auth.orgId, (tx) => loadBracketFixtures(tx, c.stageId));
    expect(loaded.length, "anti-vacuity: rows checked").toBeGreaterThan(0);
    expect(loaded.every((f) => f.bracket !== undefined)).toBe(true);
    const proposal = await computeSeedProposal(c.auth, c.destId!);
    const q = proposal.computed.qualifiers;
    expect(q.length).toBe(4);
    expect(q.map((x) => x.entrantId).sort(), "exactly the four who went out in LB rounds 1 and 2").toEqual([...c.want].filter(([, r]) => r >= 5).map(([id]) => id).sort());
    expect(q.map((x) => x.source.rank).sort()).toEqual([5, 5, 7, 7]);
    expect(await getSeedProposal(c.auth, c.destId!), "the proposal is stored").toBeTruthy();
  }, 300_000);

  it("a rank-range cut 5-6 takes both holders of 5th and flags the pair as a shared_place tie by name, as a knockout's shared 3rd is flagged", async () => {
    const c = await finished8({ cut: { from: 5, to: 6 } });
    const proposal = await computeSeedProposal(c.auth, c.destId!);
    const fifth = [...c.want].filter(([, r]) => r === 5).map(([id]) => id).sort();
    expect(proposal.computed.qualifiers.map((x) => x.entrantId).sort(), "both 5ths and nobody else (6th is held by nobody)").toEqual(fifth);
    expect(proposal.computed.ties.length, "one tie: the shared 5th").toBe(1);
    expect(proposal.computed.ties[0]!.reason).toBe("shared_place");
    expect([...proposal.computed.ties[0]!.entrantIds].sort()).toEqual(fifth);
  }, 300_000);
});

describe.runIf(HAS_DB)("X-FR-6 a correction after completion moves the stored places and the public table", () => {
  /** Take a line's decision back: every live event, newest first, as a scorer's Undo does. */
  async function undecide(auth: AuthCtx, fixtureId: string): Promise<void> {
    const live = await sql<{ id: string }[]>`
      select e.id from score_events e
       where e.fixture_id = ${fixtureId} and e.type <> 'core.void'
         and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
       order by e.seq desc`;
    expect(live.length, "rig: the line holds live events to take back").toBeGreaterThan(0);
    for (const e of live) await post(auth, fixtureId, "core.void", { event_id: e.id });
  }

  it("GF1 corrected to the other winner (reset off): the stored 1st and 2nd swap, the public table shows the swap, the places 3 to 8 stand, a proposal fed by the stage goes stale", async () => {
    const c = await finished8({ cut: { from: 5, to: 8 } });
    await computeSeedProposal(c.auth, c.destId!);
    const [proposal] = await sql<{ id: string; status: string }[]>`select id, status from stage_seed_proposals where stage_id = ${c.destId!} order by created_at desc limit 1`;
    expect(proposal?.status, "rig: a draft proposal stands").toBe("draft");
    const before = c.reading;
    expect(before.title.kind).toBe("champion");
    const champion = (before.title as { champion: string }).champion;
    const runnerUp = (before.title as { runnerUp: string }).runnerUp;

    const gf = c.rows.find((r) => r.ext_key === "gf")!;
    await undecide(c.auth, gf.id);
    await playBadminton(c.auth, gf.id, gf.home_entrant_id !== champion); // the other side wins
    const rows = await rowsOf(c.stageId);
    const after = readRulebook(rows, c.ids);
    // differential: today the refresh returns false for double_elim and the table keeps the old champion
    expect(after.places.get(champion), "rig: the correction swapped the finalists").toBe(2);
    expect(after.places.get(runnerUp)).toBe(1);
    const stored = await storedRows(c.stageId);
    expect(rank(stored), "the stored snapshot is the corrected places").toEqual(after.places);
    for (const [id, r] of before.places) if (id !== champion && id !== runnerUp) expect(after.places.get(id), "places 3 to 8 stand").toBe(r);
    // the public table's input shows the swap
    const data = await getPublicDivision(c.orgSlug, c.compSlug, c.divSlug);
    expect(rank(data!.standings.find((x) => x.stage_id === c.stageId)!.rows as { entrantId: string; rank?: number }[])).toEqual(after.places);
    // and the proposal this stage seeds was marked stale
    const [stale] = await sql<{ status: string }[]>`select status from stage_seed_proposals where id = ${proposal!.id}`;
    expect(stale?.status).toBe("stale");
    // the sequence's second step: a second identical refresh writes nothing
    const [t0] = await sql<{ updated_at: string }[]>`select updated_at from standings_snapshots where stage_id = ${c.stageId} and pool_id is null`;
    expect(await refreshCompletedBracketPlacement(c.auth.orgId, c.stageId), "nothing moved: nothing written").toBe(false);
    const [t1] = await sql<{ updated_at: string }[]>`select updated_at from standings_snapshots where stage_id = ${c.stageId} and pool_id is null`;
    expect(t1!.updated_at).toEqual(t0!.updated_at);
  }, 600_000);

  /** The line's live game-summary events, oldest first. */
  const liveGames = (fixtureId: string) =>
    sql<{ id: string }[]>`
      select e.id from score_events e
       where e.fixture_id = ${fixtureId} and e.type = 'badminton.game.summary'
         and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
       order by e.seq`;
  const replaceGame = async (auth: AuthCtx, fixtureId: string, targetId: string, payload: { home: number; away: number }) =>
    scoreEvent(auth, fixtureId, { expected_seq: await tip(fixtureId), type: "badminton.game.summary", payload, replaces_event_id: targetId } as never);
  const snapshotStamp = async (stageId: string) =>
    (await sql<{ updated_at: string; rows: unknown }[]>`select updated_at, rows from standings_snapshots where stage_id = ${stageId} and pool_id is null`)[0]!;

  it("the pair: a score-only correction of a decided LB line leaves every stored place equal and writes nothing, twice; a winner-changing one in the finished bracket is refused 409", async () => {
    const c = await finished8();
    const line = c.rows.find((r) => r.ext_key === "lb-r0-i0")!;
    const decided = await fixtureRow(line.id);
    expect(decided.status, "rig: the losers' round-1 line is decided and its next line was played").toBe("decided");
    const before = await snapshotStamp(c.stageId);
    expect(rank(await storedRows(c.stageId))).toEqual(c.want);

    // score-only: the first game re-recorded 21-5 for the same side - the same winner, so nothing to move
    for (const away of [5, 7]) {
      const games = await liveGames(line.id);
      expect(games.length, "premise: two live games").toBe(2);
      await replaceGame(c.auth, line.id, games[0]!.id, { home: 21, away });
      expect((await fixtureRow(line.id)).outcome, "the decision is the same").toEqual(decided.outcome);
      const now = await snapshotStamp(c.stageId);
      expect(now.updated_at, `the refresh answered false: the snapshot was not rewritten (second pass ${away === 7})`).toEqual(before.updated_at);
      expect(now.rows).toEqual(before.rows);
    }
    expect(await refreshCompletedBracketPlacement(c.auth.orgId, c.stageId), "asked directly, still nothing to write").toBe(false);

    // winner-changing: the second game given to the other side makes it 1-1, so the line is undecided and its winner unseated
    const games = await liveGames(line.id);
    const refused = await replaceGame(c.auth, line.id, games[1]!.id, { home: 10, away: 21 }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(refused, "the correction was refused").toBeInstanceOf(HttpError);
    expect((refused as HttpError).status).toBe(409);
    expect((refused as HttpError).code, "by the started next line (hasStarted), not by accident").toBe("NEXT_MATCH_STARTED");
    expect((await fixtureRow(line.id)).outcome, "the ledger is untouched").toEqual(decided.outcome);
    expect(rank(await storedRows(c.stageId)), "and so are the places").toEqual(c.want);
  }, 600_000);
});
