// Hall TV court screens, plan Task 2 (docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md; spec
// docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.2, §5.5, §5.6, §6, §6b): the PUBLIC court read
// model behind `seazn.club/tv/{code}`: `getCourtView` (one court, or a quick match's one implicit court) and `getWallView` (every
// court of a competition).
//
// The rules under test, from the spec and the plan, never from the code:
//  - a court holds ONE match at a time. Two in play is bad data: the view shows the EARLIEST kick-off only, with no second match
//    and no other-court field (§6b, review focus 1). A kick-off is the match's `core.start` event, not `scheduled_at`;
//  - none in play: "up next", the next match by `scheduled_at`, with NO countdown field anywhere on the type (§5.5); everything
//    finished: "standings"; a court with no match at all is not an error, it is "up next" with nothing (ruling c);
//  - a revoked, unknown, wrong-kind or deleted link, an archived competition or court: "unavailable", with none of the org's data
//    (review focus 2);
//  - names pass the division's own policy (youth privacy, `lib/name-display.ts`): a team is never masked;
//  - a team colour is kept only when it clears WCAG 4.5:1 against the sport's board; else null (the design uses fixed side tones);
//  - `serving` is the engine's own answer where the sport has a serve reader, else null: never guessed;
//  - `realtime` is the org's entitlement for THIS competition, which is what picks push over a 10 s poll.
// Sport: the court read model is sport-agnostic, so the sweeps run on generic (names, order, state), badminton and tennis (serve,
// levels: the two shapes a serve takes), football (teams, the colour rule, no serve reader). Every sweep counts what it checked.
//
// Real Postgres required (skipped without DATABASE_URL; CI runs them).
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { maskDisplayName } from "@/lib/name-display";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { closedGames, scoreLevels } from "@/lib/score/levels";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildTvFrame } from "@/components/tv/core/build-tv-frame";
import { BADMINTON_DESIGN } from "@/components/tv/designs/badminton/badminton-design";
import { keyLabels, partOf, partsOf, textOf } from "@/components/tv/designs/__tests__/_frame";
import { resolveSportPalette } from "@/components/v2/scorepad/v3/sport-theme";
import { BYE_SLOT_LABEL } from "@/lib/bye-line";
import { systemAuth } from "@/lib/quick-match-auth";
import { appendEvent } from "@/server/engine-db/append-event";
import { post } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { goldenCorpora } from "@seazn/engine/testkit";
import { servingSideOf } from "@/server/engine-db/serving";
import { deleteCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { putScheduleSettings, startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { tvStandingsOf } from "@/server/tv/standings";
import { createCourt, createVenue } from "@/server/usecases/venues";
import { createQuickMatchAnyFormat } from "@/server/usecases/__tests__/_quick-match-knockout";
import { ORG_TZ, at, between, iso, person, place, seedCompetition as seedCompetitionRaw, seedDay as seedDayRaw, setStatus, type Day, type Pair } from "@/server/usecases/__tests__/_match-day-seed";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { hardDeleteQuickMatchCompetition } from "@/server/usecases/quick-match-delete";
import { resolveQuickMatchToken } from "@/server/usecases/quick-match-home";
import { hashVisitorKey, mintVisitorKey } from "@/server/usecases/quick-match-tokens";
import type { CreateQuickMatch } from "@/server/api-v1/schemas";
import { createQuickMatchTvLink, createTvLink, generateTvCode, regenerateTvLink, revokeTvLink, setScoringQr, type TvLink } from "../links";
import { getCourtView, getWallView, type CourtView } from "../court-view";
import { BWF, GAME2_RALLY_ENDS, badmintonFixtures, engineSays, record, voidOf, type GoldenEvent } from "./_serve-rig";

vi.stubEnv("DEVICE_LINK_KEK", randomBytes(32).toString("hex")); // a quick match's create seals a device-link secret
vi.mock("@/server/logger", () => {
  const quiet: Record<string, unknown> = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined, trace: () => undefined, fatal: () => undefined };
  quiet.child = () => quiet;
  return { log: quiet };
});
vi.mock("@/lib/posthog-server", async (orig) => ({ ...(await orig<typeof import("@/lib/posthog-server")>()), captureServer: vi.fn() }));
// A seam to change the database BETWEEN the court view's two reads (the matches, then what they show): `kickoffsOf` is the call that
// sits between them. Off (null) for every test but the race tests, which set it and prove it ran.
const race = vi.hoisted(() => ({ run: null as null | (() => Promise<void>), ran: 0 }));
vi.mock("@/server/engine-db/kickoff", async (orig) => {
  const real = await orig<typeof import("@/server/engine-db/kickoff")>();
  return {
    ...real,
    kickoffsOf: async (...args: Parameters<typeof real.kickoffsOf>) => {
      const run = race.run;
      race.run = null;
      if (run) {
        race.ran++;
        await run();
      }
      return real.kickoffsOf(...args);
    },
  };
});

const HAS_DB = !!process.env.DATABASE_URL;

/** The view of a link that opens nothing: no org data at all, and the generic design (review focus 2 and 5). */
const UNAVAILABLE: CourtView = {
  state: "unavailable",
  sportKey: "generic",
  courtName: "",
  match: null,
  realtime: false,
  palette: { sportKey: "generic" },
  scoringQr: { enabled: false, fixtureId: null },
  competitionId: "",
  divisionIds: [],
  nextRefreshAt: null,
  nextAt: null,
  timeZone: null,
  standings: null,
};

/** The wall of a link that opens nothing. */
const UNAVAILABLE_WALL = { state: "unavailable", courts: [], competitionId: "", competitionName: "", realtime: false, divisionIds: [], nextRefreshAt: null };

// ── what the type may and may not carry (review focus 1; ruling a, b, d) ─────────────────────────────────────────────────
/** Every key of the types, from the brief (plus the three the wall and the transport need, named in the report). A new key is a
 *  decision, not an accident: this list fails until it is made. */
const COURT_VIEW_KEYS = ["competitionId", "courtName", "divisionIds", "match", "nextAt", "nextRefreshAt", "palette", "realtime", "scoringQr", "sportKey", "standings", "state", "timeZone"];
const COURT_MATCH_KEYS = ["divisionId", "elapsed", "fixtureId", "levels", "lines", "serving", "sides", "status"];
const SIDE_KEYS = ["colour", "name"];
const WALL_VIEW_KEYS = ["competitionId", "competitionName", "courts", "divisionIds", "nextRefreshAt", "realtime", "state"];
/** What the owner ruled OUT of the board: a countdown (5.5), another court's match or a ticker (6b, review focus 1), a follow QR (5.4). */
const FORBIDDEN_KEY = /countdown|remaining|startsin|startin|eta$|ticker|chip|follow|other|alsolive|nextmatch/i;

function keysDeep(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
  else if (typeof v === "object" && v !== null) {
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      keysDeep(x, out);
    }
  }
  return out;
}

function expectShape(view: CourtView): number {
  expect(Object.keys(view).sort()).toEqual(COURT_VIEW_KEYS);
  let checked = 1;
  if (view.match !== null) {
    expect(Object.keys(view.match).sort()).toEqual(COURT_MATCH_KEYS);
    for (const s of view.match.sides) expect(Object.keys(s).sort()).toEqual(SIDE_KEYS);
    checked += 3;
  }
  const bad = keysDeep(view).filter((k) => FORBIDDEN_KEY.test(k));
  expect(bad, "a key the owner ruled out").toEqual([]);
  return checked;
}

// ── rig ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A division in `setup` has published no schedule, and a court acts idle for it (the publish gate, header of court-view.ts). Every
 *  seed below publishes its divisions (`scheduled`), so the gate is exercised only by its own tests, which seed with the raw helpers. */
const publish = async (competitionId: string): Promise<void> => {
  await sql`update divisions set status = 'scheduled' where competition_id = ${competitionId} and status = 'setup'`;
};
async function seedDay(): Promise<Day> {
  const day = await seedDayRaw();
  await publish(day.comp.id);
  return day;
}
const seedCompetition: typeof seedCompetitionRaw = async (...args) => {
  const comp = await seedCompetitionRaw(...args);
  await publish(comp.id);
  return comp;
};
/** What the database says the org's `realtime` entitlement is for a competition: its own SQL function, a second implementation
 *  beside the one the read model calls (`lib/entitlements.ts`), so the two are compared and neither is trusted. */
const sqlRealtime = async (orgId: string, competitionId: string): Promise<boolean> => {
  const [r] = await sql<{ on: boolean | null }[]>`select org_has_feature(${orgId}::uuid, 'realtime', ${competitionId}::uuid) as on`;
  return r!.on === true;
};
const pairsOf = (day: Day): { p1: Pair; p2: Pair; p3: Pair; p4: Pair } => {
  const [p1, p2, p3, p4] = day.comp.pairs;
  return { p1: p1!, p2: p2!, p3: p3!, p4: p4! };
};
const courtLink = (day: Day, courtId: string, scoringQr?: boolean): Promise<TvLink> =>
  createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId, ...(scoringQr === undefined ? {} : { scoringQr }) });
const wallLink = (day: Day): Promise<TvLink> => createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id });

/** Started for real: a `core.start` score event at `minute` (the kick-off the read model reads) and the status it puts. */
async function start(day: Day, fixtureId: string, minute: number): Promise<void> {
  await sql`
    insert into score_events (fixture_id, org_id, seq, type, payload, recorded_at)
    values (${fixtureId}, ${day.orgId}, 1, 'core.start', '{}', ${at(minute)})`;
  await setStatus(fixtureId, "in_play");
}

const finish = (fixtureId: string): Promise<void> => setStatus(fixtureId, "decided");

/** The statuses the database declares for a table's status column, read from its own check constraint (never a list typed here);
 *  `marker` is a status only that constraint holds. */
async function declaredStatuses(table: "fixtures" | "divisions" = "fixtures", marker = "needs_decision"): Promise<string[]> {
  const rows = await sql<{ def: string }[]>`
    select pg_get_constraintdef(oid) as def from pg_constraint
     where conrelid = ${table}::regclass and contype = 'c' and pg_get_constraintdef(oid) like ${"%" + marker + "%"}`;
  const [row] = rows;
  if (!row) throw new Error(`precondition: the ${table} status check constraint was not found`);
  return [...row.def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]!);
}

/** Make one pair entrant's name carry a surname, so a mask has something to cut. */
async function rename(entrantId: string, name: string): Promise<void> {
  await sql`update entrants set display_name = ${name} where id = ${entrantId}`;
}

let BADMINTON_V: string;
const createdQuickMatchCompetitions: string[] = [];
const SIDES = ["Ravi & Sam", "Priya & Tom", "Lee & Ana", "Jo & Max"];
async function makeQuickMatch(format: "league" | "league_knockout" = "league"): Promise<Awaited<ReturnType<typeof resolveQuickMatchToken>> & object> {
  const input: CreateQuickMatch = {
    name: `TV qm ${randomUUID().slice(0, 8)}`,
    sport_key: "badminton",
    variant_key: BADMINTON_V,
    kind: "pair",
    format,
    qualifiers: format === "league_knockout" ? 2 : null,
    sides: SIDES,
    plays: 1,
    email: null,
    locale: "en",
  };
  const out = await createQuickMatchAnyFormat(input, { visitorHash: hashVisitorKey(mintVisitorKey()) });
  createdQuickMatchCompetitions.push(out.competitionId);
  const row = await resolveQuickMatchToken(out.token);
  if (!row) throw new Error(`precondition: quick match ${out.id} does not resolve`);
  return row;
}

beforeAll(async () => {
  if (!HAS_DB) return;
  const [row] = await sql<{ key: string }[]>`
    select key from sport_variants where sport_key = 'badminton' and is_system and org_id is null order by key limit 1`;
  if (!row) throw new Error("no system badminton variant: run `npm run sync:sports` against this database");
  BADMINTON_V = row.key;
});

afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  for (const id of createdQuickMatchCompetitions) await hardDeleteQuickMatchCompetition(id).catch(() => undefined);
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

// ── the court view ──────────────────────────────────────────────────────────────────────────────────────────────────────
describe.skipIf(!HAS_DB)("getCourtView: a match in play (a)", () => {
  it("one live match: the court, both sides, the sport, the divisions to follow, and how long it has been on (a count-up, never a countdown)", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    await start(day, f.id, 5);
    const link = await courtLink(day, day.courts.c1);

    const view = await getCourtView(link.code, at(8));

    expect(view.state).toBe("live");
    expect(view.sportKey).toBe("generic");
    expect(view.palette).toEqual({ sportKey: "generic" });
    expect(view.courtName).toBe("Court 1");
    expect(view.divisionIds).toEqual([day.comp.divisionId]);
    expect(view.competitionId, "the division door's key").toBe(day.comp.id);
    const nameOf = (id: string) => day.comp.pairs.find((p) => p.id === id)!.name;
    expect(view.match).toMatchObject({
      fixtureId: f.id,
      divisionId: day.comp.divisionId,
      status: "in_play",
      sides: [{ name: nameOf(f.home) }, { name: nameOf(f.away) }],
      // Kicked off at minute 5, read at minute 8: three minutes on.
      elapsed: 180,
    });
    expect(expectShape(view)).toBeGreaterThan(1);
  });

  it("the clock never runs backwards: a kick-off after `now` (clock skew) reads 0, and an in-play match with no recorded kick-off reads null, never a made-up time", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const skewed = between(day.comp, p1, p2);
    const unstamped = between(day.comp, p3, p4);
    await place(day, skewed.id, 0, day.courts.c1);
    await place(day, unstamped.id, 0, day.courts.c2);
    await start(day, skewed.id, 20);
    await setStatus(unstamped.id, "in_play"); // in play, but no `core.start` on its ledger
    const a = await getCourtView((await courtLink(day, day.courts.c1)).code, at(10));
    const b = await getCourtView((await courtLink(day, day.courts.c2)).code, at(10));
    expect(a.match?.elapsed).toBe(0);
    expect(b.state).toBe("live");
    expect(b.match?.elapsed).toBeNull();
  });
});

