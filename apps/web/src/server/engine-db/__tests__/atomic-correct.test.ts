// R55/R56 (per-sport overlay design §1, owner "apply rec" 2026-11-30) — a Correct is ONE write.
//
// Until this change the v3 pad's Correct sent the replacement and then, after its ack, a `core.void` of the original: two
// requests, two transactions, two broadcasts. Between them every reader (the pad, the public page, the overlay) saw BOTH
// events — football 2-0 for a single goal, carrom two boards for one. And because the replacement was folded against a
// stream that still held the original, correcting the event that DECIDED the match was refused outright
// (ALREADY_DECIDED): the replacement arrived after a decided result.
//
// The write is now one request carrying `replaces_event_id`. The server writes, in ONE transaction, the `core.void` of the
// original at tip+1 and the replacement at tip+2, validated as the stream WITHOUT the original plus the replacement. The
// replacement row carries the link (`score_events.replaces_event_id`, R56).
//
// Proofs here, through the console's real write (`scoreEvent`) on a real Postgres:
//   - the transaction boundary: the void and the replacement share one `xmin` (and the match state written with them),
//     where two separate writes never do (the positive pair, below);
//   - a refused replacement leaves the original live and the ledger untouched;
//   - correcting the deciding event succeeds (football's deciding shoot-out kick, chess's result, carrom's last board);
//   - the sequence: a second Correct, a Correct after an undo, a replayed (offline) Correct, a Correct of a voided event;
//   - and a sweep over the registry's play events (tennis and cricket among them).
// Expected outcomes and headlines are the ENGINE's fold of the stream the test sent, never a value read back from the
// code under test.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { EngineError, foldMatchWithStoppage, outcomeOf, summaryOf, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { buildWalk, forEachSportAsync, lineupFromCatalog, makeEnvelope, onePlayEvent } from "@seazn/engine/testkit";
import { PUSH_AFTER_DELETE_BOUND_MS } from "@/lib/cache";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { requireFixtureActor, type AuthCtx } from "@/server/api-v1/auth";
import { createDeviceLink } from "@/server/usecases/device-links";
import { getFixtureState, listEvents } from "@/server/usecases/fixtures";
import { scoreEvent } from "@/server/usecases/scoring";
import { appendEvent } from "../append-event";
import { loadLineupPair } from "../lineups";

const HAS_DB = !!process.env.DATABASE_URL;

// A device link's secret is sealed at mint: a throwaway key of this file's own (device-links.test.ts's reasoning).
vi.stubEnv("DEVICE_LINK_KEK", randomBytes(32).toString("hex"));

// R55 review M4: every realtime push a write sends goes through ONE `broadcast()` (hub-cache-invalidation.test.ts's
// reasoning), so the spy counts them. It sends nothing: a local run must never push to a live realtime project.
const broadcast = vi.hoisted(() =>
  vi.fn(async (messages: ReadonlyArray<{ topic: string; payload: unknown }>, label: string) => {
    void messages;
    void label;
  }),
);
vi.mock("@/lib/realtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/realtime")>();
  return {
    ...actual,
    broadcast,
    publishDivisionUpdate: (divisionId: string, reason: Parameters<typeof actual.publishDivisionUpdate>[1]) =>
      broadcast(actual.divisionMessages(divisionId, reason), `division ${divisionId}`),
    publishFixtureUpdate: (fixtureId: string, reason: Parameters<typeof actual.publishFixtureUpdate>[1]) =>
      broadcast([actual.fixtureMessage(fixtureId, reason)], `fixture ${fixtureId}`),
  };
});

afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const moduleOf = (key: string): AnySportModule => {
  const m = builtinModules.find((x) => x.key === key);
  if (m === undefined) throw new Error(`no module ${key}`);
  return m as AnySportModule;
};

interface Scene {
  m: AnySportModule;
  cfg: unknown;
  orgId: string;
  fixtureId: string;
  home: string;
  away: string;
  auth: AuthCtx;
  /** The stream this test sent, in order, as the engine sees it (ids are the server's). */
  sent: EventEnvelope[];
}

