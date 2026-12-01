// Sponsor airtime (capture spec 2026-11-30 §6.1, §7.1; web plan T4): the phone's overlay page reports each sponsor card it
// showed, and `phone-airings.ts` — an ADAPTER in front of `recordAirings` — resolves the session from the page's phone key,
// checks every item's moment id, writes through the one writer with `writer: 'phone'`, and spends a per-session START
// budget once per start it actually wrote.
//
// Driven for real: the key is the phone's own (`phoneOverlayKeyFor`, from the code row the REAL `ensureStreamCode` minted),
// the pairing is the REAL beat's (`pairPresentPhone`), items are the page's own lines (`sponsorLine`, `carouselStep` +
// `carouselLines`) turned into JSON objects as the page's report queue sends them, and credit is read back from the ONE
// credited figure (`sponsor_airings_credited`, V566) as app_user. Sessions are written raw: only the READ of which session
// a key reaches is under test, never `decide`.
//
// The transitions (TEST-STRATEGY rule 1) and where each is pinned:
//   the session table: every active state, the terminal window and its edge, no session, another code's session, the
//     court's code, composed (D3), a key with no paired session, another org's key ............ "the session"
//   every declared id accepted; junk ids, and a start whose source or kind disagrees with its id (m3), refused ... "ids"
//   the start budget: the spec's worst legitimate window, the edge, what spends, per session ... "the start budget"
//   a second start, end before start, an undo pull, a correction, stale then fresh, an end after the close (P9), the code
//     withdrawn mid-card, the adapter's refusals first (D9), a ONE-sponsor carousel's turns ..... "sequences"
//   aired stays "any row" (C1), and the on-air undo's rotation, for both writers ................ "aired"
// Single sport on purpose (generic, whose sponsors air on the carousel, and cricket's declared kinds as ids): the writer
// reads no sport; the id sweep covers every declared break kind of every shipped sport, and T1/T5 cover the rest.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { SIGNAL_SPONSOR_START, sponsorLine } from "@/lib/overlay-compositor";
import { SCENE_CAROUSEL_MS, SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER, sponsorMomentId, type BreakOpened } from "@/lib/sponsor-plan";
import { SPONSOR_TIER_WEIGHTS } from "@/lib/sponsor-tiers";
import { SPONSOR_STYLES } from "@/lib/sponsor-styles";
import { CAROUSEL_INITIAL, CAROUSEL_STYLE, carouselLines, carouselStep } from "@/components/overlay/sponsor-card";
import { SPONSOR_CAROUSEL_SCENES } from "@/components/overlay/overlay-scenes";
import { phoneOverlayKeyFor } from "@/server/overlay/phone-overlay-key";
import { insertCourtStreamCode, wipeStreamCodeTok } from "@/server/relay/secret-columns";
import { rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { captureRig, phoneId, type CaptureRig } from "@/server/usecases/__tests__/_capture-rig";
import { AIRING_CLOCK_SKEW_MS, closeOpenAirings, recordAirings, type AiringSession } from "../airings";
import { assignmentsFor, loadSponsorPlan } from "../assign";
import { OVERLAY_AIRING_START_LIMIT, PhoneAiringSessionGone, phoneAiringSession, recordPhoneAirings } from "../phone-airings";
import { ROUTES, requestExampleOf } from "@/server/api-v1/openapi";

const HAS_DB = !!process.env.DATABASE_URL;

const ENV_KEYS = ["RELAY_KEK", "AUTH_SECRET", "RELAY_DRIVERS"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const KEK = randomBytes(32).toString("hex");
function baseEnv() {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.RELAY_KEK = KEK;
  process.env.AUTH_SECRET = "phone-airings-test-secret";
}
beforeAll(baseEnv);
beforeEach(baseEnv);
afterEach(() => __setRateLimitCounterForTests(null));
afterAll(() => { for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const SEC = 1000;
const MIN = 60 * SEC;
const NEVER = 3_600_000;
const SCENE = SPONSOR_CAROUSEL_SCENES[0]!;
/** Cricket's minor break (engine 1.1.0): a declared kind, so a break card's id passes the moment check. */
const OVER_END = "over_end";
/** Every break kind a shipped sport declares — the engine's declarations, as T1's sweep builds them. */
/** A stream code's alphabet (Crockford base32, lower case), as the key test writes codes. */
const CROCKFORD = "0123456789abcdefghjkmnpqrstvwxyz";
const DECLARED_KINDS = [...new Set(builtinModules.flatMap((m) => (m.naturalBreaks?.kinds ?? []).map((k) => k.kind)))];
/** A style no sponsor look has: the refused item's style. (Was "chip" until per-sport overlay T4 made the chip a look —
 *  rebase onto the airtime PR #1339.) Checked against the looks the wire admits before each use. */
const UNKNOWN_STYLE = "ticker";
const unknownStylePremise = () => expect(SPONSOR_STYLES as readonly string[], "premise: no look is called this").not.toContain(UNKNOWN_STYLE);

// ---------------------------------------------------------------------------------------------------------------
// The wire, as the page sends it: the page's own line builder, then the JSON object the report queue posts.
// ---------------------------------------------------------------------------------------------------------------
function wireOf(line: string): Record<string, unknown> {
  const space = line.indexOf(" ");
  return { kind: line.slice(0, space) === SIGNAL_SPONSOR_START ? "start" : "end", ...(JSON.parse(line.slice(space + 1)) as object) };
}
const startOf = (b: { momentId: string; cardId: string; at: Date; style?: string; source?: "rotation" | "scene"; breakKind?: string | null }) =>
  wireOf(sponsorLine("start", {
    momentId: b.momentId, cardId: b.cardId, style: b.style ?? (b.source === "scene" ? CAROUSEL_STYLE : "lower_third"),
    source: b.source ?? "rotation", breakKind: b.breakKind === undefined ? (b.source === "scene" ? null : OVER_END) : b.breakKind, at: b.at.toISOString(),
  }));
const endOf = (b: { momentId: string; at: Date; cutShort?: boolean }) =>
  wireOf(sponsorLine("end", { momentId: b.momentId, at: b.at.toISOString(), cutShort: b.cutShort ?? false }));
const sceneStart = (cardId: string, n: number, at: Date) => startOf({ momentId: `scene:${SCENE}:${n}`, cardId, source: "scene", at });
const breakStart = (cardId: string, seq: number, at: Date) => startOf({ momentId: sponsorMomentId(seq, OVER_END), cardId, at });

// ---------------------------------------------------------------------------------------------------------------
// Rigs.
// ---------------------------------------------------------------------------------------------------------------

/** One org, one fixture, its stream code minted by the REAL `ensureStreamCode`, slot 0 paired by the REAL beat. `key` is
 *  the phone's overlay key for that code — computed by the key module's own constructor, as `capture-phone.ts` hands it. */
async function phoneRig(): Promise<{
  r: CaptureRig; orgId: string; fixtureId: string; codeId: string; pairingId: string; key: string;
  session(o: { state: string; mode?: "passthrough" | "composed"; pairingId?: string | null; endedAt?: Date | null; liveAt?: Date | null }): Promise<string>;
  sponsor(name: string): Promise<string>;
}> {
  const r = await captureRig({ credits: 1, connectAfterMs: NEVER, sport: "generic" });
  const { codeId, pairingId } = await r.pair(phoneId("air"));
  const createdBy = await rigUser();
  const key = phoneOverlayKeyFor({ kind: "code", streamCodeId: codeId });
  if (key === null) throw new Error("phoneRig: no AUTH_SECRET");
  return {
    r, orgId: r.auth.orgId, fixtureId: r.fixtureId, codeId, pairingId, key,
    async session(o) {
      const targetId = await rigTarget(r.auth.orgId);
      const [s] = await sql<{ id: string }[]>`
        insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id, division_id,
                                             entitlement_via_override, pairing_id, ended_at, live_at)
        select f.id, ${r.auth.orgId}, ${o.mode ?? "passthrough"}, ${o.state}, ${targetId}, ${createdBy}, d.sport_key, d.competition_id,
               f.division_id, true, ${o.pairingId === undefined ? pairingId : o.pairingId}, ${o.endedAt ?? null}, ${o.liveAt ?? null}
          from fixtures f join divisions d on d.id = f.division_id
         where f.id = ${r.fixtureId}
        returning id`;
      return s!.id;
    },
    async sponsor(name) {
      const [row] = await sql<{ id: string }[]>`insert into sponsors (org_id, name, tier, on_stream) values (${r.auth.orgId}, ${name}, 'partner', true) returning id`;
      return row!.id;
    },
  };
}
type PhoneRig = Awaited<ReturnType<typeof phoneRig>>;

/** A live phone session (went live 30 min ago) and the AiringSession the adapter resolves for it. */
async function liveSession(p: PhoneRig, now = new Date()): Promise<AiringSession> {
  await p.session({ state: "live", liveAt: new Date(now.getTime() - 30 * MIN) });
  const s = await phoneAiringSession(p.fixtureId, p.key, now);
  if (typeof s === "string") throw new Error(`liveSession: the adapter answered ${s}`);
  return s;
}

type Row = { moment_id: string; writer: string; hold_ms: number | null; started_at: Date; ended_at: Date | null; cut_short: boolean; ended_estimated: boolean; sponsor_id: string | null };
const rowsOf = (sessionId: string) => sql<Row[]>`
  select moment_id, writer, hold_ms, started_at, ended_at, cut_short, ended_estimated, sponsor_id
    from sponsor_airings where session_id = ${sessionId} order by started_at, moment_id`;
/** The ONE credited figure, read as the app reads it (app_user, the org's tenant). */
const creditOf = (orgId: string, sessionId: string, momentId: string) =>
  withTenant(orgId, async (tx) => (await tx<{ credited_ms: number; counts_as_shown: boolean }[]>`
    select credited_ms, counts_as_shown from sponsor_airings_credited where session_id = ${sessionId} and moment_id = ${momentId}`)[0]);

/** Redis replaced at the limiter's own seam by one fixed window: every key counts up, nothing expires. */
function fixedWindow() {
  const counts = new Map<string, number>();
  const spent: string[] = [];
  __setRateLimitCounterForTests(async (key) => {
    spent.push(key);
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    return { count: n, ttlMs: 400_000 };
  });
  return {
    spent, counts,
    startSpends: (sessionId: string) => spent.filter((k) => k === `rl:overlay-airing-start:${sessionId}`).length,
    prefill: (key: string, n: number) => counts.set(`rl:${key}`, n),
  };
}

describe.skipIf(!HAS_DB)("the session: which phone session a page's key reaches (spec §6.1.4, D3)", () => {
  it("every ACTIVE state is accepted — requested, provisioning, warming, live, ending (5, counted): the pre-live ones keep a GOING LIVE card's start", async () => {
    const p = await phoneRig();
    const sid = await p.session({ state: "requested" });
    let checked = 0;
    for (const state of ["requested", "provisioning", "warming", "live", "ending"]) {
      await sql`update fixture_stream_sessions set state = ${state} where id = ${sid}`;
      expect(await phoneAiringSession(p.fixtureId, p.key, new Date()), state).toEqual({ sessionId: sid, orgId: p.orgId, fixtureId: p.fixtureId });
      checked++;
    }
    expect(checked).toBe(5);
  });

  it(`a terminal session: ended 9 min ago and exactly ${AIRING_CLOCK_SKEW_MS / MIN} min ago are accepted; 11 min ago is no_session (both terminal states)`, async () => {
    expect(AIRING_CLOCK_SKEW_MS, "spec §6.1.4: the skew window, 10 min").toBe(10 * MIN);
    const p = await phoneRig();
    const now = new Date();
    const sid = await p.session({ state: "completed", endedAt: new Date(now.getTime() - 9 * MIN) });
    let checked = 0;
    for (const state of ["completed", "failed"]) {
      await sql`update fixture_stream_sessions set state = ${state} where id = ${sid}`;
      for (const [agoMs, accepted] of [[9 * MIN, true], [AIRING_CLOCK_SKEW_MS, true], [11 * MIN, false]] as const) {
        await sql`update fixture_stream_sessions set ended_at = ${new Date(now.getTime() - agoMs)} where id = ${sid}`;
        const got = await phoneAiringSession(p.fixtureId, p.key, now);
        expect(got, `${state}, ended ${agoMs / MIN} min ago`).toEqual(accepted ? { sessionId: sid, orgId: p.orgId, fixtureId: p.fixtureId } : "no_session");
        checked++;
      }
    }
    expect(checked).toBe(6);
  });

  // T4 review I2: a stop and a restart on the same code opens a SECOND session on the same pairing (the desk's restart, and a
  // phone's own stop/start, both hand the start the code's slot-0 pairing). The key must reach the NEWEST — the one that is
  // live — whether the first ended long ago (outside the clock window) or a moment ago (still inside it, where the first
  // would otherwise be a valid answer too).
  it("the code's SECOND session on the same pairing (a stop and restart): the key reaches the NEW live one, whether the first ended 30 min ago or 5 min ago, inside the window (2, counted)", async () => {
    let checked = 0;
    for (const agoMs of [30 * MIN, 5 * MIN]) {
      const p = await phoneRig();
      const now = new Date();
      const first = await p.session({ state: "completed", endedAt: new Date(now.getTime() - agoMs), liveAt: new Date(now.getTime() - agoMs - 20 * MIN) });
      await sql`update fixture_stream_sessions set created_at = ${new Date(now.getTime() - agoMs - 25 * MIN)} where id = ${first}`;
      const second = await p.session({ state: "live", liveAt: new Date(now.getTime() - MIN) });
      await sql`update fixture_stream_sessions set created_at = ${new Date(now.getTime() - 2 * MIN)} where id = ${second}`;
      const pairings = await sql<{ pairing_id: string }[]>`select pairing_id from fixture_stream_sessions where id in ${sql([first, second])}`;
      expect(pairings.map((r) => r.pairing_id), "premise: both sessions are the one pairing's").toEqual([p.pairingId, p.pairingId]);
      expect(await phoneAiringSession(p.fixtureId, p.key, now), `first ended ${agoMs / MIN} min ago`).toEqual({ sessionId: second, orgId: p.orgId, fixtureId: p.fixtureId });
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("no session at all is no_session; a session paired through ANOTHER code of the fixture is no_session; a key with no paired phone session is no_session", async () => {
    const p = await phoneRig();
    expect(await phoneAiringSession(p.fixtureId, p.key, new Date()), "nothing streams").toBe("no_session");
    // A session with no pairing (a phone never paired it): nothing ties it to this key's code.
    const unpaired = await p.session({ state: "live", pairingId: null });
    expect(await phoneAiringSession(p.fixtureId, p.key, new Date()), "a session no pairing names").toBe("no_session");
    await sql`update fixture_stream_sessions set state = 'completed', ended_at = ${new Date(Date.now() - 20 * MIN)} where id = ${unpaired}`;
    // The code is reissued (its key dies) and a new phone pairs the NEW code, whose key reaches the fixture; the live
    // session is the one paired through the OLD code (written raw after the pairing: the real claim refuses a new phone
    // while a session streams).
    await sql.begin((tx: Tx) => wipeStreamCodeTok(tx, p.codeId, "reissued", p.r.auth.userId));
    const fresh = (await p.r.pair(phoneId("fresh"))).codeId;
    expect(fresh, "premise: a new code").not.toBe(p.codeId);
    await p.session({ state: "live" });
    const freshKey = phoneOverlayKeyFor({ kind: "code", streamCodeId: fresh })!;
    expect(await phoneAiringSession(p.fixtureId, freshKey, new Date()), "another code's session").toBe("no_session");
    expect(await phoneAiringSession(p.fixtureId, p.key, new Date()), "the old code's key is dead").toBe("unauthorized");
  });

  it("a composed session writes nothing (D3): its phone draws no overlay, so its key reaches no session — while the same session as passthrough is accepted", async () => {
    const p = await phoneRig();
    const sid = await p.session({ state: "live", mode: "composed", liveAt: new Date(Date.now() - MIN) });
    expect(await phoneAiringSession(p.fixtureId, p.key, new Date())).toBe("no_session");
    await sql`update fixture_stream_sessions set mode = 'passthrough' where id = ${sid}`;
    expect(await phoneAiringSession(p.fixtureId, p.key, new Date()), "the positive pair").toEqual({ sessionId: sid, orgId: p.orgId, fixtureId: p.fixtureId });
  });

  it("a court code's session: the court key is accepted; the fixture's own match key is no_session (its code paired nothing)", async () => {
    const p = await phoneRig();
    const [src] = await sql<{ competition_id: string }[]>`select d.competition_id from fixtures f join divisions d on d.id = f.division_id where f.id = ${p.fixtureId}`;
    const [venue] = await sql<{ id: string }[]>`insert into venues (org_id, name) values (${p.orgId}, 'Main Arena') returning id`;
    const [court] = await sql<{ id: string }[]>`insert into courts (venue_id, org_id, name) values (${venue!.id}, ${p.orgId}, 'Court 1') returning id`;
    await sql`update fixtures set court_id = ${court!.id} where id = ${p.fixtureId}`;
    const now = Date.now();
    const [link] = await sql<{ id: string }[]>`
      insert into court_stream_links (org_id, competition_id, court_id, day, tz, opens_at, expires_at, target_id, created_by)
      values (${p.orgId}, ${src!.competition_id}, ${court!.id}, '2026-11-30', 'Europe/London', ${new Date(now - NEVER)}, ${new Date(now + 24 * NEVER)},
              ${await rigTarget(p.orgId)}, ${p.r.auth.userId})
      returning id`;
    const { id: courtCodeId } = await sql.begin((tx: Tx) => insertCourtStreamCode(tx, {
      orgId: p.orgId, courtLinkId: link!.id, code: Array.from(randomBytes(12), (b) => CROCKFORD[b % 32]).join(""), tokHash: randomBytes(32).toString("hex"),
      tokEnc: Buffer.from("sealed-in-test"), issuedBy: p.r.auth.userId,
    }));
    const [pairing] = await sql<{ id: string }[]>`
      insert into fixture_stream_pairings (org_id, code_id, slot, phone, claim_kind, claimed_at, last_beat_at, answered_poll_seconds)
      values (${p.orgId}, ${courtCodeId}, 0, ${phoneId("court")}, 'new', now(), now(), 15) returning id`;
    const sid = await p.session({ state: "live", pairingId: pairing!.id });
    const courtKey = phoneOverlayKeyFor({ kind: "court", courtCodeId })!;
    expect(await phoneAiringSession(p.fixtureId, courtKey, new Date())).toEqual({ sessionId: sid, orgId: p.orgId, fixtureId: p.fixtureId });
    expect(await phoneAiringSession(p.fixtureId, p.key, new Date()), "the match key: its code paired nothing on this session").toBe("no_session");
  });

  it("another org's key is unauthorized; a fixture id that is no uuid is unauthorized and reads nothing", async () => {
    const p = await phoneRig();
    const other = await phoneRig();
    await other.session({ state: "live" });
    expect(await phoneAiringSession(p.fixtureId, other.key, new Date()), "another org's key on this fixture").toBe("unauthorized");
    expect(await phoneAiringSession(other.fixtureId, other.key, new Date()), "the positive pair: its own fixture").not.toBe("unauthorized");
    expect(await phoneAiringSession("not-a-uuid", p.key, new Date())).toBe("unauthorized");
    expect(await phoneAiringSession(p.fixtureId, "", new Date()), "no key").toBe("unauthorized");
  });
});

describe.skipIf(!HAS_DB)("ids (D16, F6): every item's moment id is one the proof route can join", () => {
  it("every declared break kind and every carousel scene is accepted and written (count = declared kinds + scenes)", async () => {
    const p = await phoneRig();
    const s = await liveSession(p);
    const sponsorId = await p.sponsor("Acme");
    const at = new Date();
    const items = [
      ...DECLARED_KINDS.map((kind, i) => startOf({ momentId: sponsorMomentId(1000 + i, kind), cardId: sponsorId, breakKind: kind, at })),
      ...SPONSOR_CAROUSEL_SCENES.map((scene, i) => startOf({ momentId: `scene:${scene}:${7000 + i}`, cardId: sponsorId, source: "scene", at })),
    ];
    expect(DECLARED_KINDS.length, "premise: the engine declares break kinds").toBeGreaterThan(0);
    expect(SPONSOR_CAROUSEL_SCENES.length, "premise: the carousel airs in some scene").toBeGreaterThan(0);
    const out = await recordPhoneAirings(s, items, at);
    expect(out).toEqual({ written: DECLARED_KINDS.length + SPONSOR_CAROUSEL_SCENES.length, refused: 0, why: [], startsWritten: DECLARED_KINDS.length + SPONSOR_CAROUSEL_SCENES.length });
    expect(await rowsOf(s.sessionId)).toHaveLength(DECLARED_KINDS.length + SPONSOR_CAROUSEL_SCENES.length);
  });

  it("junk ids are invalid_item and write nothing: `../x` (the charset), `7:sponsor.nope` (an undeclared kind), `scene:nope:1` (an unknown scene) — starts and ends (3 × 2, counted)", async () => {
    const p = await phoneRig();
    const s = await liveSession(p);
    const sponsorId = await p.sponsor("Acme");
    const at = new Date();
    let checked = 0;
    for (const momentId of ["../x", "7:sponsor.nope", "scene:nope:1"]) {
      for (const item of [startOf({ momentId, cardId: sponsorId, at }), endOf({ momentId, at })]) {
        expect(await recordPhoneAirings(s, [item], at), `${momentId} ${String(item.kind)}`).toEqual({ written: 0, refused: 1, why: ["invalid_item"], startsWritten: 0 });
        checked++;
      }
    }
    expect(checked).toBe(6);
    expect(await rowsOf(s.sessionId)).toEqual([]);
  });

  // T4 review m3: a declared id is not enough — a start's `source` must agree with the id's shape (scene ⇔ a carousel id),
  // and a break start's `breakKind` must be the kind its own id names. Otherwise a scene start on a break id marks that
  // break's assignment aired, and a rotation start with no assignment copies any text into the row's break_kind.
  it("a start whose source or break kind disagrees with its id is invalid_item and writes nothing (m3, counted); each coherent twin is written", async () => {
    const p = await phoneRig();
    const s = await liveSession(p);
    const sponsorId = await p.sponsor("Acme");
    const at = new Date();
    const other = DECLARED_KINDS.find((k) => k !== OVER_END);
    expect(other, "premise: the engine declares a second break kind").toBeDefined();
    const breakId = sponsorMomentId(41, OVER_END);
    const sceneId = `scene:${SCENE}:41`;
    const refused: [string, Record<string, unknown>][] = [
      ["a scene start on a break id", startOf({ momentId: breakId, cardId: sponsorId, source: "scene", breakKind: null, at })],
      ["a scene start on a break id, naming its kind", startOf({ momentId: breakId, cardId: sponsorId, source: "scene", breakKind: OVER_END, at })],
      ["a rotation start on a scene id", startOf({ momentId: sceneId, cardId: sponsorId, source: "rotation", breakKind: null, at })],
      ["an operator start on a scene id", { ...startOf({ momentId: sceneId, cardId: sponsorId, breakKind: null, at }), source: "operator" }],
      ["a break start naming ANOTHER declared kind", startOf({ momentId: breakId, cardId: sponsorId, breakKind: other!, at })],
      ["a break start with no kind", startOf({ momentId: breakId, cardId: sponsorId, breakKind: null, at })],
      ["a break start with junk text as its kind", startOf({ momentId: breakId, cardId: sponsorId, breakKind: "made up", at })],
      ["an operator break start naming another kind", { ...startOf({ momentId: breakId, cardId: sponsorId, breakKind: other!, at }), source: "operator" }],
    ];
    let checked = 0;
    for (const [what, item] of refused) {
      expect(await recordPhoneAirings(s, [item], at), what).toEqual({ written: 0, refused: 1, why: ["invalid_item"], startsWritten: 0 });
      checked++;
    }
    expect(checked).toBe(8);
    expect(await rowsOf(s.sessionId), "none of them wrote a row").toEqual([]);

    // The positive twins: the same ids with the source and kind the id names (the kind read off the id's own grammar).
    const coherent = [
      startOf({ momentId: breakId, cardId: sponsorId, breakKind: OVER_END, at }),
      { ...startOf({ momentId: sponsorMomentId(42, other!), cardId: sponsorId, breakKind: other!, at }), source: "operator" },
      startOf({ momentId: sceneId, cardId: sponsorId, source: "scene", at }),
    ];
    expect(await recordPhoneAirings(s, coherent, at)).toEqual({ written: 3, refused: 0, why: [], startsWritten: 3 });
    expect((await rowsOf(s.sessionId)).map((r) => r.moment_id).sort()).toEqual([breakId, sponsorMomentId(42, other!), sceneId].sort());
  });

  // Rebase onto the airtime PR #1339 (overlay plan T4b note, airtime whole-branch review I1): since per-sport overlay T4 a
  // MAJOR break with a ticked title card is a `source = 'title'` assignment (V567), so a title start is a word the wire
  // carries. The id rule still holds for it: a title start on a carousel id is not coherent.
  it("a title card's start (source \"title\") at a major break is written, the row taking its assignment's source and the major hold; the same source on a carousel id is invalid_item", async () => {
    const p = await phoneRig();
    const s = await liveSession(p);
    const sponsorId = await p.sponsor("Kestrel Title");
    const at = new Date();
    const major = builtinModules.flatMap((m) => m.naturalBreaks?.kinds ?? []).find((k) => k.size === "major");
    expect(major, "premise: a shipped sport declares a major break").toBeDefined();
    const momentId = sponsorMomentId(7, major!.kind);
    await sql`
      insert into sponsor_assignments (fixture_id, moment_id, org_id, seq, sponsor_id, sponsor_name, position, source, break_kind, style, hold_ms)
      values (${p.fixtureId}, ${momentId}, ${p.orgId}, 7, ${sponsorId}, 'Kestrel Title', null, 'title', ${major!.kind},
              ${SPONSOR_STYLE_BY_TIER.title}, ${SPONSOR_HOLD_MS_BY_SIZE.major})`;
    const title = { ...startOf({ momentId, cardId: sponsorId, breakKind: major!.kind, style: SPONSOR_STYLE_BY_TIER.title, at }), source: "title" };
    expect(await recordPhoneAirings(s, [title], at)).toEqual({ written: 1, refused: 0, why: [], startsWritten: 1 });
    const rows = await sql<{ moment_id: string; source: string; hold_ms: number | null }[]>`
      select moment_id, source, hold_ms from sponsor_airings where session_id = ${s.sessionId}`;
    expect(rows).toEqual([{ moment_id: momentId, source: "title", hold_ms: SPONSOR_HOLD_MS_BY_SIZE.major }]);
    const onCarousel = { ...startOf({ momentId: `scene:${SCENE}:7`, cardId: sponsorId, source: "scene", at }), source: "title" };
    expect(await recordPhoneAirings(s, [onCarousel], at)).toEqual({ written: 0, refused: 1, why: ["invalid_item"], startsWritten: 0 });
    expect(await rowsOf(s.sessionId), "the incoherent one wrote nothing").toHaveLength(1);
  });
});

describe.skipIf(!HAS_DB)("the start budget (D10, F6, R2-3): spent once per start WRITTEN, per session, inside the write", () => {
  it("the spec's worst legitimate window is admitted: a full carousel's turns, then §6.1's 64-item queue as 32 start/end pairs in four 16-item batches, then three of those batches re-sent — every answer written, the re-sends write nothing, the budget spent exactly carousel + 32", async () => {
    const w = fixedWindow();
    const p = await phoneRig();
    const now = new Date();
    const s = await liveSession(p, now);
    const sponsorId = await p.sponsor("Acme");
    // §6.1/§6.5: one start per SCENE_CAROUSEL_MS — a window of 10 min holds this many carousel turns.
    const WINDOW_MS = 600_000;
    const turns = WINDOW_MS / SCENE_CAROUSEL_MS;
    const carousel = carouselTurns(sponsorId, turns, now.getTime() - WINDOW_MS + SEC);
    for (let i = 0; i < carousel.length; i += 16) await recordPhoneAirings(s, carousel.slice(i, i + 16), now);
    // §6.1 item 2: at most 64 items held — the queue flushes as 32 new start/end pairs.
    const QUEUE = 64;
    const pairs = Array.from({ length: QUEUE / 2 }, (_, i) => {
      const t = new Date(now.getTime() - 5 * MIN + i * SEC);
      return [breakStart(sponsorId, 100 + i, t), endOf({ momentId: sponsorMomentId(100 + i, OVER_END), at: new Date(t.getTime() + 500) })];
    }).flat();
    const batches = Array.from({ length: QUEUE / 16 }, (_, b) => pairs.slice(b * 16, b * 16 + 16));
    for (const batch of batches) expect(await recordPhoneAirings(s, batch, now)).toMatchObject({ written: 16, refused: 0 });
    for (const batch of batches.slice(0, 3)) {
      expect(await recordPhoneAirings(s, batch, now), "a re-sent batch (a lost 200)").toEqual({ written: 0, refused: 0, why: [], startsWritten: 0 });
    }
    expect(w.startSpends(s.sessionId), "spent: the carousel's turns and the queue's 32 starts, nothing for the re-sends").toBe(turns + QUEUE / 2);
    expect(await rowsOf(s.sessionId)).toHaveLength(turns + QUEUE / 2);
  });

  it("the first new start past the budget makes the request 429 with Retry-After, and NOTHING in that batch is written (its earlier start rolled back)", async () => {
    const w = fixedWindow();
    const p = await phoneRig();
    const s = await liveSession(p);
    const sponsorId = await p.sponsor("Acme");
    // The constant places the boundary only: one start of budget left.
    w.prefill(`overlay-airing-start:${s.sessionId}`, OVERLAY_AIRING_START_LIMIT.max - 1);
    const at = new Date();
    const err = await recordPhoneAirings(s, [sceneStart(sponsorId, 1, at), sceneStart(sponsorId, 2, at)], at).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 429 });
    expect((err as HttpError).headers?.["Retry-After"], "Retry-After rides on the 429").toMatch(/^[1-9][0-9]*$/);
    expect(await rowsOf(s.sessionId), "the batch's first start was rolled back with it").toEqual([]);
  });

  it("re-sent starts, clock_skew starts, ends and refused items spend nothing (4, counted); a written start spends one", async () => {
    const w = fixedWindow();
    const p = await phoneRig();
    const now = new Date();
    const s = await liveSession(p, now);
    const sponsorId = await p.sponsor("Acme");
    expect(await recordPhoneAirings(s, [sceneStart(sponsorId, 1, now)], now)).toMatchObject({ written: 1, startsWritten: 1 });
    expect(w.startSpends(s.sessionId), "the positive pair: a written start spends one").toBe(1);
    const cases: [string, unknown][] = [
      ["a re-sent start", sceneStart(sponsorId, 1, now)],
      ["a clock_skew start", sceneStart(sponsorId, 2, new Date(now.getTime() + AIRING_CLOCK_SKEW_MS + SEC))],
      ["an end", endOf({ momentId: `scene:${SCENE}:1`, at: new Date(now.getTime() + SEC) })],
      ["a refused item (invalid_item)", { ...sceneStart(sponsorId, 3, now), style: UNKNOWN_STYLE }],
    ];
    unknownStylePremise();
    let checked = 0;
    for (const [label, item] of cases) {
      const before = w.startSpends(s.sessionId);
      const out = await recordPhoneAirings(s, [item], now);
      expect(out.startsWritten, label).toBe(0);
      expect(w.startSpends(s.sessionId) - before, label).toBe(0);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("the budget is per session: a session whose budget is spent refuses, another session's starts are unaffected", async () => {
    const w = fixedWindow();
    const a = await phoneRig();
    const b = await phoneRig();
    const sa = await liveSession(a);
    const sb = await liveSession(b);
    w.prefill(`overlay-airing-start:${sa.sessionId}`, OVERLAY_AIRING_START_LIMIT.max);
    const at = new Date();
    await expect(recordPhoneAirings(sa, [sceneStart(await a.sponsor("A"), 1, at)], at)).rejects.toMatchObject({ status: 429 });
    expect(await recordPhoneAirings(sb, [sceneStart(await b.sponsor("B"), 1, at)], at)).toMatchObject({ written: 1, startsWritten: 1 });
  });
});

/** The carousel's own turns for ONE ticked card: `carouselStep` on a one-card order, each turn's start and end lines through
 *  `carouselLines`, as the page's tracker emits them. The last turn is ended by a yield, so every start has its end. */
function carouselTurns(cardId: string, turns: number, t0: number): Record<string, unknown>[] {
  let state = CAROUSEL_INITIAL;
  let onAir: string | null = null;
  const items: Record<string, unknown>[] = [];
  for (let i = 0; i <= turns; i++) {
    const t = t0 + i * SCENE_CAROUSEL_MS;
    state = carouselStep(state, { now: t, order: [cardId], yielding: i === turns, scene: SCENE });
    const out = carouselLines(onAir, state, new Date(t).toISOString());
    onAir = out.onAir;
    items.push(...out.lines.map(wireOf));
  }
  return items;
}

describe.skipIf(!HAS_DB)("sequences: the page's report, through the adapter and the one writer", () => {
  it("owner ruling: a ONE-sponsor carousel records EVERY turn as its own airing, each with hold_ms = SCENE_CAROUSEL_MS, each credited its turn — never one long airing", async () => {
    const p = await phoneRig();
    const now = new Date();
    const s = await liveSession(p, now);
    const sponsorId = await p.sponsor("Only Sponsor");
    const TURNS = 4;
    const items = carouselTurns(sponsorId, TURNS, now.getTime() - 2 * MIN);
    expect(items.filter((i) => i.kind === "start"), "premise: the tracker starts each turn").toHaveLength(TURNS);
    expect(await recordPhoneAirings(s, items, now)).toEqual({ written: 2 * TURNS, refused: 0, why: [], startsWritten: TURNS });
    const rows = await rowsOf(s.sessionId);
    expect(rows).toHaveLength(TURNS);
    expect(new Set(rows.map((r) => r.moment_id)).size, "a distinct moment per turn").toBe(TURNS);
    let checked = 0;
    for (const row of rows) {
      expect(row, row.moment_id).toMatchObject({ writer: "phone", hold_ms: SCENE_CAROUSEL_MS, sponsor_id: sponsorId, cut_short: false });
      expect(row.ended_at!.getTime() - row.started_at.getTime(), `${row.moment_id}: one turn`).toBe(SCENE_CAROUSEL_MS);
      expect(await creditOf(p.orgId, s.sessionId, row.moment_id), row.moment_id).toEqual({ credited_ms: SCENE_CAROUSEL_MS, counts_as_shown: true });
      checked++;
    }
    expect(checked).toBe(TURNS);
  });

  it("a second start for the moment (the resync card-on) is ONE row, started_at the first's, and spends nothing more", async () => {
    const p = await phoneRig();
    const now = new Date();
    const s = await liveSession(p, now);
    const sponsorId = await p.sponsor("Acme");
    const t0 = new Date(now.getTime() - 4 * SEC);
    expect(await recordPhoneAirings(s, [sceneStart(sponsorId, 1, t0)], now)).toMatchObject({ written: 1, startsWritten: 1 });
    expect(await recordPhoneAirings(s, [sceneStart(sponsorId, 1, now)], now), "the second card-on").toEqual({ written: 0, refused: 0, why: [], startsWritten: 0 });
    expect(await rowsOf(s.sessionId)).toEqual([expect.objectContaining({ moment_id: `scene:${SCENE}:1`, started_at: t0, ended_at: null })]);
  });

  it("an end before its start is no_start; then the start opens a row, credited up to its hold (open, past it)", async () => {
    const p = await phoneRig();
    const now = new Date();
    const s = await liveSession(p, now);
    const sponsorId = await p.sponsor("Acme");
    const momentId = `scene:${SCENE}:1`;
    expect(await recordPhoneAirings(s, [endOf({ momentId, at: now })], now)).toEqual({ written: 0, refused: 1, why: ["no_start"], startsWritten: 0 });
    expect(await recordPhoneAirings(s, [sceneStart(sponsorId, 1, new Date(now.getTime() - MIN))], now)).toMatchObject({ written: 1 });
    expect(await rowsOf(s.sessionId)).toEqual([expect.objectContaining({ ended_at: null, hold_ms: SCENE_CAROUSEL_MS })]);
    expect(await creditOf(p.orgId, s.sessionId, momentId), "open, a minute in: its hold, no more").toEqual({ credited_ms: SCENE_CAROUSEL_MS, counts_as_shown: true });
  });

  it("an undo pull: the page's end with cutShort true closes the row cut_short, credited to the end", async () => {
    const p = await phoneRig();
    const now = new Date();
    const s = await liveSession(p, now);
    const sponsorId = await p.sponsor("Acme");
    const t0 = new Date(now.getTime() - MIN);
    const momentId = sponsorMomentId(9, OVER_END);
    await recordPhoneAirings(s, [breakStart(sponsorId, 9, t0), endOf({ momentId, at: new Date(t0.getTime() + 3 * SEC), cutShort: true })], now);
    expect(await rowsOf(s.sessionId)).toEqual([expect.objectContaining({ cut_short: true, ended_at: new Date(t0.getTime() + 3 * SEC), hold_ms: SPONSOR_HOLD_MS_BY_SIZE.minor })]);
    expect(await creditOf(p.orgId, s.sessionId, momentId)).toEqual({ credited_ms: 3 * SEC, counts_as_shown: true });
  });

  it("a correction (overlay R56) re-sends the same momentId — its start and its end again: still ONE row, the first start's and the first end's", async () => {
    const p = await phoneRig();
    const now = new Date();
    const s = await liveSession(p, now);
    const sponsorId = await p.sponsor("Acme");
    const t0 = new Date(now.getTime() - MIN);
    const momentId = sponsorMomentId(11, OVER_END);
    const first = [breakStart(sponsorId, 11, t0), endOf({ momentId, at: new Date(t0.getTime() + 8 * SEC) })];
    expect(await recordPhoneAirings(s, first, now)).toMatchObject({ written: 2, startsWritten: 1 });
    const again = [breakStart(sponsorId, 11, new Date(t0.getTime() + 20 * SEC)), endOf({ momentId, at: new Date(t0.getTime() + 28 * SEC) })];
    expect(await recordPhoneAirings(s, again, now)).toEqual({ written: 0, refused: 0, why: [], startsWritten: 0 });
    expect(await rowsOf(s.sessionId)).toEqual([expect.objectContaining({ started_at: t0, ended_at: new Date(t0.getTime() + 8 * SEC) })]);
  });

  it("stale then fresh: the late end carries the page's OWN end time and wins — credited to it, not to the arrival", async () => {
    const p = await phoneRig();
    const now = new Date();
    const s = await liveSession(p, now);
    const sponsorId = await p.sponsor("Acme");
    const t0 = new Date(now.getTime() - 3 * MIN);
    const momentId = sponsorMomentId(12, OVER_END);
    await recordPhoneAirings(s, [breakStart(sponsorId, 12, t0)], new Date(t0.getTime() + SEC));
    // The page went stale; its queue flushes two minutes later, the end stamped when the card left.
    expect(await recordPhoneAirings(s, [endOf({ momentId, at: new Date(t0.getTime() + 5 * SEC) })], now)).toMatchObject({ written: 1 });
    expect(await creditOf(p.orgId, s.sessionId, momentId)).toEqual({ credited_ms: 5 * SEC, counts_as_shown: true });
  });

  it("P9: an end after the session-end close is resent (no refusal) and the estimate stands — at most hold_ms", async () => {
    const p = await phoneRig();
    const now = new Date();
    const s = await liveSession(p, now);
    const sponsorId = await p.sponsor("Acme");
    const t0 = new Date(now.getTime() - MIN);
    const momentId = `scene:${SCENE}:1`;
    await recordPhoneAirings(s, [sceneStart(sponsorId, 1, t0)], now);
    expect(await sql.begin((tx: Tx) => closeOpenAirings(tx, s.sessionId, new Date(now.getTime() - 10 * SEC)))).toBe(1);
    const late = endOf({ momentId, at: new Date(t0.getTime() + 4 * SEC), cutShort: true });
    expect(await recordPhoneAirings(s, [late], now), "the row is ended: a re-send").toEqual({ written: 0, refused: 0, why: [], startsWritten: 0 });
    const [row] = await rowsOf(s.sessionId);
    expect(row).toMatchObject({ ended_estimated: true, ended_at: new Date(t0.getTime() + SCENE_CAROUSEL_MS) });
    expect(row!.ended_at!.getTime() - row!.started_at.getTime(), "bounded by its hold").toBeLessThanOrEqual(row!.hold_ms!);
    expect((await creditOf(p.orgId, s.sessionId, momentId))!.credited_ms).toBeLessThanOrEqual(SCENE_CAROUSEL_MS);
  });

  // T4 review m2: the adapter admits a TERMINAL session for the clock window, but the session's close (closeOpenAirings)
  // ran once, at its transition — so a start landing after it would open a row nothing ever closes, shown "still being
  // counted" for ever. Such a start is settled in the same write by the close's own rule: the earlier of the session's
  // end and the start plus its hold, estimated, cut short.
  it("m2: STARTS that land after their session ended (inside the clock window) are settled in the same write by the close's rule — one whose hold runs out first, one whose hold outruns the session's end (2, counted); the session's live sibling stays open", async () => {
    expect(SCENE_CAROUSEL_MS, "premise: a scene's hold is over 2 s and under a minute").toBeGreaterThan(2 * SEC);
    expect(SCENE_CAROUSEL_MS).toBeLessThan(MIN);
    const p = await phoneRig();
    const now = new Date();
    const endedAt = new Date(now.getTime() - 5 * MIN);
    const sid = await p.session({ state: "completed", endedAt, liveAt: new Date(now.getTime() - 40 * MIN) });
    const s = await phoneAiringSession(p.fixtureId, p.key, now);
    expect(s, "premise: inside the clock window the key reaches the ended session").toEqual({ sessionId: sid, orgId: p.orgId, fixtureId: p.fixtureId });
    const sponsorId = await p.sponsor("Acme");
    const t1 = new Date(endedAt.getTime() - MIN);
    const t2 = new Date(endedAt.getTime() - 2 * SEC);
    const out = await recordPhoneAirings(s as AiringSession, [sceneStart(sponsorId, 1, t1), sceneStart(sponsorId, 2, t2)], now);
    expect(out.written).toBe(2);
    const rows = await rowsOf(sid);
    expect(rows.map((r) => [r.moment_id, r.ended_at, r.ended_estimated, r.cut_short])).toEqual([
      [`scene:${SCENE}:1`, new Date(t1.getTime() + SCENE_CAROUSEL_MS), true, true],
      [`scene:${SCENE}:2`, endedAt, true, true],
    ]);
    expect(rows.length).toBe(2);
    // The positive pair: a LIVE session's start is left open for its own end.
    const q = await phoneRig();
    const live = await liveSession(q, now);
    const qSponsor = await q.sponsor("Acme");
    await recordPhoneAirings(live, [sceneStart(qSponsor, 1, new Date(now.getTime() - MIN))], now);
    expect(await rowsOf(live.sessionId)).toEqual([expect.objectContaining({ ended_at: null, ended_estimated: false })]);
  });

  // T4 review m4: the published request example was `{"items":[null]}` (z.unknown), which the route answers invalid_item.
  it("m4: the published OpenAPI request example's items pass the adapter's item checks — with the rig's own sponsor and the server's time, every item is WRITTEN, never invalid_item (count = the example's items)", async () => {
    const route = ROUTES.find((r) => r.method === "post" && r.path === "/public/fixtures/{id}/overlay/airings");
    expect(route, "premise: the airing route is published").toBeDefined();
    const example = requestExampleOf(route!) as { items: Record<string, unknown>[] };
    expect(example.items.length, "anti-vacuity: the example carries items").toBeGreaterThan(0);
    const p = await phoneRig();
    const now = new Date();
    const s = await liveSession(p, now);
    const sponsorId = await p.sponsor("Acme");
    // Only what no static example can know is replaced: the org's own sponsor, and the times moved to the server's clock
    // (each keeps its distance from the example's first, so an end stays after its start).
    const first = Date.parse(String(example.items[0]!.at));
    const items: Record<string, unknown>[] = example.items.map((i) => ({
      ...i, ...(i.kind === "start" ? { cardId: sponsorId } : {}), at: new Date(now.getTime() + Date.parse(String(i.at)) - first).toISOString(),
    }));
    const out = await recordPhoneAirings(s, items, now);
    expect(out).toEqual({ written: items.length, refused: 0, why: [], startsWritten: items.filter((i) => i.kind === "start").length });
  });

  it("a restart mid-broadcast (T4 review I2): a batch lands on the first session; the first ends and a second goes live on the SAME pairing; the next batch lands on the second, and the first's rows are untouched", async () => {
    const p = await phoneRig();
    const now = new Date();
    const first = await liveSession(p, now);
    await sql`update fixture_stream_sessions set created_at = ${new Date(now.getTime() - 40 * MIN)} where id = ${first.sessionId}`;
    const sponsorId = await p.sponsor("Acme");
    expect((await recordPhoneAirings(first, [sceneStart(sponsorId, 1, new Date(now.getTime() - 2 * MIN))], now)).written).toBe(1);
    // The restart: the first ends now (inside the clock window, so it would still be a valid answer), the second goes live.
    await sql`update fixture_stream_sessions set state = 'completed', ended_at = ${now} where id = ${first.sessionId}`;
    await sql.begin((tx: Tx) => closeOpenAirings(tx, first.sessionId, now));
    const before = await rowsOf(first.sessionId);
    const secondId = await p.session({ state: "live", liveAt: now });
    const second = await phoneAiringSession(p.fixtureId, p.key, now);
    expect(second, "the next batch's session").toEqual({ sessionId: secondId, orgId: p.orgId, fixtureId: p.fixtureId });
    const later = new Date(now.getTime() + 30 * SEC);
    expect((await recordPhoneAirings(second as AiringSession, [sceneStart(sponsorId, 2, later)], later)).written).toBe(1);
    expect((await rowsOf(secondId)).map((r) => r.moment_id), "the second session's").toEqual([`scene:${SCENE}:2`]);
    expect(await rowsOf(first.sessionId), "the first's rows are untouched").toEqual(before);
    expect(before.map((r) => r.moment_id)).toEqual([`scene:${SCENE}:1`]);
  });

  it("the code withdrawn mid-card: the later end is refused (the key is dead: unauthorized), the row stays OPEN crediting at most its hold, and the session close settles it", async () => {
    const p = await phoneRig();
    const now = new Date();
    const s = await liveSession(p, now);
    const sponsorId = await p.sponsor("Acme");
    const t0 = new Date(now.getTime() - MIN);
    const momentId = `scene:${SCENE}:1`;
    await recordPhoneAirings(s, [sceneStart(sponsorId, 1, t0)], now);
    await sql.begin((tx: Tx) => wipeStreamCodeTok(tx, p.codeId, "reissued", p.r.auth.userId));
    // 1. The end has no session to reach: the route answers 401, and the page drops it.
    expect(await phoneAiringSession(p.fixtureId, p.key, now)).toBe("unauthorized");
    // 2. The row stays open.
    expect(await rowsOf(s.sessionId)).toEqual([expect.objectContaining({ ended_at: null })]);
    // 3. Open, it credits at most its hold.
    expect(await creditOf(p.orgId, s.sessionId, momentId)).toEqual({ credited_ms: SCENE_CAROUSEL_MS, counts_as_shown: true });
    // 4. The session's end settles it at start + hold.
    expect(await sql.begin((tx: Tx) => closeOpenAirings(tx, s.sessionId, now))).toBe(1);
    expect(await rowsOf(s.sessionId)).toEqual([expect.objectContaining({ ended_estimated: true, ended_at: new Date(t0.getTime() + SCENE_CAROUSEL_MS) })]);
  });

  it("D9: a batch of an end with no start, a good start and a start with an unknown style writes ONE, refuses two — and why[] lists the adapter's invalid_item FIRST, then the writer's no_start", async () => {
    const p = await phoneRig();
    const now = new Date();
    const s = await liveSession(p, now);
    const sponsorId = await p.sponsor("Acme");
    const batch = [
      endOf({ momentId: sponsorMomentId(20, OVER_END), at: now }),
      sceneStart(sponsorId, 1, now),
      { ...sceneStart(sponsorId, 2, now), style: UNKNOWN_STYLE },
    ];
    unknownStylePremise();
    expect(await recordPhoneAirings(s, batch, now)).toEqual({ written: 1, refused: 2, why: ["invalid_item", "no_start"], startsWritten: 1 });
    expect((await rowsOf(s.sessionId)).map((r) => r.moment_id)).toEqual([`scene:${SCENE}:1`]);
  });

  it("the session gone between the key's read and the write's lock (its org deleted mid-request) is refused by name, nothing written", async () => {
    const p = await phoneRig();
    const s = await liveSession(p);
    const sponsorId = await p.sponsor("Acme");
    await sql`delete from fixture_stream_sessions where id = ${s.sessionId}`;
    const err = await recordPhoneAirings(s, [sceneStart(sponsorId, 1, new Date())], new Date()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhoneAiringSessionGone);
    expect(await rowsOf(s.sessionId)).toEqual([]);
  });

  it("an empty batch reads nothing and writes nothing", async () => {
    const p = await phoneRig();
    const s = await liveSession(p);
    expect(await recordPhoneAirings(s, [], new Date())).toEqual({ written: 0, refused: 0, why: [], startsWritten: 0 });
  });
});

describe.skipIf(!HAS_DB)("aired stays \"any row\" (C1): rotation never reads credit", () => {
  const persistAssignment = (orgId: string, fixtureId: string, seq: number, sponsorId: string) => sql`
    insert into sponsor_assignments (fixture_id, moment_id, org_id, seq, sponsor_id, sponsor_name, position, source, break_kind, style, hold_ms)
    values (${fixtureId}, ${sponsorMomentId(seq, OVER_END)}, ${orgId}, ${seq}, ${sponsorId}, 'Acme', ${seq}, 'rotation', ${OVER_END},
            ${SPONSOR_STYLE_BY_TIER.silver}, ${SPONSOR_HOLD_MS_BY_SIZE.minor})`;

  it("assignmentsFor.aired is true for a phone row OPEN, one credited 0 and one credited > 0 (3, counted); an assignment with no row is not aired", async () => {
    const p = await phoneRig();
    const now = new Date();
    const liveAt = new Date(now.getTime() - 30 * MIN);
    const s = await liveSession(p, now);
    const sponsorId = await p.sponsor("Acme");
    for (const seq of [1, 2, 3, 4]) await persistAssignment(p.orgId, p.fixtureId, seq, sponsorId);
    await recordPhoneAirings(s, [breakStart(sponsorId, 1, new Date(now.getTime() - 2 * SEC))], now);
    const before = new Date(liveAt.getTime() - MIN);
    await recordPhoneAirings(s, [breakStart(sponsorId, 2, before), endOf({ momentId: sponsorMomentId(2, OVER_END), at: new Date(before.getTime() + 8 * SEC) })], before);
    const inside = new Date(now.getTime() - 5 * MIN);
    await recordPhoneAirings(s, [breakStart(sponsorId, 3, inside), endOf({ momentId: sponsorMomentId(3, OVER_END), at: new Date(inside.getTime() + 8 * SEC) })], now);
    // Premises, from the one credited figure: open, credited 0, credited > 0.
    expect((await rowsOf(s.sessionId)).find((r) => r.moment_id === sponsorMomentId(1, OVER_END))?.ended_at, "seq 1 is open").toBeNull();
    expect(await creditOf(p.orgId, s.sessionId, sponsorMomentId(2, OVER_END)), "seq 2: wholly before go-live").toEqual({ credited_ms: 0, counts_as_shown: false });
    expect(await creditOf(p.orgId, s.sessionId, sponsorMomentId(3, OVER_END)), "seq 3: inside").toEqual({ credited_ms: 8 * SEC, counts_as_shown: true });
    const aired = new Map((await assignmentsFor(sql, p.fixtureId, p.orgId)).map((a) => [a.seq, a.aired]));
    let checked = 0;
    for (const seq of [1, 2, 3]) {
      expect(aired.get(seq), `seq ${seq}`).toBe(true);
      checked++;
    }
    expect(checked).toBe(3);
    expect(aired.get(4), "the positive pair: no row, not aired").toBe(false);
  });

  // The on-air undo (spec §6.5 "Rotation", cross-check C1): the undo's own poll runs `deleteUndoneUnaired` BEFORE the page
  // sends the card's end, so the row is still OPEN — and during GOING LIVE it credits 0. Any rule that read credit would delete
  // the assignment, and the redo's break would hand the SAME sponsor a second showing. Both writers, the same answer.
  // The undo takes back TWO breaks, the aired one and an earlier unaired one: `loadSponsorPlan` writes only when something is
  // deletable by `assignmentsFor.aired`, so with the aired break alone `deleteUndoneUnaired` never runs and its own "aired"
  // test is never asked. The unaired break makes the delete run over both — and is the positive pair (it IS deleted).
  for (const writer of ["compositor", "phone"] as const) {
    it(`the on-air undo replayed with an OPEN ${writer} row (pre-live, credited 0) keeps the assignment, and the redo's break takes the NEXT sponsor`, async () => {
      expect(SPONSOR_TIER_WEIGHTS.partner, "premise: two partners weigh the same, so the rotation alternates").toBeGreaterThan(0);
      const p = await phoneRig();
      const now = Date.now();
      const sid = await p.session({ state: "warming", mode: writer === "phone" ? "passthrough" : "composed" });
      const [comp] = await sql<{ competition_id: string }[]>`select d.competition_id from fixtures f join divisions d on d.id = f.division_id where f.id = ${p.fixtureId}`;
      await sql`insert into sponsor_stream_settings (org_id, competition_id, enabled, frequency) values (${p.orgId}, null, true, 'busy')`;
      const sponsors = [await p.sponsor("First Partner"), await p.sponsor("Second Partner")];
      const poll = (breaks: BreakOpened[], at: number) => loadSponsorPlan(
        { fixtureId: p.fixtureId, orgId: p.orgId, competitionId: comp!.competition_id, breaks, windowSeqs: breaks.map((b) => b.seq), complete: true, foldedThrough: 2 ** 31 - 1 },
        { now: at },
      );
      const overEnd = (seq: number, at: number): BreakOpened => ({ seq, kind: OVER_END, size: "minor", at: new Date(at).toISOString() });
      // Two overs end 100 s apart (past the cooldown); each break gets a partner.
      await poll([overEnd(5, now - 101 * SEC)], now - 100 * SEC);
      await poll([overEnd(5, now - 101 * SEC), overEnd(6, now - SEC)], now);
      const both = await assignmentsFor(sql, p.fixtureId, p.orgId);
      expect(both.map((a) => a.seq), "premise: both breaks assigned").toEqual([5, 6]);
      const first = both.find((a) => a.seq === 6);
      expect(first?.sponsorId, "premise: the break got a partner").toBeOneOf(sponsors);
      // The card goes on air.
      const at = new Date(now);
      const item = startOf({ momentId: sponsorMomentId(6, OVER_END), cardId: first!.sponsorId!, at });
      if (writer === "phone") {
        const s = await phoneAiringSession(p.fixtureId, p.key, at);
        expect(s, "premise: the warming session is the key's").toMatchObject({ sessionId: sid });
        await recordPhoneAirings(s as AiringSession, [item], at);
      } else {
        const { RelayAiring } = await import("@/server/api-v1/schemas");
        await sql.begin((tx: Tx) => recordAirings(tx, { sessionId: sid, orgId: p.orgId, fixtureId: p.fixtureId }, [RelayAiring.parse(item)], at));
      }
      expect(await rowsOf(sid), "premise: the row is open").toEqual([expect.objectContaining({ writer, ended_at: null })]);
      expect(await creditOf(p.orgId, sid, sponsorMomentId(6, OVER_END)), "premise: credited 0 (pre-live) — only for the phone").toEqual(
        writer === "phone" ? { credited_ms: 0, counts_as_shown: false } : expect.objectContaining({ counts_as_shown: true }));
      // The undo: a complete poll with both breaks gone. The unaired one (5) is deleted; the aired one (6) is kept.
      await poll([], now + SEC);
      expect((await assignmentsFor(sql, p.fixtureId, p.orgId)).map((a) => a.seq), "the aired assignment is kept, the unaired one deleted").toEqual([6]);
      // The redo: the over ends again as a new break, past the cooldown.
      await poll([overEnd(7, now + 100 * SEC - SEC)], now + 100 * SEC);
      const redo = (await assignmentsFor(sql, p.fixtureId, p.orgId)).find((a) => a.seq === 7);
      expect(redo?.sponsorId, "the redo's break takes the OTHER partner — never the same sponsor twice").toBe(sponsors.find((x) => x !== first!.sponsorId));
    });
  }
});