describe.skipIf(!HAS_DB)("getCourtView: names (a) and teams", () => {
  it("names pass the division's own policy: full, first-initial, and a youth division's default; a stricter person opt-out masks that entrant alone", async () => {
    // Expected strings are `lib/name-display.ts`'s own documented convention ("Arun Kumar" -> "Arun K.", a pair's sides joined by
    // "&" each masked) and its resolution table (an explicit setting wins; none: youth masks, adult does not).
    const rows: { setting: string | null; youth: boolean; masked: boolean }[] = [
      { setting: null, youth: false, masked: false },
      { setting: "full", youth: false, masked: false },
      { setting: "first_initial", youth: false, masked: true },
      { setting: null, youth: true, masked: true },
      { setting: "full", youth: true, masked: false },
    ];
    let checked = 0;
    for (const row of rows) {
      const day = await seedDay();
      const { p1, p2 } = pairsOf(day);
      const f = between(day.comp, p1, p2);
      await rename(p1.id, "Ann Archer & Bob Bell");
      await rename(p2.id, "Cat Cole & Dan Dorn");
      await sql`update divisions set player_name_display = ${row.setting}, youth = ${row.youth} where id = ${day.comp.divisionId}`;
      await place(day, f.id, 0, day.courts.c1);
      await start(day, f.id, 1);
      const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(2));
      const full: Record<string, string> = { [p1.id]: "Ann Archer & Bob Bell", [p2.id]: "Cat Cole & Dan Dorn" };
      const masked: Record<string, string> = { [p1.id]: "Ann A. & Bob B.", [p2.id]: "Cat C. & Dan D." };
      const table = row.masked ? masked : full;
      expect(view.match!.sides.map((s) => s.name), JSON.stringify(row)).toEqual([table[f.home], table[f.away]]);
      checked++;
    }
    expect(checked).toBe(rows.length);

    // The consent axis: a full-names division still masks the entrant that holds a person who opted out, and only that one.
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await rename(p1.id, "Ann Archer & Bob Bell");
    await rename(p2.id, "Cat Cole & Dan Dorn");
    await sql`update persons set consent = ${sql.json({ public_name: false })} where id = ${p1.people[0]!.id}`;
    await place(day, f.id, 0, day.courts.c1);
    await start(day, f.id, 1);
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(2));
    const expected = { [p1.id]: "Ann A. & Bob B.", [p2.id]: "Cat Cole & Dan Dorn" };
    expect(view.match!.sides.map((s) => s.name)).toEqual([expected[f.home], expected[f.away]]);
  });

  it("a team's own declared name is never masked, whatever the division's policy (the bypass every public surface keeps)", async () => {
    const day = await seedDay();
    const teams = await seedCompetition(day.auth, "Teams", [], { courts: [day.courts.c3], teams: ["Green Dragons FC", "Blue Herons United", "Red Foxes", "Gold Lions"] });
    await sql`update divisions set player_name_display = 'first_initial', youth = true where id = ${teams.divisionId}`;
    const f = teams.fixtures[0]!;
    await sql`update fixtures set court_id = ${day.courts.c3}, scheduled_at = ${at(0)} where id = ${f.id}`;
    await sql`update fixtures set status = 'in_play' where id = ${f.id}`;
    const link = await createTvLink(day.auth, { kind: "court", competitionId: teams.id, courtId: day.courts.c3 });
    const view = await getCourtView(link.code, at(1));
    const nameOf = (id: string) => teams.pairs.find((p) => p.id === id)!.name;
    expect(view.match!.sides.map((s) => s.name)).toEqual([nameOf(f.home), nameOf(f.away)]);
    // Premise: this policy WOULD have cut these names had they been a person's (first name and last initial), so the team
    // bypass is what kept them whole.
    for (const side of view.match!.sides) expect(maskDisplayName(side.name, "first_initial"), side.name).not.toBe(side.name);
    expect(view.sportKey).toBe("football");
  });

  it("a seat nobody holds yet (a bracket's TBD side) reads '—', as the public pages write it, never blank or a made-up name", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    await sql`update fixtures set away_entrant_id = null where id = ${f.id}`;
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(0));
    expect(view.state).toBe("upnext");
    const nameOf = (id: string) => day.comp.pairs.find((p) => p.id === id)!.name;
    expect(view.match!.sides.map((s) => s.name)).toEqual([nameOf(f.home), "—"]);
  });
});

describe.skipIf(!HAS_DB)("getCourtView: two live matches (b)", () => {
  it("the EARLIEST KICK-OFF is shown, not the earliest scheduled and not the lowest id; nothing of the other match is in the view; a match with no recorded kick-off loses to one that has", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    // Court 1: the match scheduled FIRST kicked off LATER. Court 2: the other way round. Court 3: one has no kick-off at all.
    const a1 = between(day.comp, p1, p2);
    const a2 = between(day.comp, p3, p4);
    const b1 = between(day.comp, p1, p3);
    const b2 = between(day.comp, p2, p4);
    const c1 = between(day.comp, p1, p4);
    const c2 = between(day.comp, p2, p3);
    await place(day, a1.id, 0, day.courts.c1);
    await place(day, a2.id, 30, day.courts.c1);
    await place(day, b1.id, 0, day.courts.c2);
    await place(day, b2.id, 30, day.courts.c2);
    await place(day, c1.id, 0, day.courts.c3);
    await place(day, c2.id, 30, day.courts.c3);
    await start(day, a1.id, 20);
    await start(day, a2.id, 5); // started first, scheduled second
    await start(day, b1.id, 5); // started first, scheduled first
    await start(day, b2.id, 20);
    await setStatus(c1.id, "in_play"); // in play, never stamped: sorts last
    await start(day, c2.id, 10);

    let checked = 0;
    for (const [court, shown, hidden] of [
      [day.courts.c1, a2, a1],
      [day.courts.c2, b1, b2],
      [day.courts.c3, c2, c1],
    ] as const) {
      const view = await getCourtView((await courtLink(day, court)).code, at(40));
      expect(view.state, court).toBe("live");
      expect(view.match!.fixtureId, `court ${court} shows the earliest kick-off`).toBe(shown.id);
      expect(JSON.stringify(view), "the other live match is nowhere in the view").not.toContain(hidden.id);
      checked += expectShape(view);
    }
    expect(checked).toBeGreaterThanOrEqual(12);
  });

  it("the earliest kick-off is by the LAST ACTIVE start: a start the scorer voided is no kick-off (the engine's own reading of a void)", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const x = between(day.comp, p1, p2);
    const y = between(day.comp, p3, p4);
    await place(day, x.id, 0, day.courts.c1);
    await place(day, y.id, 30, day.courts.c1);
    await start(day, x.id, 5);
    await start(day, y.id, 10);
    // x's start (minute 5) is voided and restarted at minute 20: x now kicked off AFTER y.
    const [first] = await sql<{ id: string }[]>`select id from score_events where fixture_id = ${x.id} and type = 'core.start'`;
    await sql`
      insert into score_events (fixture_id, org_id, seq, type, payload, recorded_at, voids_event_id)
      values (${x.id}, ${day.orgId}, 2, 'core.void', '{}', ${at(15)}, ${first!.id})`;
    await sql`
      insert into score_events (fixture_id, org_id, seq, type, payload, recorded_at)
      values (${x.id}, ${day.orgId}, 3, 'core.start', '{}', ${at(20)})`;
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(40));
    expect(view.match!.fixtureId).toBe(y.id);
  });
});

describe.skipIf(!HAS_DB)("getCourtView: up next and standings (c, d)", () => {
  it("the whole day on one court, call by call: nothing, up next by scheduled_at, live, up next again, standings, and back to up next when a later match is scheduled", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const late = between(day.comp, p1, p2); // scheduled 60
    const early = between(day.comp, p3, p4); // scheduled 30
    const unscheduled = between(day.comp, p1, p3);
    const link = await courtLink(day, day.courts.c1);
    const view = (m: number) => getCourtView(link.code, at(m));

    // The empty case first: a court with no match is "up next" with nothing, not an error and not the standings.
    const empty = await view(0);
    expect(empty).toMatchObject({ state: "upnext", match: null, sportKey: "generic", courtName: "Court 1", divisionIds: [] });

    await place(day, late.id, 60, day.courts.c1);
    await place(day, early.id, 30, day.courts.c1);
    await place(day, unscheduled.id, null, day.courts.c1);
    // `unscheduled` has no time: planned for no day, an organiser's court never offers it (the day gate, owner ruling G1). `early` is
    // not first by id or by round, only by scheduled_at.
    const next = await view(0);
    expect(next.state).toBe("upnext");
    expect(next.match).toMatchObject({ fixtureId: early.id, status: "scheduled", elapsed: null, serving: null, levels: null, lines: null });
    expect(await view(0)).toEqual(next); // a second call changes nothing

    await start(day, early.id, 31);
    expect((await view(35)).match).toMatchObject({ fixtureId: early.id, status: "in_play", elapsed: 240 });

    await finish(early.id);
    const afterOne = await view(60);
    expect(afterOne.state).toBe("upnext");
    expect(afterOne.match!.fixtureId).toBe(late.id);

    await start(day, late.id, 61);
    await finish(late.id);
    // Only the unscheduled one is left to play: nothing is left for TODAY, so the court shows the standings (G1).
    expect(await view(90), "the unscheduled match is never up next").toMatchObject({ state: "standings", match: null });
    await finish(unscheduled.id);
    expect(await view(100)).toMatchObject({ state: "standings", match: null, sportKey: "generic", courtName: "Court 1" });

    // A match scheduled after the standings were reached: the court is up next again (a state transition goes both ways).
    const afterwards = between(day.comp, p2, p4);
    await place(day, afterwards.id, 200, day.courts.c1);
    expect((await view(100)).match).toMatchObject({ fixtureId: afterwards.id });
    expect(expectShape(await view(100))).toBeGreaterThan(1);
  });

  it("every status the database declares lands in the right state: scheduled up next, in play live, cancelled no match at all, every other one finished", async () => {
    const declared = await declaredStatuses();
    expect(declared.length, "the fixtures status check lists the statuses").toBeGreaterThanOrEqual(8);
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    let checked = 0;
    for (const status of declared) {
      await setStatus(f.id, status);
      const view = await getCourtView(link.code, at(1));
      const expected = status === "in_play" ? "live" : status === "scheduled" ? "upnext" : status === "cancelled" ? "upnext" : "standings";
      expect(view.state, status).toBe(expected);
      // A cancelled match was never played: it is no match, so the court has nothing, not an old result.
      if (status === "cancelled") expect(view.match, status).toBeNull();
      if (status === "scheduled") expect(view.match?.fixtureId, status).toBe(f.id);
      checked++;
    }
    expect(checked).toBe(declared.length);
    expect(declared.filter((s) => !["scheduled", "in_play", "cancelled"].includes(s)).length).toBeGreaterThanOrEqual(4);
  });

  it("a cancelled match beside a finished one is standings, beside a scheduled one it is that one: a cancelled match never counts", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const x = between(day.comp, p1, p2);
    const y = between(day.comp, p3, p4);
    await place(day, x.id, 0, day.courts.c1);
    await place(day, y.id, 30, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    await setStatus(x.id, "cancelled");
    await setStatus(y.id, "decided");
    expect((await getCourtView(link.code, at(1))).state).toBe("standings");
    await setStatus(y.id, "scheduled");
    expect((await getCourtView(link.code, at(1))).match!.fixtureId).toBe(y.id);
  });
});

// ── the day gate (owner ruling G1, 2026-12-07) ─────────────────────────────────────────────────────────────────────────
// An organiser's court and wall offer as "up next" only a match planned for TODAY, on its division's local day (Match Day's
// "today": the venue zone, else the org's, else UTC). A match in play shows whatever its day; a quick match has no schedule and is
// exempt. Sport: the gate reads only times and statuses, so the organiser rig is generic and the quick match badminton.
/** 2026-11-08 00:00 in Asia/Kolkata, which is UTC+05:30 all year (no daylight saving): 2026-11-07 18:30 UTC. The rig's org zone is
 *  Europe/Amsterdam (UTC+01:00 in November): there, and in UTC, both instants below are the evening of the 7th, so a gate that read
 *  either zone instead of the venue's would say "not today" at MORNING too. */
const KOLKATA_MIDNIGHT = Date.parse("2026-11-07T18:30:00.000Z");
const TONIGHT = new Date(KOLKATA_MIDNIGHT - 1); // 23:59:59.999 on the 7th, Kolkata
const MORNING = new Date(KOLKATA_MIDNIGHT); // 00:00:00.000 on the 8th, Kolkata

/** Put a fixture on `court` at the instant `isoUtc`, bypassing every gate (as `place` does, with an absolute time). */
async function placeAtInstant(day: Day, fixtureId: string, isoUtc: string, court: string): Promise<void> {
  await sql`update fixtures set scheduled_at = ${isoUtc}, court_id = ${court}, venue_id = ${day.venueOf[court]!} where id = ${fixtureId}`;
}
const toKolkata = (day: Day) => sql`update schedule_settings set tz = 'Asia/Kolkata' where division_id = ${day.comp.divisionId}`;
const cellOf = (wall: { courts: CourtView[] }, courtName: string) => {
  const cells = wall.courts.filter((c) => c.courtName === courtName);
  expect(cells, `one wall cell for ${courtName}`).toHaveLength(1);
  return { state: cells[0]!.state, fixtureId: cells[0]!.match?.fixtureId ?? null };
};
/** The whole cell of a wall (the court view the wall holds for that court), where `cellOf` reads its state and match alone. */
const wholeCellOf = (wall: { courts: CourtView[] }, courtName: string): CourtView => {
  cellOf(wall, courtName);
  return wall.courts.find((c) => c.courtName === courtName)!;
};

describe.skipIf(!HAS_DB)("the day gate: an organiser's court and wall offer as up next only a match planned for today, in its venue's zone (G1)", () => {
  it("tomorrow's first match is not up next tonight and is the moment the venue's day rolls; until then the court shows the standings, and the wall agrees", async () => {
    const day = await seedDay();
    await toKolkata(day);
    const { p1, p2, p3, p4 } = pairsOf(day);
    const played = between(day.comp, p1, p2);
    const stale = between(day.comp, p3, p4);
    const tomorrow = between(day.comp, p1, p3);
    await placeAtInstant(day, played.id, "2026-11-07T14:30:00.000Z", day.courts.c1); // 20:00 on the 7th, Kolkata
    await setStatus(played.id, "decided");
    // Earliest of all by scheduled_at, never played: without the gate it would be up next on both sides of midnight.
    await placeAtInstant(day, stale.id, "2026-11-06T04:30:00.000Z", day.courts.c1); // 10:00 on the 6th
    await placeAtInstant(day, tomorrow.id, "2026-11-08T03:30:00.000Z", day.courts.c1); // 09:00 on the 8th
    const link = await courtLink(day, day.courts.c1, true);
    const wall = await wallLink(day);

    expect(await getCourtView(link.code, TONIGHT)).toMatchObject({ state: "standings", match: null, scoringQr: { enabled: true, fixtureId: null } });
    expect(cellOf(await getWallView(wall.code, TONIGHT), "Court 1")).toEqual({ state: "standings", fixtureId: null });

    expect(await getCourtView(link.code, MORNING)).toMatchObject({
      state: "upnext",
      match: { fixtureId: tomorrow.id, status: "scheduled" },
      scoringQr: { enabled: true, fixtureId: tomorrow.id },
    });
    expect(cellOf(await getWallView(wall.code, MORNING), "Court 1")).toEqual({ state: "upnext", fixtureId: tomorrow.id });
  });

  it("a match in play shows whatever its planned day, across the venue's midnight; still unplayed, the same match is not up next once its day has gone", async () => {
    const day = await seedDay();
    await toKolkata(day);
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await placeAtInstant(day, f.id, "2026-11-07T18:00:00.000Z", day.courts.c1); // 23:30 on the 7th, Kolkata
    const link = await courtLink(day, day.courts.c1, true);

    expect(await getCourtView(link.code, TONIGHT), "on its own day: up next").toMatchObject({ state: "upnext", scoringQr: { fixtureId: f.id } });
    expect(await getCourtView(link.code, MORNING), "its day gone, unplayed").toMatchObject({ state: "standings", match: null, scoringQr: { fixtureId: null } });
    await start(day, f.id, 480); // kicked off at 18:00 UTC, its planned 23:30
    expect(await getCourtView(link.code, MORNING), "in play: live, past midnight").toMatchObject({
      state: "live",
      match: { fixtureId: f.id, status: "in_play", elapsed: 30 * 60 },
      scoringQr: { enabled: true, fixtureId: f.id },
    });
  });

  it("a quick match has no schedule and no day gate: its screen offers its next match at any clock, even with its matches dated on a long-gone day", async () => {
    const qm = await makeQuickMatch();
    const link = await createQuickMatchTvLink(qm);
    await sql`
      update fixtures f set scheduled_at = '2020-01-01T09:00:00Z'
        from divisions d where d.id = f.division_id and d.competition_id = ${qm.competitionId}`;
    let checked = 0;
    for (const clock of [new Date("2020-06-30T12:00:00.000Z"), TONIGHT, MORNING, new Date("2031-06-30T23:59:59.999Z")]) {
      const view = await getCourtView(link.code, clock);
      expect(view.state, clock.toISOString()).toBe("upnext");
      expect(view.match, clock.toISOString()).not.toBeNull();
      expect(view.scoringQr.fixtureId, clock.toISOString()).toBe(view.match!.fixtureId);
      checked++;
    }
    expect(checked).toBe(4);
  });
});