// Fresh org → competition → ACTIVE division (scoring open) → league stage → one fixture (undo-status.test.ts's seed).
async function scene(sportKey: string, cfgOverride: Record<string, unknown> = {}): Promise<Scene> {
  const m = moduleOf(sportKey);
  const variant = Object.keys(m.variants)[0]!;
  const cfg = m.configSchema.parse({ ...(m.variants[variant] as object), ...cfgOverride });
  const kind = (m.entrantModel?.defaultKind ?? "team") as string;
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Org " + suffix}, ${"org-" + suffix}) returning id`;
  const [{ id: competitionId }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug, visibility)
    values (${orgId}, ${"Comp " + suffix}, ${"comp-" + suffix}, 'private') returning id`;
  const [{ id: divisionId }] = await sql<{ id: string }[]>`
    insert into divisions (competition_id, name, slug, sport_key, variant_key, config, module_version, status)
    values (${competitionId}, 'Div', ${"div-" + suffix}, ${sportKey}, ${variant}, ${sql.json(cfg as never)}, '1.0.0', 'active')
    returning id`;
  const [{ id: stageId }] = await sql<{ id: string }[]>`
    insert into stages (division_id, seq, kind, name) values (${divisionId}, 1, 'league', 'League') returning id`;
  const [{ id: home }] = await sql<{ id: string }[]>`
    insert into entrants (division_id, kind, display_name, seed) values (${divisionId}, ${kind}, 'Home', 1) returning id`;
  const [{ id: away }] = await sql<{ id: string }[]>`
    insert into entrants (division_id, kind, display_name, seed) values (${divisionId}, ${kind}, 'Away', 2) returning id`;
  const [{ id: fixtureId }] = await sql<{ id: string }[]>`
    insert into fixtures (stage_id, division_id, round_no, seq_in_round, home_entrant_id, away_entrant_id)
    values (${stageId}, ${divisionId}, 1, 1, ${home}, ${away}) returning id`;
  const auth: AuthCtx = { orgId, via: "session", userId: null, role: "owner", keyId: null };
  return { m, cfg, orgId, fixtureId, home, away, auth, sent: [] };
}

const tip = async (fixtureId: string) =>
  (await sql<{ s: number }[]>`select coalesce(max(seq), 0)::int as s from score_events where fixture_id = ${fixtureId}`)[0]!.s;

/** One ordinary write at the fixture's tip, through the console's own door. */
async function post(s: Scene, type: string, payload: unknown = {}) {
  const out = await scoreEvent(s.auth, s.fixtureId, { expected_seq: await tip(s.fixtureId), type, payload } as never);
  s.sent.push({ ...makeEnvelope(out.seq, { type, payload }), id: out.event_id });
  return out;
}

/** The Correct: ONE request naming the event it replaces. */
async function correct(s: Scene, targetId: string, type: string, payload: unknown, key?: string, expectedSeq?: number) {
  return scoreEvent(s.auth, s.fixtureId, {
    expected_seq: expectedSeq ?? (await tip(s.fixtureId)),
    type,
    payload,
    replaces_event_id: targetId,
    ...(key === undefined ? {} : { idempotency_key: key }),
  } as never);
}

interface Row {
  id: string;
  seq: number;
  type: string;
  payload: unknown;
  voids_event_id: string | null;
  replaces_event_id: string | null;
  xmin: string;
}
const rowsOf = (fixtureId: string) =>
  sql<Row[]>`
    select id, seq, type, payload, voids_event_id, replaces_event_id, xmin::text as xmin
      from score_events where fixture_id = ${fixtureId} order by seq`;

/** What the engine says the stream means: the events the test sent, minus every voided one, plus `extra`. */
async function engineReading(s: Scene, stream: readonly { type: string; payload: unknown }[]) {
  const lineups = await withTenant(s.orgId, (tx) => loadLineupPair(tx, s.fixtureId, s.home, s.away));
  const envs = stream.map((e, i) => makeEnvelope(i + 1, { type: e.type, payload: e.payload }));
  const folded = foldMatchWithStoppage(s.m as never, s.cfg as never, lineups, envs);
  return { outcome: outcomeOf(s.m as never, folded as never), headline: summaryOf(s.m as never, folded as never).headline };
}

async function storedReading(s: Scene) {
  const [f] = await sql<{ outcome: unknown }[]>`select outcome from fixtures where id = ${s.fixtureId}`;
  const state = await getFixtureState(s.auth, s.fixtureId);
  return { outcome: f!.outcome ?? null, headline: (state.summary as { headline: string } | null)?.headline };
}

/** The one-transaction shape every accepted Correct must leave: the void of `target` directly before the replacement,
 *  both written by ONE transaction (one xmin), the replacement naming what it replaces, and the answer naming both. */
async function expectAtomicCorrect(s: Scene, before: number, targetId: string, out: Awaited<ReturnType<typeof correct>>) {
  const rows = await rowsOf(s.fixtureId);
  const added = rows.filter((r) => r.seq > before);
  expect(added.map((r) => r.seq), "the Correct took exactly the next two slots").toEqual([before + 1, before + 2]);
  const [v, r] = added as [Row, Row];
  expect(v.type, "the void lands first").toBe("core.void");
  expect(v.voids_event_id).toBe(targetId);
  expect(v.replaces_event_id, "the void carries no link").toBeNull();
  expect(r.type).not.toBe("core.void");
  expect(r.replaces_event_id, "R56: the replacement names the event it replaces").toBe(targetId);
  expect(r.voids_event_id).toBeNull();
  expect(v.xmin, "the void and the replacement commit in ONE transaction").toBe(r.xmin);
  const [ms] = await sql<{ xmin: string; last_seq: number }[]>`
    select xmin::text as xmin, last_seq from match_states where fixture_id = ${s.fixtureId}`;
  expect(ms!.xmin, "the match state is written by the same transaction").toBe(r.xmin);
  expect(ms!.last_seq).toBe(r.seq);
  expect(out.seq).toBe(r.seq);
  expect(out.event_id).toBe(r.id);
  expect((out as { void_event?: unknown }).void_event, "the answer names the void too").toEqual({ seq: v.seq, event_id: v.id });
  return { v, r };
}

const drop = (stream: readonly EventEnvelope[], id: string) => stream.filter((e) => e.id !== id);

describe.skipIf(!HAS_DB)("R55 — a Correct is one transaction", () => {
  it("football goal: void and replacement share one transaction; never two live goals (positive pair: two writes do not)", async () => {
    const s = await scene("football");
    await post(s, "core.start");
    const goal = await post(s, "football.goal", { by: s.home });
    const before = await tip(s.fixtureId);
    const replacement = { by: s.home, minute: 12 };
    const out = await correct(s, goal.event_id, "football.goal", replacement);
    await expectAtomicCorrect(s, before, goal.event_id, out);

    const expected = await engineReading(s, [...drop(s.sent, goal.event_id), { type: "football.goal", payload: replacement }]);
    const stored = await storedReading(s);
    expect(stored.headline, "one goal, not two").toBe(expected.headline);

    // The positive pair: two SEPARATE writes (an undo, then a re-record) commit in two transactions, so the xmin equality
    // above is a real witness and not a property every pair of rows has.
    const plainVoid = await post(s, "core.void", { event_id: out.event_id });
    const reRecord = await post(s, "football.goal", { by: s.home });
    const rows = await rowsOf(s.fixtureId);
    const xa = rows.find((r) => r.id === plainVoid.event_id)!.xmin;
    const xb = rows.find((r) => r.id === reRecord.event_id)!.xmin;
    expect(xa).not.toBe(xb);
  });

  it("the link is readable from the stored event through the ledger read (listEvents)", async () => {
    const s = await scene("football");
    await post(s, "core.start");
    const goal = await post(s, "football.goal", { by: s.away });
    const out = await correct(s, goal.event_id, "football.goal", { by: s.away, minute: 3 });
    const events = await listEvents(s.auth, s.fixtureId, 0);
    const r = events.find((e) => e.id === out.event_id) as { replaces_event_id?: string | null } | undefined;
    expect(r?.replaces_event_id).toBe(goal.event_id);
    expect(events.filter((e) => (e as { replaces_event_id?: string | null }).replaces_event_id != null)).toHaveLength(1);
  });

  it("a replacement the engine refuses leaves the original live and the ledger untouched", async () => {
    const s = await scene("football");
    await post(s, "core.start");
    const goal = await post(s, "football.goal", { by: s.home });
    const before = await rowsOf(s.fixtureId);
    // `by` must name a side of this fixture: the engine refuses the replacement.
    const refused = await correct(s, goal.event_id, "football.goal", { by: randomUUID() }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(refused, "the replacement was refused").not.toBeNull();
    const after = await rowsOf(s.fixtureId);
    expect(after.map((r) => r.id), "nothing written: no void, no replacement").toEqual(before.map((r) => r.id));
    expect(after.some((r) => r.voids_event_id === goal.event_id), "the original is still live").toBe(false);
  });

  it("a replacement of another TYPE is refused by name and writes nothing", async () => {
    const s = await scene("football");
    await post(s, "core.start");
    const goal = await post(s, "football.goal", { by: s.home });
    const before = await tip(s.fixtureId);
    const err = await correct(s, goal.event_id, "football.card", { by: s.home, color: "yellow" }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).code).toBe("CORRECTION_TYPE_MISMATCH");
    expect(await tip(s.fixtureId)).toBe(before);
  });
});

describe.skipIf(!HAS_DB)("R55 — the Correct's own refusals, under the fixture lock (appendEvent, below scoreEvent's pre-checks)", () => {
  // scoreEvent's `assertUndoTarget` answers a missing or voided target before the append is reached, so these call the
  // append itself: its checks are the ones that hold under the lock, and each must stand on its own.
  it("a target that is not in the ledger: 409 UNDO_TARGET_MISSING, nothing written", async () => {
    const s = await scene("football");
    await post(s, "core.start");
    const before = await tip(s.fixtureId);
    const err = await appendEvent(s.orgId, s.fixtureId, before, { type: "football.goal", payload: { by: s.home }, replaces: randomUUID() }).then(
      () => null,
      (e: unknown) => e,
    );
    expect((err as HttpError).code).toBe("UNDO_TARGET_MISSING");
    expect(await tip(s.fixtureId)).toBe(before);
  });

  it("a target already voided: 409 UNDO_ALREADY_VOIDED, nothing written", async () => {
    const s = await scene("football");
    await post(s, "core.start");
    const goal = await post(s, "football.goal", { by: s.home });
    await post(s, "core.void", { event_id: goal.event_id });
    const before = await tip(s.fixtureId);
    const err = await appendEvent(s.orgId, s.fixtureId, before, { type: "football.goal", payload: { by: s.home }, replaces: goal.event_id }).then(
      () => null,
      (e: unknown) => e,
    );
    expect((err as HttpError).code).toBe("UNDO_ALREADY_VOIDED");
    expect(await tip(s.fixtureId)).toBe(before);
  });

  it("a core.* event is not correctable, even by its own type: 422 CORRECTION_TYPE_MISMATCH", async () => {
    const s = await scene("football");
    const start = await post(s, "core.start");
    const before = await tip(s.fixtureId);
    const err = await correct(s, start.event_id, "core.start", {}).then(
      () => null,
      (e: unknown) => e,
    );
    expect((err as HttpError).code).toBe("CORRECTION_TYPE_MISMATCH");
    expect(await tip(s.fixtureId)).toBe(before);
  });
});

describe.skipIf(!HAS_DB)("R55 — a Correct meets every gate its void would meet alone", () => {
  it("a device link corrects only its own events", async () => {
    const s = await scene("football");
    const suffix = randomUUID().slice(0, 8);
    const [{ id: userId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified) values (${`owner-${suffix}@test.local`}, 'Owner', true) returning id`;
    await sql`insert into org_members (org_id, user_id, role) values (${s.orgId}, ${userId}, 'owner')`;
    const owner: AuthCtx = { ...s.auth, userId };
    const link = await createDeviceLink(owner, s.fixtureId, "Court phone");
    const device = await requireFixtureActor(
      new Request("http://test.local/api/v1", { headers: { authorization: `Bearer ${link.secret}` } }),
      s.fixtureId,
      "score",
    );
    await post(s, "core.start");
    const ownersGoal = await post(s, "football.goal", { by: s.home });
    const before = await tip(s.fixtureId);
    const refused = await scoreEvent(device, s.fixtureId, {
      expected_seq: before,
      type: "football.goal",
      payload: { by: s.home, minute: 7 },
      replaces_event_id: ownersGoal.event_id,
    } as never).then(
      () => null,
      (e: unknown) => e,
    );
    expect((refused as HttpError).status).toBe(403);
    expect((refused as HttpError).message).toBe("A device link can only undo its own events");
    expect(await tip(s.fixtureId)).toBe(before);

    // Its own event corrects, and both rows carry the link's attribution.
    const own = await scoreEvent(device, s.fixtureId, { expected_seq: before, type: "football.goal", payload: { by: s.away } } as never);
    const out = await scoreEvent(device, s.fixtureId, {
      expected_seq: own.seq,
      type: "football.goal",
      payload: { by: s.away, minute: 8 },
      replaces_event_id: own.event_id,
    } as never);
    const { v, r } = await expectAtomicCorrect(s, own.seq, own.event_id, out);
    const attributed = await sql<{ device_link_id: string | null }[]>`
      select device_link_id from score_events where id in (${v.id}, ${r.id})`;
    expect(attributed.map((x) => x.device_link_id)).toEqual([link.id, link.id]);
  });
});

