// Quick match streaming, the watch link (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §12; V611): the code a quick match's
// video is shared by, and what it shows. Real Postgres, real quick matches, the real phone, start, tick and replay; the relay is the fake one
// on an injected clock.
//
// The code has one power, to watch. This file holds what the code IS (made with the match, the same every time, dead with it) and what it
// OPENS (two ids, then a state with nothing of the quick match in it). That the doors of one kind refuse the secret of the other is
// app/watch/[code]/__tests__/watch-routes.test.ts.
//
// ONE SPORT, on purpose (TEST-STRATEGY rule 6): no line under test reads a sport; every quick match here is badminton.
import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
import { SEAZN_RECORDING_SHOWN_BY_MS } from "@/components/public-site/match-centre/seazn-video-hold";
import { sql } from "@/lib/db";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { setRelayDriversForTest } from "@/server/relay/drivers";
import { rigUser } from "@/server/relay/__tests__/_session-rig";
import { HAS_DB, makeQuickMatchWithToken, registerCourtViewRig } from "@/server/tv/__tests__/_court-view-rig";
import { hardDeleteQuickMatchCompetition } from "../quick-match-delete";
import { resolveQuickMatchToken } from "../quick-match-home";
import { deleteSavedQuickMatch } from "../quick-match-owner";
import { showGuestStreamCode, startGuestStream, stopGuestStream } from "../quick-match-stream";
import { hashHomeToken } from "../quick-match-tokens";
import { readWatchedStream, resolveWatchCode, storedWatchedStream } from "../quick-match-watch";
import type { SessionDeps } from "../stream-sessions";
import { type GuestRelay, guestRelay, guestStreamEnv, matchesOf, phoneScans, seedReplay, takeGuestStreamTurn } from "./_guest-stream-rig";

registerCourtViewRig();
guestStreamEnv();
takeGuestStreamTurn();

const SEC = 1000;
const CODE = /^[A-Za-z0-9_-]{22}$/;
let r: GuestRelay;
const deps = (): SessionDeps => r.deps;
beforeEach(() => {
  r = guestRelay();
  setRelayDriversForTest(r.deps.drivers);
  __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 60_000 }));
});
afterEach(() => {
  setRelayDriversForTest(null);
  __setRateLimitCounterForTests(null);
});

const codeOf = async (id: string): Promise<string> => (await sql<{ watch_code: string }[]>`select watch_code from quick_matches where id = ${id}`)[0]!.watch_code;
/** The two sides of a match, as its own rows name them. */
async function namesOf(fixtureId: string): Promise<{ home: string; away: string }> {
  const [n] = await sql<{ home: string; away: string }[]>`
    select (select display_name from entrants where id = f.home_entrant_id) as home, (select display_name from entrants where id = f.away_entrant_id) as away
      from fixtures f where f.id = ${fixtureId}`;
  return n!;
}
/** Everything the database holds of one quick match's own row, as text. */
const rowText = async (id: string): Promise<string> => (await sql<{ row: string }[]>`select q::text as row from quick_matches q where id = ${id}`)[0]!.row;

