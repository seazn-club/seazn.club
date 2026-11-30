// R4 sponsors on stream, S5 — the overlay answer's `sponsorPlan`, driven through the REAL loader (`loadOverlayLiveData`)
// over a REAL ledger (`appendEvent`), and on to proof of play. The seam the whole programme rests on (AGENTS.md class 1):
//
//   real events → the fold's replay (natural breaks, opened by the sport's own `opensAt`) → `loadSponsorPlan` (S4's
//   planner, the assignment rows) → the answer's `sponsorPlan` → the page's own moment and line builders (S6
//   `sponsorMoments`, S7 `sponsorQueueLines` / the carousel's `carouselStep` + `carouselLines`) → SC1's conversion →
//   S8's `recordAirings` → one sponsor_airings row naming the sponsor.
//
// Nothing below hand-builds a plan, a break or a wire line. Expectations: the FIH laws as hockey declares them (an
// interval after Q1 and Q3, half-time after Q2, a break before a shoot-out — major, S1/S2's ruling), §3.2's dial, and
// P7's smooth weighted round robin over D9's weights (title 3, gold 2: T, G, T, G, T).
//
// `unstable_cache` is stubbed passthrough (no incremental cache outside the Next runtime — the route test's reason); the
// fold, the replay, the planner and every write run for real against Postgres.
//
// Sequence (TEST-STRATEGY rule 1): a first poll writes, a second (the other door) serves the frozen rows; a REAL void
// undoes a break and its unaired assignment goes, while the aired one stays; a fixture with no events serves the
// carousel's cards and no airings; sponsors off serves null. Two sports: hockey (the shoot-out break) and volleyball (a
// timeout, a minor, on Busy).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));
// The loader's sponsor entry, passed through untouched — one test makes it reject ONCE, to prove a sponsor failure
// costs the overlay its cards and never its scorebug (fix round 1, m1).
vi.mock("@/server/sponsors/assign", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/sponsors/assign")>();
  return { ...actual, loadFixtureSponsorPlan: vi.fn(actual.loadFixtureSponsorPlan) };
});