describe.skipIf(!HAS_DB)("R55 — a Correct meets every undo rule (scoreEvent's assertUndoTarget)", () => {
  // A raw ledger, as scoring-undo-wicket.test.ts builds it: the rule refuses before any fold, so the stream need not be a
  // legal match. A wicket with a later ball is not undoable (owner 2026-11-10), so it is not correctable either: a Correct
  // voids it exactly as an undo would.
  it("a cricket wicket with a later ball: 409 UNDO_WICKET_NOT_LATEST, nothing written", async () => {
    const s = await scene("cricket");
    const BALL = { over: 0, ballInOver: 1, striker: "h1", nonStriker: "h2", bowler: "a7", runs: { bat: 1 } };
    const WICKET = { ...BALL, wicket: { kind: "bowled", out: "h1", bowlerCredited: true } };
    const ids: string[] = [];
    for (const [i, [type, payload]] of ([["core.start", {}], ["cricket.ball", WICKET], ["cricket.ball", BALL]] as const).entries()) {
      const id = randomUUID();
      ids.push(id);
      await sql`insert into score_events (id, fixture_id, org_id, seq, type, payload)
                values (${id}, ${s.fixtureId}, ${s.orgId}, ${i + 1}, ${type}, ${sql.json(payload as never)})`;
    }
    const err = await correct(s, ids[1]!, "cricket.ball", WICKET).then(
      () => null,
      (e: unknown) => e,
    );
    expect((err as HttpError).code).toBe("UNDO_WICKET_NOT_LATEST");
    expect(await tip(s.fixtureId)).toBe(3);
  });
});