describe.skipIf(!HAS_DB)("the code of a quick match's video", () => {
  it("comes with the match, is its own, and is the same every time; it is not made from the home token or the match's id", async () => {
    const codes = new Set<string>();
    let checked = 0;
    for (let i = 0; i < 3; i++) {
      const { qm, token } = await makeQuickMatchWithToken();
      expect(qm.watchCode).toMatch(CODE);
      expect((await resolveQuickMatchToken(token))!.watchCode, "the next page shows the same link").toBe(qm.watchCode);
      expect(await codeOf(qm.id)).toBe(qm.watchCode);
      const idBytes = Buffer.from(qm.id.replaceAll("-", ""), "hex").toString("base64url");
      const hash = hashHomeToken(token);
      for (const known of [idBytes, qm.id, token, hash, Buffer.from(hash, "hex").toString("base64url")]) {
        expect(known, `PREMISE: ${known} is a real value`).toMatch(/.{22}/);
        expect(known).not.toContain(qm.watchCode);
      }
      codes.add(qm.watchCode);
      checked++;
    }
    expect(checked).toBe(3);
    expect(codes.size).toBe(3);
  });

  it("a row written by a server that does not know the column has one too, and no row can hold one that is not a code or is taken", async () => {
    const { qm } = await makeQuickMatchWithToken();
    // Each try is a row of its own, in a transaction that is rolled back; the answer is the code it got, or the rule that refused it.
    const attempt = async (code?: string): Promise<string> => {
      const undo = new Error("rollback");
      let out = "";
      await sql.begin(async (tx) => {
        const [comp] = await tx<{ id: string }[]>`
          insert into competitions (org_id, name, slug) values (${QUICK_MATCH_SYSTEM_ORG_ID}, 'V611 probe', ${`v611-${randomUUID().slice(0, 8)}`}) returning id`;
        const row = {
          org_id: QUICK_MATCH_SYSTEM_ORG_ID, competition_id: comp!.id, name: "V611 probe", format: "league", token_hash: randomBytes(32).toString("hex"),
          token_enc: randomBytes(48), visitor_hash: randomBytes(32).toString("hex"), ...(code === undefined ? {} : { watch_code: code }),
        };
        out = await tx<{ watch_code: string }[]>`insert into quick_matches ${tx(row)} returning watch_code`.then(
          ([made]) => made!.watch_code, (e: { constraint_name?: string }) => `refused by ${e.constraint_name}`);
        throw undo;
      }).catch((e: unknown) => {
        if (e !== undo && !out.startsWith("refused by")) throw e;
      });
      return out;
    };
    const [a, b] = [await attempt(), await attempt()];
    expect(a).toMatch(CODE);
    expect(b).toMatch(CODE);
    expect(a).not.toBe(b);
    expect(await attempt("Z".repeat(22)), "PREMISE: a good code is taken as it is").toBe("Z".repeat(22));
    let refused = 0;
    for (const bad of ["", "Z".repeat(21), "Z".repeat(23), `${"Z".repeat(21)}+`, `${"Z".repeat(21)}/`]) {
      expect(await attempt(bad), bad).toBe("refused by quick_matches_watch_code_shape");
      refused++;
    }
    expect(refused).toBe(5);
    expect(await attempt(qm.watchCode)).toBe("refused by quick_matches_watch_code_key");
  });

  it("opens the quick match's two ids and nothing else of the row; what is not a code never reaches the database, which would throw on some of it", async () => {
    const { qm, token } = await makeQuickMatchWithToken();
    expect(await resolveWatchCode(qm.watchCode)).toEqual({ id: qm.id, competitionId: qm.competitionId });
    let refused = 0;
    for (const no of [token, qm.id, "", "\u0000", qm.watchCode.slice(1), `${qm.watchCode}x`, qm.watchCode.toLowerCase() === qm.watchCode ? "A".repeat(22) : qm.watchCode.toLowerCase(), "A".repeat(22)]) {
      expect(await resolveWatchCode(no), no).toBeNull();
      refused++;
    }
    expect(refused).toBe(8);
  });

  it("dies with the quick match: at its expiry, on the saver's delete and on any hard delete; a saved match's never runs out", async () => {
    const make = async () => (await makeQuickMatchWithToken()).qm;
    const expired = await make();
    await sql`update quick_matches set expires_at = now() - interval '1 second' where id = ${expired.id}`;
    expect(await resolveWatchCode(expired.watchCode)).toBeNull();

    const saved = await make();
    const saver = await rigUser();
    await sql`update quick_matches set saved_by_user_id = ${saver}, expires_at = null where id = ${saved.id}`;
    expect(await resolveWatchCode(saved.watchCode), "a saved match has no end").toMatchObject({ id: saved.id });
    await deleteSavedQuickMatch(saver, saved.id, deps);
    expect(await resolveWatchCode(saved.watchCode)).toBeNull();

    const swept = await make();
    expect(await resolveWatchCode(swept.watchCode)).toMatchObject({ id: swept.id });
    await hardDeleteQuickMatchCompetition(swept.competitionId);   // the sweep's and staff's own
    expect(await resolveWatchCode(swept.watchCode)).toBeNull();
  });
});