// ── nextRefreshAt (hall TV Task 6a) ─────────────────────────────────────────────────────────────────────────────────────
// The day gate above is a CLOCK rule: the day rolling over at a venue's local midnight sends no push, so a screen that is told
// nothing keeps tonight's answer. The view therefore names the next instant its own answer can change by the clock alone: the
// next local midnight, in the zone the gate itself reads (the division's venue zone, else the organisation's, else UTC), the
// earliest over the divisions the screen shows. The expected instants below come from the zones' own rules (Amsterdam is CET,
// UTC+01:00, in November; Kolkata is UTC+05:30 all year; New York is EST, UTC-05:00, after 2026-11-01), never from the module.
/** 00:00 on 2026-11-08 in each zone, as the UTC instants `at(0)` (10:00 UTC on the 7th) is followed by. */
const MIDNIGHT = {
  amsterdam: "2026-11-07T23:00:00.000Z",
  kolkata: "2026-11-07T18:30:00.000Z",
  newYork: "2026-11-08T05:00:00.000Z",
} as const;
const setZone = (divisionId: string, tz: string) => sql`update schedule_settings set tz = ${tz} where division_id = ${divisionId}`;

describe.skipIf(!HAS_DB)("nextRefreshAt: the instant an organiser's screen has to look again because its day rolled over (nothing pushes it)", () => {
  it("a court names the next local midnight of its divisions' zone: the organisation's by default, the venue's when it says so, the EARLIEST when two zones meet on one court (both orders)", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const generic = between(day.comp, p1, p2);
    await place(day, generic.id, 0, day.courts.c1);
    const [badminton] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    await place(day, badminton!.id, 30, day.courts.c1); // the badminton division has no zone of its own: the org's (Amsterdam)
    const both = await courtLink(day, day.courts.c1);
    const readBoth = async () => (await getCourtView(both.code, at(0))).nextRefreshAt;

    expect(await readBoth(), "no venue zone anywhere: the organisation's").toBe(MIDNIGHT.amsterdam);
    await setZone(day.comp.divisionId, "Asia/Kolkata");
    expect(await readBoth(), "Kolkata's midnight comes first (18:30 UTC, before Amsterdam's 23:00)").toBe(MIDNIGHT.kolkata);
    await setZone(day.comp.divisionId, "America/New_York");
    expect(await readBoth(), "now Amsterdam's comes first (23:00 UTC, before New York's 05:00 next day): the earliest, not the first nor the last division").toBe(MIDNIGHT.amsterdam);
    await setZone(day.comp.divisionId, "UTC");
    expect(await readBoth(), "UTC's own midnight is 2026-11-08T00:00Z, after Amsterdam's").toBe(MIDNIGHT.amsterdam);

    // A court that holds only the badminton division is that division's zone alone: the other division's earlier zone is not its business.
    await setZone(day.comp.divisionId, "Asia/Kolkata");
    await sql`update fixtures set court_id = ${day.courts.c2}, venue_id = ${day.venueOf[day.courts.c2]!} where id = ${badminton!.id}`;
    const alone = await courtLink(day, day.courts.c2);
    expect((await getCourtView(alone.code, at(0))).nextRefreshAt).toBe(MIDNIGHT.amsterdam);
    expect((await getCourtView(both.code, at(0))).nextRefreshAt, "and the first court, now holding only the Kolkata division").toBe(MIDNIGHT.kolkata);
  });

  it("the instant it names is the instant the screen's answer changes: a second before, tonight's standings; at it, tomorrow's match (the value is tied to the gate, not to a formula)", async () => {
    const day = await seedDay();
    await toKolkata(day);
    const { p1, p2, p3 } = pairsOf(day);
    const played = between(day.comp, p1, p2);
    const tomorrow = between(day.comp, p1, p3);
    await placeAtInstant(day, played.id, "2026-11-07T14:30:00.000Z", day.courts.c1);
    await setStatus(played.id, "decided");
    await placeAtInstant(day, tomorrow.id, "2026-11-08T03:30:00.000Z", day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    const wall = await wallLink(day);

    const tonight = await getCourtView(link.code, TONIGHT);
    expect(tonight.state).toBe("standings");
    expect(tonight.nextRefreshAt).toBe(new Date(KOLKATA_MIDNIGHT).toISOString());
    const rolls = Date.parse(tonight.nextRefreshAt!);
    expect((await getCourtView(link.code, new Date(rolls - 1))).state, "a millisecond before").toBe("standings");
    const after = await getCourtView(link.code, new Date(rolls));
    expect(after.state, "at it").toBe("upnext");
    expect(after.match!.fixtureId).toBe(tomorrow.id);
    // The wall names the same instant, and the same flip.
    expect((await getWallView(wall.code, TONIGHT)).nextRefreshAt).toBe(tonight.nextRefreshAt);
    expect(cellOf(await getWallView(wall.code, new Date(rolls)), "Court 1").state).toBe("upnext");
    // Once it has rolled, the next one is a day later: the screen never loops on an instant that is already behind it.
    expect(after.nextRefreshAt, "00:00 on the 9th, Kolkata").toBe("2026-11-08T18:30:00.000Z");
  });

  it("a wall names the earliest midnight of the divisions its courts show, and carries the competition it is the wall of (the division door needs it)", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const generic = between(day.comp, p1, p2);
    await place(day, generic.id, 0, day.courts.c1);
    const [badminton] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c2);
    await place(day, badminton!.id, 0, day.courts.c2);
    await setZone(day.comp.divisionId, "America/New_York");
    const wall = await wallLink(day);

    const view = await getWallView(wall.code, at(0));
    expect(view.competitionId).toBe(day.comp.id);
    expect(view.courts.map((c) => c.nextRefreshAt)).toEqual([MIDNIGHT.newYork, MIDNIGHT.amsterdam]);
    expect(view.nextRefreshAt, "the earliest of its cells: Amsterdam's").toBe(MIDNIGHT.amsterdam);
    await setZone(day.comp.divisionId, "Asia/Kolkata");
    expect((await getWallView(wall.code, at(0))).nextRefreshAt).toBe(MIDNIGHT.kolkata);
  });

  it("nothing to re-read: an idle court, a wall of no courts, a quick match (no schedule) and a link that opens nothing name no instant", async () => {
    const day = await seedDay();
    const idle = await courtLink(day, day.courts.c3);
    expect((await getCourtView(idle.code, at(0))).nextRefreshAt, "a court that holds no match").toBeNull();
    expect((await getWallView((await wallLink(day)).code, at(0))).nextRefreshAt, "a wall whose courts hold none").toBeNull();
    const qm = await makeQuickMatch();
    const qmLink = await createQuickMatchTvLink(qm);
    const qmView = await getCourtView(qmLink.code, at(0));
    expect(qmView.state, "premise: the quick match has a screen to show").toBe("upnext");
    expect(qmView.nextRefreshAt, "a quick match has no day gate").toBeNull();
    expect(qmView.competitionId, "a quick match is a competition too: its screen names it (the door may still refuse it)").toBe(createdQuickMatchCompetitions.at(-1));
    expect((await getCourtView("nope", at(0))).nextRefreshAt).toBeNull();
    expect((await getWallView("nope", at(0))).nextRefreshAt).toBeNull();
  });
});

describe.skipIf(!HAS_DB)("getCourtView: what a court is (scope)", () => {
  it("a court link is scoped to its competition: another competition's match in play on the same org-level court is not on this screen", async () => {
    const day = await seedDay();
    const people = [];
    for (const n of ["Ivo Ince", "Jo Judd", "Kai Kerr", "Lia Lowe"]) people.push(await person(day.orgId, n));
    const other = await seedCompetition(day.auth, "Other Open", [[people[0]!, people[1]!], [people[2]!, people[3]!]], { courts: [day.courts.c1] });
    const theirs = other.fixtures[0]!;
    await sql`update fixtures set court_id = ${day.courts.c1}, scheduled_at = ${at(0)}, status = 'in_play' where id = ${theirs.id}`;
    const { p1, p2 } = pairsOf(day);
    const ours = between(day.comp, p1, p2);
    await place(day, ours.id, 30, day.courts.c1);
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(5));
    expect(view.state, "their live match is not ours").toBe("upnext");
    expect(view.match!.fixtureId).toBe(ours.id);
    expect(JSON.stringify(view)).not.toContain(theirs.id);
  });

  it("a match of an archived division is gone from the court, as on Match Day: the court holds nothing", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    await start(day, f.id, 1);
    const link = await courtLink(day, day.courts.c1);
    expect((await getCourtView(link.code, at(2))).state).toBe("live");
    await sql`update divisions set archived_at = now() where id = ${day.comp.divisionId}`;
    expect(await getCourtView(link.code, at(2))).toMatchObject({ state: "upnext", match: null, divisionIds: [] });
  });

  it("the sport of the court is the sport of the match shown: a badminton match on a court of a generic competition reads badminton", async () => {
    const day = await seedDay();
    const [fx] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    await place(day, fx!.id, 0, day.courts.c1);
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(1));
    expect(view).toMatchObject({ state: "upnext", sportKey: "badminton", palette: { sportKey: "badminton" } });
  });
});

describe.skipIf(!HAS_DB)("getCourtView: a link that opens nothing (e)", () => {
  it("unknown, malformed, revoked, regenerated and deleted-competition codes all answer the same neutral view, with none of the org's data", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    await start(day, f.id, 1);
    const link = await courtLink(day, day.courts.c1);
    expect((await getCourtView(link.code, at(2))).state, "premise: the live link opens").toBe("live");

    let checked = 0;
    const unavailable = async (code: string, why: string) => {
      const view = await getCourtView(code, at(2));
      expect(view, why).toEqual(UNAVAILABLE);
      expect(JSON.stringify(view), why).not.toContain(day.comp.name);
      checked++;
    };
    await unavailable(generateTvCode(), "an unknown code");
    await unavailable("nope", "a malformed code");
    await unavailable("", "an empty code");

    // Regenerate: the old code, still open on a TV, flips to unavailable and the new one serves the same court (review focus 3).
    const fresh = await regenerateTvLink(day.auth, link.id);
    await unavailable(link.code, "the regenerated code");
    expect((await getCourtView(fresh.code, at(2))).state).toBe("live");

    await revokeTvLink(day.auth, fresh.id);
    await unavailable(fresh.code, "a revoked code");

    const again = await courtLink(day, day.courts.c1); // the slot is free after a revoke
    expect((await getCourtView(again.code, at(2))).state).toBe("live");

    // A competition with no recorded play is deletable (one with score events is archived instead): the link goes with it.
    const fresh2 = await seedDay();
    const q = pairsOf(fresh2);
    await place(fresh2, between(fresh2.comp, q.p1, q.p2).id, 0, fresh2.courts.c1);
    const doomed = await courtLink(fresh2, fresh2.courts.c1);
    expect((await getCourtView(doomed.code, at(2))).state, "premise: it opens before the delete").toBe("upnext");
    await deleteCompetition(fresh2.auth, fresh2.comp.id);
    await unavailable(doomed.code, "a deleted competition");
    expect(checked).toBe(6);
  });

  it("an archived competition and an archived court open nothing", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    await place(day, between(day.comp, p3, p4).id, 0, day.courts.c2);
    const onC1 = await courtLink(day, day.courts.c1);
    const onC2 = await courtLink(day, day.courts.c2);
    expect((await getCourtView(onC1.code, at(1))).state).toBe("upnext");
    await sql`update courts set archived_at = now() where id = ${day.courts.c2}`;
    expect(await getCourtView(onC2.code, at(1)), "an archived court").toEqual(UNAVAILABLE);
    expect((await getCourtView(onC1.code, at(1))).state, "its sibling is unaffected").toBe("upnext");
    await sql`update competitions set status = 'archived' where id = ${day.comp.id}`;
    expect(await getCourtView(onC1.code, at(1)), "an archived competition").toEqual(UNAVAILABLE);
    expect(await getWallView((await wallLink(day)).code, at(1)), "and its wall").toMatchObject({ state: "unavailable", courts: [] });
  });

  it("the wrong kind of code opens nothing: a wall code is no court, a court code is no wall", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    await place(day, between(day.comp, p1, p2).id, 0, day.courts.c1);
    const court = await courtLink(day, day.courts.c1);
    const wall = await wallLink(day);
    expect(await getCourtView(wall.code, at(1))).toEqual(UNAVAILABLE);
    expect(await getWallView(court.code, at(1))).toEqual(UNAVAILABLE_WALL);
    // The positive pair: each opens its own surface.
    expect((await getCourtView(court.code, at(1))).state).toBe("upnext");
    expect((await getWallView(wall.code, at(1))).state).toBe("ready");
  });

  it("a link whose organisation is not its competition's organisation reads nothing (the guard on a public, no-login door): a row the managing doors can never write", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    await start(day, f.id, 1);
    // Org B holds a court; the (corrupt) links name org B and org A's competition.
    const { auth: b } = await seedOrg("pro");
    const venue = await createVenue(b, { name: "B Hall " + randomUUID().slice(0, 4), sort: 0 });
    const court = await createCourt(b, venue.id, { name: "B Court", sort: 0, tags: [] });
    const courtCode = generateTvCode();
    const wallCode = generateTvCode();
    await sql`
      insert into tv_links (code, kind, org_id, competition_id, court_id) values (${courtCode}, 'court', ${b.orgId}, ${day.comp.id}, ${court.id})`;
    await sql`
      insert into tv_links (code, kind, org_id, competition_id) values (${wallCode}, 'wall', ${b.orgId}, ${day.comp.id})`;
    expect(await getCourtView(courtCode, at(2))).toEqual(UNAVAILABLE);
    expect(await getWallView(wallCode, at(2))).toMatchObject({ state: "unavailable", courts: [], competitionName: "" });
    // A quick match's link whose org is not the quick match's org (the system org's): the same refusal. The link is the quick
    // match's own (it opens first), moved to another org by a raw write the managing doors cannot make.
    const qm = await makeQuickMatch();
    const qmLink = await createQuickMatchTvLink(qm);
    expect((await getCourtView(qmLink.code, at(2))).state, "premise: the quick match's own link opens").toBe("upnext");
    await sql`update tv_links set org_id = ${day.orgId} where id = ${qmLink.id}`;
    expect(await getCourtView(qmLink.code, at(2))).toEqual(UNAVAILABLE);
    // Premise: org A's own link to the same competition reads it.
    expect((await getCourtView((await courtLink(day, day.courts.c1)).code, at(2))).state).toBe("live");
  });
});