describe.skipIf(!HAS_DB)("R55 — correcting the event that DECIDED the match succeeds", () => {
  it("football: the deciding shoot-out kick", async () => {
    const s = await scene("football", { shootout: true });
    await post(s, "core.start");
    await post(s, "football.period", { phase: "HT" });
    await post(s, "football.period", { phase: "FT" });
    // Kicks until the ENGINE says the shoot-out is decided: home scores every kick, away misses every kick.
    let deciding: { event_id: string } | null = null;
    for (let i = 0; i < 20 && deciding === null; i++) {
      const side = i % 2 === 0 ? s.home : s.away;
      const out = await post(s, "football.shootout.kick", { by: side, scored: side === s.home });
      if (out.outcome !== null) deciding = out;
    }
    expect(deciding, "premise: the engine decided the shoot-out").not.toBeNull();
    const kick = s.sent.find((e) => e.id === deciding!.event_id)!;
    const before = await tip(s.fixtureId);
    const out = await correct(s, kick.id, kick.type, kick.payload);
    await expectAtomicCorrect(s, before, kick.id, out);
    const expected = await engineReading(s, [...drop(s.sent, kick.id), { type: kick.type, payload: kick.payload }]);
    expect(expected.outcome, "premise: the corrected stream is decided").not.toBeNull();
    expect(await storedReading(s)).toEqual(expected);
    expect(out.outcome).toEqual(expected.outcome);
  });

  it("chess: the result", async () => {
    const s = await scene("boardgame");
    await post(s, "core.start");
    const result = await post(s, "boardgame.result", { winner: s.home });
    expect(result.outcome, "premise: the result decides the game").not.toBeNull();
    const before = await tip(s.fixtureId);
    const replacement = { winner: s.home, method: "checkmate" };
    const out = await correct(s, result.event_id, "boardgame.result", replacement);
    await expectAtomicCorrect(s, before, result.event_id, out);
    const expected = await engineReading(s, [...drop(s.sent, result.event_id), { type: "boardgame.result", payload: replacement }]);
    expect((expected.outcome as { method?: string }).method, "premise: the method reaches the outcome").toBe("checkmate");
    expect(await storedReading(s)).toEqual(expected);
  });

  it("carrom: the last board", async () => {
    const s = await scene("carrom");
    await post(s, "carrom.toss", { firstBreak: s.home });
    await post(s, "core.start");
    let last: { event_id: string; outcome: unknown } | null = null;
    for (let i = 0; i < 40 && (last === null || last.outcome === null); i++) {
      last = await post(s, "carrom.board.summary", { winner: s.home, opponentCoinsLeft: 9 });
    }
    expect(last?.outcome, "premise: the engine decided the match").not.toBeNull();
    const before = await tip(s.fixtureId);
    // The dock's detail: who took the queen. It moves the board's points, so the corrected headline differs from the old.
    const replacement = { winner: s.home, opponentCoinsLeft: 9, queenTo: s.home };
    const out = await correct(s, last!.event_id, "carrom.board.summary", replacement);
    await expectAtomicCorrect(s, before, last!.event_id, out);
    const expected = await engineReading(s, [...drop(s.sent, last!.event_id), { type: "carrom.board.summary", payload: replacement }]);
    expect(await storedReading(s)).toEqual(expected);
  });
});