describe.skipIf(!HAS_DB)("what the link shows, from before the stream to the replay", () => {
  it("waiting, starting, live, preparing, the replay; then the next match's stream; whose match it is, and nothing else", async () => {
    const { qm } = await makeQuickMatchWithToken();
    const [m1, m2] = (await matchesOf(qm.competitionId)) as [string, string];
    const watch = (await resolveWatchCode(qm.watchCode))!;
    const now = () => readWatchedStream(watch, deps);
    const about = async (fixtureId: string) => ({ fixtureId, ...(await namesOf(fixtureId)) });
    expect(await now(), "shared before anything is streamed").toEqual({ step: "waiting", match: null, earlier: false, replays: [] });

    const goLive = async (fixtureId: string) => {
      await phoneScans((await showGuestStreamCode(qm, fixtureId)).text, { at: r.deps.now() });
      return (await startGuestStream(qm, fixtureId, deps)).sessionId;
    };
    const s1 = await goLive(m1);
    expect(await now()).toEqual({ step: "starting", match: await about(m1), earlier: false, replays: [] });
    r.tick(4 * SEC);
    expect(await now(), "this read alone finds the picture: nobody needs the quick match page open").toEqual({ step: "live", match: await about(m1), earlier: false, replays: [] });
    await stopGuestStream(qm, m1, s1, deps);
    expect(await now()).toEqual({ step: "preparing", match: await about(m1), earlier: false, replays: [] });
    await seedReplay(s1);
    expect(await now()).toEqual({ step: "replay", match: await about(m1), earlier: false, replays: [await about(m1)] });

    await goLive(m2);
    r.tick(4 * SEC);
    expect(await now(), "one link for all its streams").toEqual({ step: "live", match: await about(m2), earlier: false, replays: [await about(m1)] });
    expect((await namesOf(m1)), "PREMISE: two different matches").not.toEqual(await namesOf(m2));
  });

  it("a start that never got a picture is no stream; one that ended and left no replay says so, until the next one starts", async () => {
    const { qm } = await makeQuickMatchWithToken();
    const [m1, m2] = (await matchesOf(qm.competitionId)) as [string, string];
    const now = async () => (await readWatchedStream(qm, deps)).step;
    const goLive = async (fixtureId: string) => {
      await phoneScans((await showGuestStreamCode(qm, fixtureId)).text, { at: r.deps.now() });
      return (await startGuestStream(qm, fixtureId, deps)).sessionId;
    };
    await stopGuestStream(qm, m1, await goLive(m1), deps);
    expect(await now(), "stopped before its picture came").toBe("waiting");

    const s = await goLive(m1);
    r.tick(4 * SEC);
    expect(await now()).toBe("live");
    await stopGuestStream(qm, m1, s, deps);
    expect(await now()).toBe("preparing");
    r.tick(SEAZN_RECORDING_SHOWN_BY_MS);
    expect(await readWatchedStream(qm, deps), "no recording came in its time").toEqual({ step: "over", match: null, earlier: false, replays: [] });

    await goLive(m2);
    expect(await now()).toBe("starting");
    r.tick(4 * SEC);
    expect(await now()).toBe("live");
  });

  it("a side nobody has taken has no name", async () => {
    const { qm } = await makeQuickMatchWithToken();
    const [m1] = (await matchesOf(qm.competitionId)) as [string];
    await phoneScans((await showGuestStreamCode(qm, m1)).text, { at: r.deps.now() });
    await startGuestStream(qm, m1, deps);
    const { home } = await namesOf(m1);
    await sql`update fixtures set away_entrant_id = null where id = ${m1}`;
    expect((await readWatchedStream(qm, deps)).match).toEqual({ fixtureId: m1, home, away: null });
  });

  it("two quick matches never show each other's", async () => {
    const [a, b] = [(await makeQuickMatchWithToken()).qm, (await makeQuickMatchWithToken()).qm];
    const [m1] = (await matchesOf(a.competitionId)) as [string];
    await phoneScans((await showGuestStreamCode(a, m1)).text, { at: r.deps.now() });
    await startGuestStream(a, m1, deps);
    r.tick(4 * SEC);
    expect(await readWatchedStream((await resolveWatchCode(a.watchCode))!, deps)).toMatchObject({ step: "live" });
    expect(await readWatchedStream((await resolveWatchCode(b.watchCode))!, deps)).toEqual({ step: "waiting", match: null, earlier: false, replays: [] });
  });

  it("drawing the page asks the video provider nothing, moves nothing along and writes nothing; many people asking at once ask it once", async () => {
    const { qm } = await makeQuickMatchWithToken();
    const [m1] = (await matchesOf(qm.competitionId)) as [string];
    await phoneScans((await showGuestStreamCode(qm, m1)).text, { at: r.deps.now() });
    await startGuestStream(qm, m1, deps);
    r.tick(4 * SEC);
    const asked = vi.spyOn(r.ingest, "inputStatus");
    const before = await rowText(qm.id);
    expect(before, "PREMISE: the whole row, the code with it").toContain(qm.watchCode);
    const page = await storedWatchedStream((await resolveWatchCode(qm.watchCode))!, r.deps.now());
    expect(page.step, "the picture is there, and only a tick would find it").toBe("starting");
    expect(asked).toHaveBeenCalledTimes(0);
    expect(await rowText(qm.id)).toBe(before);

    const answers = await Promise.all(Array.from({ length: 8 }, () => readWatchedStream(qm, deps)));
    expect(answers).toHaveLength(8);
    expect(asked, "eight viewers, one question").toHaveBeenCalledTimes(1);
    expect((await readWatchedStream(qm, deps)).step).toBe("live");
    expect(await rowText(qm.id), "watching never keeps a quick match alive longer").toBe(before);
  });
});