describe.skipIf(!HAS_DB)("getCourtView: who serves (f), what the score reads (levels, lines)", () => {
  it("a set-sport match says who serves as the engine's own serve reader says it over the ledger, void included; a sport with no serve reader, a queued match and a ledger that has not said: null", async () => {
    // Two moments of game 2 of the engine's own badminton corpus: one the engine gives to HOME, and one where the last rally put
    // HOME to serve and its void hands the serve back to AWAY, so the void must move the answer.
    const plainK = [...GAME2_RALLY_ENDS].reverse().find((k) => engineSays(BWF.events.slice(0, k)).serving === "home");
    const voidK = [...GAME2_RALLY_ENDS].reverse().find(
      (k) => engineSays(BWF.events.slice(0, k)).serving === "home" && engineSays([...BWF.events.slice(0, k), voidOf(k - 1)]).serving === "away",
    );
    expect(plainK, "a moment of game 2 the engine gives to home").toBeDefined();
    expect(voidK, "a home rally whose void hands the serve back").toBeDefined();
    const plain: GoldenEvent[] = BWF.events.slice(0, plainK);
    const voided: GoldenEvent[] = [...BWF.events.slice(0, voidK), voidOf(voidK! - 1)];
    const undeclared: GoldenEvent[] = [BWF.events[0]!]; // `core.start` and nothing else: nobody has said who serves

    const day = await seedDay();
    const [fPlain, fVoided, fUndeclared, fQueued, fReopened] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    // Court 9 is a court of its own: the queued match is the only one there.
    const lone = await createCourt(day.auth, day.venues.hallA, { name: "Court 9", sort: 9, tags: [] });
    day.venueOf[lone.id] = day.venues.hallA;
    await place(day, fPlain!.id, 0, day.courts.c1);
    await place(day, fVoided!.id, 0, day.courts.c2);
    await place(day, fUndeclared!.id, 0, day.courts.c3);
    await place(day, fQueued!.id, 0, lone.id);
    await record(day.orgId, fPlain!, plain);
    await record(day.orgId, fVoided!, voided);
    await record(day.orgId, fUndeclared!, undeclared);

    let checked = 0;
    for (const [court, events] of [
      [day.courts.c1, plain],
      [day.courts.c2, voided],
      [day.courts.c3, undeclared],
    ] as const) {
      const view = await getCourtView((await courtLink(day, court)).code, at(5));
      const engine = engineSays(events);
      expect(view.state, court).toBe("live");
      const expected = engine.serving === null ? null : engine.serving === "home" ? 0 : 1;
      expect(view.match!.serving, court).toBe(expected);
      checked++;
    }
    expect(checked).toBe(3);
    // One of each answer, or a constant could pass: home, away and unknown all occur above.
    expect(engineSays(plain).serving).toBe("home");
    expect(engineSays(voided).serving).toBe("away");
    expect(engineSays(undeclared).serving).toBeNull();

    // Not in play: a queued match names no server (nothing has been served), and nor does one whose ledger the engine WOULD read but
    // whose status says it is back in the queue (a start taken back): the screen shows "up next", never a server.
    const queuedView = await getCourtView((await courtLink(day, lone.id)).code, at(5));
    expect(queuedView.state).toBe("upnext");
    expect(queuedView.match!.serving).toBeNull();
    const reopenedCourt = await createCourt(day.auth, day.venues.hallA, { name: "Court 10", sort: 10, tags: [] });
    day.venueOf[reopenedCourt.id] = day.venues.hallA;
    await place(day, fReopened!.id, 0, reopenedCourt.id);
    await record(day.orgId, fReopened!, plain);
    await setStatus(fReopened!.id, "scheduled");
    expect(engineSays(plain).serving, "premise: the engine reads a server off this ledger").toBe("home");
    const reopenedView = await getCourtView((await courtLink(day, reopenedCourt.id)).code, at(5));
    expect(reopenedView.state).toBe("upnext");
    expect(reopenedView.match!.serving).toBeNull();
  });

  it("a match whose serve cannot be folded (a side's entrant gone) still reads, serving null: one bad ledger never takes the screen down", async () => {
    const plainK = [...GAME2_RALLY_ENDS].reverse().find((k) => engineSays(BWF.events.slice(0, k)).serving === "home")!;
    const day = await seedDay();
    const [fx] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    await place(day, fx!.id, 0, day.courts.c1);
    await record(day.orgId, fx!, BWF.events.slice(0, plainK));
    const link = await courtLink(day, day.courts.c1);
    expect((await getCourtView(link.code, at(5))).match!.serving, "premise: with both sides seated the engine says who serves").toBe(0);
    await sql`update fixtures set away_entrant_id = null where id = ${fx!.id}`;
    // Premise: the serve reader itself refuses this ledger (so the guard under test is reached, not skipped).
    await expect(sql.begin((tx) => servingSideOf(tx, fx!.id))).rejects.toThrow();
    const view = await getCourtView(link.code, at(5));
    expect(view.state).toBe("live");
    expect(view.match!.serving).toBeNull();
    expect(view.match!.sides[1]!.name).toBe("—");
  });

  it("a sport with no serve reader reads null even in play: generic and football", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const g = between(day.comp, p1, p2);
    await place(day, g.id, 0, day.courts.c1);
    await start(day, g.id, 1);
    const teams = await seedCompetition(day.auth, "Footy", [], { courts: [day.courts.c3], teams: ["Reds", "Blues", "Greens", "Golds"] });
    const f = teams.fixtures[0]!;
    await sql`update fixtures set court_id = ${day.courts.c3}, scheduled_at = ${at(0)} where id = ${f.id}`;
    await appendEvent(day.orgId, f.id, 0, { type: "core.start", payload: {} });
    const generic = await getCourtView((await courtLink(day, day.courts.c1)).code, at(2));
    const football = await getCourtView((await createTvLink(day.auth, { kind: "court", competitionId: teams.id, courtId: day.courts.c3 })).code, at(2));
    expect([generic.state, football.state, generic.sportKey, football.sportKey]).toEqual(["live", "live", "generic", "football"]);
    expect([generic.match!.serving, football.match!.serving]).toEqual([null, null]);
  });

  it("tennis names its server in the summary the engine publishes: the toss sets it, a game changes it; the sides read as the engine says", async () => {
    // Rulebook: the toss decides who serves first (`tennis.toss {serving}`), and the serve passes to the opponent after each game.
    const day = await seedDay();
    const d = await createDivision(day.auth, day.comp.id, { name: "Tennis", sport_key: "tennis", variant_key: "tour", config: {} });
    await createEntrants(day.auth, d.id, ["Una Uhl", "Vic Vale"].map((n, i) => ({ kind: "individual" as const, display_name: n, seed: i + 1, members: [] })));
    await putScheduleSettings(day.auth, d.id, {
      config: { startAt: "2026-11-01T00:00:00.000Z", matchMinutes: 90, gapMinutes: 0, courts: [day.courts.c1], perEntrantMinRest: 0, blackouts: [], sessionWindows: [] },
    });
    const [stage] = await createStages(day.auth, d.id, { seq: 1, kind: "league", name: "League", config: {} });
    await generateStageFixtures(day.auth, stage!.id);
    await publish(day.comp.id);
    const [f] = await sql<{ id: string; home: string; away: string }[]>`
      select id, home_entrant_id as home, away_entrant_id as away from fixtures where stage_id = ${stage!.id}`;
    await place(day, f!.id, 0, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    await appendEvent(day.orgId, f!.id, 0, { type: "core.start", payload: {} });
    await appendEvent(day.orgId, f!.id, 1, { type: "tennis.toss", payload: { serving: f!.away } });
    const afterToss = await getCourtView(link.code, at(2));
    expect(afterToss.sportKey).toBe("tennis");
    expect(afterToss.match!.serving, "the toss gave the serve to away").toBe(1);
    await appendEvent(day.orgId, f!.id, 2, { type: "tennis.game.award", payload: { winner: f!.home } });
    const afterGame = await getCourtView(link.code, at(3));
    expect(afterGame.match!.serving, "the serve passes to the other side after a game").toBe(0);
    // The levels of a nested sport: a game won shows in the set in play.
    const [stored] = await sql<{ summary: unknown }[]>`select summary from match_states where fixture_id = ${f!.id}`;
    // `closed` is the completed games (6b), read by the same table: the same engine summary through `closedGames`, owned by its own test.
    expect(afterGame.match!.levels).toEqual({ ...scoreLevels(stored!.summary)!, closed: closedGames(stored!.summary) });
    expect(afterGame.match!.levels).not.toBeNull();
    expect(afterGame.match!.levels!.mid).toEqual([1, 0]);
  });

  it("levels and the per-side lines are the engine's own fold of the recorded stream: a set sport reads its sets, any sport reads its headline figures", async () => {
    const plainK = [...GAME2_RALLY_ENDS].reverse().find((k) => engineSays(BWF.events.slice(0, k)).serving === "home")!;
    const events: GoldenEvent[] = BWF.events.slice(0, plainK);
    const day = await seedDay();
    const [fx] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    await place(day, fx!.id, 0, day.courts.c1);
    await record(day.orgId, fx!, events);
    const engine = engineSays(events).summary;
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(5));
    const expectedLevels = scoreLevels(engine);
    expect(expectedLevels, "premise: the engine's summary reads as sets").not.toBeNull();
    expect(view.match!.levels).toEqual({ ...expectedLevels!, closed: closedGames(engine) });
    expect(view.match!.lines).toEqual([engine.perSide![0]!.line, engine.perSide![1]!.line]);

    // A sport that reads no sets (generic) still has per-side figures: points entered through the real write path.
    const { p3, p4 } = pairsOf(day);
    const g = between(day.comp, p3, p4);
    await place(day, g.id, 0, day.courts.c2);
    await appendEvent(day.orgId, g.id, 0, { type: "core.start", payload: {} });
    await appendEvent(day.orgId, g.id, 1, { type: "generic.score", payload: { by: g.home, points: 2 } });
    await appendEvent(day.orgId, g.id, 2, { type: "generic.score", payload: { by: g.away, points: 1 } });
    const generic = await getCourtView((await courtLink(day, day.courts.c2)).code, at(5));
    expect(generic.match!.levels, "generic has no set table").toBeNull();
    expect(generic.match!.lines, "home 2, away 1").toEqual(["2", "1"]);
  });
});

describe.skipIf(!HAS_DB)("getCourtView: team colour (g)", () => {
  /** A football competition on `day`'s court 3 with the first match in play, its two teams given the colours. */
  async function footballWith(day: Day, home: unknown, away: unknown): Promise<CourtView> {
    const names = [`Dragons ${randomUUID().slice(0, 4)}`, `Herons ${randomUUID().slice(0, 4)}`, `Foxes ${randomUUID().slice(0, 4)}`, `Lions ${randomUUID().slice(0, 4)}`];
    const comp = await seedCompetition(day.auth, "Colours", [], { courts: [day.courts.c3], teams: names });
    const f = comp.fixtures[0]!;
    for (const [entrantId, colours] of [[f.home, home], [f.away, away]] as const) {
      const [team] = await sql<{ id: string }[]>`
        insert into teams (org_id, name, colors) values (${day.orgId}, ${"T " + randomUUID().slice(0, 8)}, ${colours === null ? null : sql.json(colours as never)}) returning id`;
      await sql`update entrants set team_id = ${team!.id} where id = ${entrantId}`;
    }
    await sql`update fixtures set court_id = ${day.courts.c3}, scheduled_at = ${at(0)}, status = 'in_play' where id = ${f.id}`;
    const link = await createTvLink(day.auth, { kind: "court", competitionId: comp.id, courtId: day.courts.c3 });
    return getCourtView(link.code, at(1));
  }

  it("a team colour that clears 4.5:1 against the sport's board is kept; one that does not, and every other thing a colour can be, is null", async () => {
    const board = resolveSportPalette("football").board;
    expect(board, "premise: football paints on its own board, not the product default").not.toBe(resolveSportPalette("generic").board);
    const day = await seedDay();
    // Worked by hand against football's board (#0b1f16), WCAG 2.x: white 17.19:1 keeps; navy #1d3557 1.39:1 drops; grey #808080 is
    // 4.35:1 on THIS board (drops) but 4.69:1 on the product default board (#150b36), so a read that took the wrong board fails here.
    const cases: [unknown, unknown, [string | null, string | null]][] = [
      [{ home_primary: "#ffffff" }, { home_primary: "#1d3557" }, ["#ffffff", null]],
      [{ home_primary: "#808080" }, { home_primary: "#ffbe0b" }, [null, "#ffbe0b"]],
      [{ home_primary: "not a colour" }, { away_primary: "#ffffff" }, [null, null]], // junk, and the wrong key
      [{ home_primary: 16777215 }, null, [null, null]], // a number, and a team with no colours at all
      [{}, [], [null, null]],
    ];
    let checked = 0;
    for (const [home, away, expected] of cases) {
      const view = await footballWith(day, home, away);
      expect(view.state).toBe("live");
      expect(view.match!.sides.map((s) => s.colour), JSON.stringify([home, away])).toEqual(expected);
      checked++;
    }
    expect(checked).toBe(cases.length);
  });

  it("only a team has a colour: an individual or a pair, even with a colour-like name, reads null", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    await start(day, f.id, 1);
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(2));
    expect(view.match!.sides.map((s) => s.colour)).toEqual([null, null]);
  });
});