describe.skipIf(!HAS_DB)("R55 — the sequence", () => {
  it("a second Correct: of the replacement succeeds; of the original (now voided) is refused and writes nothing", async () => {
    const s = await scene("boardgame");
    await post(s, "core.start");
    const result = await post(s, "boardgame.result", { winner: s.away });
    const first = await correct(s, result.event_id, "boardgame.result", { winner: s.away, method: "resign" });
    const before = await tip(s.fixtureId);
    const second = await correct(s, first.event_id, "boardgame.result", { winner: s.away, method: "time" });
    await expectAtomicCorrect(s, before, first.event_id, second);
    const expected = await engineReading(s, [
      ...drop(s.sent, result.event_id),
      { type: "boardgame.result", payload: { winner: s.away, method: "time" } },
    ]);
    expect(await storedReading(s)).toEqual(expected);

    const tipNow = await tip(s.fixtureId);
    const err = await correct(s, result.event_id, "boardgame.result", { winner: s.away, method: "checkmate" }).then(
      () => null,
      (e: unknown) => e,
    );
    expect((err as HttpError).code).toBe("UNDO_ALREADY_VOIDED");
    expect(await tip(s.fixtureId)).toBe(tipNow);
  });

  it("a Correct after an undo corrects the event the undo left newest", async () => {
    const s = await scene("football");
    await post(s, "core.start");
    const first = await post(s, "football.goal", { by: s.home });
    const second = await post(s, "football.goal", { by: s.away });
    await post(s, "core.void", { event_id: second.event_id });
    const before = await tip(s.fixtureId);
    const out = await correct(s, first.event_id, "football.goal", { by: s.home, minute: 30 });
    await expectAtomicCorrect(s, before, first.event_id, out);
    const expected = await engineReading(s, [
      ...s.sent.filter((e) => e.id !== first.event_id && e.id !== second.event_id && e.type !== "core.void"),
      { type: "football.goal", payload: { by: s.home, minute: 30 } },
    ]);
    expect((await storedReading(s)).headline).toBe(expected.headline);
  });

  it("a Correct replayed with its key (the offline queue's resend) answers the original and writes nothing more", async () => {
    const s = await scene("carrom");
    await post(s, "carrom.toss", { firstBreak: s.away });
    await post(s, "core.start");
    const board = await post(s, "carrom.board.summary", { winner: s.away, opponentCoinsLeft: 4 });
    const key = randomUUID();
    const sentAt = await tip(s.fixtureId);
    const first = await correct(s, board.event_id, "carrom.board.summary", { winner: s.away, opponentCoinsLeft: 5 }, key, sentAt);
    const rowsAfterFirst = await rowsOf(s.fixtureId);
    // The same request again: its expected_seq is stale now and its target is voided — the ledger's answer wins.
    const again = await correct(s, board.event_id, "carrom.board.summary", { winner: s.away, opponentCoinsLeft: 5 }, key, sentAt);
    expect(again.seq).toBe(first.seq);
    expect(again.event_id).toBe(first.event_id);
    expect((again as { void_event?: unknown }).void_event).toEqual((first as { void_event?: unknown }).void_event);
    expect((await rowsOf(s.fixtureId)).map((r) => r.id)).toEqual(rowsAfterFirst.map((r) => r.id));
  });

  it("a Correct of a voided event is refused and writes nothing", async () => {
    const s = await scene("football");
    await post(s, "core.start");
    const goal = await post(s, "football.goal", { by: s.home });
    await post(s, "core.void", { event_id: goal.event_id });
    const before = await tip(s.fixtureId);
    const err = await correct(s, goal.event_id, "football.goal", { by: s.home, minute: 5 }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).code).toBe("UNDO_ALREADY_VOIDED");
    expect(await tip(s.fixtureId)).toBe(before);
  });
});

