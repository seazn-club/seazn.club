// W7a app PR B Task 2 (engine 12.0.0, X-AM-11; RB7-T5), widened by Task 9: the app's own Time guard (engine-db/append-event.ts,
// `timeCallRefusalReason`, BEFORE the fold, so nothing is written) offers a Time only on a fixture of an americano or mexicano stage
// whose cfg the ENGINE admits a Time on (`timeCallAdmitted`: the stage layer flags a timed session's cfg `timed`, fixture-cfg.ts), once the
// match is under way. Its reasons: `not_americano` (any other stage), `game_out` (a session that plays each game out), `not_in_play` (not
// started); a match past play is the engine's to refuse, translated (`time_called` for a second Time).
//
// The offered set is DERIVED from the engine's declarations (R26: `americano` declared), never typed. Per sport, a league fixture, a
// game-out americano fixture, a scheduled timed fixture and a time-called one are each sent a Time through the real scoring door.
//
// The translation (append-event's fold catch, `timeCalledRefusal`): with the app guard bypassed (a toggled `vi.mock` of the policy
// module - the only way past it), the engine's own refusal of a Time on an unflagged match still reaches the organiser as the app's 422
// in their language (RB7-R4); and a Time rigged by SQL into a timed league ledger makes the next rally answer `time_called`.
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const guard = vi.hoisted(() => ({ bypass: false }));
vi.mock("@/lib/time-called-policy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/time-called-policy")>();
  return { ...actual, timeCallRefusalReason: (ctx: Parameters<typeof actual.timeCallRefusalReason>[0]) => (guard.bypass ? null : actual.timeCallRefusalReason(ctx)) };
});

import { builtinModules } from "@seazn/engine/sports";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { scoringErrorText } from "@/lib/scoring-vocab";
import { randomUUID } from "node:crypto";
import { log } from "@/server/logger";
import { declaredVariant, seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { withSchemaDefaults } from "@/server/engine-db/fixture-cfg";
import { TIME_CALLED_EVENT, TIME_CALLED_NOT_OFFERED, timeCallRefusalReason } from "@/lib/time-called-policy";
import { scoreEvent } from "../scoring";

const HAS_DB = !!process.env.DATABASE_URL;
const START = { type: "core.start", payload: {} };

afterEach(() => {
  guard.bypass = false;
  vi.restoreAllMocks();
});
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const OFFERED = builtinModules.filter((m) => m.americano !== undefined).map((m) => m.key);
const DICTS: Record<Locale, Dict> = { en, es, fr, nl } as Record<Locale, Dict>;
const SERVER = "SERVER ENGLISH SENTENCE that must never reach the organiser";

/** The sport's variant a stage of `kind` can play: generic's americano needs its score mode (RB7-S5); every other sport its first. */
const variantOf = (sport: string): string =>
  declaredVariant(sport, sport === "generic" ? "score" : Object.keys(builtinModules.find((m) => m.key === sport)!.variants)[0]!);

async function rowsOf(fixtureId: string): Promise<string[]> {
  return (await sql<{ type: string }[]>`select type from score_events where fixture_id = ${fixtureId} order by seq`).map((r) => r.type);
}
async function statusOf(fixtureId: string): Promise<string> {
  const [f] = await sql<{ status: string }[]>`select status from fixtures where id = ${fixtureId}`;
  return f!.status;
}
async function refusalOf(p: Promise<unknown>): Promise<HttpError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return e;
    throw e;
  }
  throw new Error("the Time was accepted");
}
const AMERICANO = (timed: boolean) => ({
  entrants: 8,
  stageConfig: { mode: "americano", courtCount: 2, rounds: 3, ...(timed ? { matchLength: "timed", roundMinutes: 12 } : {}) },
});

describe("RB7-T5 the app's Time guard (pure)", () => {
  // A module and a cfg are the engine's own: badminton's declared points entry, with and without the stage layer's flag.
  const badminton = builtinModules.find((m) => m.key === "badminton")!;
  const cfg = { ...(badminton.variants as Record<string, Record<string, unknown>>)[Object.keys(badminton.variants)[0]!]! };
  const ctx = (over: Partial<Parameters<typeof timeCallRefusalReason>[0]>) =>
    timeCallRefusalReason({ stageKind: "americano", module: badminton as never, cfg: { ...cfg, timed: true }, fixtureStatus: "in_play", ...over });

  it("RB7-T5 each clause answers its own reason, in order; an in-play timed americano match is offered a Time", () => {
    const cases: [string, Parameters<typeof ctx>[0], string | null][] = [
      ["offered", {}, null],
      ["a league", { stageKind: "league" }, "not_americano"],
      ["no stage", { stageKind: null }, "not_americano"],
      ["a game-out cfg (no flag)", { cfg }, "game_out"],
      ["a flag the engine does not read as timed", { cfg: { ...cfg, timed: "yes" } }, "game_out"],
      ["scheduled", { fixtureStatus: "scheduled" }, "not_in_play"],
      // a match past play is the engine's (its named reason, translated): the guard waves it through
      ["decided", { fixtureStatus: "decided" }, null],
      ["abandoned", { fixtureStatus: "abandoned" }, null],
      // order: the stage first, then the round format, then the match's phase
      ["a scheduled league", { stageKind: "league", fixtureStatus: "scheduled", cfg }, "not_americano"],
      ["a scheduled game-out match", { fixtureStatus: "scheduled", cfg }, "game_out"],
    ];
    let checked = 0;
    for (const [name, over, want] of cases) {
      expect(ctx(over), name).toBe(want);
      checked++;
    }
    expect(checked).toBe(10);
  });
});

