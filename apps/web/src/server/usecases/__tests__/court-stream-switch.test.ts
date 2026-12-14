// Court stream, the per-match Stream switch (spec 2026-11-14 §5.2; plan Task 4). Real Postgres required; skipped without
// DATABASE_URL. Rules under test are the brief's, typed here: the switch is OFF by default and turning it on spends no
// credit; it is refused by name when a phone holds the match's own code (has_own_stream_code) or its court has no live link
// now (court_not_streaming); turning off is never refused; ensure/reissue refuse a court-streamed match (court_streamed).
//
// Owner rule 2026-12-04, "whoever goes first wins", typed here and never imported from the code under test:
//  - the court's Stream switch ON first (the match's court has a live link): the match's own code, minted or printed earlier,
//    cannot be PAIRED — a NEW claim on it is 409 `court_streamed` and writes no pairing. A court's own code, a resume, a plain
//    beat and a start of an already-paired phone are not that claim. Switched off again, the same code pairs;
//  - the match's own code paired FIRST: the ON is 409 `has_own_stream_code` and the desk's switch reads locked `own_code`;
//  - a code nobody has paired does NOT compete — never scanned, or used by an earlier session — so the ON succeeds and the
//    code stays ACTIVE (never retired, never ended: it pairs again the moment the switch goes off);
//  - the claim ends when it is released: the phone unpairs, goes silent past §6.9's present window (max(60 s floor,
//    cadence + 30 s)), or its code expires — then the ON is allowed;
//  - an open session of the match's own phone also holds it; a COURT session of the match does not.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));

// Pass-through wrapper on the fixture code's sealed insert, so a test can hold a mint open between its reads and its write.
const hold = vi.hoisted(() => ({ gate: null as null | (() => Promise<void>) }));
vi.mock("@/server/relay/secret-columns", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/relay/secret-columns")>();
  return {
    ...actual,
    insertStreamCode: ((...a: Parameters<typeof actual.insertStreamCode>) =>
      (hold.gate ? hold.gate() : Promise.resolve()).then(() => actual.insertStreamCode(...a))) as typeof actual.insertStreamCode,
  };
});

import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { pairPresentPhone, rigApiTarget, sessionOnTarget } from "@/server/relay/__tests__/_session-rig";
import type { AuthCtx } from "@/server/api-v1/auth";
import { CaptureRefusalError } from "@/server/api-v1/capture-http";
import type { SessionDeps } from "../stream-sessions/deps";
import { postBeat } from "../capture-phone";
import { courtStreamsForDay, linkCourtStream, setCourtStream, withdrawCourtStream } from "../court-streams";
import { endSilentOwnPairings, ensureStreamCode, lockFixtureCode, reissueStreamCode } from "../stream-codes";
import { openStreamCodeTok, wipeStreamCodeTok } from "@/server/relay/secret-columns";
import { streamPhone } from "../stream-phone";
import { phoneId } from "./_capture-rig";
import { place, seedDay, type Day } from "./_match-day-seed";