describe.skipIf(!HAS_DB)("R55 — every sport's play event corrects in one transaction (registry sweep)", () => {
  it("each sport with a play event after a Start: the Correct is atomic and the board reads the engine's fold", async () => {
    const checked: string[] = [];
    const skipped: string[] = [];
    for (const m of builtinModules as readonly AnySportModule[]) {
      const s = await scene(m.key);
      await post(s, "core.start");
      const lineups = await withTenant(s.orgId, (tx) => loadLineupPair(tx, s.fixtureId, s.home, s.away));
      const e = onePlayEvent(m, s.cfg, lineups, [makeEnvelope(1, { type: "core.start", payload: {} })]);
      // Chess under a plain cfg has no undecided play event: its one sport event decides (covered above).
      if (e === null) {
        skipped.push(m.key);
        continue;
      }
      const played = await post(s, e.type, e.payload);
      const before = await tip(s.fixtureId);
      const out = await correct(s, played.event_id, e.type, e.payload);
      await expectAtomicCorrect(s, before, played.event_id, out);
      const expected = await engineReading(s, [...drop(s.sent, played.event_id), { type: e.type, payload: e.payload }]);
      expect(await storedReading(s), m.key).toEqual(expected);
      checked.push(m.key);
    }
    expect(skipped, "only chess has no undecided play event").toEqual(["boardgame"]);
    expect(checked).toEqual(expect.arrayContaining(["tennis", "cricket", "football", "carrom"]));
    expect(checked.length, "sports checked").toBe(builtinModules.length - 1);
  });
});

// ---------------------------------------------------------------------------
// R55 review follow-ups (M4, M5)
// ---------------------------------------------------------------------------

/** The engine's own generator (`buildWalk`, the module's `arbitraryEvent`) played to its FIRST decision, under the
 *  scene's cfg and lineups: the first seed whose stream the write path's strict fold accepts event by event, and whose
 *  deciding event is the sport's own (a forfeit or an abandon decides too, but is no Correct-able play). Null when no
 *  seed in 1..40 gets there. The rules are the module's; nothing here is typed per sport. */
function decidingStream(m: AnySportModule, cfg: unknown, lineups: LineupPair): { type: string; payload: unknown }[] | null {
  for (let seed = 1; seed <= 40; seed++) {
    let walk: EventEnvelope[];
    try {
      walk = buildWalk(m as never, cfg as never, lineups, seed, 3000).events;
    } catch {
      continue; // a draw the generator cannot finish under these lineups; the next seed
    }
    const evs = walk.map((e, i) => makeEnvelope(i + 1, { type: e.type, payload: e.payload }));
    for (let i = 0; i < evs.length; i++) {
      let folded: unknown;
      try {
        folded = foldMatchWithStoppage(m as never, cfg as never, lineups, evs.slice(0, i + 1), { strictFromSeq: i + 1 });
      } catch {
        break;
      }
      if (outcomeOf(m as never, folded as never) !== null) {
        if (!evs[i]!.type.startsWith("core.")) return evs.slice(0, i + 1).map((e) => ({ type: e.type, payload: e.payload }));
        break;
      }
    }
  }
  return null;
}

/** A full team sheet for both sides, as the organiser's sheet saves it (`append-event.test.ts`'s `seedSheets`): the sport's
 *  own catalog slots (`lineupFromCatalog`), each a real person in this org. With no sheet a cricket side has no batters to
 *  send in after a wicket, and the generator cannot play a chase to its last ball. */