import { sql, type Tx } from "@/lib/db";
import { builtinModules } from "@seazn/engine/sports";
import { RelayAiring } from "@/server/api-v1/schemas";
import { SIGNAL_SPONSOR_END, SIGNAL_SPONSOR_START, sponsorQueueLines } from "@/lib/overlay-compositor";
import { sponsorMoments } from "@/lib/overlay-moments";
import { SPONSOR_STYLE_BY_SIZE, sponsorMomentId, type SponsorFrequency, type SponsorPlan } from "@/lib/sponsor-plan";
import { SPONSOR_SHORT_CODE_PATTERN } from "@/lib/sponsor-short-code";
import { CAROUSEL_INITIAL, CAROUSEL_STYLE, carouselLines, carouselOrder, carouselStep } from "@/components/overlay/sponsor-card";
import { SPONSOR_CAROUSEL_SCENES } from "@/components/overlay/overlay-scenes";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { appendEvent } from "@/server/engine-db/append-event";
import { rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { recordAirings } from "@/server/sponsors/airings";
import { log } from "@/server/logger";
import { loadFixtureSponsorPlan } from "@/server/sponsors/assign";
import { overlayPollPath } from "@/components/public-site/live-score-data";
import { GET as overlayRoute } from "@/app/api/v1/public/fixtures/[id]/overlay/route";
import { insertStreamCode } from "@/server/relay/secret-columns";
import { phoneOverlayKeyFor } from "../phone-overlay-key";
import { loadOverlayLiveData } from "../load";
import { ensureRelaySecret } from "./_relay-overlay-rig";

const HAS_DB = !!process.env.DATABASE_URL;

// The phone key is signed with AUTH_SECRET; a run without one gets a test secret, put back afterwards.
let restoreSecret: () => void = () => {};
beforeAll(() => { restoreSecret = ensureRelaySecret(); });
afterAll(async () => {
  restoreSecret();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

/** The size hockey declares for a kind — read off the module. */
const hockeySize = (kind: string) => {
  const k = builtinModules.find((m) => m.key === "hockey")?.naturalBreaks?.kinds.find((d) => d.kind === kind);
  if (k === undefined) throw new Error(`hockey declares no "${kind}"`);
  return k.size;
};

interface Seeded {
  orgId: string;
  competitionId: string;
  divisionId: string;
  fixtureId: string;
  home: string;
  tip: number;
}
async function seedFixture(sportKey: "hockey" | "volleyball", variantKey: string): Promise<Seeded> {
  const { auth } = await seedOrg("pro");
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: "Sponsor Cup", visibility: "public", branding: {} });
  const division = await createDivision(auth, competition.id, { name: "Open", sport_key: sportKey, variant_key: variantKey, config: {} });
  await createEntrants(auth, division.id, ["Harbour", "Ridge"].map((name, i) => ({ kind: "team" as const, display_name: name, seed: i + 1, members: [] })));
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} });
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  const fx = fixtures[0]! as { id: string; home_entrant_id: string };
  return { orgId: auth.orgId, competitionId: competition.id, divisionId: division.id, fixtureId: fx.id, home: fx.home_entrant_id, tip: 0 };
}
/** `n` fixtures of ONE org's league (one org, so one rotation), each with its own tip. */
async function seedFixtures(sportKey: "hockey", variantKey: string, n: number): Promise<Seeded[]> {
  const { auth } = await seedOrg("pro");
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: "Sponsor Cup", visibility: "public", branding: {} });
  const division = await createDivision(auth, competition.id, { name: "Open", sport_key: sportKey, variant_key: variantKey, config: {} });
  await createEntrants(auth, division.id, ["Harbour", "Ridge", "Cove", "Pier"].map((name, i) => ({ kind: "team" as const, display_name: name, seed: i + 1, members: [] })));
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} });
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  expect(fixtures.length, "premise: the league has enough fixtures").toBeGreaterThanOrEqual(n);
  return (fixtures as { id: string; home_entrant_id: string }[]).slice(0, n).map((fx) => ({
    orgId: auth.orgId, competitionId: competition.id, divisionId: division.id, fixtureId: fx.id, home: fx.home_entrant_id, tip: 0,
  }));
}
async function append(s: Seeded, type: string, payload: unknown, voids?: string) {
  const r = await appendEvent(s.orgId, s.fixtureId, s.tip, { type, payload, ...(voids === undefined ? {} : { voids }) });
  s.tip = r.seq;
  return r;
}
async function sponsor(orgId: string, name: string, tier = "partner"): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into sponsors (org_id, name, url, tier, on_stream) values (${orgId}, ${name}, ${"https://example.com/" + encodeURIComponent(name)}, ${tier}, true)
    returning id`;
  return row!.id;
}
const rotationOn = (orgId: string, frequency: SponsorFrequency) => sql`
  insert into sponsor_stream_settings (org_id, enabled, frequency) values (${orgId}, true, ${frequency})`;

/** A live session row on the fixture (proof of play keys on it), seated the way `streamRig` seats one. */
async function liveSession(s: Seeded): Promise<string> {
  const targetId = await rigTarget(s.orgId);
  const createdBy = await rigUser();
  const [row] = await sql<{ id: string }[]>`
    insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id, division_id, entitlement_via_override)
    select f.id, ${s.orgId}, 'passthrough', 'live', ${targetId}, ${createdBy}, d.sport_key, d.competition_id, f.division_id, true
      from fixtures f join divisions d on d.id = f.division_id where f.id = ${s.fixtureId}
    returning id`;
  return row!.id;
}
/** SC1's conversion (spec §3.6.2): the line's name is `kind`, its JSON the rest — parsed by the contract twin. */
function itemOf(line: string): RelayAiring {
  const space = line.indexOf(" ");
  const signal = line.slice(0, space);
  if (signal !== SIGNAL_SPONSOR_START && signal !== SIGNAL_SPONSOR_END) throw new Error(`not a sponsor line: ${line}`);
  return RelayAiring.parse({ kind: signal === SIGNAL_SPONSOR_START ? "start" : "end", ...(JSON.parse(line.slice(space + 1)) as object) });
}
const airedBy = (plan: SponsorPlan | undefined) =>
  Object.fromEntries((plan?.airings ?? []).map((a) => [a.momentId, plan!.cards.find((c) => c.id === a.cardId)?.sponsorId ?? "?"]));
const rowsOf = (fixtureId: string) => sql<{ moment_id: string; sponsor_id: string | null; position: number | null; style: string }[]>`
  select moment_id, sponsor_id, position, style from sponsor_assignments where fixture_id = ${fixtureId} order by seq`;
const airingRowsOf = (sessionId: string) => sql<{ sponsor_id: string | null; moment_id: string; source: string; break_kind: string | null; style: string }[]>`
  select sponsor_id, moment_id, source, break_kind, style from sponsor_airings where session_id = ${sessionId} order by started_at, moment_id`;

describe.skipIf(!HAS_DB)("S5: the overlay answer's sponsorPlan, from a real ledger to proof of play", () => {
  it("hockey (FIH shoot-out), Light: four whistles → four break cards T, G, T, G; both doors serve the SAME plan; the page's own lines record ONE airing each for a break card and a carousel showing; a real void deletes the undone break's unaired assignment", async () => {
    const s = await seedFixture("hockey", "fih-shootout");
    await rotationOn(s.orgId, "light");
    const title = await sponsor(s.orgId, "Harbourside Building Supplies and Timber Co", "title");
    const gold = await sponsor(s.orgId, "Gold Co", "gold");
    await append(s, "core.start", {});
    const q2 = await append(s, "hockey.period.advance", { to: "Q2" });
    const q3 = await append(s, "hockey.period.advance", { to: "Q3" });
    const q4 = await append(s, "hockey.period.advance", { to: "Q4" });
    const ft = await append(s, "hockey.period.advance", { to: "FT" });

    const pub = await loadOverlayLiveData(s.fixtureId);
    const want = {
      [sponsorMomentId(q2.seq, "quarter_end")]: title,
      [sponsorMomentId(q3.seq, "half_time")]: gold,
      [sponsorMomentId(q4.seq, "quarter_end")]: title,
      [sponsorMomentId(ft.seq, "shootout_break")]: gold,
    };
    expect(airedBy(pub.sponsorPlan)).toEqual(want);
    for (const kind of ["quarter_end", "half_time", "shootout_break"]) expect(hockeySize(kind), `premise: ${kind} is a major`).toBe("major");
    for (const a of pub.sponsorPlan!.airings) expect([a.style, a.holdMs]).toEqual([SPONSOR_STYLE_BY_SIZE.major.style, SPONSOR_STYLE_BY_SIZE.major.holdMs]);
    expect((await rowsOf(s.fixtureId)).map((r) => r.position)).toEqual([0, 1, 2, 3]);
    // Every card: its id IS its sponsor's (S8), and a linkable sponsor carries its minted code (R7).
    for (const c of pub.sponsorPlan!.cards) {
      expect(c.id).toBe(c.sponsorId);
      expect(c.shortCode).toMatch(SPONSOR_SHORT_CODE_PATTERN);
    }

    // The other door (the composed page behind relayPageAccess): the same plan, from the frozen rows, nothing written.
    const relay = await loadOverlayLiveData(s.fixtureId, { relay: true });
    expect(relay.sponsorPlan).toEqual(pub.sponsorPlan);
    expect(await rowsOf(s.fixtureId)).toHaveLength(4);

    // Proof of play for a BREAK card: the Q4 interval's moment, through the page's queue lines, to S8's writer.
    const sessionId = await liveSession(s);
    const q4Id = sponsorMomentId(q4.seq, "quarter_end");
    const moment = sponsorMoments(relay.sponsorPlan ?? null).find((m) => `${m.seq}:${m.kind}` === `${q4.seq}:sponsor.quarter_end`);
    expect(moment, "premise: the page queues the Q4 interval's card").toBeDefined();
    const on = sponsorQueueLines(null, { current: moment!, phase: "hold", cutShort: [] }, new Date().toISOString());
    expect(on.lines).toHaveLength(1);
    const scope = { sessionId, orgId: s.orgId, fixtureId: s.fixtureId };
    const wrote = await sql.begin((tx: Tx) => recordAirings(tx, scope, on.lines.map(itemOf), new Date()));
    expect(wrote).toMatchObject({ written: 1, refused: 0 });

    // …and for a CAROUSEL showing: the ticked cards in the page's order, one 10 s showing, to the same writer.
    const ticked = carouselOrder(relay.sponsorPlan!.cards.filter((c) => c.onStream === true));
    expect(ticked.map((c) => c.sponsorId), "the carousel leads with the title").toEqual([title, gold]);
    const t0 = Date.now();
    const showing = carouselStep(CAROUSEL_INITIAL, { now: t0, order: ticked.map((c) => c.id), yielding: false, scene: SPONSOR_CAROUSEL_SCENES[0]! });
    const shown = carouselLines(null, showing, new Date(t0).toISOString());
    expect(shown.lines).toHaveLength(1);
    expect(await sql.begin((tx: Tx) => recordAirings(tx, scope, shown.lines.map(itemOf), new Date(t0)))).toMatchObject({ written: 1, refused: 0 });
    expect(await airingRowsOf(sessionId)).toEqual(expect.arrayContaining([
      { sponsor_id: title, moment_id: q4Id, source: "rotation", break_kind: "quarter_end", style: SPONSOR_STYLE_BY_SIZE.major.style },
      { sponsor_id: title, moment_id: showing.showing!.momentId, source: "scene", break_kind: null, style: CAROUSEL_STYLE },
    ]));
    expect(await airingRowsOf(sessionId)).toHaveLength(2);

    // The scorer takes back the full-time whistle — a REAL void. The shoot-out break is undone and never aired: its
    // assignment goes. The aired Q4 interval and the rest stay.
    const voided = await append(s, "core.void", {}, ft.event.id);
    const after = await loadOverlayLiveData(s.fixtureId);
    // The public door proves a break gone only up to the `last_seq` it folded at (fix round 1, I1) — here the ledger's
    // tip, the void's own seq; and an ordinary poll is never read-only.
    expect(vi.mocked(loadFixtureSponsorPlan)).toHaveBeenLastCalledWith(expect.objectContaining({ foldedThrough: voided.seq }), { sponsors: "record" });
    const kept = Object.fromEntries(Object.entries(want).filter(([id]) => id !== sponsorMomentId(ft.seq, "shootout_break")));
    expect(Object.keys(kept), "premise: one break removed").toHaveLength(3);
    expect(airedBy(after.sponsorPlan)).toEqual(kept);
    expect((await rowsOf(s.fixtureId)).map((r) => [r.moment_id, r.position])).toEqual([
      [sponsorMomentId(q2.seq, "quarter_end"), 0], [sponsorMomentId(q3.seq, "half_time"), 1], [q4Id, 2],
    ]);
    // Re-blowing full time opens a NEW shoot-out break (a new seq): the org's next position.
    const ft2 = await append(s, "hockey.period.advance", { to: "FT" });
    const again = await loadOverlayLiveData(s.fixtureId, { relay: true });
    expect(airedBy(again.sponsorPlan)[sponsorMomentId(ft2.seq, "shootout_break")]).toBeDefined();
    expect((await rowsOf(s.fixtureId)).at(-1)?.position, "positions are max + 1 over the rows that remain: the undone 3 is handed out again").toBe(3);
  });

  it("volleyball, Busy: sponsors off ⇒ null on both doors; on, before the first rally ⇒ the carousel's cards and no airings; a timeout (a minor) gets a card", async () => {
    const s = await seedFixture("volleyball", "indoor");
    const a = await sponsor(s.orgId, "Acme Physio");
    const off = await loadOverlayLiveData(s.fixtureId);
    expect(off).toHaveProperty("sponsorPlan", null);
    expect((await loadOverlayLiveData(s.fixtureId, { relay: true })).sponsorPlan).toBeNull();

    await rotationOn(s.orgId, "busy");
    const before = await loadOverlayLiveData(s.fixtureId);
    expect(before.lastSeq, "premise: no events yet").toBeNull();
    expect(before.sponsorPlan).toEqual({
      cards: [{ id: a, sponsorId: a, name: "Acme Physio", logoUrl: null, tier: "partner", onStream: true, shortCode: expect.stringMatching(SPONSOR_SHORT_CODE_PATTERN) }],
      airings: [],
    });
    expect((await loadOverlayLiveData(s.fixtureId, { relay: true })).sponsorPlan).toEqual(before.sponsorPlan);

    await append(s, "core.start", {});
    const timeout = await append(s, "volleyball.timeout", { by: s.home });
    const live = await loadOverlayLiveData(s.fixtureId, { relay: true });
    expect(airedBy(live.sponsorPlan)).toEqual({ [sponsorMomentId(timeout.seq, "timeout")]: a });
    expect(live.sponsorPlan!.airings[0]).toMatchObject({ style: SPONSOR_STYLE_BY_SIZE.minor.style, holdMs: SPONSOR_STYLE_BY_SIZE.minor.holdMs });
    expect((await loadOverlayLiveData(s.fixtureId)).sponsorPlan).toEqual(live.sponsorPlan);
    expect(await rowsOf(s.fixtureId)).toHaveLength(1);

    // The fold FAILS (an entrant deleted after scoring leaves the fixture unattributable: `loadFoldInputs` refuses it,
    // and the loader serves the row without its fold). No replay ran, so no break is proven gone (R3): the unaired
    // timeout card keeps its row, and the cards are still served.
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined as never);
    try {
      await sql`update fixtures set away_entrant_id = null where id = ${s.fixtureId}`;
      const fellBack = await loadOverlayLiveData(s.fixtureId);
      expect(error, "premise: the fold really failed").toHaveBeenCalledWith(expect.anything(), expect.stringContaining("fold failed"));
      expect(fellBack.sponsorPlan).toEqual({ cards: live.sponsorPlan!.cards, airings: [] });
      expect(await rowsOf(s.fixtureId), "nothing deleted on an unproven absence").toHaveLength(1);
    } finally {
      error.mockRestore();
    }
  });

  it("m1 a sponsor failure costs the overlay its cards, never its scorebug: the loader resolves with sponsorPlan null and the same score", async () => {
    const s = await seedFixture("volleyball", "indoor");
    await rotationOn(s.orgId, "busy");
    await sponsor(s.orgId, "Acme Physio");
    await append(s, "core.start", {});
    const good = await loadOverlayLiveData(s.fixtureId);
    expect(good.sponsorPlan, "premise: the plan is served when nothing fails").not.toBeNull();
    vi.mocked(loadFixtureSponsorPlan).mockRejectedValueOnce(new Error("sponsor store down"));
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined as never);
    try {
      const bad = await loadOverlayLiveData(s.fixtureId);
      expect(bad.sponsorPlan).toBeNull();
      const { sponsorPlan: _a, ...scoreGood } = good;
      const { sponsorPlan: _b, fellBack, ...scoreBad } = bad;
      void _a; void _b;
      expect(scoreBad).toEqual(scoreGood);
      // Per-sport overlay T3 (R40 rule 4): the answer says its plan fell back, so a page keeps the card it shows.
      expect(fellBack).toEqual(["plan"]);
      expect("fellBack" in good, "the good read names no fallback").toBe(false);
      expect(error).toHaveBeenCalledWith(expect.objectContaining({ fixtureId: s.fixtureId }), expect.stringContaining("sponsor plan failed"));
    } finally {
      error.mockRestore();
    }
  });

  it("m6 the console preview (`?preview=1`, the panel's own path) writes nothing; the OBS poll on the same route writes", async () => {
    const s = await seedFixture("volleyball", "indoor");
    await rotationOn(s.orgId, "busy");
    const a = await sponsor(s.orgId, "Acme Physio");
    await append(s, "core.start", {});
    const timeout = await append(s, "volleyball.timeout", { by: s.home });
    const get = (path: string) => overlayRoute(
      new Request(`https://test.local${path}`, { headers: { "x-forwarded-for": `9.9.8.${Math.floor(Math.random() * 250)}` } }),
      { params: Promise.resolve({ id: s.fixtureId }) },
    );
    const codes = async () => (await sql<{ n: number }[]>`select count(*)::int as n from sponsor_short_codes where fixture_id = ${s.fixtureId}`)[0]!.n;
    const preview = await get(overlayPollPath(s.fixtureId, undefined, { preview: true }));
    expect(preview.status).toBe(200);
    const pv = (await preview.json()) as { data: { sponsorPlan: SponsorPlan } };
    expect(airedBy(pv.data.sponsorPlan), "the preview shows the card the stream will").toEqual({ [sponsorMomentId(timeout.seq, "timeout")]: a });
    expect(await rowsOf(s.fixtureId), "a preview hands out nothing").toHaveLength(0);
    expect(await codes()).toBe(0);
    const obs = await get(overlayPollPath(s.fixtureId));
    expect(obs.status).toBe(200);
    expect(await rowsOf(s.fixtureId)).toHaveLength(1);
    expect(await codes()).toBe(1);
  });

  // Stage A (owner decision 5, ruled again in the final fix wave): the phone draws the page itself. Its read is a writing
  // poll for the ROTATION — sponsor_assignments, so the next break and the next match move on — and it mints short codes
  // so a card carries its link. It is no proof-of-play door: airtime is sponsor_airings, written only from the
  // compositor's heartbeat (sponsors/airings.ts), and the phone's read writes none. Every phone read below goes through
  // the real route with a real phone key (`host=phone` + the key of an active stream code), so the door decides.
  async function phoneRead(s: Seeded) {
    const [code] = await sql<{ id: string }[]>`select id from fixture_stream_codes where fixture_id = ${s.fixtureId} and ended_at is null`;
    const codeId = code?.id ?? (await sql.begin(async (tx) => insertStreamCode(tx, {
      orgId: s.orgId, fixtureId: s.fixtureId, code: Array.from(randomBytes(12), (b) => "0123456789abcdefghjkmnpqrstvwxyz"[b % 32]).join(""),
      tokHash: createHash("sha256").update(randomBytes(16)).digest("hex"), tokEnc: Buffer.from("sealed-in-test"), issuedBy: await rigUser(),
    }))).id;
    const key = phoneOverlayKeyFor({ kind: "code", streamCodeId: codeId });
    expect(key, "premise: the server can sign a phone key").not.toBeNull();
    const res = await overlayRoute(
      new Request(`https://test.local${overlayPollPath(s.fixtureId, undefined, { phoneKey: key! })}`, { headers: { "x-forwarded-for": `9.9.7.${Math.floor(Math.random() * 250)}` } }),
      { params: Promise.resolve({ id: s.fixtureId }) },
    );
    expect(res.status).toBe(200);
    return ((await res.json()) as { data: { sponsorPlan: SponsorPlan } }).data;
  }
  const airingsOfFixture = async (fixtureId: string) =>
    (await sql<{ n: number }[]>`select count(*)::int as n from sponsor_airings where fixture_id = ${fixtureId}`)[0]!.n;
  /** Eight goals: OVERLAY_RECENT_WINDOW's worth of module events, so the break before them leaves the window the planner
   *  assigns new breaks in. Only a stored assignment then keeps the rotation's place. */
  const eightGoals = async (s: Seeded) => { for (let i = 0; i < 8; i++) await append(s, "hockey.goal", { by: s.home, kind: "fg" }); };

  it("phone reads advance the rotation: two breaks on one phone match get two different sponsors, and no airing is recorded", async () => {
    const s = await seedFixture("hockey", "fih-shootout");
    await rotationOn(s.orgId, "light");
    const title = await sponsor(s.orgId, "Harbourside Building Supplies and Timber Co", "title");
    const gold = await sponsor(s.orgId, "Gold Co", "gold");
    await append(s, "core.start", {});
    const q2 = await append(s, "hockey.period.advance", { to: "Q2" });
    expect(airedBy((await phoneRead(s)).sponsorPlan), "the first break: P7's first pick, the title").toEqual({ [sponsorMomentId(q2.seq, "quarter_end")]: title });
    await eightGoals(s);
    const q3 = await append(s, "hockey.period.advance", { to: "Q3" });
    const second = airedBy((await phoneRead(s)).sponsorPlan);
    expect(second[sponsorMomentId(q3.seq, "half_time")], "the second break: P7's second pick, the gold").toBe(gold);
    expect((await rowsOf(s.fixtureId)).map((r) => [r.sponsor_id, r.position])).toEqual([[title, 0], [gold, 1]]);
    expect(await airingsOfFixture(s.fixtureId), "the phone records no airtime").toBe(0);
  });

  it("two phone matches of one org start at different rotation positions", async () => {
    const [x, y] = await seedFixtures("hockey", "fih-shootout", 2);
    await rotationOn(x!.orgId, "light");
    const title = await sponsor(x!.orgId, "Harbourside Building Supplies and Timber Co", "title");
    const gold = await sponsor(x!.orgId, "Gold Co", "gold");
    await append(x!, "core.start", {});
    const xq2 = await append(x!, "hockey.period.advance", { to: "Q2" });
    expect(airedBy((await phoneRead(x!)).sponsorPlan)).toEqual({ [sponsorMomentId(xq2.seq, "quarter_end")]: title });
    await append(y!, "core.start", {});
    const yq2 = await append(y!, "hockey.period.advance", { to: "Q2" });
    expect(airedBy((await phoneRead(y!)).sponsorPlan), "the next match takes the org's next position").toEqual({ [sponsorMomentId(yq2.seq, "quarter_end")]: gold });
    expect(await airingsOfFixture(x!.fixtureId) + await airingsOfFixture(y!.fixtureId)).toBe(0);
  });

  it("phone read draws sponsors, writes the rotation's assignment once, and records no airing", async () => {
    const s = await seedFixture("volleyball", "indoor");
    await rotationOn(s.orgId, "busy");
    const a = await sponsor(s.orgId, "Acme Physio");
    await append(s, "core.start", {});
    const timeout = await append(s, "volleyball.timeout", { by: s.home });
    const phone = await phoneRead(s);
    expect(airedBy(phone.sponsorPlan), "the card the stream airs is drawn").toEqual({ [sponsorMomentId(timeout.seq, "timeout")]: a });
    expect(phone.sponsorPlan!.cards.map((c) => c.sponsorId)).toEqual([a]);
    await phoneRead(s);
    expect(await rowsOf(s.fixtureId), "one assignment, kept by the second read").toHaveLength(1);
    expect(vi.mocked(loadFixtureSponsorPlan)).toHaveBeenLastCalledWith(expect.anything(), { sponsors: "record" });
    expect(await airingsOfFixture(s.fixtureId)).toBe(0);
  });

  // Stage A, Task 3a (owner "A"): the phone's cards carry their link on a fresh match with no OBS poll before it.
  async function freshVolleyball() {
    const s = await seedFixture("volleyball", "indoor");
    await rotationOn(s.orgId, "busy");
    const a = await sponsor(s.orgId, "Acme Physio");
    await append(s, "core.start", {});
    await append(s, "volleyball.timeout", { by: s.home });
    return { s, a };
  }
  const codesOf = async (fixtureId: string) =>
    (await sql<{ n: number }[]>`select count(*)::int as n from sponsor_short_codes where fixture_id = ${fixtureId}`)[0]!.n;

  it("phone read on a fresh fixture mints a sponsor short code and the card carries its link", async () => {
    const { s, a } = await freshVolleyball();
    expect(await codesOf(s.fixtureId), "premise: nothing minted yet").toBe(0);
    const phone = await phoneRead(s);
    const card = phone.sponsorPlan!.cards.find((c) => c.sponsorId === a);
    expect(card?.shortCode).toMatch(SPONSOR_SHORT_CODE_PATTERN);
    expect(await codesOf(s.fixtureId)).toBe(1);
    await phoneRead(s);
    expect(await codesOf(s.fixtureId), "a second phone read reuses the code").toBe(1);
  });

  it("preview still mints nothing", async () => {
    const { s } = await freshVolleyball();
    const pv = await loadOverlayLiveData(s.fixtureId, { sponsors: "read-only" });
    expect(pv.sponsorPlan!.cards.length).toBeGreaterThan(0);
    expect(pv.sponsorPlan!.cards.every((c) => c.shortCode === undefined)).toBe(true);
    expect(await rowsOf(s.fixtureId)).toHaveLength(0);
    expect(await codesOf(s.fixtureId)).toBe(0);
  });

  it("other hosts still insert", async () => {
    const s = await seedFixture("volleyball", "indoor");
    await rotationOn(s.orgId, "busy");
    await sponsor(s.orgId, "Acme Physio");
    await append(s, "core.start", {});
    await append(s, "volleyball.timeout", { by: s.home });
    await loadOverlayLiveData(s.fixtureId, { sponsors: "record" });
    expect(await rowsOf(s.fixtureId), "an explicit true writes").toHaveLength(1);
    const s2 = await seedFixture("volleyball", "indoor");
    await rotationOn(s2.orgId, "busy");
    await sponsor(s2.orgId, "Acme Physio");
    await append(s2, "core.start", {});
    await append(s2, "volleyball.timeout", { by: s2.home });
    await loadOverlayLiveData(s2.fixtureId, { relay: true });
    expect(await rowsOf(s2.fixtureId), "the default, relay door included, writes").toHaveLength(1);
  });
});