const HAS_DB = !!process.env.DATABASE_URL;
const savedKek = process.env.RELAY_KEK;
const savedMin = process.env.COURT_MIN_APP_VERSION;
beforeAll(() => { process.env.RELAY_KEK = randomBytes(32).toString("hex"); });
beforeEach(() => { process.env.COURT_MIN_APP_VERSION = "1.0.14-1200"; });
afterEach(() => { vi.restoreAllMocks(); });
afterAll(async () => {
  if (savedKek === undefined) delete process.env.RELAY_KEK; else process.env.RELAY_KEK = savedKek;
  if (savedMin === undefined) delete process.env.COURT_MIN_APP_VERSION; else process.env.COURT_MIN_APP_VERSION = savedMin;
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

async function failure(p: Promise<unknown>): Promise<{ status: number; code?: string }> {
  try { await p; } catch (e) {
    if (e instanceof HttpError) return { status: e.status, code: e.code };
    throw e;
  }
  throw new Error("expected a refusal");
}
const settingsOf = async (fixtureId: string) => {
  const [r] = await sql<{ court_stream: boolean; revision: number; target_id: string | null; target_chosen: boolean }[]>`
    select court_stream, revision::int as revision, target_id, target_chosen from fixture_stream_settings where fixture_id = ${fixtureId}`;
  return r ?? null;
};
const activeCodes = async (fixtureId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from fixture_stream_codes where fixture_id = ${fixtureId} and ended_at is null`)[0]!.n;
/** Each code of the match, `sealed` read through the relay's own opener (r3: no stream column is named outside server/relay). */
const codesOf = async (fixtureId: string) => {
  const rows = await sql<{ id: string; ended_at: Date | null; end_cause: string | null; ended_by: string | null }[]>`
    select id, ended_at, end_cause, ended_by from fixture_stream_codes where fixture_id = ${fixtureId} order by created_at`;
  return Promise.all(rows.map(async (r) => ({ ...r, sealed: (await sql.begin((tx) => openStreamCodeTok(tx, r.id))) !== null })));
};
/** The pairings written on the FIXTURE's own codes (a court's code is another owner's). */
const pairingsOf = async (fixtureId: string) =>
  (await sql<{ n: number }[]>`
    select count(*)::int as n from fixture_stream_pairings p join fixture_stream_codes c on c.id = p.code_id where c.fixture_id = ${fixtureId}`)[0]!.n;
/** The CURRENT pairings (not ended) on the match's own codes. */
const currentPairingsOf = async (fixtureId: string) =>
  (await sql<{ n: number }[]>`
    select count(*)::int as n from fixture_stream_pairings p join fixture_stream_codes c on c.id = p.code_id
     where c.fixture_id = ${fixtureId} and p.ended_at is null`)[0]!.n;
const pairingRow = async (id: string) =>
  (await sql<{ ended: boolean; end_cause: string | null }[]>`select ended_at is not null as ended, end_cause from fixture_stream_pairings where id = ${id}`)[0]!;
/** Waits (bounded) until THIS match's code lock (`lockFixtureCode`'s key, matched in pg_locks by its two halves) is `granted` to
 *  some transaction or, with `granted` false, WAITED on — proof that a transaction is parked on it. Keyed by the fixture so another
 *  test file's advisory locks, on the shared database, can never satisfy it. */
async function waitForCodeLock(fixtureId: string, granted: boolean): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const [r] = await sql<{ n: number }[]>`
      select count(*)::int as n from pg_locks l
       where l.locktype = 'advisory' and l.objsubid = 1 and l.granted = ${granted}
         and ((l.classid::bigint << 32) | l.objid::bigint) = hashtext(${"stream_code:" + fixtureId})::bigint`;
    if (r!.n > 0) return;
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error(`the match's code lock is not ${granted ? "held" : "waited on"}`);
}
/** §6.9's present window is at most max(60 s, 60 s far cadence + 30 s) = 90 s: ten minutes is silent at any cadence. */
const SILENT_AGO_MS = 10 * 60_000;
const NO_DRIVERS = new Proxy({}, { get: () => { throw new Error("no driver is reachable from a beat on an ended code"); } }) as SessionDeps["drivers"];
const beatOn = (
  qr: { code: string; tok: string }, phone: string, at: Date, claim: "new" | "resume" | null = null, appVersion = "session-rig",
) => postBeat(qr.code, qr.tok, {
  code: qr.code, slot: 0, phone, claim, device: null, sid: null, at: at.toISOString(), state: "paired", cause: null,
  notReady: null, startFailed: null, stopped: null, mode: "operator", transport: null, bitrateKbps: null, delivery: "unknown",
  deliveredLagS: null, audioOk: null, battery: null, thermal: null, dataUsedMB: null, appVersion,
}, { drivers: NO_DRIVERS, now: () => at, appUrl: "http://rig.test" }, at);
const captureRefusal = async (p: Promise<unknown>): Promise<string> => {
  try { await p; } catch (e) {
    if (e instanceof CaptureRefusalError) return `${e.status}:${e.code}`;
    throw e;
  }
  throw new Error("expected a capture refusal");
};

describe.skipIf(!HAS_DB)("court stream switch", () => {
  let day: Day;
  let fx: string;
  let other: string;
  let third: string;
  // The links are for REAL today (the guards read the clock themselves, like the rest of the stream code), the fixture on Court 2.
  const linkCourt2 = async () => {
    const api = await rigApiTarget(day.orgId, "Club channel");
    return linkCourtStream(day.auth, day.comp.id, { courtId: day.courts.c2, targetId: api.targetId });
  };
  beforeEach(async () => {
    day = await seedDay();
    fx = day.comp.fixtures[0]!.id;
    other = day.comp.fixtures[1]!.id;
    third = day.comp.fixtures[2]!.id;
    await place(day, fx, 0, day.courts.c2);
    await place(day, other, 30, day.courts.c1);
    await place(day, third, 60, day.courts.c2);
  });

  /** The desk's `own_stream_code` for `fixtureId` (Match Day's switch lock), read through the desk's own read. */
  const deskOwnCode = async (fixtureId: string) =>
    (await courtStreamsForDay(day.orgId, [day.courts.c2], [fixtureId], new Date())).switches.get(fixtureId)?.ownCode;
  /** The code has been used: one session ON the active own code (`code_id`), ended ("Ended before going live"). */
  const endedSession = async (fixtureId: string) => {
    const sid = await sessionOnTarget(day.orgId, fixtureId, (await rigApiTarget(day.orgId, "Own phone channel")).targetId, "failed");
    await sql`update fixture_stream_sessions set code_id = (select id from fixture_stream_codes where fixture_id = ${fixtureId} and ended_at is null) where id = ${sid}`;
    return sid;
  };

  it("is off by default and spends nothing when turned on", async () => {
    expect(await settingsOf(fx)).toBeNull();
    await linkCourt2();
    expect(await setCourtStream(day.auth, fx, true)).toEqual({ on: true });
    expect(await settingsOf(fx)).toMatchObject({ court_stream: true, revision: 1, target_id: null, target_chosen: false });
    const [c] = await sql<{ n: number }[]>`select count(*)::int as n from org_stream_credits where org_id = ${day.orgId}`;
    expect(c!.n).toBe(0);
    expect(await settingsOf(other)).toBeNull();
    expect(await setCourtStream(day.auth, fx, false)).toEqual({ on: false });
    expect(await settingsOf(fx)).toMatchObject({ court_stream: false, revision: 2 });
  });

  it("final review I-1: the panel's read model names the court AND the link's channel label once the switch is on, and nothing before", async () => {
    await linkCourt2();
    expect((await streamPhone(day.auth, fx, { now: () => new Date() })).court, "switch off").toBeNull();
    await setCourtStream(day.auth, fx, true);
    const read = await streamPhone(day.auth, fx, { now: () => new Date() });
    expect(read.court).toEqual({ name: "Court 2", targetLabel: "Club channel", targetKind: "youtube" });
    expect(JSON.stringify(read), "a label only: no link or target id on the panel read").not.toMatch(/court_link|target_id|tok/);
  });

  // ── Own code PAIRED first: the switch is refused, the desk locked ─────────────────────────────────────────────────────

  it("a phone holding the match's own code (beat within the present window) is 409 has_own_stream_code; desk locked; nothing written", async () => {
    await linkCourt2();
    await ensureStreamCode(day.auth, fx);
    await pairPresentPhone(fx, { at: new Date(Date.now() - 20_000) }); // 20 s ago: present at any cadence
    expect(await deskOwnCode(fx), "desk switch locked own_code").toBe(true);
    const f = await failure(setCourtStream(day.auth, fx, true));
    expect([f.status, f.code]).toEqual([409, "has_own_stream_code"]);
    expect(await settingsOf(fx)).toBeNull();
    expect(await codesOf(fx), "the code is untouched").toMatchObject([{ ended_at: null, end_cause: null, sealed: true }]);
  });

  it("a beat 75 s ago at a 60 s cadence is still present (window max(60, 60 + 30) = 90 s): ON refused, desk locked; at 95 s it is silent", async () => {
    await linkCourt2();
    await ensureStreamCode(day.auth, fx);
    const { pairingId } = await pairPresentPhone(fx);
    await sql`update fixture_stream_pairings set last_beat_at = now() - interval '75 seconds', answered_poll_seconds = 60 where id = ${pairingId}`;
    expect(await deskOwnCode(fx)).toBe(true);
    expect((await failure(setCourtStream(day.auth, fx, true))).code).toBe("has_own_stream_code");
    await sql`update fixture_stream_pairings set last_beat_at = now() - interval '95 seconds' where id = ${pairingId}`;
    expect(await deskOwnCode(fx), "past 90 s it is silent").toBe(false);
  });

  it("an open session of the match's own phone (no phone beating) is 409 has_own_stream_code; desk locked", async () => {
    const shown = await linkCourt2();
    await ensureStreamCode(day.auth, fx);
    const [t] = await sql<{ target_id: string }[]>`select target_id from court_stream_links where id = ${shown.id}`;
    let checked = 0;
    for (const state of ["requested", "provisioning", "warming", "live", "ending"]) {
      const sid = await sessionOnTarget(day.orgId, fx, t!.target_id, state);
      expect(await deskOwnCode(fx), `desk locked while ${state}`).toBe(true);
      const f = await failure(setCourtStream(day.auth, fx, true));
      expect([f.status, f.code], state).toEqual([409, "has_own_stream_code"]);
      await sql`update fixture_stream_sessions set state = 'failed', ended_at = now() where id = ${sid}`;
      checked++;
    }
    expect(checked).toBe(5);
    expect(await settingsOf(fx)).toBeNull();
    expect(await activeCodes(fx)).toBe(1);
  });

  it("a silent phone that beats BEFORE the switch-on is present again: ON refused, the code stays", async () => {
    await linkCourt2();
    await ensureStreamCode(day.auth, fx);
    await pairPresentPhone(fx, { at: new Date(Date.now() - SILENT_AGO_MS) });
    await pairPresentPhone(fx); // its beat, now
    expect((await failure(setCourtStream(day.auth, fx, true))).code).toBe("has_own_stream_code");
    expect(await activeCodes(fx)).toBe(1);
    expect(await settingsOf(fx)).toBeNull();
  });

  // ── The claim is released: the phone unpairs, goes silent, or its code expires ────────────────────────────────────────

  it("the claim ends when released: held and refused, then the phone goes silent past the window, unpairs, or its code expires — the ON is allowed each time", async () => {
    await linkCourt2();
    const releases: [string, string, (p: { pairingId: string; codeId: string }) => Promise<void>][] = [
      ["silent past the present window", fx, async (p) => {
        await sql`update fixture_stream_pairings set last_beat_at = now() - interval '10 minutes' where id = ${p.pairingId}`;
      }],
      ["unpaired (the phone's Stop ends its pairing)", third, async (p) => {
        await sql`update fixture_stream_pairings set ended_at = now(), end_cause = 'operator_stopped' where id = ${p.pairingId}`;
      }],
    ];
    let released = 0;
    for (const [what, fixtureId, release] of releases) {
      await ensureStreamCode(day.auth, fixtureId);
      const held = await pairPresentPhone(fixtureId);
      expect(await deskOwnCode(fixtureId), `${what}: premise — a present phone holds it`).toBe(true);
      expect((await failure(setCourtStream(day.auth, fixtureId, true))).code, `${what}: premise`).toBe("has_own_stream_code");
      await release(held);
      expect(await deskOwnCode(fixtureId), `${what}: the desk unlocks`).toBe(false);
      expect(await setCourtStream(day.auth, fixtureId, true), what).toEqual({ on: true });
      expect(await settingsOf(fixtureId), what).toMatchObject({ court_stream: true });
      released++;
    }
    // The code's own expiry (C2): an ended code is not an active one, and a phone cannot hold a code that no longer exists.
    // (`other` sits on Court 1 in the seed; the ON needs a live link on its court, so it moves to Court 2.)
    await place(day, other, 90, day.courts.c2);
    await ensureStreamCode(day.auth, other);
    const heldOther = await pairPresentPhone(other);
    expect((await failure(setCourtStream(day.auth, other, true))).code, "expiry: premise").toBe("has_own_stream_code");
    await sql.begin((tx) => wipeStreamCodeTok(tx, heldOther.codeId, "expired", null));
    expect(await deskOwnCode(other), "expired: the desk unlocks").toBe(false);
    expect(await setCourtStream(day.auth, other, true), "expired").toEqual({ on: true });
    released++;
    expect(released, "three forms of release checked").toBe(3);
  });

  // ── Own code NEVER PAIRED: the switch goes on first and the code stays active ─────────────────────────────────────────

  it("a minted code nobody has paired — never scanned, or used by an earlier session — does not compete: ON succeeds, the code stays ACTIVE, the desk is free", async () => {
    await linkCourt2();
    await place(day, other, 30, day.courts.c2);
    await ensureStreamCode(day.auth, fx);                        // printed, never scanned
    await ensureStreamCode(day.auth, other);
    const sid = await endedSession(other);                       // used once, now idle: no phone, no open session
    let checked = 0;
    for (const id of [fx, other]) {
      expect(await deskOwnCode(id), "the desk switch is free before").toBe(false);
      expect(await setCourtStream(day.auth, id, true)).toEqual({ on: true });
      expect(await settingsOf(id)).toMatchObject({ court_stream: true });
      const codes = await codesOf(id);
      expect(codes, "never retired, never deleted").toHaveLength(1);
      expect(codes[0]).toMatchObject({ ended_at: null, end_cause: null, ended_by: null, sealed: true });
      expect(await activeCodes(id)).toBe(1);
      expect(await deskOwnCode(id), "and free after: the organiser can still switch it off").toBe(false);
      checked++;
    }
    expect(checked).toBe(2);
    expect((await sql`select 1 from fixture_stream_sessions where id = ${sid}`).length, "its ended session stays").toBe(1);
  });

  it("the panel's read model, with the code still active: it names the court and reads the code as active (the Phone tab asks for no code)", async () => {
    await linkCourt2();
    await ensureStreamCode(day.auth, fx);
    expect((await streamPhone(day.auth, fx, { now: () => new Date() })).court, "premise: switch off").toBeNull();
    await setCourtStream(day.auth, fx, true);
    const panel = await streamPhone(day.auth, fx, { now: () => new Date() });
    expect(panel.code).toMatchObject({ state: "active", endCause: null });
    expect(panel.court, "the court wins: its name, not the code's QR").toEqual({ name: "Court 2", targetLabel: "Club channel", targetKind: "youtube" });
  });

  it("a second ON is idempotent and leaves the code active", async () => {
    await linkCourt2();
    await ensureStreamCode(day.auth, fx);
    await endedSession(fx);
    expect(await setCourtStream(day.auth, fx, true)).toEqual({ on: true });
    expect(await setCourtStream(day.auth, fx, true)).toEqual({ on: true });
    expect(await activeCodes(fx)).toBe(1);
    expect(await settingsOf(fx)).toMatchObject({ court_stream: true, revision: 2 });
  });

  it("an ON refused court_not_streaming writes nothing and leaves the code active", async () => {
    await ensureStreamCode(day.auth, fx); // Court 2 never linked
    await endedSession(fx);
    expect((await failure(setCourtStream(day.auth, fx, true))).code).toBe("court_not_streaming");
    expect(await settingsOf(fx)).toBeNull();
    expect((await codesOf(fx))[0]).toMatchObject({ ended_at: null, sealed: true });
  });

  it("turning on a match whose court is not streaming is 409 court_not_streaming", async () => {
    const f = await failure(setCourtStream(day.auth, fx, true)); // never linked
    expect([f.status, f.code]).toEqual([409, "court_not_streaming"]);
    await linkCourt2();
    const g = await failure(setCourtStream(day.auth, other, true)); // Court 1 is not linked
    expect([g.status, g.code]).toEqual([409, "court_not_streaming"]);
    await place(day, other, 30, null); // no court at all
    expect((await failure(setCourtStream(day.auth, other, true))).code).toBe("court_not_streaming");
    expect(await settingsOf(fx)).toBeNull();
    expect(await settingsOf(other)).toBeNull();
  });

  it("a withdrawn link, or one whose day is over or not yet open, is not streaming", async () => {
    const shown = await linkCourt2();
    await withdrawCourtStream(day.auth, shown.id);
    expect((await failure(setCourtStream(day.auth, fx, true))).code).toBe("court_not_streaming");
    await linkCourt2();
    const tomorrow = new Date(Date.now() + 36 * 3600_000);
    expect((await failure(setCourtStream(day.auth, fx, true, tomorrow))).code).toBe("court_not_streaming");
    const yesterday = new Date(Date.now() - 36 * 3600_000);
    expect((await failure(setCourtStream(day.auth, fx, true, yesterday))).code).toBe("court_not_streaming");
  });

  it("turning off always succeeds, also on an unlinked court", async () => {
    expect(await setCourtStream(day.auth, other, false)).toEqual({ on: false });
    expect(await settingsOf(other)).toMatchObject({ court_stream: false, revision: 1 });
    await linkCourt2();
    await setCourtStream(day.auth, fx, true);
    const links = await sql<{ id: string }[]>`select id from court_stream_links where org_id = ${day.orgId}`;
    await withdrawCourtStream(day.auth, links[0]!.id);
    expect(await setCourtStream(day.auth, fx, false)).toEqual({ on: false });
    expect(await settingsOf(fx)).toMatchObject({ court_stream: false });
  });

  // ── The switch first: a mint is refused, and the match's own code cannot be PAIRED ────────────────────────────────────

  it("ensureStreamCode and reissueStreamCode on a court-streamed match are 409 court_streamed; turning the switch off lets it mint", async () => {
    await linkCourt2();
    await setCourtStream(day.auth, fx, true);
    for (const call of [ensureStreamCode, reissueStreamCode]) {
      const f = await failure(call(day.auth, fx));
      expect([f.status, f.code]).toEqual([409, "court_streamed"]);
    }
    expect(await activeCodes(fx)).toBe(0);
    await setCourtStream(day.auth, fx, false);
    expect((await ensureStreamCode(day.auth, fx)).qr.code).toMatch(/\S/);
    expect(await activeCodes(fx)).toBe(1);
  });

  it("a switch left on after its link ended does not stop the match minting its own code", async () => {
    const shown = await linkCourt2();
    await setCourtStream(day.auth, fx, true);
    await withdrawCourtStream(day.auth, shown.id);
    expect((await ensureStreamCode(day.auth, fx)).qr.code).toMatch(/\S/);
  });

  it("owner rule 2026-12-04: the switch ON first — a NEW claim on a code minted earlier is 409 court_streamed and pairs nobody; switched off, the same claim pairs", async () => {
    await linkCourt2();
    const qr = (await ensureStreamCode(day.auth, fx)).qr;        // minted (and printed) BEFORE the switch
    expect(await setCourtStream(day.auth, fx, true)).toEqual({ on: true });
    const phone = `phone-new-${fx}`;
    expect(await captureRefusal(beatOn(qr, phone, new Date(), "new")), "the claim of the match's own code").toBe("409:court_streamed");
    expect(await pairingsOf(fx), "the refused claim paired nothing").toBe(0);
    expect(await activeCodes(fx), "the code is still active").toBe(1);
    await setCourtStream(day.auth, fx, false);
    expect((await beatOn(qr, phone, new Date(), "new")).state, "switched off: the same claim is served").not.toBe("taken");
    expect(await pairingsOf(fx), "and now it pairs").toBe(1);
    expect(await deskOwnCode(fx), "the phone holds the match again: the desk locks").toBe(true);
  });

  it("a switch ON whose court has NO live link refuses nothing: the claim on the match's own code pairs", async () => {
    const shown = await linkCourt2();
    const qr = (await ensureStreamCode(day.auth, fx)).qr;
    await setCourtStream(day.auth, fx, true);
    expect(await captureRefusal(beatOn(qr, phoneId("a"), new Date(), "new")), "premise: linked, so refused").toBe("409:court_streamed");
    await withdrawCourtStream(day.auth, shown.id);               // the switch is left ON; no court is streaming the match now
    expect((await settingsOf(fx))!.court_stream, "premise: the switch is still on").toBe(true);
    expect((await beatOn(qr, phoneId("a"), new Date(), "new")).state).not.toBe("taken");
    expect(await pairingsOf(fx)).toBe(1);
  });

  it("a COURT code's claim is unaffected by a match's switch being on", async () => {
    const shown = await linkCourt2();
    await ensureStreamCode(day.auth, fx);
    await setCourtStream(day.auth, fx, true);
    const court = shown.qr!;
    const answer = await beatOn(court, phoneId("court"), new Date(), "new", "1.0.15-1300");
    expect(answer.state, "the court phone is served").not.toBe("taken");
    const [n] = await sql<{ n: number }[]>`
      select count(*)::int as n from fixture_stream_pairings p join fixture_stream_codes c on c.id = p.code_id where c.court_link_id = ${shown.id}`;
    expect(n!.n, "and paired").toBe(1);
  });

  it("owner rule 2026-12-04, release: the ON ends the pairing of a phone silent past the window; its plain beat is answered replaced, its RESUME and any NEW claim are refused court_streamed — the court keeps the match", async () => {
    await linkCourt2();
    const qr = (await ensureStreamCode(day.auth, fx)).qr;
    const { phone, pairingId } = await pairPresentPhone(fx, { at: new Date(Date.now() - SILENT_AGO_MS) });
    expect(await currentPairingsOf(fx), "premise: the silent phone's pairing is still current").toBe(1);
    expect(await setCourtStream(day.auth, fx, true), "premise: a silent phone has released the match").toEqual({ on: true });
    expect(await pairingRow(pairingId), "the ON ended the pairing it released").toEqual({ ended: true, end_cause: "operator_stopped" });
    expect(await currentPairingsOf(fx)).toBe(0);
    expect((await beatOn(qr, phone, new Date(), null)).state, "its plain beat finds no holder: §5.5 T7 answers replaced and stores nothing").toBe("replaced");
    expect(await captureRefusal(beatOn(qr, phone, new Date(), "resume")), "its RESUME would pair it from nothing (§5.5 T5)").toBe("409:court_streamed");
    expect(await captureRefusal(beatOn(qr, phoneId("other"), new Date(), "new")), "another phone's NEW claim").toBe("409:court_streamed");
    expect(await currentPairingsOf(fx), "nobody holds the own code, whatever it sent").toBe(0);
    expect(await deskOwnCode(fx), "the desk's switch stays free").toBe(false);
    const panel = await streamPhone(day.auth, fx, { now: () => new Date() });
    expect(panel.court, "the court still streams the match").toEqual({ name: "Court 2", targetLabel: "Club channel", targetKind: "youtube" });
    expect(panel.phone, "and the released phone is not the match's phone").toBeNull();
    // The positive pair: switched off, the same RESUME pairs the phone again and holds the match.
    await setCourtStream(day.auth, fx, false);
    expect((await beatOn(qr, phone, new Date(), "resume")).state, "switch off: the resume is served").toBe("waiting");
    expect(await currentPairingsOf(fx)).toBe(1);
    expect(await deskOwnCode(fx)).toBe(true);
  });

  it("the ON's release ends only a pairing that has NOT beaten inside the present window: a present one is never touched, a silent one is", async () => {
    await ensureStreamCode(day.auth, fx);
    const { pairingId } = await pairPresentPhone(fx);
    const release = () => sql.begin((tx) => endSilentOwnPairings(tx, fx, new Date()));
    expect(await release(), "a present phone").toBe(0);
    expect(await pairingRow(pairingId)).toEqual({ ended: false, end_cause: null });
    await sql`update fixture_stream_pairings set last_beat_at = now() - interval '10 minutes' where id = ${pairingId}`;
    expect(await release(), "the same phone, silent").toBe(1);
    expect(await pairingRow(pairingId)).toEqual({ ended: true, end_cause: "operator_stopped" });
    expect(await release(), "a second release finds nothing").toBe(0);
  });

  it("an ON that is refused releases nothing: a silent phone's pairing stays current when the court is not streaming", async () => {
    const qr = (await ensureStreamCode(day.auth, fx)).qr;   // Court 2 never linked
    const { phone, pairingId } = await pairPresentPhone(fx, { at: new Date(Date.now() - SILENT_AGO_MS) });
    expect((await failure(setCourtStream(day.auth, fx, true))).code).toBe("court_not_streaming");
    expect(await pairingRow(pairingId), "refused: not ended").toEqual({ ended: false, end_cause: null });
    expect((await beatOn(qr, phone, new Date(), null)).state, "the phone keeps its slot: its plain beat is stored").toBe("waiting");
  });

  it("a claim racing the switch's ON waits on the fixture's code lock and is then refused court_streamed — the ON's own transaction decides", async () => {
    await linkCourt2();
    const qr = (await ensureStreamCode(day.auth, fx)).qr;
    // The ON's transaction, as setCourtStream writes it: the fixture's code lock, the switch row, then (held open) the commit.
    // The claim reads the switch only after the lock; without it the READ COMMITTED read would not see the uncommitted row.
    let locked!: () => void;
    const holding = new Promise<void>((r) => { locked = r; });
    const on = sql.begin(async (tx) => {
      await lockFixtureCode(tx, fx);
      await tx`insert into fixture_stream_settings (fixture_id, org_id, court_stream, updated_by, updated_at, revision)
               values (${fx}, ${day.orgId}, true, ${day.auth.userId}, now(), 1)`;
      locked();
      await new Promise((r) => setTimeout(r, 1500));
    });
    await holding;
    const claim = captureRefusal(beatOn(qr, `phone-racer-${fx}`, new Date(), "new"));
    await on;
    expect(await claim).toBe("409:court_streamed");
    expect(await pairingsOf(fx), "nobody paired").toBe(0);
  });

  it.each(["new", "resume"] as const)("an in-flight %s claim holds the switch's ON on the fixture's code lock: the claim pairs first and the ON is then refused has_own_stream_code", async (kind) => {
    await linkCourt2();
    const qr = (await ensureStreamCode(day.auth, fx)).qr;
    // Park the claim INSIDE its transaction with the real database: a stranger holds the code row's lock, which the claim takes
    // right after the fixture's code lock and its switch read. The claim then sits holding the code lock — the one the ON needs.
    let held!: () => void;
    const holding = new Promise<void>((r) => { held = r; });
    let letGo!: () => void;
    const gate = new Promise<void>((r) => { letGo = r; });
    const stranger = sql.begin(async (tx) => {
      await tx`select id from fixture_stream_codes where fixture_id = ${fx} and ended_at is null for update`;
      held();
      await gate;
    });
    try {
      await holding;
      const claim = beatOn(qr, phoneId("claimer"), new Date(), kind);
      await waitForCodeLock(fx, true);    // the claim holds the fixture's code lock (and waits on the code row behind it)
      let onSettled = false;
      const on = failure(setCourtStream(day.auth, fx, true)).finally(() => { onSettled = true; });
      await waitForCodeLock(fx, false);   // the ON is parked on that lock — a real wait, not a lucky order
      expect(onSettled, "the ON has not answered while the claim is open").toBe(false);
      expect(await currentPairingsOf(fx), "the claim has not paired yet").toBe(0);
      letGo();
      await stranger;
      expect((await claim).state, "the claim paired").toBe("waiting");
      const f = await on;
      expect([f.status, f.code], "the ON found the phone it waited for").toEqual([409, "has_own_stream_code"]);
    } finally { letGo(); }
    expect(await currentPairingsOf(fx)).toBe(1);
    expect(await settingsOf(fx), "no switch row written").toBeNull();
  });

  it("a mint arriving while the switch's ON is in flight waits on the lock and is then refused court_streamed", async () => {
    await linkCourt2();
    let locked!: () => void;
    const holding = new Promise<void>((r) => { locked = r; });
    const on = sql.begin(async (tx) => {
      await lockFixtureCode(tx, fx);
      await tx`insert into fixture_stream_settings (fixture_id, org_id, court_stream, updated_by, updated_at, revision)
               values (${fx}, ${day.orgId}, true, ${day.auth.userId}, now(), 1)`;
      locked();
      await waitForCodeLock(fx, false);   // the mint is parked on the lock; only then does the ON commit
    });
    await holding;
    const mint = failure(ensureStreamCode(day.auth, fx));
    await on;
    const f = await mint;
    expect([f.status, f.code]).toEqual([409, "court_streamed"]);
    expect(await activeCodes(fx), "nothing minted").toBe(0);
  });

  it("a mint held open between its reads and its write holds the switch-on on the lock: the ON waits, then succeeds over the freshly minted, unpaired code", async () => {
    await linkCourt2();
    let reached!: () => void;
    const atInsert = new Promise<void>((r) => { reached = r; });
    hold.gate = async () => { reached(); await new Promise((r) => setTimeout(r, 400)); };
    const order: string[] = [];
    try {
      const mint = ensureStreamCode(day.auth, fx).then((v) => { order.push("mint"); return v; });
      await atInsert; // the mint has read "no code, switch off" and holds the fixture's lock
      const sw = setCourtStream(day.auth, fx, true).then((v) => { order.push("on"); return v; });
      expect(await mint).toHaveProperty("qr");
      expect(await sw).toEqual({ on: true });
    } finally { hold.gate = null; }
    expect(order, "the ON ran after the mint's commit").toEqual(["mint", "on"]);
    expect(await settingsOf(fx)).toMatchObject({ court_stream: true });
    expect(await activeCodes(fx)).toBe(1);
  });

  it("an API key or a device link cannot set it (403)", async () => {
    await linkCourt2();
    for (const via of ["api_key", "device_link"] as const) {
      expect((await failure(setCourtStream({ ...day.auth, via } as AuthCtx, fx, true))).status).toBe(403);
    }
    expect(await settingsOf(fx)).toBeNull();
  });

  it("another organisation's match is a 404", async () => {
    const stranger = await seedDay();
    expect((await failure(setCourtStream(stranger.auth, fx, true))).status).toBe(404);
  });
});