describe.skipIf(!HAS_DB)("getCourtView: realtime and the scoring QR", () => {
  async function setRealtime(orgId: string, on: boolean): Promise<void> {
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value) values (${orgId}, 'realtime', ${on})
      on conflict (org_id, feature_key) do update set bool_value = ${on}, int_value = null`;
    await invalidateOrgEntitlements(orgId);
  }
  it("`realtime` is the org's entitlement for this competition, on a court, on a wall and on an up-next court: it picks push over the 10 s poll", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    await place(day, between(day.comp, p1, p2).id, 0, day.courts.c1);
    const court = await courtLink(day, day.courts.c1);
    const wall = await wallLink(day);
    let checked = 0;
    for (const on of [true, false, true]) {
      await setRealtime(day.orgId, on);
      expect(await sqlRealtime(day.orgId, day.comp.id), "premise: the override took").toBe(on);
      expect((await getCourtView(court.code, at(1))).realtime, `court, override ${on}`).toBe(on);
      const w = await getWallView(wall.code, at(1));
      expect(w.realtime, `wall, override ${on}`).toBe(on);
      expect(w.courts.every((c) => c.realtime === on), `each wall court, override ${on}`).toBe(true);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("the scoring QR: `enabled` mirrors the link and a fixture is offered only while it is on and the match can be scored (live, or the next match with both sides seated)", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const x = between(day.comp, p1, p2);
    const tbd = between(day.comp, p3, p4);
    await place(day, x.id, 0, day.courts.c1);
    await place(day, tbd.id, 0, day.courts.c2);
    await sql`update fixtures set away_entrant_id = null where id = ${tbd.id}`;
    const off = await courtLink(day, day.courts.c1, false);
    const tbdLink = await courtLink(day, day.courts.c2, true);

    // Off: no fixture is offered, though there is a match to offer.
    expect((await getCourtView(off.code, at(1))).scoringQr).toEqual({ enabled: false, fixtureId: null });
    // On, but a TBD seat: the match cannot be scored, so none is offered.
    expect((await getCourtView(tbdLink.code, at(1))).scoringQr).toEqual({ enabled: true, fixtureId: null });

    // On, up next with both seats: the next match; live: that match; the match ends: the QR goes with it (review focus 4).
    const on = await setScoringQr(day.auth, off.id, true);
    expect(on.code, "switching the QR on does not move the code").toBe(off.code);
    expect((await getCourtView(off.code, at(1))).scoringQr).toEqual({ enabled: true, fixtureId: x.id });
    await start(day, x.id, 2);
    expect((await getCourtView(off.code, at(3))).scoringQr).toEqual({ enabled: true, fixtureId: x.id });
    await finish(x.id);
    expect((await getCourtView(off.code, at(4))).scoringQr, "the match ended: nothing is offered").toEqual({ enabled: true, fixtureId: null });

    // The NEXT match is offered only because the switch is still on; switched off, it is not.
    const y = between(day.comp, p1, p3);
    await place(day, y.id, 10, day.courts.c1);
    expect((await getCourtView(off.code, at(4))).scoringQr).toEqual({ enabled: true, fixtureId: y.id });
    await setScoringQr(day.auth, off.id, false);
    expect((await getCourtView(off.code, at(4))).scoringQr).toEqual({ enabled: false, fixtureId: null });

    // An unavailable link offers nothing, whatever the flag was.
    await revokeTvLink(day.auth, off.id);
    expect((await getCourtView(off.code, at(4))).scoringQr).toEqual({ enabled: false, fixtureId: null });
  });
});

// ── a quick match (spec §5.5, §6 open item) ─────────────────────────────────────────────────────────────────────────────
describe.skipIf(!HAS_DB)("getCourtView: a quick match's one implicit court", () => {
  it("resolves to the live match, else the next unplayed, else the standings, from a private competition of the system org that no public door reads", async () => {
    const qm = await makeQuickMatch();
    const link = await createQuickMatchTvLink(qm);
    const [comp] = await sql<{ competition_id: string; org_id: string }[]>`select competition_id, org_id from quick_matches where id = ${qm.id}`;
    expect(comp!.org_id).toBe(QUICK_MATCH_SYSTEM_ORG_ID);
    const fixtures = await sql<{ id: string }[]>`
      select f.id from fixtures f join divisions d on d.id = f.division_id where d.competition_id = ${comp!.competition_id} order by f.round_no, f.seq_in_round`;
    expect(fixtures.length, "a league of four sides plays six matches").toBe(6);
    // The open item of spec §6: is it publicly readable? The PUBLIC door (`public_fixtures_v`, visibility public/unlisted) says no:
    const [publicRead] = await sql<{ n: number }[]>`select count(*)::int as n from public_fixtures_v where id = any(${fixtures.map((f) => f.id)}::uuid[])`;
    expect(publicRead!.n, "premise: a private quick match is invisible to the public view").toBe(0);

    // Up next: the first match, no court name (a quick match has no court), the scoring QR on by default (links.ts), names as typed.
    const first = await getCourtView(link.code, at(0));
    expect(first.state).toBe("upnext");
    expect(first.sportKey).toBe("badminton");
    expect(first.courtName).toBe("");
    expect(first.match!.status).toBe("scheduled");
    const shown = first.match!.sides.map((s) => s.name);
    expect(shown.every((n) => SIDES.includes(n)), `guest-typed names read as typed: ${shown.join(" v ")}`).toBe(true);
    expect(new Set(shown).size).toBe(2);
    expect(first.scoringQr).toEqual({ enabled: true, fixtureId: first.match!.fixtureId });
    expect(first.realtime).toBe(await sqlRealtime(QUICK_MATCH_SYSTEM_ORG_ID, comp!.competition_id));

    // Live, then the next unplayed, one match at a time, to the standings: every match of the league is reached exactly once.
    const seen: string[] = [];
    for (let i = 0; i < fixtures.length; i++) {
      const view = await getCourtView(link.code, at(i * 10));
      expect(view.state, `match ${i + 1} is up next`).toBe("upnext");
      const id = view.match!.fixtureId;
      expect(seen).not.toContain(id);
      seen.push(id);
      await appendEvent(QUICK_MATCH_SYSTEM_ORG_ID, id, 0, { type: "core.start", payload: {} });
      const live = await getCourtView(link.code, at(i * 10 + 1));
      expect(live.state).toBe("live");
      expect(live.match!.fixtureId).toBe(id);
      await finish(id);
    }
    expect(seen.length).toBe(6);
    expect(new Set(seen).size).toBe(6);
    expect(await getCourtView(link.code, at(100))).toMatchObject({ state: "standings", match: null, sportKey: "badminton" });

    // The link dies with the quick match (the sweep deletes the competition): the code opens nothing.
    await hardDeleteQuickMatchCompetition(comp!.competition_id);
    expect(await getCourtView(link.code, at(101))).toEqual(UNAVAILABLE);
  });

  it("two quick matches never read each other's matches", async () => {
    const [a, b] = [await makeQuickMatch(), await makeQuickMatch()];
    const [la, lb] = [await createQuickMatchTvLink(a), await createQuickMatchTvLink(b)];
    const fixturesOf = async (qmId: string) =>
      (await sql<{ id: string }[]>`
        select f.id from fixtures f join divisions d on d.id = f.division_id join quick_matches q on q.competition_id = d.competition_id where q.id = ${qmId}`).map((r) => r.id);
    const [fa, fb] = [await fixturesOf(a.id), await fixturesOf(b.id)];
    const va = await getCourtView(la.code, at(0));
    const vb = await getCourtView(lb.code, at(0));
    expect(fa).toContain(va.match!.fixtureId);
    expect(fb).toContain(vb.match!.fixtureId);
    expect(fb).not.toContain(va.match!.fixtureId);
    expect(fa).not.toContain(vb.match!.fixtureId);
  });
});

// ── the wall ───────────────────────────────────────────────────────────────────────────────────────────────────────────
describe.skipIf(!HAS_DB)("getWallView", () => {
  it("one court view per court that holds any match of the competition, idle ones included, in the board's own court order; courts with nothing, cancelled-only courts and archived courts are not on it", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const live = between(day.comp, p1, p2);
    const idle = between(day.comp, p3, p4);
    const over = between(day.comp, p1, p3);
    const cancelled = between(day.comp, p2, p4);
    const archivedCourtMatch = between(day.comp, p1, p4);
    const court4 = await createCourt(day.auth, day.venues.hallB, { name: "Court 4", sort: 1, tags: [] });
    const court5 = await createCourt(day.auth, day.venues.hallB, { name: "Court 5", sort: 2, tags: [] });
    await createCourt(day.auth, day.venues.hallB, { name: "Court 6 (no matches)", sort: 3, tags: [] });
    day.venueOf[court4.id] = day.venues.hallB;
    day.venueOf[court5.id] = day.venues.hallB;
    // Court 3 (Hall B, sort 0) is in play, Court 1 (Hall A) is idle with a match to come, Court 2 finished, Court 4 only a cancelled
    // match, Court 5 archived with a match.
    await place(day, live.id, 0, day.courts.c3);
    await start(day, live.id, 1);
    await place(day, idle.id, 30, day.courts.c1);
    await place(day, over.id, 0, day.courts.c2);
    await finish(over.id);
    await place(day, cancelled.id, 0, court4.id);
    await setStatus(cancelled.id, "cancelled");
    await place(day, archivedCourtMatch.id, 0, court5.id);
    await sql`update courts set archived_at = now() where id = ${court5.id}`;

    const wall = await wallLink(day);
    const view = await getWallView(wall.code, at(5));
    expect(view.state).toBe("ready");
    expect(view.competitionName).toBe(day.comp.name);
    expect(view.divisionIds).toEqual([day.comp.divisionId]);
    expect(view.competitionId).toBe(day.comp.id);
    expect(view.courts.map((c) => c.competitionId), "every cell carries it too").toEqual([day.comp.id, day.comp.id, day.comp.id]);
    // Venue order (Hall A before Hall B), then court order within a venue: Court 1, Court 2 (Hall A), Court 3 (Hall B).
    expect(view.courts.map((c) => c.courtName)).toEqual(["Court 1", "Court 2", "Court 3"]);
    expect(view.courts.map((c) => c.state)).toEqual(["upnext", "standings", "live"]);
    expect(view.courts.map((c) => c.match?.fixtureId ?? null)).toEqual([idle.id, null, live.id]);
    expect(Object.keys(view).sort()).toEqual(WALL_VIEW_KEYS);
    let checked = 0;
    for (const c of view.courts) checked += expectShape(c);
    expect(checked).toBeGreaterThanOrEqual(8);
    expect(view.courts.map((c) => c.scoringQr), "a wall link carries no scoring QR of its own: every cell is off").toEqual(
      view.courts.map(() => ({ enabled: false, fixtureId: null })),
    );
  });

  it("a court of the wall reads exactly as that court's own link reads it (the wall is the same read, many times over)", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const a = between(day.comp, p1, p2);
    const b = between(day.comp, p3, p4);
    await place(day, a.id, 0, day.courts.c1);
    await start(day, a.id, 2);
    await place(day, b.id, 30, day.courts.c2);
    const wall = await getWallView((await wallLink(day)).code, at(9));
    let checked = 0;
    for (const court of [day.courts.c1, day.courts.c2]) {
      const own = await getCourtView((await courtLink(day, court)).code, at(9));
      // The wall's cells never carry a scoring QR (spec 5.4: shown only on a court's own screen); everything else is equal.
      const cell = wall.courts.find((c) => c.courtName === own.courtName)!;
      expect({ ...cell, scoringQr: own.scoringQr }, own.courtName).toEqual(own);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a wall link has no scoring QR of its own: even one created with the switch on offers no match to score on any cell, where a court link with it on does (the positive pair)", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    await start(day, f.id, 1);
    const wall = await createTvLink(day.auth, { kind: "wall", competitionId: day.comp.id, scoringQr: true });
    expect(wall.scoringQr, "premise: the wall link's own flag is on").toBe(true);
    const court = await courtLink(day, day.courts.c1, true);
    expect((await getCourtView(court.code, at(2))).scoringQr).toEqual({ enabled: true, fixtureId: f.id });
    const view = await getWallView(wall.code, at(2));
    expect(view.courts.length).toBe(1);
    expect(view.courts[0]!.state).toBe("live");
    expect(view.courts.map((c) => c.scoringQr)).toEqual([{ enabled: false, fixtureId: null }]);
  });

  it("a competition with no court holding a match is a wall with no cells, not an error; a wall of many courts reads every one once", async () => {
    const day = await seedDay();
    const empty = await getWallView((await wallLink(day)).code, at(0));
    expect(empty).toMatchObject({ state: "ready", courts: [], competitionName: day.comp.name, divisionIds: [] });

    const { p1, p2, p3, p4 } = pairsOf(day);
    const fixtures = [between(day.comp, p1, p2), between(day.comp, p3, p4), between(day.comp, p1, p3), between(day.comp, p2, p4), between(day.comp, p1, p4), between(day.comp, p2, p3)];
    const courts: string[] = [day.courts.c1, day.courts.c2, day.courts.c3];
    for (let i = 3; i < 6; i++) courts.push((await createCourt(day.auth, day.venues.hallA, { name: `Court ${i + 1}`, sort: i, tags: [] })).id);
    for (let i = 0; i < 6; i++) await sql`update fixtures set court_id = ${courts[i]!}, scheduled_at = ${at(i)} where id = ${fixtures[i]!.id}`;
    const full = await getWallView((await wallLink(day)).code, at(0));
    expect(full.courts.length).toBe(6);
    expect(new Set(full.courts.map((c) => c.match!.fixtureId)).size).toBe(6);
  });
});

// ── review fix round (I1, minors 1 to 5) ────────────────────────────────────────────────────────────────────────────────

/** The sides of a bye line (`isByeLine`, lib/bye-line.ts: scheduled, no outcome, an empty side carrying the bye slot label). */
async function makeByeLine(fixtureId: string): Promise<void> {
  await sql`update fixtures set home_entrant_id = null, home_slot_label = ${sql.json({ key: BYE_SLOT_LABEL.key, params: {} })} where id = ${fixtureId}`;
}
/** A double elimination's draw-dead line (`isStoredVoidLine`: abandoned, no outcome, both seats empty). */
async function makeVoidLine(fixtureId: string): Promise<void> {
  await sql`update fixtures set status = 'abandoned', outcome = null, home_entrant_id = null, away_entrant_id = null where id = ${fixtureId}`;
}

describe.skipIf(!HAS_DB)("the publish gate (I1): a division still in setup contributes nothing to a court or a wall", () => {
  it("a court of a setup division acts idle, live match and all; the same court after publish shows the match; the wall follows", async () => {
    const day = await seedDayRaw(); // the raw seed: its division is in setup
    const { p1, p2, p3, p4 } = pairsOf(day);
    const live = between(day.comp, p1, p2);
    const queued = between(day.comp, p3, p4);
    await place(day, live.id, 0, day.courts.c1);
    await start(day, live.id, 1);
    await place(day, queued.id, 30, day.courts.c2);
    const [{ status }] = await sql<{ status: string }[]>`select status from divisions where id = ${day.comp.divisionId}`;
    expect(status, "premise: the seed's division is in setup").toBe("setup");
    const c1 = (await courtLink(day, day.courts.c1)).code;
    const c2 = (await courtLink(day, day.courts.c2)).code;
    const wall = (await wallLink(day)).code;

    let checked = 0;
    for (const code of [c1, c2]) {
      const idle = await getCourtView(code, at(5));
      expect(idle, "a court acts idle for a setup division").toMatchObject({ state: "upnext", match: null, divisionIds: [], sportKey: "generic" });
      expect(JSON.stringify(idle), "nothing of the match is in the view").not.toContain(live.id);
      checked++;
    }
    expect(await getWallView(wall, at(5))).toMatchObject({ state: "ready", courts: [], divisionIds: [] });

    await sql`update divisions set status = 'scheduled' where id = ${day.comp.divisionId}`;
    expect(await getCourtView(c1, at(5))).toMatchObject({ state: "live", match: { fixtureId: live.id } });
    expect(await getCourtView(c2, at(5))).toMatchObject({ state: "upnext", match: { fixtureId: queued.id } });
    const published = await getWallView(wall, at(5));
    expect(published.courts.map((c) => c.state)).toEqual(["live", "upnext"]);
    expect(checked).toBe(2);
  });

  it("every status a division can hold: only setup hides its matches (the four are read off the database's own check)", async () => {
    const declared = await declaredStatuses("divisions", "setup");
    expect(declared.length, "the divisions status check lists its statuses").toBeGreaterThanOrEqual(4);
    const day = await seedDayRaw();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    let checked = 0;
    let hidden = 0;
    for (const status of declared) {
      await sql`update divisions set status = ${status} where id = ${day.comp.divisionId}`;
      const view = await getCourtView(link.code, at(1));
      expect(view.match?.fixtureId ?? null, status).toBe(status === "setup" ? null : f.id);
      if (view.match === null) hidden++;
      checked++;
    }
    expect(checked).toBe(declared.length);
    expect(hidden, "exactly one status hides").toBe(1);
  });

  it("the gate is per division: a setup division's earlier match does not shadow a published division's match on the same court", async () => {
    const day = await seedDay(); // published generic division
    const { p1, p2 } = pairsOf(day);
    const shown = between(day.comp, p1, p2);
    await place(day, shown.id, 60, day.courts.c1);
    const [hiddenFx] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1, { published: false });
    await place(day, hiddenFx!.id, 0, day.courts.c1); // earlier than the published match, so only the gate keeps it off
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(1));
    expect(view).toMatchObject({ state: "upnext", sportKey: "generic", match: { fixtureId: shown.id }, divisionIds: [day.comp.divisionId] });
    expect(JSON.stringify(view)).not.toContain(hiddenFx!.id);
  });
});

describe.skipIf(!HAS_DB)("a bye line and a stored void line are not matches (minor 3)", () => {
  it("never shown, never up next, never counted: a court holding only such lines is empty, and one with a real match shows the real match", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const bye = between(day.comp, p1, p2);
    const voided = between(day.comp, p3, p4);
    const real = between(day.comp, p1, p3);
    await place(day, bye.id, 0, day.courts.c1);
    await place(day, voided.id, 0, day.courts.c2);
    await place(day, real.id, 60, day.courts.c3);
    await makeByeLine(bye.id);
    await makeVoidLine(voided.id);
    const on = async (court: string) => getCourtView((await courtLink(day, court)).code, at(1));

    // Only a bye line: nothing to show (not "up next: a bye"). Only a void line (status abandoned): not "standings" either.
    expect(await on(day.courts.c1)).toMatchObject({ state: "upnext", match: null, divisionIds: [] });
    expect(await on(day.courts.c2)).toMatchObject({ state: "upnext", match: null, divisionIds: [] });
    // Beside a real match, scheduled LATER: still the real match.
    await place(day, bye.id, 0, day.courts.c3);
    await place(day, voided.id, 0, day.courts.c3);
    expect((await on(day.courts.c3)).match?.fixtureId).toBe(real.id);
    // Beside a finished real match: standings (a bye line does not keep the court "up next").
    await finish(real.id);
    expect(await on(day.courts.c3)).toMatchObject({ state: "standings", match: null });
    // The wall counts neither: only court 3 (with its finished match) is on it.
    const wall = await getWallView((await wallLink(day)).code, at(1));
    expect(wall.courts.map((c) => c.courtName)).toEqual(["Court 3"]);
  });
});

describe.skipIf(!HAS_DB)("a quick match: its division, its expiry, and a League + Knockout (I1 exemption, minors 1 and 3)", () => {
  it("a quick match's division is `active` from creation, so the publish gate (setup only) never touches it: both formats read at once", async () => {
    let checked = 0;
    for (const format of ["league", "league_knockout"] as const) {
      const qm = await makeQuickMatch(format);
      const [row] = await sql<{ status: string }[]>`select d.status from divisions d where d.competition_id = ${qm.competitionId}`;
      expect(row!.status, `${format}: premise, the division is not in setup`).toBe("active");
      const view = await getCourtView((await createQuickMatchTvLink(qm)).code, at(0));
      expect(view.state, format).toBe("upnext");
      expect(view.match, format).not.toBeNull();
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("an expired quick match opens nothing; a saved one (no expiry) and one not yet expired open; the expiry is the home's own rule", async () => {
    const qm = await makeQuickMatch();
    const link = await createQuickMatchTvLink(qm);
    expect((await getCourtView(link.code, at(0))).state, "premise: alive").toBe("upnext");
    await sql`update quick_matches set expires_at = now() - interval '1 minute' where id = ${qm.id}`;
    expect(await getCourtView(link.code, at(0)), "expired").toEqual(UNAVAILABLE);
    expect(await resolveQuickMatchToken_isAlive(qm), "the home agrees: it is gone too").toBe(false);
    await sql`update quick_matches set expires_at = null where id = ${qm.id}`;
    expect((await getCourtView(link.code, at(0))).state, "a saved quick match has no expiry and is alive").toBe("upnext");
    await sql`update quick_matches set expires_at = now() + interval '1 day' where id = ${qm.id}`;
    expect((await getCourtView(link.code, at(0))).state, "not yet expired").toBe("upnext");
  });

  it("a League + Knockout walked match by match: while a league match remains the up next is a league match, never the knockout's seat-empty line; after the league the unseated line is up next with TBD sides and offers no scoring QR", async () => {
    const qm = await makeQuickMatch("league_knockout");
    const link = await createQuickMatchTvLink(qm);
    const rows = await sql<{ id: string; kind: string; home: string | null; away: string | null }[]>`
      select f.id, s.kind, f.home_entrant_id as home, f.away_entrant_id as away
        from fixtures f join stages s on s.id = f.stage_id join divisions d on d.id = f.division_id
       where d.competition_id = ${qm.competitionId} order by s.seq, f.round_no, f.seq_in_round`;
    const league = rows.filter((r) => r.kind === "league");
    const knockout = rows.filter((r) => r.kind === "knockout");
    expect([league.length, knockout.length], "premise: six league matches and one knockout line").toEqual([6, 1]);
    expect(knockout.every((r) => r.home === null && r.away === null), "premise: the knockout line is seat-empty").toBe(true);

    const seen: string[] = [];
    for (let i = 0; i < league.length; i++) {
      const view = await getCourtView(link.code, at(i));
      expect(view.state, `league match ${i + 1}`).toBe("upnext");
      const id = view.match!.fixtureId;
      expect(knockout.map((k) => k.id), "never the knockout line").not.toContain(id);
      expect(league.map((l) => l.id)).toContain(id);
      expect(view.match!.sides.map((s) => s.name), "a league match has both sides").not.toContain("—");
      seen.push(id);
      await finish(id);
    }
    expect(new Set(seen).size).toBe(6);
    const after = await getCourtView(link.code, at(10));
    expect(after.state).toBe("upnext");
    expect(after.match).toMatchObject({ fixtureId: knockout[0]!.id, status: "scheduled" });
    expect(after.match!.sides.map((s) => s.name)).toEqual(["—", "—"]);
    expect(after.scoringQr, "an unseated line cannot be scored").toEqual({ enabled: true, fixtureId: null });
  });
});

/** Whether the quick match's home still resolves (a second implementation of the same expiry rule, `resolveQuickMatchToken`). */
async function resolveQuickMatchToken_isAlive(qm: { id: string }): Promise<boolean> {
  const [r] = await sql<{ alive: boolean }[]>`select (expires_at is null or expires_at > now()) as alive from quick_matches where id = ${qm.id}`;
  return r!.alive;
}

describe.skipIf(!HAS_DB)("a court's state and its match come from one read (minor 2)", () => {
  /** The shape a view must have whatever raced it: live has an in-play match, up next has none or a queued one, standings none. */
  function expectCoherent(view: CourtView): void {
    if (view.state === "live") {
      expect(view.match?.status, "live carries an in-play match").toBe("in_play");
    } else if (view.state === "upnext") {
      if (view.match !== null) expect(view.match.status, "up next carries a queued match").toBe("scheduled");
    } else {
      expect(view.match, view.state).toBeNull();
    }
  }

  it("a queued match that starts between the two reads is still 'up next, scheduled' (never up next with an in-play match)", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    race.ran = 0;
    race.run = () => start(day, f.id, 1);
    const view = await getCourtView(link.code, at(2));
    expect(race.ran, "the seam ran: the match really changed between the reads").toBe(1);
    const [now] = await sql<{ status: string }[]>`select status from fixtures where id = ${f.id}`;
    expect(now!.status, "premise: it is in play by now").toBe("in_play");
    expectCoherent(view);
    expect(view).toMatchObject({ state: "upnext", match: { fixtureId: f.id, status: "scheduled", serving: null, elapsed: null } });
    // The next poll sees the new truth.
    expectCoherent(await getCourtView(link.code, at(2)));
    expect((await getCourtView(link.code, at(2))).state).toBe("live");
  });

  it("a live match that vanishes between the two reads reads 'up next, nothing' for that poll (never live with no match)", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    await setStatus(f.id, "in_play"); // no ledger: it can be deleted outright
    const link = await courtLink(day, day.courts.c1);
    race.ran = 0;
    race.run = async () => {
      await sql`delete from fixtures where id = ${f.id}`;
    };
    const view = await getCourtView(link.code, at(2));
    expect(race.ran).toBe(1);
    expectCoherent(view);
    expect(view).toMatchObject({ state: "upnext", match: null });
    // The vanished match had a planned time and its division a zone; with no match to name, no time is offered to name it.
    expect(view).toMatchObject({ nextAt: null, timeZone: null, standings: null });
    expect(view.scoringQr).toEqual({ enabled: false, fixtureId: null });
  });

  it("the same vanish with the scoring QR ON: the switch reads on, and the vanished match is offered to nobody (Task 3's mint trusts this field)", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const f = between(day.comp, p1, p2);
    await place(day, f.id, 0, day.courts.c1);
    await setStatus(f.id, "in_play");
    const link = await courtLink(day, day.courts.c1, true);
    // The positive pair first: with the match still there, the screen offers it.
    expect((await getCourtView(link.code, at(2))).scoringQr).toEqual({ enabled: true, fixtureId: f.id });
    race.ran = 0;
    race.run = async () => {
      await sql`delete from fixtures where id = ${f.id}`;
    };
    const view = await getCourtView(link.code, at(2));
    expect(race.ran).toBe(1);
    expectCoherent(view);
    expect(view).toMatchObject({ state: "upnext", match: null });
    expect(view.scoringQr).toEqual({ enabled: true, fixtureId: null });
  });
});

describe.skipIf(!HAS_DB)("the unavailable answer is a fresh object (minor 5)", () => {
  it("a caller that edits the view it was handed changes nobody else's answer", async () => {
    const a = await getCourtView("nope", at(0));
    a.divisionIds.push("x");
    a.palette.sportKey = "tampered";
    a.scoringQr.enabled = true;
    a.state = "live";
    const b = await getCourtView("nope", at(0));
    expect(b).toEqual(UNAVAILABLE);
    expect(b).not.toBe(a);
    const w1 = await getWallView("nope", at(0));
    w1.courts.push(a);
    w1.divisionIds.push("x");
    const w2 = await getWallView("nope", at(0));
    expect(w2).toEqual(UNAVAILABLE_WALL);
    expect(w2).not.toBe(w1);
  });
});

// ══ hall TV Task 6b: the completed games, the time up next, the table ═════════════════════════════════════════════════════
// Three things the board could not draw: the badminton pill's "Game 1 21–17" (the completed games), the up-next screen's time
// (never a countdown), and the standings state's table. Expected values come from the engine's own fold, the zones' own rules
// and the division's declared points (3/1/0), never from the module.

describe.skipIf(!HAS_DB)("getCourtView: the completed games (levels.closed, 6b)", () => {
  const START: GoldenEvent = BWF.events[0]!;
  const game = (home: number, away: number): GoldenEvent => ({ type: "badminton.game.summary", payload: { home, away } });
  const rally = (wonBy: "H" | "A"): GoldenEvent => ({ type: "badminton.rally", payload: { wonBy } });
  /** The engine's own set table for a ledger, read raw (not through `closedGames`): the completed games, in order. */
  const engineClosed = (events: readonly GoldenEvent[]) =>
    ((engineSays(events).summary.detail as { sets?: { home: number; away: number; closed: boolean }[] } | undefined)?.sets ?? [])
      .filter((s) => s.closed)
      .map((s) => ({ home: s.home, away: s.away }));
  const closedOf = (view: CourtView) => (view.match!.levels === null ? [] : view.match!.levels.closed);

  it("a three-game match read after EVERY event of its ledger: the completed games grow 0, 1, 2 as the engine closes them, and a voided game goes back out", async () => {
    const day = await seedDay();
    const [fx] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    await place(day, fx!.id, 0, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    // Game 1 21-17 to home, game 2 19-21 to away, then game 3 in play (home leads 2-1); then game 2's summary is taken back.
    const events: GoldenEvent[] = [START, game(21, 17), game(19, 21), rally("H"), rally("H"), rally("A"), voidOf(2)];
    const lengths: number[] = [];
    let reads = 0;
    for (let k = 0; k < events.length; k++) {
      await record(day.orgId, fx!, events.slice(0, k + 1), k);
      const view = await getCourtView(link.code, at(5));
      expect(view.state, `after event ${k}`).toBe("live");
      const expected = engineClosed(events.slice(0, k + 1));
      expect(closedOf(view), `after event ${k}`).toEqual(expected);
      lengths.push(expected.length);
      reads++;
    }
    expect(reads).toBe(events.length);
    // The games the test entered, as typed (the engine's reading is the oracle above; these are the scores the scorer wrote).
    expect(engineClosed(events.slice(0, 3))).toEqual([{ home: 21, away: 17 }, { home: 19, away: 21 }]);
    expect(new Set(lengths), "none, one and two completed games all occur in the walk").toEqual(new Set([0, 1, 2]));
    expect(lengths.at(-1), "the voided game is no longer completed").toBe(1);
  });

  it("the first game still open: no completed game, an empty list (never absent), and the levels keep their other three fields", async () => {
    const day = await seedDay();
    const [fx] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    await place(day, fx!.id, 0, day.courts.c1);
    const events = [START, rally("H"), rally("A"), rally("H")];
    await record(day.orgId, fx!, events);
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(5));
    const engine = scoreLevels(engineSays(events).summary);
    expect(engine, "premise: the engine reads an open game").not.toBeNull();
    expect(view.match!.levels).toEqual({ ...engine!, closed: [] });
    expect(Object.keys(view.match!.levels!).sort()).toEqual(["closed", "live", "mid", "won"]);
    expect(view.match!.levels!.live, "premise: a game is open").not.toBeNull();
  });

  it("a sport with no set table has no levels at all, so no completed games (generic)", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const g = between(day.comp, p1, p2);
    await place(day, g.id, 0, day.courts.c1);
    await appendEvent(day.orgId, g.id, 0, { type: "core.start", payload: {} });
    await appendEvent(day.orgId, g.id, 1, { type: "generic.score", payload: { by: g.home, points: 2 } });
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(5));
    expect(view.state).toBe("live");
    expect(view.match!.levels).toBeNull();
  });

  it("a retired match and a walkover: while it is in play the games played are listed; once the forfeit decides it the screen holds no match (no history of a finished one)", async () => {
    const corpus = goldenCorpora().map(({ corpus }) => corpus as { key: string; streams: { events: GoldenEvent[] }[] }).find((c) => c.key === "badminton")!;
    const forfeitOf = (e: GoldenEvent | undefined) => (e?.type === "core.forfeit" ? (e.payload as { by: string; reason: string }) : null);
    const retired = corpus.streams.find((st) => st.events.filter((e) => e.type === "badminton.game.summary").length === 2 && forfeitOf(st.events.at(-1))?.reason === "retired")!.events;
    const walkover = corpus.streams.find((st) => st.events.length === 2 && forfeitOf(st.events.at(-1))?.reason === "walkover" && forfeitOf(st.events.at(-1))?.by === "A")!.events;
    expect(retired, "premise: the corpus has a retirement after two games").toBeDefined();
    expect(walkover, "premise: the corpus has a walkover").toBeDefined();
    const day = await seedDay();
    const [fRet, fWalk] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    await place(day, fRet!.id, 0, day.courts.c1);
    await place(day, fWalk!.id, 0, day.courts.c2);
    const retiredLink = await courtLink(day, day.courts.c1);
    const walkLink = await courtLink(day, day.courts.c2);

    await record(day.orgId, fRet!, retired.slice(0, -1));
    const playing = await getCourtView(retiredLink.code, at(5));
    expect(playing.state).toBe("live");
    expect(closedOf(playing)).toEqual(engineClosed(retired.slice(0, -1)));
    expect(closedOf(playing).length, "premise: two games were played").toBe(2);
    await record(day.orgId, fRet!, retired, retired.length - 1);
    const [{ status }] = await sql<{ status: string }[]>`select status from fixtures where id = ${fRet!.id}`;
    expect(status, "premise: the forfeit decided it").not.toBe("in_play");
    const after = await getCourtView(retiredLink.code, at(5));
    expect(after.state).toBe("standings");
    expect(after.match).toBeNull();

    // A walkover: started, then forfeited before a point. In play it has no set table (so no levels); decided it is off the screen.
    await record(day.orgId, fWalk!, walkover.slice(0, 1));
    const walking = await getCourtView(walkLink.code, at(5));
    expect(walking.state).toBe("live");
    expect(walking.match!.levels).toBeNull();
    await record(day.orgId, fWalk!, walkover, 1);
    expect((await getCourtView(walkLink.code, at(5))).state).toBe("standings");
  });
});

describe.skipIf(!HAS_DB)("getCourtView: nextAt, the time of the match up next (6b)", () => {
  it("up next carries the time of the next match planned TODAY and the zone to read it in; a match for another local day carries neither (the day gate), and the answer follows the day call by call", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const early = between(day.comp, p1, p2);
    const late = between(day.comp, p3, p4);
    const tomorrow = between(day.comp, p1, p3);
    await place(day, late.id, 40, day.courts.c1);
    await place(day, early.id, 20, day.courts.c1);
    await place(day, tomorrow.id, 24 * 60, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);

    const first = await getCourtView(link.code, at(0));
    expect(first.state).toBe("upnext");
    expect(first.match!.fixtureId, "the earliest today").toBe(early.id);
    expect(first.nextAt, "an absolute instant").toBe(iso(20));
    expect(first.timeZone, "the organisation's zone (the seed's), no venue zone set").toBe(ORG_TZ);
    expect(await getCourtView(link.code, at(0)), "a second read is the same answer").toEqual(first);

    await start(day, early.id, 21);
    const live = await getCourtView(link.code, at(22));
    expect([live.state, live.nextAt, live.timeZone], "the match in play carries no time").toEqual(["live", null, null]);

    await finish(early.id);
    const next = await getCourtView(link.code, at(30));
    expect(next.match!.fixtureId).toBe(late.id);
    expect([next.nextAt, next.timeZone]).toEqual([iso(40), ORG_TZ]);

    await finish(late.id);
    const over = await getCourtView(link.code, at(50));
    expect(over.state, "only tomorrow's match is left: the gate hides it").toBe("standings");
    expect([over.match, over.nextAt, over.timeZone], "and its time is not offered either").toEqual([null, null, null]);

    // The positive pair: the same match planned for today is offered, with its time.
    await place(day, tomorrow.id, 60, day.courts.c1);
    const today = await getCourtView(link.code, at(50));
    expect(today.match!.fixtureId).toBe(tomorrow.id);
    expect([today.nextAt, today.timeZone]).toEqual([iso(60), ORG_TZ]);
  });

  it("the zone is the division's own and the gate reads the same one: 11:00Z is today in Amsterdam and the next day in Auckland (UTC+13 in November)", async () => {
    const day = await seedDay();
    const { p1, p2, p3 } = pairsOf(day);
    const justToday = between(day.comp, p1, p2);
    const afterMidnight = between(day.comp, p1, p3);
    await place(day, afterMidnight.id, 60, day.courts.c1); // 11:00Z, the 8th 00:00 in Auckland
    const link = await courtLink(day, day.courts.c1);
    const ams = await getCourtView(link.code, at(0));
    expect([ams.state, ams.nextAt, ams.timeZone]).toEqual(["upnext", iso(60), ORG_TZ]);
    await setZone(day.comp.divisionId, "Pacific/Auckland");
    const nz = await getCourtView(link.code, at(0));
    expect([nz.state, nz.nextAt, nz.timeZone], "tomorrow there: gated away, with its time").toEqual(["standings", null, null]);
    // 10:30Z is 23:30 on the 7th in Auckland: today there, and it names the zone it was read in.
    await place(day, justToday.id, 30, day.courts.c1);
    const nz2 = await getCourtView(link.code, at(0));
    expect(nz2.match!.fixtureId).toBe(justToday.id);
    expect([nz2.nextAt, nz2.timeZone]).toEqual([iso(30), "Pacific/Auckland"]);
  });

  it("two divisions on one court, each in its own zone: the time comes with the zone of the match it belongs to", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const first = between(day.comp, p1, p2);
    await place(day, first.id, 30, day.courts.c1);
    const [badminton] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    await place(day, badminton!.id, 10, day.courts.c1);
    await setZone(day.comp.divisionId, "Asia/Kolkata");
    const link = await courtLink(day, day.courts.c1);
    // The badminton match is earlier (10:10Z) and has no zone of its own: the organisation's. Kolkata is the generic division's.
    const view = await getCourtView(link.code, at(0));
    expect(view.match!.fixtureId).toBe(badminton!.id);
    expect([view.nextAt, view.timeZone]).toEqual([iso(10), ORG_TZ]);
    await finish(badminton!.id);
    const view2 = await getCourtView(link.code, at(0));
    expect(view2.match!.fixtureId).toBe(first.id);
    expect([view2.nextAt, view2.timeZone]).toEqual([iso(30), "Asia/Kolkata"]);
  });

  it("the wall: each idle cell carries its own next match's time and zone, a live cell and a finished one carry none; each cell equals its court's own read", async () => {
    const day = await seedDay();
    const { p1, p2, p3, p4 } = pairsOf(day);
    const a = between(day.comp, p1, p2);
    const b = between(day.comp, p3, p4);
    const c = between(day.comp, p1, p3);
    await place(day, a.id, 25, day.courts.c1);
    await place(day, b.id, 0, day.courts.c2);
    await start(day, b.id, 1);
    await place(day, c.id, 0, day.courts.c3);
    await finish(c.id);
    const wall = await getWallView((await wallLink(day)).code, at(5));
    const c1 = wholeCellOf(wall, "Court 1");
    const c2 = wholeCellOf(wall, "Court 2");
    const c3 = wholeCellOf(wall, "Court 3");
    expect([c1.state, c1.nextAt, c1.timeZone]).toEqual(["upnext", iso(25), ORG_TZ]);
    expect([c2.state, c2.nextAt, c2.timeZone]).toEqual(["live", null, null]);
    expect([c3.state, c3.nextAt, c3.timeZone]).toEqual(["standings", null, null]);
    for (const [court, cell] of [[day.courts.c1, c1], [day.courts.c2, c2], [day.courts.c3, c3]] as const) {
      const own = await getCourtView((await courtLink(day, court)).code, at(5));
      expect({ nextAt: cell.nextAt, timeZone: cell.timeZone }, court).toEqual({ nextAt: own.nextAt, timeZone: own.timeZone });
    }
  });

  it("a quick match has no schedule and no zone: its next match is offered (no day gate) with NO time, even when a match carries one", async () => {
    const qm = await makeQuickMatch();
    const link = await createQuickMatchTvLink(qm);
    const plain = await getCourtView(link.code, at(0));
    expect([plain.state, plain.match !== null, plain.nextAt, plain.timeZone]).toEqual(["upnext", true, null, null]);
    // A time on every match, a week away: the gate does not apply (still offered), and with no zone to read it in no clock is guessed.
    await sql`
      update fixtures f set scheduled_at = ${iso(7 * 24 * 60)}::timestamptz
        from divisions d where d.id = f.division_id and d.competition_id = ${qm.competitionId}`;
    const timed = await getCourtView(link.code, at(0));
    expect([timed.state, timed.match !== null, timed.nextAt, timed.timeZone]).toEqual(["upnext", true, null, null]);
  });
});

// ── the standings table (6b C) ──────────────────────────────────────────────────────────────────────────────────────────
// The day's round robin of four pairs, every match on one court and decided through the real write path (`scoreEvent`): its refold
// writes the stored table the public pages read. Each result is 2-0 to the first named side. With the division's declared points
// (3 a win, 1 a draw, 0 a loss) the table by hand: the first pair wins three, the second two, the third one, the fourth none.
const WINS: readonly (readonly [number, number])[] = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
const POINTS = ["9", "6", "3", "0"];

async function playRoundRobin(
  day: Day,
  comp: Day["comp"],
  court: string,
  firstMinute = 0,
  results: readonly (readonly [number, number])[] = WINS,
  draw = false,
): Promise<void> {
  // Scoring opens when the division starts (the product's own door); a division already started is left as it is.
  const [d] = await sql<{ status: string }[]>`select status from divisions where id = ${comp.divisionId}`;
  if (d!.status === "scheduled" || d!.status === "setup") await startDivision(day.auth, comp.divisionId);
  for (const [k, [w, l]] of results.entries()) {
    const f = between(comp, comp.pairs[w]!, comp.pairs[l]!);
    await place(day, f.id, firstMinute + k * 5, court);
    await post(day.auth, f.id, "core.start");
    const winnerIsHome = f.home === comp.pairs[w]!.id;
    await post(day.auth, f.id, "generic.result", draw ? { p1Score: 1, p2Score: 1 } : { p1Score: winnerIsHome ? 2 : 0, p2Score: winnerIsHome ? 0 : 2 });
  }
}
const storedRows = async (stageId: string): Promise<{ entrantId: string; rank?: number; played: number; points: number }[]> =>
  (await sql<{ rows: { entrantId: string; rank?: number; played: number; points: number }[] }[]>`select rows from standings_snapshots where stage_id = ${stageId} and pool_id is null`)[0]!.rows;

describe.skipIf(!HAS_DB)("getCourtView: the standings table when the court's day is over (6b)", () => {
  it("a league's table, top first: rank, name, played, points: the numbers the public table prints, worked by hand from the declared 3/1/0", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1);
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(60));
    expect(view.state).toBe("standings");
    const names = day.comp.pairs.map((p) => p.name);
    expect(view.standings).toEqual({
      divisionName: "Doubles",
      pool: null,
      rows: names.map((name, i) => ({ rank: String(i + 1), name, played: "3", points: POINTS[i] })),
    });
    // And the stored table agrees entrant by entrant (the engine's own ranks, not a sort made here).
    const stored = await storedRows(day.comp.stageId);
    expect(stored.length, "premise: the stored table has the four pairs").toBe(4);
    for (const [i, pair] of day.comp.pairs.entries()) {
      const row = stored.find((r) => r.entrantId === pair.id)!;
      expect([row.rank, String(row.played), String(row.points)], pair.name).toEqual([i + 1, "3", POINTS[i]]);
    }
    expect(Object.keys(view.standings!).sort()).toEqual(["divisionName", "pool", "rows"]);
    expect(Object.keys(view.standings!.rows[0]!).sort()).toEqual(["name", "played", "points", "rank"]);
    // A second read, the same; and a court still playing carries no table (the table belongs to the standings state only).
    expect(await getCourtView((await courtLink(day, day.courts.c1)).code, at(60))).toEqual(view);
  });

  it("only the standings state carries a table: up next, live and unavailable carry none, whatever the division holds", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    expect((await getCourtView(link.code, at(60))).standings, "premise: standings has one").not.toBeNull();
    // One match taken back to the queue (a result voided is not modelled; the status is what the screen reads): up next.
    const f = between(day.comp, day.comp.pairs[0]!, day.comp.pairs[1]!);
    await setStatus(f.id, "scheduled");
    const queued = await getCourtView(link.code, at(0));
    expect([queued.state, queued.standings]).toEqual(["upnext", null]);
    await setStatus(f.id, "in_play");
    const live = await getCourtView(link.code, at(0));
    expect([live.state, live.standings]).toEqual(["live", null]);
    await revokeTvLink(day.auth, link.id);
    expect((await getCourtView(link.code, at(0))).standings).toBeNull();
    // The wall never carries one: its cells never draw a table.
    await setStatus(f.id, "decided");
    const wall = await getWallView((await wallLink(day)).code, at(60));
    expect(wholeCellOf(wall, "Court 1").state).toBe("standings");
    expect(wholeCellOf(wall, "Court 1").standings).toBeNull();
  });

  it("names pass the division's own policy, exactly as the public table does: full, first-initial, a youth division's default (one play, three policies, each read live)", async () => {
    const day = await seedDay();
    const [p1, p2, p3, p4] = day.comp.pairs;
    await rename(p1!.id, "Ann Archer & Bob Bell");
    await rename(p2!.id, "Cat Cole & Dan Dorn");
    await rename(p3!.id, "Eve Ellis & Fay Fox");
    await rename(p4!.id, "Gus Gale & Hal Hart");
    await playRoundRobin(day, day.comp, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    const full = ["Ann Archer & Bob Bell", "Cat Cole & Dan Dorn", "Eve Ellis & Fay Fox", "Gus Gale & Hal Hart"];
    const initials = ["Ann A. & Bob B.", "Cat C. & Dan D.", "Eve E. & Fay F.", "Gus G. & Hal H."];
    const rows: { setting: string | null; youth: boolean; masked: boolean }[] = [
      { setting: null, youth: false, masked: false },
      { setting: "first_initial", youth: false, masked: true },
      { setting: null, youth: true, masked: true },
      { setting: "full", youth: true, masked: false },
    ];
    let checked = 0;
    for (const row of rows) {
      await sql`update divisions set player_name_display = ${row.setting}, youth = ${row.youth} where id = ${day.comp.divisionId}`;
      const view = await getCourtView(link.code, at(60));
      expect(view.standings!.rows.map((r) => r.name), JSON.stringify(row)).toEqual(row.masked ? initials : full);
      checked++;
    }
    expect(checked).toBe(rows.length);
    // The consent axis: an opted-out person masks that entrant alone, in a full-names division.
    await sql`update divisions set player_name_display = null, youth = false where id = ${day.comp.divisionId}`;
    await sql`update persons set consent = ${sql.json({ public_name: false })} where id = ${day.comp.pairs[2]!.people[0]!.id}`;
    const one = await getCourtView(link.code, at(60));
    expect(one.standings!.rows.map((r) => r.name)).toEqual([full[0], full[1], initials[2], full[3]]);
  });

  it("the publish gate: a division still in setup, or archived, contributes nothing (no table); published again, the table returns", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    expect((await getCourtView(link.code, at(60))).standings, "premise: published").not.toBeNull();
    await sql`update divisions set status = 'setup' where id = ${day.comp.divisionId}`;
    const hidden = await getCourtView(link.code, at(60));
    expect([hidden.state, hidden.standings, hidden.match]).toEqual(["upnext", null, null]);
    await sql`update divisions set status = 'scheduled' where id = ${day.comp.divisionId}`;
    expect((await getCourtView(link.code, at(60))).standings).not.toBeNull();
    await sql`update divisions set archived_at = now() where id = ${day.comp.divisionId}`;
    expect((await getCourtView(link.code, at(60))).standings).toBeNull();
  });

  it("a division with a table AND a knockout: the court's last TABLE match decides which table (the league's), a knockout alone has no table at all", async () => {
    const day = await seedDay();
    // A knockout-only division: three matches (two semi-finals and the final), all over, on court 2.
    const cup = await createDivision(day.auth, day.comp.id, { name: "Cup", sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false } });
    await createEntrants(
      day.auth,
      cup.id,
      ["Una", "Vic", "Wes", "Xan"].map((n, i) => ({ kind: "individual" as const, display_name: n, seed: i + 1, members: [] })),
    );
    const [stage] = await createStages(day.auth, cup.id, { seq: 1, kind: "knockout", name: "Cup", config: {} });
    await generateStageFixtures(day.auth, stage!.id);
    await publish(day.comp.id);
    const cupFixtures = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${stage!.id}`;
    expect(cupFixtures.length, "premise: a four-side knockout is three matches").toBe(3);
    for (const [k, f] of cupFixtures.entries()) {
      await place(day, f.id, k * 5, day.courts.c2);
      await setStatus(f.id, "decided");
    }
    const cupView = await getCourtView((await courtLink(day, day.courts.c2)).code, at(60));
    expect(cupView.state, "everything is over").toBe("standings");
    expect(cupView.standings, "a knockout has no table: the screen falls back to its message").toBeNull();
    // Positive pair: the league on its own court has one.
    await playRoundRobin(day, day.comp, day.courts.c1);
    expect((await getCourtView((await courtLink(day, day.courts.c1)).code, at(60))).standings).not.toBeNull();
    // Both on one court: the league's table is shown (the knockout's matches are no table match), whichever was played last.
    for (const f of cupFixtures) await place(day, f.id, 500, day.courts.c1);
    const both = await getCourtView((await courtLink(day, day.courts.c1)).code, at(60));
    expect(both.standings!.divisionName, "the knockout (planned last) is not a table").toBe("Doubles");
    // The pick's own kind is the SECOND guard (the view's pick already skips a knockout): the league's stored table is no table under
    // a kind that has none, and is one under its own.
    const [leagueRow] = await sql<{ division_id: string; stage_id: string; pool_id: string | null }[]>`
      select f.division_id, f.stage_id, f.pool_id from fixtures f join divisions d on d.id = f.division_id
       where d.competition_id = ${day.comp.id} and d.name = 'Doubles' limit 1`;
    expect(leagueRow, "premise: the league's fixtures are there").toBeDefined();
    expect(await tvStandingsOf({ ...leagueRow!, stage_kind: "league" }), "its own kind reads its stored table").not.toBeNull();
    const refused = ["knockout", "americano", "unknown-kind", null];
    for (const kind of refused) expect(await tvStandingsOf({ ...leagueRow!, stage_kind: kind }), `a ${String(kind)} stage has no table`).toBeNull();
    expect(refused.length, "anti-vacuity: four kinds refused").toBe(4);
    expect(await tvStandingsOf(null), "no pick, no table").toBeNull();
    expect(await tvStandingsOf({ ...leagueRow!, stage_id: null, stage_kind: "league" }), "no stage, no table").toBeNull();
  });

  it("two divisions on one court: the table of the division whose table match was planned LAST, both orders", async () => {
    const day = await seedDay();
    const second = await seedCompetition(day.auth, "Second", [[day.people[0]!, day.people[1]!], [day.people[2]!, day.people[3]!], [day.people[4]!, day.people[5]!], [day.people[6]!, day.people[7]!]], {
      courts: [day.courts.c1],
      competitionId: day.comp.id,
      division: "Singles",
    });
    const link = await courtLink(day, day.courts.c1);
    await playRoundRobin(day, day.comp, day.courts.c1, 0);
    await playRoundRobin(day, second, day.courts.c1, 100);
    expect((await getCourtView(link.code, at(300))).standings!.divisionName, "Singles was planned last").toBe("Singles");
    // Swap the days: the first division's matches move to after the second's, so now it is last.
    await sql`update fixtures f set scheduled_at = f.scheduled_at + interval '300 minutes' where f.stage_id = ${day.comp.stageId}`;
    expect((await getCourtView(link.code, at(300))).standings!.divisionName, "Doubles is last now").toBe("Doubles");
  });

  it("a group stage names its pool by key only when the stage has several; a court of one pool shows that pool's table alone", async () => {
    const day = await seedDay();
    const d = await createDivision(day.auth, day.comp.id, { name: "Groups", sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false } });
    await createEntrants(
      day.auth,
      d.id,
      ["G1", "G2", "G3", "G4", "G5", "G6"].map((n, i) => ({ kind: "individual" as const, display_name: n, seed: i + 1, members: [] })),
    );
    const [stage] = await createStages(day.auth, d.id, { seq: 1, kind: "group", name: "Groups", config: { legs: 1, pools: { count: 2 } } } as never);
    await generateStageFixtures(day.auth, stage!.id);
    await startDivision(day.auth, d.id);
    const fixtures = await sql<{ id: string; pool_key: string; home: string; away: string }[]>`
      select f.id, p.key as pool_key, f.home_entrant_id as home, f.away_entrant_id as away
        from fixtures f join pools p on p.id = f.pool_id where f.stage_id = ${stage!.id} order by p.key, f.round_no, f.seq_in_round`;
    expect([...new Set(fixtures.map((f) => f.pool_key))], "premise: two pools of three").toEqual(["A", "B"]);
    for (const [k, f] of fixtures.entries()) {
      const court = f.pool_key === "A" ? day.courts.c1 : day.courts.c2;
      await place(day, f.id, k * 5, court);
      await post(day.auth, f.id, "core.start");
      await post(day.auth, f.id, "generic.result", { p1Score: 2, p2Score: 0 });
    }
    for (const [court, key] of [[day.courts.c1, "A"], [day.courts.c2, "B"]] as const) {
      const view = await getCourtView((await courtLink(day, court)).code, at(120));
      expect(view.state, key).toBe("standings");
      expect(view.standings!.pool, key).toBe(key);
      const members = [...new Set(fixtures.filter((f) => f.pool_key === key).flatMap((f) => [f.home, f.away]))];
      expect(members.length, `premise: pool ${key} has three sides`).toBe(3);
      const poolNames = (await sql<{ display_name: string }[]>`select display_name from entrants where id in ${sql(members)}`).map((e) => e.display_name).sort();
      expect(view.standings!.rows.map((r) => r.name).sort(), `pool ${key}'s table lists its own three sides and no other`).toEqual(poolNames);
    }
  });

  it("a group stage of ONE pool names no pool: its table is the stage's (the pool is named only when the stage has several)", async () => {
    const day = await seedDay();
    const d = await createDivision(day.auth, day.comp.id, { name: "One group", sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false } });
    await createEntrants(
      day.auth,
      d.id,
      ["H1", "H2", "H3", "H4"].map((n, i) => ({ kind: "individual" as const, display_name: n, seed: i + 1, members: [] })),
    );
    const [stage] = await createStages(day.auth, d.id, { seq: 1, kind: "group", name: "Group", config: { legs: 1, pools: { count: 1 } } } as never);
    await generateStageFixtures(day.auth, stage!.id);
    await startDivision(day.auth, d.id);
    const fixtures = await sql<{ id: string; pool_id: string | null }[]>`select id, pool_id from fixtures where stage_id = ${stage!.id} order by round_no, seq_in_round`;
    expect(fixtures.length, "premise: four sides play six matches").toBe(6);
    expect(
      fixtures.every((f) => f.pool_id !== null),
      "premise: the matches DO sit in a pool (so the naming rule, not an absent pool, is what answers)",
    ).toBe(true);
    for (const [k, f] of fixtures.entries()) {
      await place(day, f.id, k * 5, day.courts.c1);
      await post(day.auth, f.id, "core.start");
      await post(day.auth, f.id, "generic.result", { p1Score: 2, p2Score: 0 });
    }
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(120));
    expect(view.state).toBe("standings");
    expect(view.standings!.divisionName).toBe("One group");
    expect(view.standings!.pool, "one pool: no pool named").toBeNull();
    expect(view.standings!.rows.length, "anti-vacuity: its four sides").toBe(4);
  });

  it("empty and one-row tables: a stored table with no rows draws no table; one row draws one line", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    const [kept] = await sql<{ rows: { entrantId: string }[] }[]>`select rows from standings_snapshots where stage_id = ${day.comp.stageId} and pool_id is null`;
    await sql`update standings_snapshots set rows = '[]'::jsonb where stage_id = ${day.comp.stageId} and pool_id is null`;
    const empty = await getCourtView(link.code, at(60));
    expect([empty.state, empty.standings]).toEqual(["standings", null]);
    await sql`update standings_snapshots set rows = ${sql.json([kept!.rows[0]!] as never)} where stage_id = ${day.comp.stageId} and pool_id is null`;
    const one = await getCourtView(link.code, at(60));
    expect(one.standings!.rows.length).toBe(1);
    expect(one.standings!.rows[0]!.name).toBe(day.comp.pairs.find((p) => p.id === kept!.rows[0]!.entrantId)!.name);
    // No stored table at all (the stage was never folded): the same message screen.
    await sql`delete from standings_snapshots where stage_id = ${day.comp.stageId}`;
    expect((await getCourtView(link.code, at(60))).standings).toBeNull();
  });

  it("a tie: four sides level on points are listed in the stored table's own order with its own ranks, nobody dropped or merged", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1, 0, WINS, true); // every match drawn 1-1: each side has 3 points
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(60));
    expect(view.state).toBe("standings");
    const stored = await storedRows(day.comp.stageId);
    expect(stored.every((r) => r.points === 3), "premise: all four are level on points").toBe(true);
    expect(view.standings!.rows.map((r) => r.points)).toEqual(["3", "3", "3", "3"]);
    const nameOf = (id: string) => day.comp.pairs.find((p) => p.id === id)!.name;
    const byStoredRank = [...stored].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
    expect(view.standings!.rows.map((r) => r.name)).toEqual(byStoredRank.map((r) => nameOf(r.entrantId)));
    expect(view.standings!.rows.map((r) => r.rank)).toEqual(byStoredRank.map((r) => String(r.rank)));
  });

  it("at most eight rows, the top eight by rank, of a table of ten", async () => {
    const day = await seedDay();
    const d = await createDivision(day.auth, day.comp.id, { name: "Big", sport_key: "generic", variant_key: "score", config: { points: { w: 3, d: 1, l: 0 }, progressScore: false } });
    await createEntrants(
      day.auth,
      d.id,
      Array.from({ length: 10 }, (_, i) => ({ kind: "individual" as const, display_name: `Side ${i + 1}`, seed: i + 1, members: [] })),
    );
    const [stage] = await createStages(day.auth, d.id, { seq: 1, kind: "league", name: "League", config: {} });
    await generateStageFixtures(day.auth, stage!.id);
    await publish(day.comp.id);
    const [one] = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${stage!.id} order by round_no, seq_in_round limit 1`;
    await place(day, one!.id, 0, day.courts.c3);
    await setStatus(one!.id, "decided");
    const ents = await sql<{ id: string; seed: number }[]>`select id, seed from entrants where division_id = ${d.id} order by seed`;
    // Hand-made stored table, written in REVERSE rank order so the view must order by rank, not by arrival.
    const rows = ents.map((e, i) => ({ entrantId: e.id, played: 9, won: 9 - i, drawn: 0, lost: i, points: (9 - i) * 3, metrics: {}, rank: i + 1 })).reverse();
    await sql`delete from standings_snapshots where stage_id = ${stage!.id}`;
    await sql`insert into standings_snapshots (stage_id, pool_id, rows, computed_through_seq) values (${stage!.id}, null, ${sql.json(rows as never)}, 0)`;
    const view = await getCourtView((await courtLink(day, day.courts.c3)).code, at(60));
    expect(view.standings!.rows.length).toBe(8);
    expect(view.standings!.rows.map((r) => r.name)).toEqual(Array.from({ length: 8 }, (_, i) => `Side ${i + 1}`));
    expect(view.standings!.rows.map((r) => r.rank)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(view.standings!.rows[0]).toEqual({ rank: "1", name: "Side 1", played: "9", points: "27" });
  });

  it("a quick match's league: after the last match the screen shows its table (guest-typed names as written); mid-way it shows the next match, no table", async () => {
    const qm = await makeQuickMatch();
    const link = await createQuickMatchTvLink(qm);
    const lines = await sql<{ id: string; home: string; away: string }[]>`
      select f.id, f.home_entrant_id as home, f.away_entrant_id as away
        from fixtures f join divisions d on d.id = f.division_id
       where d.competition_id = ${qm.competitionId} order by f.round_no, f.seq_in_round`;
    expect(lines.length, "premise: four sides play six matches").toBe(6);
    const auth = systemAuth();
    for (const [k, f] of lines.entries()) {
      const mid = await getCourtView(link.code, at(0));
      expect([mid.state, mid.standings], `before match ${k}`).toEqual(["upnext", null]);
      await post(auth, f.id, "core.start");
      await post(auth, f.id, "badminton.game.summary", { home: 21, away: 10 });
      await post(auth, f.id, "badminton.game.summary", { home: 21, away: 10 });
    }
    const done = await getCourtView(link.code, at(0));
    expect(done.state).toBe("standings");
    expect(done.standings!.rows.length).toBe(4);
    expect(done.standings!.rows.map((r) => r.played)).toEqual(["3", "3", "3", "3"]);
    expect([...done.standings!.rows.map((r) => r.name)].sort()).toEqual([...SIDES].sort());
    const ranks = done.standings!.rows.map((r) => Number(r.rank));
    expect(ranks, "best first").toEqual([...ranks].sort((a, b) => a - b));
  });
});

// ── the seams, driven through their REAL producer and consumer (Task 6b) ────────────────────────────────────────────────────────────
// The court view's own output, read through the real `buildTvFrame` and drawn by the real badminton design: the one proof that the
// fields the view now carries reach a screen (a frame typed by hand on both ends would prove only the fixture).
describe.skipIf(!HAS_DB)("the new view fields reach the screen: view -> buildTvFrame -> the badminton board (6b)", () => {
  const draw = (view: CourtView, locale = "en"): string =>
    renderToStaticMarkup(createElement(BADMINTON_DESIGN.Board, { frame: buildTvFrame(view, { health: "live" }, { scoringQr: null }, { labels: keyLabels, locale }) }));
  const game = (n: number) => keyLabels.historyGame.replace("{n}", String(n));

  it("a badminton ledger of two completed games and a third in play: the pill lists the games the scorer wrote, in order, then the game in play", async () => {
    const day = await seedDay();
    const [fx] = await badmintonFixtures(day.auth, day.comp.id, day.courts.c1);
    await place(day, fx!.id, 0, day.courts.c1);
    const events: GoldenEvent[] = [BWF.events[0]!, { type: "badminton.game.summary", payload: { home: 21, away: 17 } }, { type: "badminton.game.summary", payload: { home: 19, away: 21 } }, { type: "badminton.rally", payload: { wonBy: "H" } }];
    await record(day.orgId, fx!, events);
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(5));
    const pill = partOf(draw(view), "tv-levels")!;
    expect(partsOf(pill, "tv-levels-entry").map(textOf)).toEqual([`${game(1)} 21–17`, `${game(2)} 19–21`, `${game(3)} ${keyLabels.historyInPlay}`]);
    // Taking game 2's summary back removes it from the pill on the next read (the sequence, not just the state).
    await record(day.orgId, fx!, [...events, voidOf(2)], events.length);
    const after = await getCourtView((await courtLink(day, day.courts.c1)).code, at(6));
    expect(partsOf(partOf(draw(after), "tv-levels")!, "tv-levels-entry").map(textOf)).toEqual([`${game(1)} 21–17`, `${game(2)} ${keyLabels.historyInPlay}`]);
  });

  it("the time up next: 10:20 UTC is 11:20 on the Amsterdam clock the organisation keeps, the screen says so in the caller's words; in Kolkata the same match reads 15:50", async () => {
    const day = await seedDay();
    const { p1, p2 } = pairsOf(day);
    const next = between(day.comp, p1, p2);
    await place(day, next.id, 20, day.courts.c1);
    const link = await courtLink(day, day.courts.c1);
    const note = (markup: string) => textOf(partOf(markup, "tv-upnext-at")!);
    expect(note(draw(await getCourtView(link.code, at(0))))).toBe(keyLabels.upNextAt.replace("{time}", "11:20"));
    await setZone(day.comp.divisionId, "Asia/Kolkata");
    expect(note(draw(await getCourtView(link.code, at(0))))).toBe(keyLabels.upNextAt.replace("{time}", "15:50"));
    // A quick match has no zone: the screen offers its match and says no time.
    const qm = await makeQuickMatch();
    const quick = await getCourtView((await createQuickMatchTvLink(qm)).code, at(0));
    expect(quick.state).toBe("upnext");
    expect(partOf(draw(quick), "tv-upnext-at")).toBeNull();
  });

  it("the day-over table: the rows the engine ranked, drawn under the division's name", async () => {
    const day = await seedDay();
    await playRoundRobin(day, day.comp, day.courts.c1);
    const view = await getCourtView((await courtLink(day, day.courts.c1)).code, at(60));
    const markup = draw(view);
    const rows = partsOf(markup, "tv-table-row").map((r) => textOf(r).replace(/&amp;/g, "&"));
    expect(rows).toEqual(day.comp.pairs.map((p, i) => `${i + 1} ${p.name} 3 ${POINTS[i]}`));
    expect(textOf(partOf(markup, "tv-standings-for")!)).toBe("Doubles");
    // A court of a knockout alone: the same screen keeps its message.
    const quickCourt = await getCourtView("nope", at(0));
    expect(partOf(draw(quickCourt), "tv-table")).toBeNull();
  });
});