async function seedTeamSheets(s: Scene): Promise<void> {
  for (const entrantId of [s.home, s.away]) {
    for (const slot of lineupFromCatalog(s.m.positions, entrantId).slots) {
      const [{ id: personId }] = await sql<{ id: string }[]>`
        insert into persons (org_id, full_name) values (${s.orgId}, ${`${slot.personId} ${randomUUID().slice(0, 4)}`}) returning id`;
      await sql`insert into entrant_members (entrant_id, person_id, org_id) values (${entrantId}, ${personId}, ${s.orgId})`;
      await sql`
        insert into lineups (fixture_id, entrant_id, person_id, org_id, slot, position_key, order_no, roles)
        values (${s.fixtureId}, ${entrantId}, ${personId}, ${s.orgId}, ${slot.slot}, ${slot.positionKey ?? null},
                ${slot.orderNo}, ${sql.json((slot.roles ?? []) as never)})`;
    }
  }
}

describe.skipIf(!HAS_DB)("R55 review M5 — correcting the DECIDING event succeeds in every sport (registry sweep)", () => {
  it("each sport, played to its first decision by the engine's own generator: the Correct of the deciding event is atomic and the board reads the engine's fold", async () => {
    const checked: string[] = [];
    const visited = await forEachSportAsync(async ({ module: m }) => {
      const s = await scene(m.key);
      await seedTeamSheets(s);
      const lineups = await withTenant(s.orgId, (tx) => loadLineupPair(tx, s.fixtureId, s.home, s.away));
      const stream = decidingStream(m, s.cfg, lineups);
      expect(stream, `${m.key}: the engine's generator reaches a decision`).not.toBeNull();
      let last: Awaited<ReturnType<typeof post>> | null = null;
      for (const e of stream!) last = await post(s, e.type, e.payload);
      expect(last!.outcome, `${m.key}: premise — the server read the stream as decided too`).not.toBeNull();
      const deciding = s.sent.at(-1)!;
      const before = await tip(s.fixtureId);
      const out = await correct(s, deciding.id, deciding.type, deciding.payload);
      await expectAtomicCorrect(s, before, deciding.id, out);
      const expected = await engineReading(s, [...drop(s.sent, deciding.id), { type: deciding.type, payload: deciding.payload }]);
      expect(expected.outcome, `${m.key}: premise — the corrected stream is decided`).not.toBeNull();
      expect(await storedReading(s), m.key).toEqual(expected);
      expect(out.outcome, m.key).toEqual(expected.outcome);
      checked.push(`${m.key}:${deciding.type}`);
    });
    expect(visited, "every registered sport visited").toBe(builtinModules.length);
    expect(checked.length, `deciding Corrects checked: ${checked.join(", ")}`).toBe(builtinModules.length);
  });
});

describe.skipIf(!HAS_DB)("R55 review M4 — a Correct while the match waits on its ending", () => {
  /** The sports whose declaration ends a match on a sanction: the engine's own list, never a typed one. */
  const DECLARING = (builtinModules as readonly AnySportModule[]).filter((m) => (m.sanctionEnding?.endLevels.length ?? 0) > 0);

  it("correcting the play BEFORE an ending sanction is refused ENDING_SANCTION_PENDING and writes nothing; correcting the sanction itself goes through", async () => {
    let checked = 0;
    for (const m of DECLARING) {
      const s = await scene(m.key);
      await post(s, "core.start");
      const lineups = await withTenant(s.orgId, (tx) => loadLineupPair(tx, s.fixtureId, s.home, s.away));
      const play = onePlayEvent(m, s.cfg, lineups, s.sent.map((e, i) => ({ ...e, seq: i + 1 })));
      expect(play, `${m.key}: a play event after the start`).not.toBeNull();
      const played = await post(s, play!.type, play!.payload);
      const decl = m.sanctionEnding!;
      const sanction = { by: s.home, level: decl.endLevels[0]! };
      const card = await post(s, decl.eventType, sanction);
      // The engine's own answer for the Correct's stream (`append-event.ts` folds it strict from the void's seq).
      const n = s.sent.length;
      const corrected = [
        ...s.sent.map((e, i) => ({ ...e, seq: i + 1 })),
        makeEnvelope(n + 1, { type: "core.void", payload: { event_id: played.event_id } }, played.event_id),
        makeEnvelope(n + 2, { type: play!.type, payload: play!.payload }),
      ];
      const engineCode = (() => {
        try {
          foldMatchWithStoppage(m as never, s.cfg as never, lineups, corrected, { strictFromSeq: n + 1 });
          return null;
        } catch (err) {
          if (err instanceof EngineError) return err.code;
          throw err;
        }
      })();
      expect(engineCode, `${m.key}: premise — the engine refuses play while the ending is owed`).toBe("ENDING_SANCTION_PENDING");

      const before = await rowsOf(s.fixtureId);
      const err = await correct(s, played.event_id, play!.type, play!.payload).then(
        () => null,
        (e: unknown) => e,
      );
      expect((err as { code?: string } | null)?.code, m.key).toBe(engineCode);
      expect((await rowsOf(s.fixtureId)).map((r) => r.id), `${m.key}: nothing written, the original still live`).toEqual(
        before.map((r) => r.id),
      );

      // The positive pair: the sanction itself is the newest event and corrects — it is still the one owing the ending.
      const tipNow = await tip(s.fixtureId);
      const out = await correct(s, card.event_id, decl.eventType, sanction);
      await expectAtomicCorrect(s, tipNow, card.event_id, out);
      checked++;
    }
    expect(checked, "declaring sports checked").toBe(DECLARING.length);
    expect(checked).toBeGreaterThan(0);
  });
});