describe("RB7-T5 the app's Time guard", () => {
  it.skipIf(!HAS_DB)("RB7-T5 core.time_called is refused TIME_CALLED_NOT_OFFERED outside a timed americano", async () => {
    expect(OFFERED.length, "anti-vacuity: the sports 12.0.0 lets hold a Time").toBe(5);
    let checked = 0;
    for (const sport of OFFERED) {
      const variant = variantOf(sport);
      const league = await seedBracket({ sport, variant, stageKind: "league", entrants: 4 });
      const gameOut = await seedBracket({ sport, variant, stageKind: "americano", ...AMERICANO(false) });
      const timed = await seedBracket({ sport, variant, stageKind: "americano", ...AMERICANO(true) });
      expect(timed.fixtureIds.length, `${sport}: premise, four courts to write on`).toBeGreaterThanOrEqual(4);
      const homeOf = async (fixtureId: string) =>
        (await sql<{ home: string }[]>`select home_entrant_id as home from fixtures where id = ${fixtureId}`)[0]!.home;
      // [what, its auth, fixture, the events before the Time, the reason]. Review m5: the two legs deviation 1 hands to the engine - an
      // abandoned court (WRONG_PHASE {abandoned}) and a forfeited one (ALREADY_DECIDED) - each answered by the fold, translated.
      const cases: [string, typeof league.auth, string, { type: string; payload: unknown }[], string][] = [
        ["league", league.auth, league.fixtureIds[0]!, [START], "not_americano"],
        ["game-out americano", gameOut.auth, gameOut.fixtureIds[0]!, [START], "game_out"],
        ["scheduled timed americano", timed.auth, timed.fixtureIds[0]!, [], "not_in_play"],
        ["a second Time", timed.auth, timed.fixtureIds[1]!, [START, { type: TIME_CALLED_EVENT, payload: {} }], "time_called"],
        ["an abandoned timed americano", timed.auth, timed.fixtureIds[2]!, [START, { type: "core.abandon", payload: { reason: "rain" } }], "not_in_play"],
        [
          "a forfeited timed americano",
          timed.auth,
          timed.fixtureIds[3]!,
          [START, { type: "core.forfeit", payload: { by: await homeOf(timed.fixtureIds[3]!), reason: "disqualified" } }],
          "already_decided",
        ],
      ];
      const FOLD = new Set(["a second Time", "an abandoned timed americano", "a forfeited timed americano"]);
      for (const [what, auth, fixtureId, before, reason] of cases) {
        const at = `${sport} ${what}`;
        let seq = 0;
        for (const ev of before) seq = (await scoreEvent(auth, fixtureId, { expected_seq: seq, type: ev.type, payload: ev.payload } as never)).seq;
        const status = await statusOf(fixtureId);
        if (what.startsWith("an abandoned")) expect(status, `${at}: premise`).toBe("abandoned");
        if (what.startsWith("a forfeited")) expect(status, `${at}: premise`).toBe("forfeited");
        const byFoldWanted = FOLD.has(what);
        const warn = vi.spyOn(log, "warn");
        const err = await refusalOf(scoreEvent(auth, fixtureId, { expected_seq: seq, type: TIME_CALLED_EVENT, payload: {} }));
        expect([err.status, err.code, err.extra], at).toEqual([422, TIME_CALLED_NOT_OFFERED, { fixtureId, reason }]);
        // Who refused: the app guard (before the fold, nothing folded) for its three reasons; the engine's fold for a second Time, an
        // abandoned court and a forfeited one.
        const byFold = warn.mock.calls.some(([, msg]) => msg === "scoring event refused");
        warn.mockRestore();
        expect(byFold, `${at}: refused by the ${byFoldWanted ? "fold" : "app guard, before the fold"}`).toBe(byFoldWanted);
        expect(await rowsOf(fixtureId), `${at}: score_events unchanged`).toEqual(before.map((ev) => ev.type));
        expect(await statusOf(fixtureId), `${at}: status unchanged`).toBe(status);
        checked++;
      }
    }
    expect(checked, "six cases x five sports").toBe(30);
  }, 600_000);

  it.skipIf(!HAS_DB)("RB7-T5 the session is the one source of timed: a division's stray timed opens no Time, a timed session over a JSON-null division holds one", async () => {
    // Task 9 fix round 1, I1 (controller ruling): the division doors store what the sport's schema admits, `timed: true` included; the
    // stage layer strips it from every cfg but a timed session's. m7: a timed session whose division config is JSON-null still gets it.
    let checked = 0;
    const unsupported: string[] = [];
    for (const sport of OFFERED) {
      const variant = variantOf(sport);
      const m = builtinModules.find((x) => x.key === sport)!;
      const variantCfg = (m.variants as Record<string, Record<string, unknown>>)[variant]!;
      // A game-out session in a division that stores `timed: true`: refused `game_out` by the app guard, nothing written.
      const gameOut = await seedBracket({ sport, variant, stageKind: "americano", ...AMERICANO(false), divisionConfig: { ...variantCfg, timed: true } });
      const [div] = await sql<{ timed: unknown }[]>`select config->'timed' as timed from divisions where id = ${gameOut.divisionId}`;
      expect(div!.timed, `${sport}: premise, the division stores timed: true`).toBe(true);
      const g = gameOut.fixtureIds[0]!;
      await scoreEvent(gameOut.auth, g, { expected_seq: 0, type: "core.start", payload: {} });
      const [snap] = await sql<{ timed: unknown }[]>`select config_snapshot->'timed' as timed from fixtures where id = ${g}`;
      expect(snap!.timed, `${sport}: the frozen cfg holds no flag`).toBeNull();
      const warn = vi.spyOn(log, "warn");
      const err = await refusalOf(scoreEvent(gameOut.auth, g, { expected_seq: 1, type: TIME_CALLED_EVENT, payload: {} }));
      expect([err.status, err.code, err.extra], `${sport} game out over a timed division`).toEqual([422, TIME_CALLED_NOT_OFFERED, { fixtureId: g, reason: "game_out" }]);
      expect(warn.mock.calls.some(([, msg]) => msg === "scoring event refused"), `${sport}: refused by the app guard, before the fold`).toBe(false);
      warn.mockRestore();
      expect(await rowsOf(g), `${sport}: nothing written`).toEqual(["core.start"]);
      checked++;

      // A timed session whose division config is JSON-null and whose stage sets no rules: the cfg composes to null, and the flag is set.
      const timed = await seedBracket({ sport, variant, stageKind: "americano", ...AMERICANO(true) });
      const nulled = await sql`update divisions set config = 'null'::jsonb where id = ${timed.divisionId}`;
      const bare = await sql`update stages set config = config - 'rules' where id = ${timed.stageId}`;
      expect([nulled.count, bare.count], `${sport}: premise, rigged`).toEqual([1, 1]);
      const t = timed.fixtureIds[0]!;
      await scoreEvent(timed.auth, t, { expected_seq: 0, type: "core.start", payload: {} });
      const [frozen] = await sql<{ cfg: unknown }[]>`select config_snapshot as cfg from fixtures where id = ${t}`;
      expect(frozen!.cfg, `${sport}: the frozen cfg is the flag alone`).toEqual({ timed: true });
      // The engine's own declaration of the cfgs its points entry reads: generic's schema defaults are `win_loss`, which RB7-S5 never
      // lets host an americano (its doors refuse it), so generic over a null division offers no Time whatever the flag says.
      if (m.americano!.admits?.(withSchemaDefaults(m as never, frozen!.cfg) as never) === false) {
        await refusalOf(scoreEvent(timed.auth, t, { expected_seq: 1, type: TIME_CALLED_EVENT, payload: {} }));
        expect(await rowsOf(t), `${sport}: nothing written`).toEqual(["core.start"]);
        unsupported.push(sport);
      } else {
        await scoreEvent(timed.auth, t, { expected_seq: 1, type: TIME_CALLED_EVENT, payload: {} });
        expect(await rowsOf(t), `${sport} timed over a null division: the Time is admitted`).toEqual(["core.start", TIME_CALLED_EVENT]);
        expect(await statusOf(t), `${sport}: decided at Time`).toBe("decided");
      }
      checked++;
    }
    expect(checked, "two legs x five sports").toBe(10);
    expect(unsupported, "only generic's null cfg is one its points entry does not read").toEqual(["generic"]);
  }, 600_000);

  it.skipIf(!HAS_DB)("RB7-T5 RB7-R4 with the app guard bypassed, the engine's refusal on an unflagged match still reaches the organiser translated", async () => {
    // The engine refuses a Time on a cfg it does not read as timed (INVALID_EVENT `time_called_not_timed`); the fold's catch says it as
    // the app's 422 TIME_CALLED_NOT_OFFERED `not_timed`, and every locale's surface reads it from the code, never the server's English.
    // The log spy proves the refusal came from the FOLD (the guard, bypassed, said nothing).
    let checked = 0;
    for (const sport of OFFERED) {
      const s = await seedBracket({ sport, variant: variantOf(sport), stageKind: "americano", ...AMERICANO(false) });
      const fixtureId = s.fixtureIds[0]!;
      await scoreEvent(s.auth, fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
      guard.bypass = true;
      const warn = vi.spyOn(log, "warn");
      const err = await refusalOf(scoreEvent(s.auth, fixtureId, { expected_seq: 1, type: TIME_CALLED_EVENT, payload: {} }));
      guard.bypass = false;
      expect([err.status, err.code, err.extra], sport).toEqual([422, TIME_CALLED_NOT_OFFERED, { fixtureId, reason: "not_timed" }]);
      expect(warn.mock.calls.some(([, msg]) => msg === "scoring event refused"), `${sport}: refused by the fold`).toBe(true);
      expect(await rowsOf(fixtureId), `${sport}: nothing written`).toEqual(["core.start"]);
      for (const locale of LOCALES) {
        const m = (key: MessageKey, vars?: Record<string, string | number>) => t(DICTS[locale], key, vars);
        const said = scoringErrorText(err.code, SERVER, m, "scorepad.rejection.fallback", err.extra ?? null, locale);
        expect(said, `${sport} ${locale}`).toBe(t(DICTS[locale], "americano.err.TIME_CALLED_NOT_OFFERED.not_timed" as MessageKey));
        expect(said, `${sport} ${locale}: echoed the server`).not.toContain(SERVER);
      }
      warn.mockRestore();
      checked++;
    }
    expect(checked).toBe(5);
  }, 600_000);
});

describe("RB7-T5 the app's Time translation", () => {
  it.skipIf(!HAS_DB)("RB7-T5 on a cfg the engine reads as timed, the app guard still refuses the Time, and a write after a stored Time answers TIME_CALLED_NOT_OFFERED time_called", async () => {
    const s = await seedBracket({ sport: "badminton", variant: variantOf("badminton"), stageKind: "league", entrants: 2 });
    const fixtureId = s.fixtureIds[0]!;
    const [fx] = await sql<{ home: string; away: string }[]>`select home_entrant_id as home, away_entrant_id as away from fixtures where id = ${fixtureId}`;
    await scoreEvent(s.auth, fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
    // Rigged by SQL (Task 9 fix round 1, I1): no door or division can flag a league's cfg timed any more - the stage layer strips it.
    await sql`update fixtures set config_snapshot = config_snapshot || ${sql.json({ timed: true })} where id = ${fixtureId}`;
    const [snap] = await sql<{ timed: unknown }[]>`select config_snapshot->'timed' as timed from fixtures where id = ${fixtureId}`;
    expect(snap!.timed, "premise: the frozen cfg is the timed one the engine admits a Time on").toBe(true);
    let seq = 1;
    for (const wonBy of [fx!.home, fx!.home, fx!.away]) await scoreEvent(s.auth, fixtureId, { expected_seq: seq++, type: "badminton.rally", payload: { wonBy } });
    const refusal = async (type: string, payload: unknown): Promise<HttpError> => {
      try {
        await scoreEvent(s.auth, fixtureId, { expected_seq: seq, type, payload });
      } catch (e) {
        if (e instanceof HttpError) return e;
        throw e;
      }
      throw new Error(`${type} was accepted`);
    };
    // The engine would admit this Time (timed cfg, in play, undecided): only the app's guard refuses it.
    const guard = await refusal(TIME_CALLED_EVENT, {});
    expect([guard.status, guard.code, guard.extra]).toEqual([422, TIME_CALLED_NOT_OFFERED, { fixtureId, reason: "not_americano" }]);
    // The Time rigged by SQL (as `insertLegacyEvents` rigs an older build's rows), then the next rally.
    await sql`insert into score_events (id, fixture_id, seq, type, payload, recorded_at)
              values (${randomUUID()}, ${fixtureId}, ${seq + 1}, ${TIME_CALLED_EVENT}, ${sql.json({})}, now())`;
    seq++;
    const after = await refusal("badminton.rally", { wonBy: fx!.home });
    expect([after.status, after.code, after.extra], "the engine's ALREADY_DECIDED time_called_final, translated").toEqual([422, TIME_CALLED_NOT_OFFERED, { fixtureId, reason: "time_called" }]);
    expect(await rowsOf(fixtureId), "nothing written after the Time").toEqual(["core.start", "badminton.rally", "badminton.rally", "badminton.rally", TIME_CALLED_EVENT]);
  });
});