describe.skipIf(!HAS_DB)("R55 review M4 — a Correct names an event of THIS fixture", () => {
  it("a real event of another fixture in the same division is refused at both doors, and neither ledger moves", async () => {
    const s = await scene("football");
    const [{ stage_id: stageId, division_id: divisionId }] = await sql<{ stage_id: string; division_id: string }[]>`
      select stage_id, division_id from fixtures where id = ${s.fixtureId}`;
    const [{ id: otherId }] = await sql<{ id: string }[]>`
      insert into fixtures (stage_id, division_id, round_no, seq_in_round, home_entrant_id, away_entrant_id)
      values (${stageId}, ${divisionId}, 2, 1, ${s.home}, ${s.away}) returning id`;
    const other: Scene = { ...s, fixtureId: otherId, sent: [] };
    await post(other, "core.start");
    const foreignGoal = await post(other, "football.goal", { by: s.home });
    await post(s, "core.start");
    await post(s, "football.goal", { by: s.home });
    const mine = await rowsOf(s.fixtureId);
    const theirs = await rowsOf(otherId);

    const viaScore = await correct(s, foreignGoal.event_id, "football.goal", { by: s.home, minute: 9 }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(viaScore, "scoreEvent's door refuses").toBeInstanceOf(HttpError);
    expect([(viaScore as HttpError).status, (viaScore as HttpError).code], "scoreEvent's door").toEqual([409, "UNDO_TARGET_MISSING"]);
    const viaAppend = await appendEvent(s.orgId, s.fixtureId, await tip(s.fixtureId), {
      type: "football.goal",
      payload: { by: s.home },
      replaces: foreignGoal.event_id,
    }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(viaAppend, "the append refuses").toBeInstanceOf(HttpError);
    expect([(viaAppend as HttpError).status, (viaAppend as HttpError).code], "the append's own check, under the lock").toEqual([
      409,
      "UNDO_TARGET_MISSING",
    ]);
    expect((await rowsOf(s.fixtureId)).map((r) => r.id)).toEqual(mine.map((r) => r.id));
    expect((await rowsOf(otherId)).map((r) => [r.id, r.voids_event_id])).toEqual(theirs.map((r) => [r.id, r.voids_event_id]));
  });
});

describe.skipIf(!HAS_DB)("R55 review M4 — ONE Correct, ONE push and ONE notify", () => {
  /** The fixture's own score pushes the spy was handed: `fixture:<id>` messages with reason "event". */
  const scorePushes = (fixtureId: string) =>
    broadcast.mock.calls
      .flatMap(([messages]) => messages)
      .filter((msg) => msg.topic === `fixture:${fixtureId}` && (msg.payload as { reason?: string }).reason === "event").length;
  /** Every push goes out once the public cache delete settles, and never later than this bound (scoring.ts, R10 I1).
   *  Postgres folds IDENTICAL notifies of one transaction into one, so the notify count witnesses one per written row
   *  (each names its own seq), not a repeated call. */
  const settle = () => new Promise((r) => setTimeout(r, PUSH_AFTER_DELETE_BOUND_MS + 100));

  it("a Correct is announced once on each channel; an undo then a re-record is announced twice (the positive pair)", async () => {
    const s = await scene("football");
    const notified: string[] = [];
    const listener = await sql.listen("fixture_events", (payload: string) => {
      const p = JSON.parse(payload) as { fixtureId?: string };
      if (p.fixtureId === s.fixtureId) notified.push(payload);
    });
    try {
      await post(s, "core.start");
      const goal = await post(s, "football.goal", { by: s.home });
      await settle();
      broadcast.mockClear();
      notified.length = 0;

      await correct(s, goal.event_id, "football.goal", { by: s.home, minute: 4 });
      await settle();
      expect(scorePushes(s.fixtureId), "one realtime push for the Correct").toBe(1);
      expect(notified, "one fixture_events notify for the Correct").toHaveLength(1);

      broadcast.mockClear();
      notified.length = 0;
      const tipNow = await tip(s.fixtureId);
      const replacement = (await rowsOf(s.fixtureId)).find((r) => r.seq === tipNow)!;
      await post(s, "core.void", { event_id: replacement.id });
      await post(s, "football.goal", { by: s.home });
      await settle();
      expect(scorePushes(s.fixtureId), "two writes, two pushes: the count above is a witness").toBe(2);
      expect(notified).toHaveLength(2);
    } finally {
      await listener.unlisten();
    }
  });
});
