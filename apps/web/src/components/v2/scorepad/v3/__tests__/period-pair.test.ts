// v3/__tests__/period-pair.test.ts — R6/task C, and the wave's own evidence.
//
// EVERY assertion here that could be made against a hand-written fixture is
// made against the REAL kernel instead: states come out of `foldMatch(hockey |
// icehockey, ...)`, payloads go back into `apply(..., {strict: true})`, and the
// two lists this skin family restates from the engine (fidelity bands, offence
// vocabularies) are compared to the module's own `padSpec`. `apps/web` vitest is
// `environment: "node"` with no DOM, so a builder test that stopped there would
// prove the builder and nothing else — which is exactly how this programme has
// shipped a declared-but-inert seam six times.
//
// The headline is section 1: BOTH SKINS DECLARE `clock()`, which is the single
// switch that mounts `PadClockBar` and turns on `at` stamping. Before this wave
// nothing in the product declared it.

import { describe, it, expect } from "vitest";
import { AttemptOutcome } from "@seazn/engine/core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resolvePositions, type AnySportModule, type PadSpec } from "@seazn/engine/sport";
import { initSquads } from "@seazn/engine/core";
import { makeEnvelope } from "@seazn/engine/testkit";
import { CLOCK_NUDGE_SECONDS, adjustClock, initClock, startClock, reseatClock, elapsedOf, stampOf, latestClockAnchor, reconcileClock } from "../clock";
import { interpolate } from "@/lib/i18n-runtime";
import uiEn from "@/dictionaries/en/ui.json";
import { buildTopRibbon, dockFor, isPartialDockAnswer, softCommitPlan, stampFor } from "../pad-host";
import { withSideWords } from "../side-words";
import { answerStep, backStep, currentStep, initialSheetState, resolveInitial } from "../guided-sheet";
import type { GuidedSheetState } from "../guided-sheet";
import type { GuidedSheetSpec, GuidedSheetStep, SheetNumberStep, PadHostView, SwapSlot, TileSpec } from "../types";
import { SPORT_PALETTES, SPORT_TONES } from "../sport-theme";
import { hockeySkinV3, hockeySpec } from "../skins/hockey";
import { icehockeySkinV3, icehockeySpec } from "../skins/icehockey";
import {
  bandsOf,
  buildClock,
  CAPTAIN_ROLE,
  eventTypesOf,
  isPlayPhaseToken,
  boxOf,
  releasableBox,
  SWAP_TYPE,
  type PeriodSkinSpec,
} from "../skins/period-shared";
import {
  PERIOD_MODULES,
  appendVerdict,
  decidedShootout,
  foldPeriod,
  foldedPhases,
  hockey,
  icehockey,
  lineupsFor,
  nextAdvanceOf,
  periodCfg,
  phaseVerdict,
  probePayload,
  shippedVariantCfgs,
  shootoutCfgOf,
  summaryOf,
  type PeriodStateLike,
  type Spec,
} from "./_period-fold";

const T = (key: string, vars?: Record<string, string | number>): string =>
  vars === undefined ? key : `${key}(${Object.keys(vars).sort().join(",")})`;

type SkinFactory = (t: typeof T) => ReturnType<typeof hockeySkinV3>;

interface Sport {
  readonly key: "hockey" | "icehockey";
  readonly module: AnySportModule;
  readonly factory: SkinFactory;
  readonly spec: PeriodSkinSpec;
  readonly reasons: readonly string[];
}

const SPORTS: readonly Sport[] = [
  { key: "hockey", module: hockey as AnySportModule, factory: hockeySkinV3, spec: hockeySpec, reasons: hockeySpec.rules.suspensionReasons },
  {
    key: "icehockey",
    module: icehockey as AnySportModule,
    factory: icehockeySkinV3,
    spec: icehockeySpec,
    reasons: icehockeySpec.rules.suspensionReasons,
  },
];

/** A view exactly as `pad-host.tsx` builds it: the fold's own state and the
 *  module's own summary, never a hand-shaped stand-in for either. */
function viewFor(sport: Sport, cfg: unknown, state: PeriodStateLike, band = 3): PadHostView {
  const lineups = lineupsFor(sport.module, cfg);
  // EXACTLY the host's own fallback: `state.squads` when the fold populates it,
  // `initSquads(lineups)` otherwise — never a hand-shaped squad.
  const squads = (state.squads ?? initSquads(lineups)) as PadHostView["squads"];
  const names: Record<string, string> = {};
  for (const side of ["home", "away"] as const) {
    for (const member of squads[side].members) names[member.personId] = `Name ${member.personId}`;
  }
  return {
    cfg,
    state,
    summary: summaryOf(sport.module, state),
    phase: state.phase === "pre" ? "pre" : "live",
    band: band as PadHostView["band"],
    entitlements: {},
    personNames: names,
    squads,
    events: [],
    contextOverrides: {},
    stageKind: null,
    canOrganise: true,
    entrantNames: {},
  };
}

/** The same view in a match whose clock has been started, as its ledger says: the strip counts a card down only there (`boxOf`). */
function timedViewFor(sport: Sport, cfg: unknown, state: PeriodStateLike): PadHostView {
  const started = { type: `${sport.key}.clock`, payload: { running: true, at: { period: firstPlayPhase(sport, cfg), elapsed: 0 } } };
  return { ...viewFor(sport, cfg, state), events: [makeEnvelope(1, started)] };
}

/** Walk the period ladder to a live phase, so every builder is exercised in the
 *  phase a scorer actually uses. */
function livePhaseState(sport: Sport, cfg: unknown, extra: Spec[] = []): PeriodStateLike {
  return foldPeriod(sport.module, cfg, [["core.start"], ...extra]);
}

function tileEvent(tiles: readonly TileSpec[], id: string): { type: string; payload: Record<string, unknown> } {
  const tile = tiles.find((t2) => t2.id === id);
  expect(tile, `no tile "${id}"`).toBeDefined();
  const action = tile!.action;
  expect("event" in action, `tile "${id}" is not a direct-event tile`).toBe(true);
  return (action as { event: { type: string; payload: Record<string, unknown> } }).event;
}

/**
 * W2d T18 — what the pad actually SENDS for one tap. Ordinarily the tap's own payload; but a tap whose dock asks a
 * REQUIRED question (`softCommitPlan` → "choose": a hockey goal's type) sends nothing until it is answered, and then
 * sends one of the answered payloads. So "the fold accepts what the pad emits" is judged on every one of those —
 * never on the bare tap, which the host does not queue. Never empty: a "choose" dock has at least one answer
 * (`softCommitPlan` refuses one without).
 */
function padSends(sport: Sport, view: PadHostView, type: string, payload: Record<string, unknown>): Record<string, unknown>[] {
  const dock = dockFor(sport.factory(T), type, view, payload);
  if (softCommitPlan(dock, payload) !== "choose") return [payload];
  return dock!.chips.map((chip) => chip.mutate(payload));
}

// ---------------------------------------------------------------------------
// 1. THE HEADLINE — `clock()` is declared, so `PadClockBar` is reachable
// ---------------------------------------------------------------------------

describe("R6 headline: both skins declare clock(), which is what makes PadClockBar reachable at all", () => {
  for (const sport of SPORTS) {
    describe(sport.key, () => {
      const cfg = periodCfg(sport.module);

      it("declares the method — the ONE switch that mounts the bar and turns on `at` stamping", () => {
        const skin = sport.factory(T);
        expect(typeof skin.clock).toBe("function");
      });

      it("returns a spec naming the ENGINE phase once play has started, and the host seats a clock from it", () => {
        const state = livePhaseState(sport, cfg);
        const view = viewFor(sport, cfg, state);
        const spec = sport.factory(T).clock!(view);
        expect(spec, "a live pad with no clock spec leaves PadClockBar unmounted").not.toBeNull();
        expect(spec!.period).toBe(state.phase);
        // The chassis's own reconciliation: a non-null spec IS a mounted bar.
        expect(reseatClock(null, spec)).not.toBeNull();
      });

      it("returns null before the first whistle and after the last, so the bar is absent where a clock would be a lie", () => {
        const pre = foldPeriod(sport.module, cfg, []);
        expect(sport.factory(T).clock!(viewFor(sport, cfg, pre))).toBeNull();
        expect(reseatClock(initClock("P1"), null)).toBeNull();

        const decided = foldedPhases(sport.module).find((row) => row.phase === "done");
        expect(decided, "no folded recipe reaches a decided match").toBeDefined();
        expect(sport.factory(T).clock!(viewFor(sport, cfg, decided!.state))).toBeNull();
      });

      it("re-seats on the WHISTLE — a new period resets the origin, the same one does not", () => {
        const first = livePhaseState(sport, cfg);
        const firstSpec = buildClock(viewFor(sport, cfg, first))!;
        const seated = startClock(initClock(firstSpec.period, firstSpec.seed ?? 0), 1_000);
        // Same period, later render: the host keeps the RUNNING clock by
        // reference. Re-seeding here would drag it back to the last event.
        expect(reseatClock(seated, firstSpec)).toBe(seated);

        const next = nextAdvanceOf(sport.module, first);
        if (next !== null && next !== "FT") {
          const after = livePhaseState(sport, cfg, [[`${sport.key}.period.advance`, { to: next }]]);
          const nextSpec = buildClock(viewFor(sport, cfg, after))!;
          expect(nextSpec.period).toBe(next);
          const reseated = reseatClock(seated, nextSpec)!;
          expect(reseated).not.toBe(seated);
          expect(reseated.runningSince, "a fresh period must seat PAUSED").toBeNull();
        }
      });

      // Owner, 2026-11-18. The clock is the MATCH's (property 7), as football's is: the stream overlay already reads
      // the ledger's newest clock event, so a pad that held its own would show Paused after a reload while the
      // picture on air kept running.
      it("a pad mounted mid-period FOLLOWS the ledger's running clock event — a reload does not read Paused", () => {
        const state = livePhaseState(sport, cfg);
        const spec = sport.factory(T).clock!(viewFor(sport, cfg, state))!;
        expect(spec.shared, "the period pair's clock is shared").toBe(true);
        const startedAt = Date.parse("2026-11-18T10:00:00.000Z");
        const ledger = [
          { id: "c1", seq: 2, type: `${sport.key}.clock`, payload: { at: { period: spec.period, elapsed: 30 }, running: true }, recordedAt: new Date(startedAt).toISOString() },
        ];
        const anchor = latestClockAnchor(ledger, `${sport.key}.clock`, new Set());
        const mounted = reconcileClock(null, spec, anchor, 0)!;
        expect(mounted.runningSince, "running, from the anchor's own moment").toBe(startedAt);
        expect(elapsedOf(mounted, startedAt + 45_000)).toBe(75);
        // The pair: the newest event a Pause — the reloaded pad holds it.
        const paused = latestClockAnchor(
          [...ledger, { id: "c2", seq: 3, type: `${sport.key}.clock`, payload: { at: { period: spec.period, elapsed: 50 }, running: false }, recordedAt: new Date(startedAt + 20_000).toISOString() }],
          `${sport.key}.clock`,
          new Set(),
        );
        const held = reconcileClock(null, spec, paused, 0)!;
        expect(held.runningSince).toBeNull();
        expect(elapsedOf(held, startedAt + 600_000)).toBe(50);
        // …and with no clock event at all, the pad seats as before: paused, at the fold's seed.
        expect(reconcileClock(null, spec, null, 0)!.runningSince).toBeNull();
      });

      it("seeds from the fold's own last stamp, and IGNORES one left over from a phase the match has left", () => {
        const stamped = livePhaseState(sport, cfg, [
          [`${sport.key}.goal`, { by: "H", at: { period: firstPlayPhase(sport, cfg), elapsed: 421 } }],
        ]);
        expect(buildClock(viewFor(sport, cfg, stamped))).toEqual({
          period: firstPlayPhase(sport, cfg),
          seed: 421,
          shared: true,
        });

        const next = nextAdvanceOf(sport.module, stamped);
        if (next !== null && next !== "FT") {
          const afterWhistle = foldPeriod(sport.module, cfg, [
            ["core.start"],
            [`${sport.key}.goal`, { by: "H", at: { period: firstPlayPhase(sport, cfg), elapsed: 421 } }],
            [`${sport.key}.period.advance`, { to: next }],
          ]);
          // `state.asOf` still names the PREVIOUS period here; seeding from it
          // would start the new period 421 seconds in.
          expect(buildClock(viewFor(sport, cfg, afterWhistle))).toEqual({ period: next, shared: true });
        }
      });

      it("END TO END: the goal tile, stamped by the host's own gateway, folds and sets state.asOf", () => {
        const state = livePhaseState(sport, cfg);
        const view = viewFor(sport, cfg, state);
        const skin = sport.factory(T);
        const spec = skin.clock!(view)!;
        const clock = startClock(initClock(spec.period, spec.seed ?? 0), 1_000);

        const goal = tileEvent(skin.tiles(view), "goal-home");
        const stamped = stampFor(sport.module, goal.type, goal.payload, clock, 1_000 + 761_000) as Record<string, unknown>;
        expect(stamped.at).toEqual({ period: state.phase, elapsed: 761 });

        const folded = foldPeriod(sport.module, cfg, [["core.start"], [goal.type, stamped]]);
        expect(folded.asOf).toEqual({ period: state.phase, elapsed: 761 });
        // …and the pad then reads its own stamp back as the next seed.
        expect(buildClock(viewFor(sport, cfg, folded))).toEqual({ period: state.phase, seed: 761, shared: true });
      });

      it("A PAUSED clock still stamps — in a stop-clock sport the whistle time IS the game time", () => {
        const state = livePhaseState(sport, cfg);
        const paused = initClock(String(state.phase), 300);
        expect(elapsedOf(paused, 9_999_999)).toBe(300);
        const goal = tileEvent(sport.factory(T).tiles(viewFor(sport, cfg, state)), "goal-away");
        const stamped = stampFor(sport.module, goal.type, goal.payload, paused, 9_999_999) as Record<string, unknown>;
        expect(stamped.at).toEqual({ period: state.phase, elapsed: 300 });
      });

      it("THE POWER-PLAY COUNTDOWN, dead before this wave: a stamped card gets an expiresAt the strip can read", () => {
        const phase = firstPlayPhase(sport, cfg);
        const classKey = Object.keys(
          (periodCfg(sport.module) as { suspensions: { classes: Record<string, unknown> } }).suspensions.classes,
        )[0]!;
        const timed = foldPeriod(sport.module, cfg, [
          ["core.start"],
          [
            `${sport.key}.suspension.start`,
            { by: "H", person: "H-p2", class: classKey, at: { period: phase, elapsed: 60 } },
          ],
        ]);
        const suspensions = timed.suspensions as { expiresAt?: unknown }[];
        expect(suspensions).toHaveLength(1);
        // `expiresAt` derives from the event's OWN `at`. No stamp, no expiry —
        // which is exactly why this was inert until a skin declared a clock.
        expect(suspensions[0]!.expiresAt).toBeDefined();

        const strip = sport.factory(T).scorebug(timedViewFor(sport, cfg, timed)).strip;
        const box = strip.find((item) => item.id === "box");
        expect(box, "a running suspension must reach the strip").toBeDefined();
        expect(box!.value).toMatch(/^\d+:\d{2}$/);

        const unstamped = foldPeriod(sport.module, cfg, [
          ["core.start"],
          [`${sport.key}.suspension.start`, { by: "H", person: "H-p2", class: classKey }],
        ]);
        expect((unstamped.suspensions as { expiresAt?: unknown }[])[0]!.expiresAt).toBeUndefined();
        // CORRECTED, R6 fix pass 2 gap 3. This used to assert the box item was
        // ABSENT — "an UNSTAMPED card must not invent a countdown" — and read
        // the absence of the whole row as proof of the absence of a number.
        // Those are different claims: the player was still off, the strength
        // chip beside it still said so, and the band said nothing about who.
        // The invariant this test was written to protect is the one asserted
        // now: no NUMBER without an expiry. The row itself is owed either way.
        const unstampedBox = sport
          .factory(T)
          .scorebug(viewFor(sport, cfg, unstamped))
          .strip.find((item) => item.id === "box");
        expect(unstampedBox, "an unstamped card left the band silent").toBeDefined();
        expect(unstampedBox!.value, "an UNSTAMPED card must not invent a countdown").not.toMatch(/\d+:\d{2}/);
        expect(unstampedBox!.value).toBe(`pad.${sport.key}.class.${classKey}`);
      });
    });
  }
});

/** The first phase the kernel enters after `core.start`, read back off a real
 *  fold rather than assumed to be "P1" or "Q1". */
function firstPlayPhase(sport: Sport, cfg: unknown): string {
  return String(foldPeriod(sport.module, cfg, [["core.start"]]).phase);
}

/** The cfg's own first declared suspension class — never hardcoded, since
 *  hockey (green/yellow/red) and ice hockey (minor/bench_minor/…) share no
 *  class name at all. */
function firstClassOf(cfg: unknown): string {
  return Object.keys((cfg as { suspensions: { classes: Record<string, unknown> } }).suspensions.classes)[0]!;
}

const APPEND_T0 = 1_700_000_000_000;

// ---------------------------------------------------------------------------
// 1b. R6 fix pass 4, finding 2 — the SERVER's own monotonic-time guard
// (`core/events.ts`'s NON_MONOTONIC_TIME, enforced through `strictFromSeq`
// exactly as `append-event.ts` enforces it), and proof that a floored
// `adjustClock` correction can never produce a stamp it refuses.
// ---------------------------------------------------------------------------

describe("the real fold's NON_MONOTONIC_TIME guard is exactly what a clock correction must respect", () => {
  for (const sport of SPORTS) {
    it(`${sport.key}: a stamp BELOW the accepted high-water mark is refused; AT or ABOVE it is not`, () => {
      const cfg = periodCfg(sport.module);
      const phase = firstPlayPhase(sport, cfg);
      const classKey = firstClassOf(cfg);
      const prior: Spec[] = [
        ["core.start"],
        [`${sport.key}.goal`, { by: "H", at: { period: phase, elapsed: 360 } }],
      ];
      const cardAt = (elapsed: number): Spec => [
        `${sport.key}.suspension.start`,
        { by: "H", class: classKey, at: { period: phase, elapsed } },
      ];
      // BELOW the mark — finding 2's exact shape: a goal recorded at 6:00,
      // then a correction that let the display (and so the next stamp) drift
      // to 5:00.
      expect(appendVerdict(sport.module, cfg, prior, cardAt(300)), "below the high-water mark").toBe("non-monotonic");
      // AT the mark — equal stamps are legal (`core/events.ts`'s own doc:
      // "Equal stamps are legal").
      expect(appendVerdict(sport.module, cfg, prior, cardAt(360)), "at the high-water mark").toBe("accepted");
      // ABOVE it — ordinary forward play.
      expect(appendVerdict(sport.module, cfg, prior, cardAt(420)), "above the high-water mark").toBe("accepted");
    });

    it(`${sport.key}: adjustClock's own floor produces exactly the boundary the fold accepts, never the one it refuses`, () => {
      // Ties clock.ts's pure arithmetic to the REAL engine: a correction
      // floored at the fold's own high-water mark can never itself go on to
      // produce a refused stamp, because the floor IS the boundary the fold
      // enforces — proved here rather than assumed from the two files
      // agreeing about a number in the abstract.
      const cfg = periodCfg(sport.module);
      const phase = firstPlayPhase(sport, cfg);
      const classKey = firstClassOf(cfg);
      const prior: Spec[] = [
        ["core.start"],
        [`${sport.key}.goal`, { by: "H", at: { period: phase, elapsed: 360 } }],
      ];
      const running = startClock(reseatClock(null, { period: phase, seed: 360 })!, APPEND_T0);
      const nowMs = APPEND_T0 + 10_000; // ten seconds of play since the goal
      const floor = { period: phase, elapsed: 360 };
      // Without the floor this WOULD go backward — the exact pre-fix defect.
      expect(elapsedOf(adjustClock(running, -CLOCK_NUDGE_SECONDS, nowMs), nowMs), "sanity: unfloored, it goes below 360").toBeLessThan(360);
      const corrected = adjustClock(running, -CLOCK_NUDGE_SECONDS, nowMs, floor);
      const stamp = stampOf(corrected, nowMs)!;
      expect(
        appendVerdict(sport.module, cfg, prior, [`${sport.key}.suspension.start`, { by: "H", class: classKey, at: stamp }]),
        `${sport.key}: the floored correction's own stamp was refused`,
      ).toBe("accepted");
    });
  }
});

// ---------------------------------------------------------------------------
// 2. Every builder's own output, folded through the real reducer
// ---------------------------------------------------------------------------

describe("what the pad emits is what the fold accepts", () => {
  for (const sport of SPORTS) {
    describe(sport.key, () => {
      const cfg = periodCfg(sport.module);
      const e = eventTypesOf(sport.spec);

      it("both goal tiles fold, on the real entrants", () => {
        const state = livePhaseState(sport, cfg);
        const view = viewFor(sport, cfg, state);
        const tiles = sport.factory(T).tiles(view);
        for (const side of ["home", "away"] as const) {
          const goal = tileEvent(tiles, `goal-${side}`);
          for (const sent of padSends(sport, view, goal.type, goal.payload)) {
            expect(phaseVerdict(sport.module, state, goal.type, sent), `${side}: ${JSON.stringify(sent)}`).toBe("accepted");
          }
        }
        const home = tileEvent(tiles, "goal-home");
        const after = foldPeriod(sport.module, cfg, [["core.start"], [e.goal, padSends(sport, view, home.type, home.payload)[0]]]);
        expect((after.goals as { home: number }).home).toBe(1);
      });

      it("the whistle tile carries the marker the KERNEL expects, not one the pad chose", () => {
        const state = livePhaseState(sport, cfg);
        const view = viewFor(sport, cfg, state);
        const advance = tileEvent(sport.factory(T).tiles(view), "advance");
        expect(advance.payload.to).toBe(nextAdvanceOf(sport.module, state));
        expect(advance.payload.at).toEqual({ period: String(state.phase), elapsed: 0 });
        expect(phaseVerdict(sport.module, state, advance.type, advance.payload)).toBe("accepted");
      });

      it("the suspension sheet's payload folds, for every class the cfg declares", () => {
        const state = livePhaseState(sport, cfg);
        const view = viewFor(sport, cfg, state);
        const sheets = sport.factory(T).sheets!(view);
        const sheet = sheets["suspension-home"] as GuidedSheetSpec;
        const classes = Object.keys(
          (cfg as { suspensions: { classes: Record<string, unknown> } }).suspensions.classes,
        );
        expect(sheet.steps[0]!.id).toBe("class");
        expect((sheet.steps[0] as { options: { id: string }[] }).options.map((o) => o.id)).toEqual(classes);
        for (const classKey of classes) {
          const payload = sheet.buildPayload({ class: classKey, reason: sport.reasons[0]! });
          expect(phaseVerdict(sport.module, state, sheet.event, payload), classKey).toBe("accepted");
        }
      });

      it("the release sheet names a suspension the fold can actually end, and ending it empties the box", () => {
        const phase = firstPlayPhase(sport, cfg);
        const classKey = Object.keys(
          (cfg as { suspensions: { classes: Record<string, unknown> } }).suspensions.classes,
        )[0]!;
        const carded: Spec[] = [
          ["core.start"],
          [e.suspStart, { by: "H", person: "H-p2", class: classKey, at: { period: phase, elapsed: 30 } }],
        ];
        const state = foldPeriod(sport.module, cfg, carded);
        const view = viewFor(sport, cfg, state);
        expect(releasableBox(view)).toHaveLength(1);

        const sheet = sport.factory(T).sheets!(view)[SHEET_RELEASE] as GuidedSheetSpec;
        const option = (sheet.steps[0] as { options: { id: string }[] }).options[0]!;
        const payload = sheet.buildPayload({ target: option.id });
        expect(phaseVerdict(sport.module, state, sheet.event, payload)).toBe("accepted");
        const released = foldPeriod(sport.module, cfg, [...carded, [sheet.event, payload]]);
        expect(released.suspensions).toHaveLength(0);
      });

      it("the set-piece sheet folds for every kind the cfg declares, and every outcome", () => {
        const state = livePhaseState(sport, cfg);
        const view = viewFor(sport, cfg, state);
        const sheet = sport.factory(T).sheets!(view)[SHEET_SET_PIECE] as GuidedSheetSpec;
        const kinds = (cfg as { setPieceKinds: string[] }).setPieceKinds;
        expect(kinds.length).toBeGreaterThan(0);
        for (const kind of kinds) {
          // The ENGINE's enum, never a second copy of it (R6 fix pass 2, gap 4).
        for (const outcome of AttemptOutcome.options) {
            const payload = sheet.buildPayload({ by: "H", kind, outcome });
            expect(phaseVerdict(sport.module, state, sheet.event, payload), `${kind}/${outcome}`).toBe("accepted");
          }
        }
        // …and with the kind step SKIPPED (one declared kind), the payload still
        // carries a legal kind rather than `undefined`.
        expect(sheet.buildPayload({ by: "H", outcome: "scored" }).kind).toBe(kinds[0]);
      });

      it("the swap slot's own buildEvent folds as a real core.lineup.substitution", () => {
        const state = livePhaseState(sport, cfg);
        const view = viewFor(sport, cfg, state);
        const slots = sport.factory(T).swap!(view) as SwapSlot[];
        // Sub per side, then (W2e M12b) the retirement slot per side, which is `__tests__/w2e-retirement.test.ts`'s.
        expect(slots.map((s) => s.id)).toEqual(["sub-home", "sub-away", "retire-home", "retire-away"]);
        const slot = slots[0]!;
        expect(slot.eventType).toBe(SWAP_TYPE);
        const off = slot.offCandidates![0]!;
        const on = slot.candidates![0]!;
        const event = slot.buildEvent(off, on);
        const folded = foldPeriod(sport.module, cfg, [["core.start"], [event.type, event.payload]]);
        const members = (folded.squads as { home: { members: { personId: string; onField: boolean }[] } }).home.members;
        expect(members.find((m) => m.personId === on)?.onField, "the incoming player is not on").toBe(true);
        expect(members.find((m) => m.personId === off)?.onField, "the outgoing player is still on").toBe(false);
      });

      it("a substitution carries who, and the place on the team sheet he takes: every player on the field for every one on the bench", () => {
        const view = viewFor(sport, cfg, livePhaseState(sport, cfg));
        const sheets = lineupsFor(sport.module, cfg);
        const slots = sport.factory(T).swap!(view) as SwapSlot[];
        let checked = 0;
        for (const [side, by] of [["home", "H"], ["away", "A"]] as const) {
          const slot = slots.find(({ id }) => id === `sub-${side}`)!;
          const onSheet = (place: "starting" | "bench") => sheets[side].slots.filter((one) => one.slot === place);
          for (const off of onSheet("starting")) {
            for (const on of onSheet("bench")) {
              expect(slot.buildEvent(off.personId, on.personId)).toEqual({
                type: "core.lineup.substitution",
                payload: { side: by, off: off.personId, on: { personId: on.personId, slot: "starting", orderNo: on.orderNo, positionKey: off.positionKey } },
              });
              checked++;
            }
          }
        }
        // Two teams, eleven or six on the field or the ice, two on the bench.
        expect(checked).toBe(2 * (sport.key === "hockey" ? 11 : 6) * 2);
      });

      it("a substitution keeps a captain's role, and takes the player's own last position where the other one had none", () => {
        const { home, away } = lineupsFor(sport.module, cfg);
        const [first, second, ...rest] = home.slots;
        const placeless = { ...second!, positionKey: undefined };
        const captain = { ...rest.at(-1)!, roles: [CAPTAIN_ROLE] };
        const squads = initSquads({ home: { ...home, slots: [first!, placeless, ...rest.slice(0, -1), captain] }, away });
        const played = squads.home.members.map((member) => (member.personId === captain.personId ? { ...member, lastPositionKey: "D" } : member));
        const view = { ...viewFor(sport, cfg, livePhaseState(sport, cfg)), squads: { ...squads, home: { ...squads.home, members: played } } };
        const slot = (sport.factory(T).swap!(view) as SwapSlot[]).find(({ id }) => id === "sub-home")!;
        const on = { personId: captain.personId, slot: "starting", orderNo: captain.orderNo, roles: [CAPTAIN_ROLE] };
        expect(slot.buildEvent(first!.personId, captain.personId).payload).toEqual({ side: "H", off: first!.personId, on: { ...on, positionKey: first!.positionKey } });
        expect(slot.buildEvent(placeless.personId, captain.personId).payload).toEqual({ side: "H", off: placeless.personId, on: { ...on, positionKey: "D" } });
        const plain = home.slots.at(-2)!;
        expect(slot.buildEvent(placeless.personId, plain.personId).payload).toEqual({ side: "H", off: placeless.personId, on: { personId: plain.personId, slot: "starting", orderNo: plain.orderNo } });
      });

      it("the shoot-out sheet folds — when the cfg has a shoot-out to reach", () => {
        const withShootout = shippedVariantCfgs(sport.module).find(
          ({ cfg: c }) => (c as { shootout: unknown }).shootout !== null,
        );
        if (withShootout === undefined) return; // hockey's default FIH outdoor has none
        const soCfg = withShootout.cfg;
        const specs: Spec[] = [["core.start"]];
        for (let i = 0; i < 8; i += 1) {
          const s = foldPeriod(sport.module, soCfg, specs);
          if (s.phase === "SHOOTOUT") break;
          const next = nextAdvanceOf(sport.module, s);
          if (next === null) break;
          specs.push([e.advance, { to: next }]);
        }
        const state = foldPeriod(sport.module, soCfg, specs);
        expect(state.phase, `${withShootout.variant} never reached a shoot-out`).toBe("SHOOTOUT");
        const view = viewFor(sport, soCfg, state);
        const sheet = sport.factory(T).sheets!(view)["attempt-home"] as GuidedSheetSpec;
        for (const outcome of ["scored", "missed"]) {
          const payload = sheet.buildPayload({ outcome });
          expect(phaseVerdict(sport.module, state, sheet.event, payload), outcome).toBe("accepted");
        }
      });
    });
  }
});

const SHEET_RELEASE = "release";
const SHEET_SET_PIECE = "set-piece";

// ---------------------------------------------------------------------------
// 3. refusedEventTypes — the mirror, refereed by the fold
// ---------------------------------------------------------------------------

describe("refusedEventTypes agrees with the real reducer in every phase both kernels can reach", () => {
  for (const sport of SPORTS) {
    it(`${sport.key}: nothing the skin leaves unrefused is WRONG_PHASE, and nothing it refuses is accepted`, () => {
      const rows = foldedPhases(sport.module);
      expect(rows.length).toBeGreaterThan(4);
      const seen = new Set<string>();
      for (const row of rows) {
        seen.add(row.phase);
        const view = viewFor(sport, row.cfg, row.state);
        const refused = new Set(sport.factory(T).refusedEventTypes!(view));
        for (const type of Object.keys(bandsOf(sport.spec))) {
          const verdict = phaseVerdict(sport.module, row.state, type, probePayload(sport.module, type, row.state));
          if (!refused.has(type)) {
            expect(verdict, `${row.label}: ${type} offered but refused by the fold`).not.toBe("wrong-phase");
          } else {
            expect(verdict, `${row.label}: ${type} refused by the skin but ACCEPTED by the fold`).not.toBe("accepted");
          }
        }
      }
      // The sweep is worth something only if it actually visited several phases.
      expect(seen.size, `only reached ${[...seen].join(", ")}`).toBeGreaterThan(2);
    });

    it(`${sport.key}: the phase mapping is total — every reachable phase lands in pre/live/post`, () => {
      const mapped = new Map<string, string>();
      for (const row of foldedPhases(sport.module)) {
        const padPhase = sport.factory(T).phase!(viewFor(sport, row.cfg, row.state));
        expect(["pre", "live", "post"]).toContain(padPhase);
        mapped.set(row.phase, padPhase);
      }
      expect(mapped.get("pre")).toBe("pre");
      expect(mapped.get("done")).toBe("post");
      // R6 fix pass 2, gap 5. These two used to be skipped BY NAME in the loop
      // below and produced by nothing above it, so `POST_PHASES` could lose
      // either member and the whole suite stayed green. They are terminal
      // phases the kernel really reaches — `core.finalize` on a decided
      // fixture (kernel.ts:2408) and a `replay` abandonment (kernel.ts:1416).
      expect(mapped.get("final"), "the fold table produced no finalized fixture").toBe("post");
      expect(mapped.get("abandoned"), "the fold table produced no abandoned fixture").toBe("post");
      for (const [phase, padPhase] of mapped) {
        if (phase === "pre" || phase === "done" || phase === "final" || phase === "abandoned") continue;
        expect(padPhase, `${phase} is not live`).toBe("live");
        expect(isPlayPhaseToken(phase) || phase === "SHOOTOUT", `${phase} classified wrongly`).toBe(true);
      }
    });

    it(`${sport.key}: a finalized or abandoned fixture declares NO clock — the failure the missing rows hid`, () => {
      // Not a cosmetic mapping detail. Drop either token from `POST_PHASES` and
      // `isPlayPhaseToken` starts calling it a play phase, so `buildClock`
      // returns `{period: "abandoned"}`: `PadClockBar` mounts, ticks, offers
      // Start — and every `at` it stamps is refused by `isPlayPhase`
      // (kernel.ts:2490), because "abandoned" is not in `playPhases(cfg)`. A
      // scorer would watch a running clock record nothing.
      for (const terminal of ["final", "abandoned"]) {
        const row = foldedPhases(sport.module).find((r) => r.phase === terminal);
        expect(row, `no folded recipe reaches "${terminal}"`).toBeDefined();
        const view = viewFor(sport, row!.cfg, row!.state);
        expect(isPlayPhaseToken(terminal), `${terminal} reads as a play phase`).toBe(false);
        expect(buildClock(view), `${terminal} declared a clock`).toBeNull();
        // …and the fold agrees: every one of the pad's own event types is
        // refused there, so a stamp would have had nothing to attach to.
        const refused = new Set(sport.factory(T).refusedEventTypes!(view));
        for (const type of Object.keys(bandsOf(sport.spec))) {
          expect(refused.has(type), `${terminal}: ${type} still offered`).toBe(true);
        }
      }
    });
  }
});

// ---------------------------------------------------------------------------
// 4. The two restatements, pinned to the engine that owns them
// ---------------------------------------------------------------------------

describe("the skin's restatements of engine data are pinned to the engine", () => {
  for (const sport of SPORTS) {
    const cfg = periodCfg(sport.module);
    const spec = (sport.module.padSpec as (c: unknown) => PadSpec)(cfg);

    // Since P1.1 an identity check: `bandsOf` returns the engine record's `eventBands`, which IS `padSpec(cfg).fidelity`.
    // Kept as a cheap wiring tripwire; the real pin is packages/engine/src/pad/period.test.ts (eventBands vs padSpec).
    it(`${sport.key}: every fidelity band matches padSpec(cfg).fidelity`, () => {
      const declared = bandsOf(sport.spec);
      for (const [type, band] of Object.entries(declared)) {
        expect(spec.fidelity[type], `${type}`).toBe(band);
      }
      // …and the pad knows about every type the engine can record, so a new
      // event type in the kernel fails here instead of appearing only in More.
      expect(Object.keys(spec.fidelity).sort()).toEqual(Object.keys(declared).sort());
    });

    // Since P1.1 an identity check: the skin's reasons are the record's `suspensionReasons`, the preset list padSpec's enum is
    // built from. Kept as a wiring tripwire; the real pin is packages/engine/src/pad/period.test.ts (reasons vs padSpec).
    it(`${sport.key}: the offence list matches the preset's own suspensionReasons enum`, () => {
      const values = reasonEnumOf(spec);
      expect(values, "padSpec no longer publishes a reason enum").not.toBeNull();
      expect(sport.reasons).toEqual(values);
    });

    it(`${sport.key}: the set-piece sheet offers exactly the outcomes padSpec declares, in every shipped variant`, () => {
      // R6 fix pass 2, gap 4. The sheet's four result options were a literal in
      // `period-shared.ts` restating `AttemptOutcome` (core/types.ts:29), and
      // this file restated the SAME four strings — so a fifth engine member
      // would have left skin and test in perfect agreement while the scorer was
      // offered one result fewer than the fold accepts. The skin now reads
      // `AttemptOutcome.options`; this is the referee, per sport and per
      // variant, the way the fidelity and offence mirrors above are refereed.
      for (const { variant, cfg: variantCfg } of shippedVariantCfgs(sport.module)) {
        const declared = enumValuesOf((sport.module.padSpec as (c: unknown) => PadSpec)(variantCfg), "outcome");
        expect(declared, `${variant}: padSpec no longer publishes an outcome enum`).not.toBeNull();
        const state = livePhaseState(sport, variantCfg);
        const sheet = sport.factory(T).sheets!(viewFor(sport, variantCfg, state))[SHEET_SET_PIECE] as GuidedSheetSpec;
        const step = sheet.steps.find((s) => s.id === "outcome") as { options: { id: string }[] };
        expect(step.options.map((o) => o.id), variant).toEqual(declared);
        // …and the fold takes every one of them, so the pin is not merely
        // list-to-list agreement between two mirrors of the same wrong thing.
        for (const outcome of declared!) {
          const payload = sheet.buildPayload({ by: "H", kind: (variantCfg as { setPieceKinds: string[] }).setPieceKinds[0]!, outcome });
          expect(phaseVerdict(sport.module, state, sheet.event, payload), `${variant}/${outcome}`).toBe("accepted");
        }
      }
    });
  }
});

function reasonEnumOf(spec: PadSpec): readonly string[] | null {
  return enumValuesOf(spec, "reason");
}

/** The values `padSpec` publishes for one enum field, wherever it declares it —
 *  the same walk `reasonEnumOf` has always done, generalised so the set-piece
 *  outcome enum can be refereed by the engine too. */
function enumValuesOf(spec: PadSpec, path: string): readonly string[] | null {
  for (const panel of spec.panels) {
    for (const action of panel.actions) {
      for (const field of action.fields ?? []) {
        if (field.kind === "enum" && field.path === path) return field.values;
      }
    }
  }
  return null;
}

/** Every `PadAction` padSpec(cfg) declares for `type`, across every panel —
 *  the referee for the sweep below. */
function padActionFor(spec: PadSpec, type: string): PadSpec["panels"][number]["actions"][number] | undefined {
  return spec.panels.flatMap((panel) => panel.actions).find((action) => action.type === type);
}

// ---------------------------------------------------------------------------
// 4b. R6 fix pass 4, finding 4 — a CLAIMED action's sheet + dock must reach
// EVERY field/attribution path padSpec(cfg) declares for it, or the pad
// silently ships a control that can never record what the engine's own form
// would have collected. Regression measured 2026-08-30: the suspension sheet
// claimed `<sport>.suspension.start` (removing it from More) but collected
// only `class`/`reason`, so `minutes` and `servedBy` — both on padSpec since
// S7/#427, both with four-locale copy already shipped — were reachable
// through NOTHING. The same claiming dropped `void` and `goalkeeper` from the
// shoot-out attempt and `goalkeeper` from the set piece.
//
// Engine-driven rather than a hardcoded field list, per that finding's own
// instruction: this walks the REAL `padSpec(cfg)` action for each claimed
// type and asserts every path it declares is settable by SOME combination of
// the sheet's own `buildPayload` and the dock's own chips — not that a
// hand-picked set of names appears. A future field padSpec grows on any of
// these three actions fails here instead of shipping silently unreachable,
// which is the whole reason this lives beside the fidelity/reason/outcome
// mirrors above rather than as a one-off regression test.
//
// `answers` deliberately ignores every step's `when` — it answers ALL of a
// sheet's steps regardless of gating, because this test asks "CAN this path
// ever be set", not "does one particular wizard walk set it". The `minutes`
// step's own gating (permanent classes don't ask) has its own dedicated
// behavioural test, in section 4c below.
// ---------------------------------------------------------------------------

/** A shootout-CAPABLE variant, walked to the SHOOTOUT phase itself — never
 *  decided. Hockey's own default (`fih-outdoor`) has no shoot-out at all
 *  (`shippedVariantCfgs`'s `fih-shootout` is where FIH's lives), so the
 *  attempt claim below cannot share `livePhaseState(sport, cfg)` the way
 *  suspension/set-piece do. Same walk `"the shoot-out sheet folds"` (above)
 *  already uses. */
function reachShootout(sport: Sport): { cfg: unknown; state: PeriodStateLike } {
  const withShootout = shippedVariantCfgs(sport.module).find(({ cfg: c }) => (c as { shootout: unknown }).shootout !== null);
  expect(withShootout, `${sport.key} ships no shoot-out-capable variant`).toBeDefined();
  const cfg = withShootout!.cfg;
  const specs: Spec[] = [["core.start"]];
  for (let i = 0; i < 8; i += 1) {
    const s = foldPeriod(sport.module, cfg, specs);
    if (s.phase === "SHOOTOUT") break;
    const next = nextAdvanceOf(sport.module, s);
    if (next === null) break;
    specs.push([`${sport.key}.period.advance`, { to: next }]);
  }
  const state = foldPeriod(sport.module, cfg, specs);
  expect(state.phase, `${withShootout!.variant} never reached a shoot-out`).toBe("SHOOTOUT");
  return { cfg, state };
}

// W2c Task 21 — the sheet chassis grew a `confirm` step kind (the chess Armageddon's read-back). The answer walkers in
// this file fill choice, person and number steps and nothing else. They used to default any other kind to "ok" under
// a comment saying no period sheet has one; that comment is a guard now, in two halves: the walkers REFUSE a confirm
// step (below), and the sweep right after proves no sheet either hockey skin builds contains one.
const noConfirmStep = (step: GuidedSheetStep): never => {
  throw new Error(`step "${step.id}" is a ${step.kind} step: the period answer walkers fill choice, person and number steps only`);
};

describe("no period sheet has a confirm step — the walkers below answer choice, person and number steps only", () => {
  for (const sport of SPORTS) {
    it(`${sport.key}: every step of every sheet it builds is a choice, person or number step`, () => {
      const cfg = periodCfg(sport.module);
      const e = eventTypesOf(sport.spec);
      const classKey = Object.keys((cfg as { suspensions: { classes: Record<string, unknown> } }).suspensions.classes)[0]!;
      const carded = foldPeriod(sport.module, cfg, [
        ["core.start"],
        [e.suspStart, { by: "H", person: "H-p2", class: classKey, at: { period: firstPlayPhase(sport, cfg), elapsed: 30 } }],
      ]);
      const shootout = reachShootout(sport);
      // Three views, so every sheet the skin can build exists in at least one of them: an ordinary play phase, a phase
      // with a suspension to release, and the shoot-out.
      const views = [viewFor(sport, cfg, livePhaseState(sport, cfg)), viewFor(sport, cfg, carded), viewFor(sport, shootout.cfg, shootout.state)];
      const sheetKeys = new Set<string>();
      const kinds = new Set<string>();
      let sheetsChecked = 0;
      let stepsChecked = 0;
      for (const view of views) {
        for (const [key, sheet] of Object.entries(sport.factory(T).sheets!(view) as Record<string, GuidedSheetSpec>)) {
          sheetKeys.add(key);
          sheetsChecked++;
          for (const step of sheet.steps) {
            expect(step.kind, `${sport.key} sheet "${key}" step "${step.id}"`).not.toBe("confirm");
            kinds.add(step.kind);
            stepsChecked++;
          }
        }
      }
      // Anti-vacuity: the sweep saw the sheets the claims below drive, and a real number of steps of the kinds the walkers handle.
      expect([...sheetKeys].sort(), `${sport.key}: sheets seen`).toEqual(expect.arrayContaining(["attempt-home", SHEET_RELEASE, SHEET_SET_PIECE, "suspension-home"]));
      expect(sheetsChecked, `${sport.key}: sheets checked`).toBeGreaterThanOrEqual(4);
      expect(stepsChecked, `${sport.key}: steps checked`).toBeGreaterThan(sheetsChecked);
      expect([...kinds].sort(), `${sport.key}: step kinds seen`).toContain("choice");
      // The walkers' half: handed a confirm step they refuse it rather than answering "ok".
      expect(() => noConfirmStep({ id: "read-back", kind: "confirm", title: "k" as never, summary: () => "" } as never)).toThrow(/confirm step/);
    });
  }
});

describe("a claimed action's sheet + dock reach every padSpec-declared field", () => {
  for (const sport of SPORTS) {
    const e = eventTypesOf(sport.spec);
    // Each claim resolves its OWN cfg/state — the shoot-out attempt is only
    // ever legal IN the SHOOTOUT phase, which needs a different cfg (and a
    // walk to reach) than the suspension/set-piece claims, which are legal
    // in any ordinary play phase and share the default cfg.
    const claims: readonly (readonly [label: string, sheetKey: string, type: string, resolve: () => { cfg: unknown; state: PeriodStateLike }])[] = [
      ["suspension start", "suspension-home", e.suspStart, () => ({ cfg: periodCfg(sport.module), state: livePhaseState(sport, periodCfg(sport.module)) })],
      ["shoot-out attempt", "attempt-home", e.attempt, () => reachShootout(sport)],
      ["set piece", SHEET_SET_PIECE, e.setPiece, () => ({ cfg: periodCfg(sport.module), state: livePhaseState(sport, periodCfg(sport.module)) })],
    ];

    for (const [label, sheetKey, type, resolve] of claims) {
      it(`${sport.key}: ${label} (${type})`, () => {
        const { cfg, state } = resolve();
        const view = viewFor(sport, cfg, state);
        const spec = (sport.module.padSpec as (c: unknown) => PadSpec)(cfg);
        const action = padActionFor(spec, type);
        expect(action, `padSpec declares no action for "${type}"`).toBeDefined();
        const declared = [...action!.fields.map((f) => f.path), ...action!.attribution.map((a) => a.path)];
        expect(declared.length, `${type}: padSpec declares nothing to check`).toBeGreaterThan(0);

        const sheet = sport.factory(T).sheets!(view)[sheetKey] as GuidedSheetSpec;
        expect(sheet, `no sheet at "${sheetKey}"`).toBeDefined();
        const answers: Record<string, string> = {};
        for (const step of sheet.steps) {
          if (step.kind === "choice") answers[step.id] = step.options[0]!.id;
          else if (step.kind === "person") answers[step.id] = (step.candidates ?? [])[0] ?? "";
          // R6 W-1: `initial` may be a function of the answers gathered so
          // far, so this must resolve it exactly as `guided-sheet.tsx` does.
          // `String(step.initial)` stringified the FUNCTION SOURCE into the
          // payload, and the fold rightly refused it — which is how this
          // sweep caught the widening.
          else if (step.kind === "number") answers[step.id] = String(resolveInitial(step, answers));
          else noConfirmStep(step); // W2c Task 21: refused, not defaulted — the sweep above proves no period sheet has one
        }
        const payload = sheet.buildPayload(answers);
        const dock = sport.factory(T).dock(type, view, payload);
        const reached = new Set(Object.keys(payload));
        for (const chip of dock?.chips ?? []) {
          for (const key of Object.keys(chip.mutate(payload))) reached.add(key);
        }
        for (const path of declared) {
          expect(
            reached.has(path),
            `${type}: padSpec declares "${path}"; neither the sheet nor the dock can set it`,
          ).toBe(true);
        }
        // …and the fold actually takes the fully-refined payload, so this is
        // not two mirrors agreeing about a shape the reducer would reject.
        let refined = payload;
        for (const chip of dock?.chips ?? []) refined = chip.mutate(refined);
        expect(phaseVerdict(sport.module, state, type, refined), `${sport.key}/${label}`).toBe("accepted");
      });
    }
  }
});

// ---------------------------------------------------------------------------
// 4c. The minutes step's own gating — a class with no numeric duration (the
// rest-of-the-match classes: hockey's red, ice hockey's game misconduct)
// does not ask, because `suspensions.ts`'s own derivation never reads
// `SuspensionDetail.minutes` for one (`minutes: null` on the class table IS
// the "for the rest of the match" signal — kernel/suspensions.ts's own doc).
// Every OTHER class asks, unconditionally: nothing in this codebase
// distinguishes a federation's fixed-by-rule duration (ice hockey's minor is
// always 2) from a discretionary one (an FIH yellow's own doc: "a MINIMUM of
// 5 minutes... the umpire may give 10"), so gating on anything narrower than
// "has this class got a number at all" would be inventing a rules fact this
// session has no source for — the same posture kernel.ts's own
// `suspensionReasons` doc takes.
// ---------------------------------------------------------------------------

describe("the minutes step asks for every class with a numeric duration, and none without one", () => {
  for (const sport of SPORTS) {
    it(`${sport.key}: skips the permanent class, asks every other one`, () => {
      const cfg = periodCfg(sport.module);
      const state = livePhaseState(sport, cfg);
      const view = viewFor(sport, cfg, state);
      const sheet = sport.factory(T).sheets!(view)["suspension-home"] as GuidedSheetSpec;
      const minutesStep = sheet.steps.find((s) => s.id === "minutes");
      expect(minutesStep, "no minutes step on the suspension sheet").toBeDefined();
      expect(minutesStep!.when, "the minutes step must gate on the chosen class").toBeDefined();

      const classes = (cfg as { suspensions: { classes: Record<string, { minutes: number | null }> } }).suspensions
        .classes;
      let sawPermanent = false;
      for (const [classKey, cls] of Object.entries(classes)) {
        const asks = minutesStep!.when!({ class: classKey });
        if (cls.minutes === null) {
          sawPermanent = true;
          expect(asks, `${classKey}: permanent, must not ask`).toBe(false);
        } else {
          expect(asks, `${classKey}: has a numeric duration, must ask`).toBe(true);
        }
      }
      expect(sawPermanent, `${sport.key}'s default cfg declares no permanent class to prove the gate with`).toBe(true);
    });
  }
});

// ---------------------------------------------------------------------------
// 4c-bis. R6 W-1 — the step above pins WHICH classes are asked. This pins WHAT
// IT OPENS AT, which is the gap that shipped a real defect: every test on this
// sheet asserted the minutes field was REACHABLE and that the payload CARRIED
// it, and a reachability sweep is satisfied by ANY value. The stepper seeded
// `Math.min` across every class in the sport, so an FIH yellow (declared 5)
// opened at 2 and an ice-hockey `misconduct` (declared 10) opened at 2 —
// and `kernel.ts`'s `expiryOf(..., payload.minutes ?? cls.minutes, ...)`
// honours the awarded value OVER the class nominal, so accepting the default
// wrote a suspension that ran out early.
//
// Driven from the engine's own declared class minutes, never a table written
// out here: a change to `period/suspensions.ts` must move this test with it
// rather than leave it asserting yesterday's numbers.
// ---------------------------------------------------------------------------

describe("the minutes step opens at the CHOSEN class's own declared duration", () => {
  for (const sport of SPORTS) {
    it(`${sport.key}: every finite class seeds its own nominal, not the sport's shortest`, () => {
      const cfg = periodCfg(sport.module);
      const state = livePhaseState(sport, cfg);
      const view = viewFor(sport, cfg, state);
      const sheet = sport.factory(T).sheets!(view)["suspension-home"] as GuidedSheetSpec;
      const minutesStep = sheet.steps.find((s) => s.id === "minutes") as SheetNumberStep | undefined;
      expect(minutesStep, "no minutes step on the suspension sheet").toBeDefined();

      const classes = (cfg as { suspensions: { classes: Record<string, { minutes: number | null }> } }).suspensions
        .classes;
      const finite = Object.entries(classes).filter(([, cls]) => typeof cls.minutes === "number");
      expect(finite.length, `${sport.key} declares no finite class to seed from`).toBeGreaterThan(0);

      for (const [classKey, cls] of finite) {
        const seeded = resolveInitial(minutesStep!, { class: classKey });
        expect(seeded, `${classKey}: stepper opens at ${seeded}, engine declares ${cls.minutes}`).toBe(cls.minutes);
      }

      // The defect's own signature: at least one class whose nominal is NOT
      // the sport's shortest, so a regression back to `Math.min` cannot pass
      // by coincidence on a sport where every class happens to agree.
      const nominals = finite.map(([, cls]) => cls.minutes as number);
      const shortest = Math.min(...nominals);
      expect(
        nominals.some((m) => m !== shortest),
        `${sport.key}: every class declares ${shortest}, so this test cannot witness the Math.min regression`,
      ).toBe(true);
    });
  }
});

// ---------------------------------------------------------------------------
// 4c-ter. R6 W-2 — `period-shared.ts`'s `suspensionMinutesMaxOf` doc claimed
// THIS FILE pinned it against the real `module.padSpec(cfg)`. It did not; the
// claim was false from the day it was written, and the pad's duplicated
// `Math.max(...finite) * 2 : 20` matched `kernel.ts`'s `suspensionMinutesMax`
// only by inspection. Both cfgs, because hockey `youth` exists precisely to
// make this bound differ from adult while the class NAMES stay identical.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 4c-quater. R6 W-1, the BACK path — found by a branch review, and it is
// failure class 19 recurring against the fix written for failure class 19.
// Seeding the step correctly on the way IN is not enough: a scorer who picks
// a class, sees its minutes, goes BACK and picks a different class must not
// carry the first class's duration forward. `pruneAnswers` keeps the
// `minutes` answer (the step is still visible for the new class), so the
// stale value wins over the seed.
// ---------------------------------------------------------------------------

describe("changing the class after going Back re-seeds the minutes step", () => {
  for (const sport of SPORTS) {
    it(`${sport.key}: picking a second class does not carry the first one's minutes`, () => {
      const cfg = periodCfg(sport.module);
      const state = livePhaseState(sport, cfg);
      const view = viewFor(sport, cfg, state);
      const sheet = sport.factory(T).sheets!(view)["suspension-home"] as GuidedSheetSpec;

      const classes = (cfg as { suspensions: { classes: Record<string, { minutes: number | null }> } }).suspensions
        .classes;
      const finite = Object.entries(classes).filter(([, c]) => typeof c.minutes === "number");
      // Two classes with DIFFERENT nominals, so a carried value is visible.
      const first = finite[0]!;
      const second = finite.find(([, c]) => c.minutes !== first[1].minutes);
      expect(second, `${sport.key}: needs two classes with different durations`).toBeDefined();

      // Driven through the REAL wizard machinery, not a stand-in: answer the
      // first class, walk forward to the minutes step accepting each step's
      // own seed, then Back all the way to the class step and pick the other
      // class. Whatever the component would show next is what we assert.
      const walkToMinutes = (st: GuidedSheetState): GuidedSheetState => {
        for (let guard = 0; guard < 12; guard += 1) {
          const cur = currentStep(sheet, st);
          if (cur === null || cur.id === "minutes") return st;
          const answer =
            cur.kind === "choice"
              ? cur.options[0]!.id
              : cur.kind === "person"
                ? ((cur.candidates ?? [])[0] ?? "")
                : cur.kind === "number"
                  ? String(resolveInitial(cur, st.answers))
                  : noConfirmStep(cur); // W2c Task 21: refused, not defaulted — the sweep above proves no period sheet has one
          const out = answerStep(sheet, st, answer);
          if (out.done) return st;
          st = out.state;
        }
        return st;
      };

      const advance = (from: GuidedSheetState, value: string): GuidedSheetState => {
        const out = answerStep(sheet, from, value);
        expect(out.done, "the wizard completed earlier than this test expects").toBe(false);
        return (out as { done: false; state: GuidedSheetState }).state;
      };

      let st = advance(initialSheetState(), first[0]);
      st = walkToMinutes(st);
      expect(currentStep(sheet, st)?.id, "never reached the minutes step").toBe("minutes");
      // Accept the seeded default for the FIRST class, exactly as a hurried
      // scorer would.
      const firstSeed = resolveInitial(currentStep(sheet, st) as SheetNumberStep, st.answers);
      expect(firstSeed).toBe(first[1].minutes);
      const afterFirst = answerStep(sheet, st, String(firstSeed));
      st = afterFirst.done ? st : afterFirst.state;

      // Back until the class step is current again, then choose the other class.
      for (let guard = 0; guard < 12 && currentStep(sheet, st)?.id !== "class"; guard += 1) {
        st = backStep(sheet, st);
      }
      expect(currentStep(sheet, st)?.id, "never got back to the class step").toBe("class");
      st = advance(st, second![0]);
      st = walkToMinutes(st);
      expect(currentStep(sheet, st)?.id, "minutes not reachable for the second class").toBe("minutes");

      // What the component seeds: a prior answer wins over `initial`, which is
      // exactly the hole — the prior answer belongs to the OTHER class.
      const prior = st.answers.minutes;
      const shown =
        prior !== undefined ? Number(prior) : resolveInitial(currentStep(sheet, st) as SheetNumberStep, st.answers);
      expect(
        shown,
        `${sport.key}: ${second![0]} declares ${second![1].minutes} but the step still offers ${shown}`,
      ).toBe(second![1].minutes);
    });
  }
});

describe("Back-and-forward without changing the class keeps what the scorer typed", () => {
  for (const sport of SPORTS) {
    it(`${sport.key}: a hand-entered duration survives re-picking the SAME class`, () => {
      const cfg = periodCfg(sport.module);
      const state = livePhaseState(sport, cfg);
      const view = viewFor(sport, cfg, state);
      const sheet = sport.factory(T).sheets!(view)["suspension-home"] as GuidedSheetSpec;

      const classes = (cfg as { suspensions: { classes: Record<string, { minutes: number | null }> } }).suspensions
        .classes;
      const [classKey, cls] = Object.entries(classes).find(([, c]) => typeof c.minutes === "number")!;

      const advance = (from: GuidedSheetState, value: string): GuidedSheetState => {
        const out = answerStep(sheet, from, value);
        expect(out.done, "the wizard completed earlier than this test expects").toBe(false);
        return (out as { done: false; state: GuidedSheetState }).state;
      };
      const walk = (st: GuidedSheetState): GuidedSheetState => {
        for (let guard = 0; guard < 12; guard += 1) {
          const cur = currentStep(sheet, st);
          if (cur === null || cur.id === "minutes") return st;
          const answer =
            cur.kind === "choice"
              ? cur.options[0]!.id
              : cur.kind === "person"
                ? ((cur.candidates ?? [])[0] ?? "")
                : cur.kind === "number"
                  ? String(resolveInitial(cur, st.answers))
                  : noConfirmStep(cur); // W2c Task 21: refused, not defaulted — the sweep above proves no period sheet has one
          const out = answerStep(sheet, st, answer);
          if (out.done) return st;
          st = out.state;
        }
        return st;
      };

      // An umpire awarding MORE than the class nominal — the case padSpec's
      // doubled `max` bound exists for, and the one thing `resetOn` must not
      // throw away.
      const typed = (cls.minutes as number) + 1;
      let st = walk(advance(initialSheetState(), classKey));
      expect(currentStep(sheet, st)?.id).toBe("minutes");
      const afterTyped = answerStep(sheet, st, String(typed));
      st = afterTyped.done ? st : afterTyped.state;

      for (let guard = 0; guard < 12 && currentStep(sheet, st)?.id !== "class"; guard += 1) {
        st = backStep(sheet, st);
      }
      // Re-picking the SAME class changes nothing, so nothing may be dropped.
      st = walk(advance(st, classKey));
      expect(
        st.answers.minutes,
        `${sport.key}: re-picking ${classKey} blanked a hand-entered ${typed}`,
      ).toBe(String(typed));
    });
  }
});

// ---------------------------------------------------------------------------
// R6 follow-up — the servedBy step must be DECLINABLE. Found while porting the
// v2 e2e specs: a division with no rosters offers zero candidates, so the
// sheet drew "No roster available yet." and the only controls left were Back
// and Cancel — the card could not be recorded AT ALL. And even with a roster
// the step was compulsory, though `servedBy` means "the team-mate who sits it
// when the offender does not", which is the exception.
// ---------------------------------------------------------------------------

describe("a suspension can be recorded without naming who serves it", () => {
  for (const sport of SPORTS) {
    it(`${sport.key}: the servedBy step is declinable, and declining omits the field`, () => {
      const cfg = periodCfg(sport.module);
      const state = livePhaseState(sport, cfg);
      const view = viewFor(sport, cfg, state);
      const sheet = sport.factory(T).sheets!(view)["suspension-home"] as GuidedSheetSpec;
      const servedBy = sheet.steps.find((s) => s.id === "servedBy");
      expect(servedBy, "no servedBy step").toBeDefined();
      expect(
        (servedBy as { optional?: boolean }).optional,
        "servedBy is compulsory — a rosterless division cannot record a card at all",
      ).toBe(true);

      // Declining answers with the empty string, and buildPayload must then
      // omit the key rather than write a blank one the engine would reject.
      const classes = (cfg as { suspensions: { classes: Record<string, { minutes: number | null }> } }).suspensions
        .classes;
      const [classKey, cls] = Object.entries(classes).find(([, c]) => typeof c.minutes === "number")!;
      const payload = sheet.buildPayload({
        class: classKey,
        reason: "",
        minutes: String(cls.minutes),
        servedBy: "",
      });
      expect("servedBy" in payload, "declining wrote a blank servedBy instead of omitting it").toBe(false);

      // …and the real reducer takes that payload, so this is not two mirrors
      // agreeing about a shape the fold would refuse.
      expect(phaseVerdict(sport.module, state, eventTypesOf(sport.spec).suspStart, payload)).toBe("accepted");
    });
  }
});

describe("the minutes step's upper bound is the engine's, not a drifting copy", () => {
  for (const sport of SPORTS) {
    // EVERY variant each sport ships, not just the default: hockey's `youth`
    // exists precisely to make this bound differ from adult while the class
    // NAMES stay identical, so the default cfg alone cannot witness a drift.
    for (const { variant, cfg } of shippedVariantCfgs(sport.module)) {
      it(`${sport.key}/${variant}: step max/min === padSpec's minutes field`, () => {
        const state = livePhaseState(sport, cfg);
        const view = viewFor(sport, cfg, state);
        const sheet = sport.factory(T).sheets!(view)["suspension-home"] as GuidedSheetSpec;
        const minutesStep = sheet.steps.find((s) => s.id === "minutes") as SheetNumberStep | undefined;
        expect(minutesStep, "no minutes step on the suspension sheet").toBeDefined();

        const spec = (sport.module.padSpec as (c: unknown) => PadSpec)(cfg);
        const suspAction = padActionFor(spec, eventTypesOf(sport.spec).suspStart);
        expect(suspAction, "padSpec declares no suspension.start action").toBeDefined();
        const minutesField = suspAction!.fields.find((f) => f.path === "minutes") as
          | { min: number; max: number }
          | undefined;
        expect(minutesField, "padSpec's suspension.start declares no minutes field").toBeDefined();

        expect(minutesStep!.max, "the pad's max drifted from padSpec's").toBe(minutesField!.max);
        expect(minutesStep!.min, "the pad's min drifted from padSpec's").toBe(minutesField!.min);
      });
    }
  }
});

// ---------------------------------------------------------------------------
// 4d. R6 fix pass 4, finding 4 — the goalkeeper is the DEFENDING side, never
// the acting side's own roster. `dock()` does not gate on phase, so the
// ordinary live-phase view is enough to exercise both the attempt's and the
// set piece's goalkeeper chip; a shoot-out-phase view would test nothing this
// one does not.
// ---------------------------------------------------------------------------

describe("the goalkeeper chip pool is the OPPOSING side, never the acting side's own roster", () => {
  for (const sport of SPORTS) {
    it(`${sport.key}: attempt + set piece goalkeeper candidates never include a HOME-side player when HOME is acting`, () => {
      const cfg = periodCfg(sport.module);
      const state = livePhaseState(sport, cfg);
      const view = viewFor(sport, cfg, state);
      const homeIds = new Set(view.squads.home.members.map((m) => m.personId));
      const awayIds = new Set(view.squads.away.members.map((m) => m.personId));
      expect(homeIds.size, "fixture has no home roster to test with").toBeGreaterThan(0);
      expect(awayIds.size, "fixture has no away roster to test with").toBeGreaterThan(0);

      const e = eventTypesOf(sport.spec);
      const attemptDock = sport.factory(T).dock(e.attempt, view, { by: "H" })!;
      const attemptGoalkeepers = attemptDock.chips.filter((c) => c.id.startsWith("goalkeeper:"));
      expect(attemptGoalkeepers.length, "attempt dock offered no goalkeeper chips").toBeGreaterThan(0);
      for (const chip of attemptGoalkeepers) {
        const id = chip.id.slice("goalkeeper:".length);
        expect(homeIds.has(id), `${id}: attempt's goalkeeper drawn from the SHOOTING side`).toBe(false);
        expect(awayIds.has(id), `${id}: attempt's goalkeeper not on the defending roster at all`).toBe(true);
      }

      const setPieceDock = sport.factory(T).dock(e.setPiece, view, { by: "H" })!;
      const setPieceGoalkeepers = setPieceDock.chips.filter((c) => c.id.startsWith("goalkeeper:"));
      expect(setPieceGoalkeepers.length, "set piece dock offered no goalkeeper chips").toBeGreaterThan(0);
      for (const chip of setPieceGoalkeepers) {
        const id = chip.id.slice("goalkeeper:".length);
        expect(homeIds.has(id), `${id}: set piece's goalkeeper drawn from the AWARDED side`).toBe(false);
        expect(awayIds.has(id), `${id}: set piece's goalkeeper not on the defending roster at all`).toBe(true);
      }
    });
  }
});

describe("the minutes step and its own dedicated behavioural checks", () => {
  for (const sport of SPORTS) {
    it(`${sport.key}: a non-permanent minutes answer reaches the fold`, () => {
      const cfg = periodCfg(sport.module);
      const state = livePhaseState(sport, cfg);
      const view = viewFor(sport, cfg, state);
      const sheet = sport.factory(T).sheets!(view)["suspension-home"] as GuidedSheetSpec;
      const classes = (cfg as { suspensions: { classes: Record<string, { minutes: number | null }> } }).suspensions
        .classes;
      const [timedClass] = Object.entries(classes).find(([, cls]) => cls.minutes !== null)!;
      const payload = sheet.buildPayload({ class: timedClass, minutes: "7" });
      expect((payload as { minutes?: number }).minutes).toBe(7);
      expect(phaseVerdict(sport.module, state, sheet.event, payload), sport.key).toBe("accepted");
    });
  }
});

// ---------------------------------------------------------------------------
// 5. The card ladder — the wave's one real design divergence
// ---------------------------------------------------------------------------

describe("the discipline ladder", () => {
  it("hockey colours all THREE cards, green through the seventh sport token", () => {
    expect(hockeySpec.classes).toEqual({
      green: ["advisory"],
      yellow: ["caution"],
      red: ["dismissal"],
    });
    expect(SPORT_TONES).toContain("advisory");
    expect(SPORT_PALETTES.hockey?.advisory, "hockey's palette must paint the green card").toBeDefined();
  });

  it("ice hockey colours the ENDS only — the five middle classes are declared and uncoloured", () => {
    const coloured = Object.entries(icehockeySpec.classes).filter(([, tone]) => tone.length > 0);
    expect(coloured.map(([key]) => key)).toEqual(["minor", "match"]);
    expect(Object.keys(icehockeySpec.classes)).toHaveLength(7);
    // The IIHF has no green card, so this sport must never reach for `advisory`
    // — its palette does not declare one and would fall back to a colour it
    // never chose.
    expect(SPORT_PALETTES.icehockey?.advisory).toBeUndefined();
    for (const tone of Object.values(icehockeySpec.classes)) expect(tone).not.toContain("advisory");
  });

  it("every class the engine declares has a skin entry — both sports, every shipped variant", () => {
    for (const sport of SPORTS) {
      for (const { variant, cfg } of shippedVariantCfgs(sport.module)) {
        const classes = Object.keys((cfg as { suspensions: { classes: Record<string, unknown> } }).suspensions.classes);
        for (const classKey of classes) {
          expect(Object.keys(sport.spec.classes), `${sport.key}/${variant}: ${classKey}`).toContain(classKey);
        }
      }
    }
  });

  it("the class sheet carries a tone for a coloured class and NONE for a worded one", () => {
    const sport = SPORTS[1]!; // ice hockey — the only one with worded classes
    const cfg = periodCfg(sport.module);
    const state = livePhaseState(sport, cfg);
    const sheet = sport.factory(T).sheets!(viewFor(sport, cfg, state))["suspension-home"] as GuidedSheetSpec;
    const options = (sheet.steps[0] as { options: { id: string; tone?: readonly string[] }[] }).options;
    expect(options.find((o) => o.id === "minor")?.tone).toEqual(["caution"]);
    expect(options.find((o) => o.id === "match")?.tone).toEqual(["dismissal"]);
    expect(options.find((o) => o.id === "major")).toBeDefined();
    expect(options.find((o) => o.id === "major")?.tone).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 6. Assists, the escalation hint, and the strip's committed facts
// ---------------------------------------------------------------------------

describe("what each sport's goal dock offers", () => {
  it("ice hockey offers assist chips once a scorer is named, capped at the engine's own two", () => {
    const sport = SPORTS[1]!;
    const cfg = periodCfg(sport.module);
    const state = livePhaseState(sport, cfg);
    const view = viewFor(sport, cfg, state);
    const scorer = view.squads.home.members.find((m) => m.onField)!.personId;
    const dock = sport.factory(T).dock(`${sport.key}.goal`, view, { by: "H", person: scorer })!;
    const assists = dock.chips.filter((c) => c.id.startsWith("assist:"));
    expect(assists.length).toBeGreaterThan(2);
    let payload: Record<string, unknown> = { by: "H", person: scorer };
    for (const chip of assists) payload = chip.mutate(payload);
    expect((payload.assists as string[]).length, "the dock must not exceed PeriodGoal.assists.max(2)").toBe(2);
    expect(phaseVerdict(sport.module, state, `${sport.key}.goal`, payload)).toBe("accepted");
  });

  it("hockey offers NONE — `assists: false`, and the fold refuses a non-empty array", () => {
    const sport = SPORTS[0]!;
    const cfg = periodCfg(sport.module);
    expect((cfg as { assists: boolean }).assists).toBe(false);
    const state = livePhaseState(sport, cfg);
    const view = viewFor(sport, cfg, state);
    const scorer = view.squads.home.members.find((m) => m.onField)!.personId;
    const dock = sport.factory(T).dock(`${sport.key}.goal`, view, { by: "H", person: scorer })!;
    expect(dock.chips.filter((c) => c.id.startsWith("assist:"))).toHaveLength(0);
    // …because the fold would refuse them.
    expect(phaseVerdict(sport.module, state, `${sport.key}.goal`, { by: "H", person: scorer, assists: [scorer] })).toBe(
      "other",
    );
  });

  it("every goal-dock chip's own mutate output still folds — kinds, own goal and empty net", () => {
    for (const sport of SPORTS) {
      const cfg = periodCfg(sport.module);
      const state = livePhaseState(sport, cfg);
      const view = viewFor(sport, cfg, state);
      const dock = sport.factory(T).dock(`${sport.key}.goal`, view, { by: "H" })!;
      for (const chip of dock.chips) {
        const payload = chip.mutate({ by: "H" });
        expect(phaseVerdict(sport.module, state, `${sport.key}.goal`, payload), `${sport.key}/${chip.id}`).toBe(
          "accepted",
        );
      }
      // The kind chips are the cfg's own list, minus `og` (the own-goal flag).
      // `fg` is the default and needs no chip — EXCEPT where the goal cannot be
      // sent without its type (W2d T18, hockey): there the untyped goal's dock
      // is the choice, and Field goal is its first answer. That flag is pinned
      // to the engine's own refusal by `hockey-goal-type.test.ts`.
      const required = sport.spec.rules.goalKindRequired;
      expect(dock.requires).toBe(required ? "kind" : undefined);
      const kinds = (cfg as { goalKinds: string[] }).goalKinds.filter((k) => k !== "og" && (required || k !== "fg"));
      expect(dock.chips.filter((c) => c.id.startsWith("kind:")).map((c) => c.id.slice(5))).toEqual(kinds);
      if (required) {
        // …and the dock that follows the answer — empty net, the scorer — folds on the typed goal.
        const typed = { by: "H", kind: kinds[0]! };
        const next = sport.factory(T).dock(`${sport.key}.goal`, view, typed)!;
        expect(next.chips.length, `${sport.key}: the typed goal's dock offers nothing`).toBeGreaterThan(0);
        for (const chip of next.chips) {
          expect(phaseVerdict(sport.module, state, `${sport.key}.goal`, chip.mutate(typed)), `${sport.key}/typed/${chip.id}`).toBe(
            "accepted",
          );
        }
      }
    }
  });
});

describe("who a card can be given to in its panel", () => {
  /** The match with a coach in a starting place and staff on the bench, as the line-up editor lets them be. */
  const withStaff = (view: PadHostView): PadHostView => {
    const { members } = view.squads.home;
    const like = (personId: string, role: "coach" | "staff", onField: boolean) => ({ ...members.find((one) => one.onField === onField)!, personId, role });
    return { ...view, squads: { ...view.squads, home: { ...view.squads.home, members: [like("H-coach", "coach", true), ...members, like("H-staff", "staff", false)] } } };
  };

  it("those who play, then the bench, for every class; a coach and staff are not in it, as before", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const cfg = periodCfg(sport.module);
      const view = withStaff(viewFor(sport, cfg, livePhaseState(sport, cfg)));
      const players = view.squads.home.members.filter(({ role }) => role === "player");
      const plays = players.filter(({ onField }) => onField).map(({ personId }) => personId);
      const bench = players.filter(({ onField }) => !onField).map(({ personId }) => personId);
      expect([plays.length > 0, bench.length > 0], `${sport.key}: both to list`).toEqual([true, true]);
      const type = eventTypesOf(sport.spec).suspStart;
      for (const classKey of Object.keys((cfg as { suspensions: { classes: object } }).suspensions.classes)) {
        const payload = { by: "H", class: classKey };
        const { chips } = sport.factory(T).dock(type, view, payload)!;
        expect(chips.map((chip) => (chip.mutate(payload) as { person?: string }).person), `${sport.key} ${classKey}`).toEqual([...plays, ...bench]);
        // Once he is named the entry is complete, whoever he is.
        for (const person of [...plays, ...bench]) {
          expect(isPartialDockAnswer(sport.factory(T), type, { ...payload, person }, view), `${sport.key} ${classKey} ${person}`).toBe(false);
          checked++;
        }
        expect(isPartialDockAnswer(sport.factory(T), type, payload, view)).toBe(true);
      }
    }
    console.info(`cards given and complete: ${checked}`);
    expect(checked).toBeGreaterThanOrEqual(80);
  });

  it("the panel of a set piece offers no bench player and keeps the one the phone named; anybody of the team may take an attempt", () => {
    for (const sport of SPORTS) {
      const cfg = periodCfg(sport.module);
      const view = viewFor(sport, cfg, livePhaseState(sport, cfg));
      const { setPiece, attempt } = eventTypesOf(sport.spec);
      const squad = view.squads.home.members;
      const [plays, bench] = [true, false].map((on) => squad.filter(({ onField }) => onField === on).map(({ personId }) => personId)) as [string[], string[]];
      const people = (type: string, payload: Record<string, unknown>) =>
        sport.factory(T).dock(type, view, payload)!.chips.flatMap((chip) => (chip.id.startsWith("person:") ? [chip.id.slice("person:".length)] : []));
      expect([plays.length, bench.length].every((n) => n > 1), sport.key).toBe(true);
      expect(people(setPiece, { by: "H" }), sport.key).toEqual(plays);
      expect(people(setPiece, { by: "H", person: bench[0] })).toEqual([...plays, bench[0]]);
      expect(people(attempt, { by: "H" }), sport.key).toEqual([...plays, ...bench]);
    }
  });

  it("the other team's players are in the panel as goalkeepers, and it says so: two teams were one list of names", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const cfg = periodCfg(sport.module);
      const view = viewFor(sport, cfg, livePhaseState(sport, cfg));
      const { setPiece, attempt } = eventTypesOf(sport.spec);
      const real = (key: string, vars?: Record<string, string | number>) => interpolate((uiEn as Record<string, string>)[key] ?? key, vars);
      for (const type of [setPiece, attempt]) {
        for (const { id, labelText, mutate } of sport.factory(real).dock(type, view, { by: "H" })!.chips) {
          const { goalkeeper, person } = mutate({ by: "H" }) as { goalkeeper?: string; person?: string };
          if (goalkeeper !== undefined) expect(labelText, `${sport.key} ${id}`).toBe(`Goalkeeper: Name ${goalkeeper}`);
          if (person !== undefined) expect(labelText, `${sport.key} ${id}`).toMatch(new RegExp(`^Name ${person}( · Bench)?$`));
          checked += goalkeeper === undefined ? 0 : 1;
        }
      }
    }
    expect(checked, "goalkeepers looked at").toBeGreaterThan(20);
  });

  it("a bench player is said to be one, in both sports: in the card's panel, and where a set piece or an attempt has named him", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const cfg = periodCfg(sport.module);
      const view = viewFor(sport, cfg, livePhaseState(sport, cfg));
      const { suspStart, setPiece, attempt } = eventTypesOf(sport.spec);
      const onBench = new Set(view.squads.home.members.filter(({ onField }) => !onField).map(({ personId }) => personId));
      for (const type of [suspStart, setPiece, attempt]) {
        const { chips } = sport.factory(T).dock(type, view, { by: "H", class: Object.keys((cfg as { suspensions: { classes: object } }).suspensions.classes)[0], person: [...onBench][0] })!;
        const people = chips.filter(({ id }) => id.startsWith("person:"));
        const tagged = people.filter(({ labelText }) => labelText!.endsWith(" · pad.phone.bench")).map(({ id }) => id.slice("person:".length));
        expect(tagged, `${sport.key} ${type}`).toEqual(type === setPiece ? [[...onBench][0]] : [...onBench]);
        expect(people.length, "those who play have no tag").toBeGreaterThan(tagged.length);
        checked += tagged.length;
      }
    }
    expect(checked).toBe(10);
  });
});

/** The cards after which a player takes no more part: a red (FIH Rules of Hockey 14.1), a game misconduct and a match penalty (IIHF). */
const SENDS_OFF = { hockey: ["red"], icehockey: ["game_misconduct", "match"] } as const;

describe("a player who was sent off is not offered again on the wide pad", () => {
  const specsOf = (sport: Sport, classKey: string, person: string): Spec[] => [["core.start"], [`${sport.key}.suspension.start`, { by: "H", class: classKey, person }]];
  const viewOf = (sport: Sport, specs: readonly Spec[], takenBack: readonly number[] = []): PadHostView => {
    const cfg = periodCfg(sport.module);
    const sent = specs.map(([type, payload = {}], i) => makeEnvelope(i + 1, { type, payload }));
    const events = [...sent, ...takenBack.map((at, i) => ({ ...makeEnvelope(sent.length + i + 1, { type: "core.void", payload: { event_id: sent[at]!.id } }), voids: sent[at]!.id }))];
    return { ...viewFor(sport, cfg, foldPeriod(sport.module, cfg, specs.filter((_, i) => !takenBack.includes(i)))), events };
  };
  const shirtsOf = (sport: Sport) => {
    const { members } = viewOf(sport, [["core.start"]]).squads.home;
    const [plays, bench] = [true, false].map((on) => members.filter(({ onField }) => onField === on).map(({ personId }) => personId)) as [string[], string[]];
    return { one: plays[1]!, other: plays[2]!, third: plays[3]!, sub: bench[0]! };
  };
  /** Every list this pad can offer him in, by what it is for. */
  const lists = (sport: Sport, view: PadHostView): Record<string, readonly string[]> => {
    const skin = sport.factory(T);
    const { goal, setPiece, attempt } = eventTypesOf(sport.spec);
    const people = (type: string, payload: Record<string, unknown>, field: string) =>
      skin.dock(type, view, payload)!.chips.flatMap(({ mutate }) => {
        const [given, before] = [mutate(payload)[field], payload[field]];
        return given === undefined || given === before ? [] : [String(Array.isArray(given) ? given.at(-1) : given)];
      });
    const served = Object.values(skin.sheets!(view)).flatMap(({ steps }) => steps).find((step) => step.id === "servedBy" && step.kind === "person" && step.side === "home");
    const { third } = shirtsOf(sport);
    return {
      scorer: people(goal, { by: "H", kind: "fg" }, "person"),
      ...(sport.key === "icehockey" ? { assist: people(goal, { by: "H", person: third }, "assists") } : {}),
      "set piece": people(setPiece, { by: "H" }, "person"),
      attempt: people(attempt, { by: "H" }, "person"),
      "goalkeeper of an attempt": people(attempt, { by: "A" }, "goalkeeper"),
      "goalkeeper of a set piece": people(setPiece, { by: "A" }, "goalkeeper"),
      "served by": (served as { candidates: readonly string[] }).candidates,
    };
  };
  const has = (sport: Sport, view: PadHostView, person: string) => Object.entries(lists(sport, view)).flatMap(([what, ids]) => (ids.includes(person) ? [what] : []));
  const cards = (sport: Sport, view: PadHostView, payload: Record<string, unknown>) => sport.factory(T).dock(eventTypesOf(sport.spec).suspStart, view, payload)!.chips.map(({ mutate }) => mutate(payload).person);

  for (const sport of SPORTS) {
    const { one, other, sub } = shirtsOf(sport);
    const everywhere = Object.keys(lists(sport, viewOf(sport, [["core.start"]])));

    it.each(SENDS_OFF[sport.key])(`${sport.key}: after a %s he is in no list, and the others are in all of them`, (classKey) => {
      const view = viewOf(sport, specsOf(sport, classKey, one));
      expect(everywhere.length).toBeGreaterThanOrEqual(6);
      expect([has(sport, view, one), has(sport, view, other)]).toEqual([[], everywhere]);
    });

    it(`${sport.key}: once his card is taken back he is in all of them again, and a card with a time leaves him there`, () => {
      const [classKey] = SENDS_OFF[sport.key];
      const timed = sport.key === "hockey" ? "yellow" : "minor";
      expect(has(sport, viewOf(sport, specsOf(sport, classKey, one), [1]), one)).toEqual(everywhere);
      expect(has(sport, viewOf(sport, specsOf(sport, timed, one)), one)).toEqual(everywhere);
    });

    it(`${sport.key}: one of the bench does not come on, nor take an attempt`, () => {
      const [classKey] = SENDS_OFF[sport.key];
      const on = (view: PadHostView) => sport.factory(T).swap!(view).find(({ side, eventType }) => side === "home" && eventType === SWAP_TYPE)!.candidates;
      const [before, after] = [viewOf(sport, [["core.start"]]), viewOf(sport, specsOf(sport, classKey, sub))];
      expect([on(before)!.includes(sub), lists(sport, before).attempt!.includes(sub)]).toEqual([true, true]);
      expect([on(after)!.includes(sub), lists(sport, after).attempt!.includes(sub)]).toEqual([false, false]);
    });

    it(`${sport.key}: the panel of his own card keeps him, or a finished card would be "Partial"`, () => {
      const [classKey] = SENDS_OFF[sport.key];
      const view = viewOf(sport, specsOf(sport, classKey, one));
      const his = { by: "H", class: classKey, person: one };
      expect(cards(sport, view, his)).toContain(one);
      expect(isPartialDockAnswer(sport.factory(T), eventTypesOf(sport.spec).suspStart, his, view)).toBe(false);
    });
  }

  it("an entry from before his card keeps him in its panel, or a correction of it could not be finished", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const { one } = shirtsOf(sport);
      const view = viewOf(sport, specsOf(sport, SENDS_OFF[sport.key][0], one));
      const { setPiece, attempt } = eventTypesOf(sport.spec);
      for (const type of [setPiece, attempt]) {
        for (const [by, field] of [["H", "person"], ["A", "goalkeeper"]] as const) {
          const chosen = sport.factory(T).dock(type, view, { by, [field]: one })!.chips.filter(({ mutate }) => mutate({ by })[field] === one);
          expect(chosen, `${type} ${field}`).toHaveLength(1);
          checked += 1;
        }
      }
    }
    expect(checked).toBe(8);
  });

  it("another card: a hockey player has none to get after a red; in ice hockey a penalty of the same whistle can still be written down after it", () => {
    const [field, ice] = SPORTS as [Sport, Sport];
    const offered = (sport: Sport, classKey: string) => cards(sport, viewOf(sport, specsOf(sport, classKey, shirtsOf(sport).one)), { by: "H", class: classKey }).includes(shirtsOf(sport).one);
    expect([offered(field, "red"), offered(ice, "game_misconduct"), offered(ice, "match")]).toEqual([false, true, true]);
  });
});

describe("a player in the words of an entry", () => {
  // As football's line: "#9 Silva". The console's list and the pad's last line are given the same numbers.
  it("the shirt number stands before the name, for every entry that names one, and a player without a number has the name alone", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const cfg = periodCfg(sport.module);
      const state = livePhaseState(sport, cfg);
      const { goal, suspStart, suspEnd, setPiece, shot, attempt } = eventTypesOf(sport.spec);
      const words = (eventType: string, payload: Record<string, unknown>) =>
        sport.factory(T).activityDetail!({ t: T, eventType, payload: { by: "H", ...payload }, cfg, state, personNames: { a: "Reid", b: "Kask" }, shirtNumbers: { a: "7" } })!;
      for (const type of [goal, suspStart, suspEnd, setPiece, shot, attempt]) {
        expect(words(type, { person: "a" }), `${sport.key} ${type}`).toContain("#7 Reid");
        expect(words(type, { person: "b" }), `${sport.key} ${type}`).toMatch(/(^|[^#\d] )Kask/);
        expect(words(type, { person: "b" })).not.toContain("#");
        checked++;
      }
      // Two in one, and the entry has its own names for them: who comes on, then who goes off.
      const spoken = (key: string, vars?: Record<string, string | number>) => (vars === undefined ? key : `${vars.on} for ${vars.off}`);
      for (const [on, off, reads] of [["a", "b", "#7 Reid for Kask"], ["b", "a", "Kask for #7 Reid"]] as const) {
        const payload = { side: "H", off, on: { personId: on, slot: "starting", orderNo: 1 } };
        const line = sport.factory(T).activityDetail!({ t: spoken, eventType: SWAP_TYPE, payload, cfg, state, personNames: { a: "Reid", b: "Kask" }, shirtNumbers: { a: "7" } });
        expect(line, sport.key).toBe(`scorepad.attribution.home · ${reads}`);
        checked++;
      }
      const injured = sport.factory(T).activityDetail!({ t: T, eventType: "core.lineup.retirement", payload: { side: "H", personId: "a" }, cfg, state, personNames: { a: "Reid" }, shirtNumbers: { a: "7" } });
      expect(injured, sport.key).toBe("scorepad.attribution.home · #7 Reid");
      checked++;
    }
    expect(checked).toBe(12 + 4 + 2);
  });
});

describe("the FIH escalation hint — hockey's alone, and the S13 sentence reused", () => {
  const sport = SPORTS[0]!;
  const cfg = periodCfg(sport.module);
  const phase = () => firstPlayPhase(sport, cfg);

  function afterGreen(personId: string): PeriodStateLike {
    return foldPeriod(sport.module, cfg, [
      ["core.start"],
      ["hockey.suspension.start", { by: "H", person: personId, class: "green", at: { period: phase(), elapsed: 10 } }],
      ["hockey.suspension.end", { by: "H", person: personId, class: "green" }],
    ]);
  }

  it("the kernel publishes `escalate` for hockey and the dock swaps its title once that player is named", () => {
    const state = afterGreen("H-p2");
    const view = viewFor(sport, cfg, state);
    expect((summaryOf(sport.module, state) as { detail: { escalate: string[] } }).detail.escalate).toContain("H-p2");

    const plain = sport.factory(T).dock("hockey.suspension.start", view, { by: "H" })!;
    expect(plain.title).toBe("pad.hockey.dock.suspension.title");
    const escalating = sport.factory(T).dock("hockey.suspension.start", view, { by: "H", person: "H-p2" })!;
    expect(escalating.title, "the S13 sentence must be reused, never reminted").toBe("pad.pp.escalation");
    // A different player on the same side is NOT escalating.
    const other = sport.factory(T).dock("hockey.suspension.start", view, { by: "H", person: "H-p3" })!;
    expect(other.title).toBe("pad.hockey.dock.suspension.title");
  });

  it("ice hockey's summary carries no `escalate` at all, so its dock can never show the hint", () => {
    const ice = SPORTS[1]!;
    const iceCfg = periodCfg(ice.module);
    const state = foldPeriod(ice.module, iceCfg, [
      ["core.start"],
      ["icehockey.suspension.start", { by: "H", person: "H-p2", class: "minor" }],
    ]);
    expect((summaryOf(ice.module, state) as { detail: Record<string, unknown> }).detail.escalate).toBeUndefined();
    const dock = ice.factory(T).dock("icehockey.suspension.start", viewFor(ice, iceCfg, state), {
      by: "H",
      person: "H-p2",
    })!;
    expect(dock.title).toBe("pad.icehockey.dock.suspension.title");
  });
});

describe("the strip owns the two facts the chassis headline is the only surface for", () => {
  it("the shoot-out tally, per side AND named by its federation's own label", () => {
    const sport = SPORTS[1]!; // ice hockey — GWS
    const cfg = periodCfg(sport.module);
    const specs: Spec[] = [["core.start"]];
    for (let i = 0; i < 8; i += 1) {
      const s = foldPeriod(sport.module, cfg, specs);
      if (s.phase === "SHOOTOUT") break;
      const next = nextAdvanceOf(sport.module, s);
      if (next === null) break;
      specs.push(["icehockey.period.advance", { to: next }]);
    }
    specs.push(["icehockey.shootout.attempt", { by: "H", scored: true }]);
    specs.push(["icehockey.shootout.attempt", { by: "A", scored: false }]);
    const state = foldPeriod(sport.module, cfg, specs);
    const bug = sport.factory(T).scorebug(viewFor(sport, cfg, state));
    expect(bug.strip.find((i) => i.id === "shootout")?.value).toBe("1–0");
    expect(bug.strip.find((i) => i.id === "shootout")?.label).toBe("pad.icehockey.strip.shootout");
    expect(bug.halves[0].sub).toBe("(1)");
    expect(bug.halves[1].sub).toBe("(0)");
    expect(bug.strip.find((i) => i.id === "nextTaker")).toBeDefined();
  });

  it("the overtime decision, which otherwise exists only as `(OT)` in the chassis headline", () => {
    const sport = SPORTS[1]!;
    const cfg = periodCfg(sport.module);
    const specs: Spec[] = [["core.start"]];
    for (let i = 0; i < 8; i += 1) {
      const s = foldPeriod(sport.module, cfg, specs);
      if (String(s.phase).startsWith("OT")) break;
      const next = nextAdvanceOf(sport.module, s);
      if (next === null) break;
      specs.push(["icehockey.period.advance", { to: next }]);
    }
    const inOt = foldPeriod(sport.module, cfg, specs);
    expect(String(inOt.phase)).toMatch(/^OT/);
    // The phase item alone carries the LIVE overtime state…
    expect(sport.factory(T).scorebug(viewFor(sport, cfg, inOt)).strip[0]!.value).toBe(inOt.phase);
    // …and once it decides the match, a dedicated item carries the fact the
    // headline spells `(OT)`.
    const decided = foldPeriod(sport.module, cfg, [...specs, ["icehockey.goal", { by: "H" }]]);
    expect((decided.outcome as { method: string }).method).toBe("extra_time");
    expect(sport.factory(T).scorebug(viewFor(sport, cfg, decided)).strip.find((i) => i.id === "ot")).toBeDefined();
    expect(sport.factory(T).scorebug(viewFor(sport, cfg, inOt)).strip.find((i) => i.id === "ot")).toBeUndefined();
  });

  it("period, strength and box are ONE lit readout — the band's three machine values", () => {
    // A 320px read of the real board: the box countdown rendered as cream prose
    // beside two lit pills made the most urgent value on the band the quietest.
    // All three are machine readouts of the same state and are lit together.
    for (const sport of SPORTS) {
      const cfg = periodCfg(sport.module);
      const classKey = Object.keys(
        (cfg as { suspensions: { classes: Record<string, unknown> } }).suspensions.classes,
      )[0]!;
      const phase = firstPlayPhase(sport, cfg);
      const state = foldPeriod(sport.module, cfg, [
        ["core.start"],
        [
          `${sport.key}.suspension.start`,
          { by: "H", person: "H-p2", class: classKey, at: { period: phase, elapsed: 30 } },
        ],
      ]);
      const strip = sport.factory(T).scorebug(viewFor(sport, cfg, state)).strip;
      expect(strip.map((i) => i.id)).toEqual(["period", "strength", "box"]);
      for (const item of strip) expect(item.tone, `${sport.key}/${item.id}`).toBe("led");
    }
  });

  it("the set-piece tile is FULL WIDTH, so the optional release tile cannot strand it on half a row", () => {
    for (const sport of SPORTS) {
      const cfg = periodCfg(sport.module);
      const tiles = sport.factory(T).tiles(viewFor(sport, cfg, livePhaseState(sport, cfg)));
      expect(tiles.find((t2) => t2.id === SHEET_SET_PIECE)?.span).toBe(4);
      // Every other tile on the board is a half — the grid is two lanes of 2.
      for (const tile of tiles) {
        expect([2, 4], `${sport.key}/${tile.id}`).toContain(tile.span);
      }
    }
  });

  it("the strength chip is the KERNEL's, including ice hockey's inverted overtime advantage", () => {
    const sport = SPORTS[1]!;
    const cfg = periodCfg(sport.module);
    const state = foldPeriod(sport.module, cfg, [
      ["core.start"],
      ["icehockey.suspension.start", { by: "H", person: "H-p2", class: "minor" }],
    ]);
    const chip = sport.factory(T).scorebug(viewFor(sport, cfg, state)).strip.find((i) => i.id === "strength");
    // Regulation: the OFFENDER is short. 5 skaters becomes 4.
    expect(chip?.value).toBe("4v5");
    expect(chip?.value).toBe(
      (summaryOf(sport.module, state) as { detail: { strength: string } }).detail.strength,
    );
  });
});

// ---------------------------------------------------------------------------
// 6a. THE NUMBER ON THE PAD IS THE ENGINE'S OFFICIAL SCORE
//
// R6 fix pass 2, gap 1. The scorebug read `state.goals`, which is NOT the
// official score wherever `preset.shootoutWinnerGoal` is set: ice hockey
// credits the shoot-out winner a goal in the record (IIHF Rule 87 / NHL Rule
// 84.4), so a 2-2 match won on the shoot-out is RECORDED 3-2 while the fold's
// `goals` stay 2-2. `kernel.ts:2526` derives it ONCE (`officialScore`) and
// publishes it on both `headline` and `perSide`, precisely so the headline and
// the standings ledger cannot fork — and the pad had forked from both.
//
// Every fixture below folds the shoot-out THROUGH to a decided result, which is
// what the wave's original shoot-out tests never did: they stopped mid-attempt,
// where `officialScore` credits nothing and the two numbers agree by accident.
// ---------------------------------------------------------------------------

describe("the pad shows the ENGINE's official score, not the goals it happened to fold", () => {
  for (const sport of SPORTS) {
    it(`${sport.key}: a shoot-out folded to a DECIDED result puts the headline's own numbers on the pad`, () => {
      const { variant, cfg } = shootoutCfgOf(sport.module);
      const e = eventTypesOf(sport.spec);
      // A level match in PLAY, so the shoot-out is the only thing that can move
      // the record — and so a pad reading `state.goals` shows a DRAW.
      const { state } = decidedShootout(sport.module, cfg, [
        [e.goal, { by: "H" }],
        [e.goal, { by: "A" }],
      ]);
      expect(String(state.phase), variant).toBe("done");
      expect((state.outcome as { kind: string; method: string }).method).toBe("shootout");
      const goals = state.goals as { home: number; away: number };
      expect(goals.home, "the fixture is not level in play").toBe(goals.away);

      const summary = summaryOf(sport.module, state) as { headline: string };
      const headline = /^(\d+) — (\d+)/.exec(summary.headline);
      expect(headline, `unparseable headline "${summary.headline}"`).not.toBeNull();

      const bug = sport.factory(T).scorebug(viewFor(sport, cfg, state));
      expect(bug.halves[0]!.big, summary.headline).toBe(headline![1]);
      expect(bug.halves[1]!.big, summary.headline).toBe(headline![2]);
    });
  }

  it("both ends of `shootoutWinnerGoal` — ice hockey CREDITS the winner, field hockey deliberately does not", () => {
    // The fixture that proves the fixture. If the pad were still reading
    // `state.goals`, the field-hockey row below would pass unchanged — the two
    // presets share ONE kernel and differ only in this flag, so a test that ran
    // on field hockey alone could never see the defect at all.
    const rows = SPORTS.map((sport) => {
      const { cfg } = shootoutCfgOf(sport.module);
      const e = eventTypesOf(sport.spec);
      const { state } = decidedShootout(sport.module, cfg, [
        [e.goal, { by: "H" }],
        [e.goal, { by: "A" }],
      ]);
      const goals = state.goals as { home: number; away: number };
      const bug = sport.factory(T).scorebug(viewFor(sport, cfg, state));
      return { key: sport.key, goals, big: [bug.halves[0]!.big, bug.halves[1]!.big] as const };
    });

    const ice = rows.find((r) => r.key === "icehockey")!;
    // The WINNER's number is one ahead of the goals actually scored…
    expect(ice.big[0]).toBe(String(ice.goals.home + 1));
    expect(ice.big[0]).not.toBe(String(ice.goals.home));
    // …and the loser's is untouched.
    expect(ice.big[1]).toBe(String(ice.goals.away));

    const field = rows.find((r) => r.key === "hockey")!;
    // FIH has already paid for the shoot-out win in points, so moving GF/GD
    // would charge the same result twice (hockey/DOMAIN.md:67). The recorded
    // score stays the drawn one, and so does the pad's.
    expect(field.big[0]).toBe(String(field.goals.home));
    expect(field.big[1]).toBe(String(field.goals.away));
  });

  it("the pad's whole half — number AND shoot-out tally — reproduces `perSide.line` exactly", () => {
    // The kernel renders one string per side, `${official}${tally ? ` (${n})` : ""}`
    // (kernel.ts:2541). The pad splits it across `big` and `sub` and reads the
    // tally from `detail.shootout`; if those two ever came from different
    // places, this is where it would show.
    for (const sport of SPORTS) {
      const { cfg } = shootoutCfgOf(sport.module);
      const e = eventTypesOf(sport.spec);
      const { state } = decidedShootout(sport.module, cfg, [[e.goal, { by: "H" }], [e.goal, { by: "A" }]]);
      const summary = summaryOf(sport.module, state) as { perSide: { entrantId: string; line: string }[] };
      const bug = sport.factory(T).scorebug(viewFor(sport, cfg, state));
      const entrants = state.entrants as { home: string; away: string };
      for (const [index, side] of (["home", "away"] as const).entries()) {
        const line = summary.perSide.find((r) => r.entrantId === entrants[side])!.line;
        const half = bug.halves[index]!;
        expect(`${half.big}${half.sub === undefined ? "" : ` ${half.sub}`}`, `${sport.key}/${side}`).toBe(line);
      }
    }
  });

  it("falls back to the folded goals when the summary carries no side rows at all", () => {
    // `PadHostView.summary` is `unknown` — the host hands `pipeline.summary`
    // through without a schema. A summary with no `perSide` must not render a
    // blank or a zero: the pre-fix reading is the honest failure, right
    // everywhere except a credited shoot-out. (Mutation target: without this,
    // the fallback arm is unreachable and any value would survive.)
    const sport = SPORTS[1]!;
    const cfg = periodCfg(sport.module);
    const state = livePhaseState(sport, cfg, [["icehockey.goal", { by: "H" }], ["icehockey.goal", { by: "H" }]]);
    const bug = sport.factory(T).scorebug({ ...viewFor(sport, cfg, state), summary: {} });
    expect(bug.halves[0]!.big).toBe("2");
    expect(bug.halves[1]!.big).toBe("0");
  });

  // Task 8 fix round 2 (review re-review round 1, Important I1(b), ruling
  // R43): P2 in the reviewer's mutant table swapped `period-shared.ts`'s
  // `side` literals — the ONE producer both hockey and ice hockey share —
  // and survived the whole v3 scope. Derived from EACH sport's own goal
  // split (2 for home, 1 for away), never a typed index table, and swept
  // across both `SPORTS` entries because they share the one producer.
  it("marks each half with its OWN side, for BOTH hockey and ice hockey — home's half carries HOME's goals (kills a side swap)", () => {
    for (const sport of SPORTS) {
      const cfg = periodCfg(sport.module);
      const e = eventTypesOf(sport.spec);
      const state = livePhaseState(sport, cfg, [
        [e.goal, { by: "H" }],
        [e.goal, { by: "H" }],
        [e.goal, { by: "A" }],
      ]);
      const bug = sport.factory(T).scorebug(viewFor(sport, cfg, state));
      const home = bug.halves.find((h) => h.side === "home");
      const away = bug.halves.find((h) => h.side === "away");
      expect(home?.big, sport.key).toBe("2");
      expect(away?.big, sport.key).toBe("1");
    }
  });

  it("an UNDECIDED shoot-out credits nothing — the pad and the fold still agree mid-attempt", () => {
    // `officialScore` is gated on the DECIDED outcome, so the pad must not run
    // ahead of it. This is the case the wave's original test covered, kept so
    // the fix cannot overshoot into crediting a goal the engine has not.
    const sport = SPORTS[1]!; // ice hockey — the sport that credits at all
    const { cfg } = shootoutCfgOf(sport.module);
    const { specs } = decidedShootout(sport.module, cfg);
    const midway = foldPeriod(sport.module, cfg, specs.slice(0, -1));
    expect(String(midway.phase), "the fixture is no longer mid-shoot-out").toBe("SHOOTOUT");
    const goals = midway.goals as { home: number; away: number };
    const bug = sport.factory(T).scorebug(viewFor(sport, cfg, midway));
    expect(bug.halves[0]!.big).toBe(String(goals.home));
    expect(bug.halves[1]!.big).toBe(String(goals.away));
  });
});

// ---------------------------------------------------------------------------
// 6b. The penalty box, and the four guards a mutation sweep found untested
// ---------------------------------------------------------------------------

describe("the box's countdown says only what it can honestly say", () => {
  const sport = SPORTS[0]!; // hockey — the only sport with a PERMANENT class
  const cfg = periodCfg(sport.module);

  it("a PERMANENT card shows the rest-of-match word, even when the umpire awarded minutes", () => {
    // `expiryOf` derives an expiry from `payload.minutes ?? cls.minutes`, so a
    // red card carrying the umpire's own five minutes DOES get an `expiresAt`
    // — the team is back to full strength then. The PLAYER never returns, so a
    // countdown beside their name would be a lie about the person even while
    // it is true about the side.
    const phase = firstPlayPhase(sport, cfg);
    const state = foldPeriod(sport.module, cfg, [
      ["core.start"],
      ["hockey.suspension.start", { by: "H", person: "H-p2", class: "red", minutes: 5, at: { period: phase, elapsed: 60 } }],
    ]);
    const susp = (state.suspensions as { permanent: boolean; expiresAt?: unknown }[])[0]!;
    expect(susp.permanent, "the fixture is not a permanent card").toBe(true);
    expect(susp.expiresAt, "the fixture has no expiry to be tempted by").toBeDefined();

    const view = timedViewFor(sport, cfg, state);
    expect(boxOf(view)[0]!.remaining).toBeNull();
    const item = sport.factory(T).scorebug(view).strip.find((i) => i.id === "box");
    expect(item?.value).toBe("pad.hockey.strip.permanent");
    expect(item?.value).not.toMatch(/\d:\d{2}/);
  });

  it("a card whose time runs into the NEXT period counts down only once the fold is in that period", () => {
    // 14:00 of a fifteen-minute quarter plus a two-minute green: `expiryOf`
    // carries the remainder into the next period rather than clipping it.
    const first = firstPlayPhase(sport, cfg);
    const carded: Spec[] = [
      ["core.start"],
      ["hockey.suspension.start", { by: "H", person: "H-p2", class: "green", at: { period: first, elapsed: 840 } }],
    ];
    const beforeWhistle = foldPeriod(sport.module, cfg, carded);
    const expiry = (beforeWhistle.suspensions as { expiresAt: { period: string; elapsed: number } }[])[0]!.expiresAt;
    expect(expiry.period, "the fixture no longer straddles a whistle").not.toBe(first);

    const next = nextAdvanceOf(sport.module, beforeWhistle)!;
    const afterWhistle = foldPeriod(sport.module, cfg, [...carded, ["hockey.period.advance", { to: next }]]);
    expect(afterWhistle.suspensions, "the whistle swept a card that had not run out").toHaveLength(1);
    // `state.asOf` still names the CLOSED period. Subtracting across the
    // whistle would print a number that is arithmetic on two different clocks.
    expect(boxOf(timedViewFor(sport, cfg, afterWhistle))[0]!.remaining).toBeNull();
    // CORRECTED, R6 fix pass 2 gap 3. This line used to assert the box item was
    // absent altogether, which pinned the defect rather than the rule: carrying
    // over is the NORMAL case for a card late in a period, and the pad went
    // quiet about a player who was still serving until something was stamped in
    // the new period. "No countdown" was right; "no row" was not.
    const carriedOver = sport.factory(T).scorebug(timedViewFor(sport, cfg, afterWhistle)).strip.find((i) => i.id === "box");
    expect(carriedOver, "the carried-over card vanished from the band").toBeDefined();
    expect(carriedOver!.value).toBe("pad.hockey.class.green");
    expect(carriedOver!.value).not.toMatch(/\d+:\d{2}/);

    // Once a STAMPED event lands in the new period, the two agree again.
    const inNext = foldPeriod(sport.module, cfg, [
      ...carded,
      ["hockey.period.advance", { to: next }],
      ["hockey.goal", { by: "A", at: { period: expiry.period, elapsed: expiry.elapsed - 20 } }],
    ]);
    expect(boxOf(timedViewFor(sport, cfg, inNext))[0]!.remaining).toBe(20);
    expect(sport.factory(T).scorebug(timedViewFor(sport, cfg, inNext)).strip.find((i) => i.id === "box")?.value).toBe("0:20");
  });
});

describe("the box countdown counts DOWN — against the host's live clock, not the last thing recorded", () => {
  // R6 fix pass 2, gap 2. `state.asOf` moves only when an event is STAMPED, so
  // a countdown measured against it stands still through every second of play
  // in which nothing happened — which is most of them, and all of the ones a
  // scorer is watching the box for. Commit 0909063bf lit this as the band's
  // "most urgent number" and it never changed.
  //
  // Every `clockAt` below comes out of the REAL host derivation — `stampOf` on
  // a clock built by `initClock`/`startClock` — never a hand-written literal,
  // because it is the same function `pad-host.tsx`'s `send` gateway stamps
  // with and a literal would prove only this test's own arithmetic.
  const sport = SPORTS[0]!; // hockey
  const cfg = periodCfg(sport.module);
  const T0 = 1_700_000_000_000;

  /** The view the host would build `secondsIn` seconds into the period, with a
   *  clock a scorer started at the whistle. */
  function viewAt(state: PeriodStateLike, period: string, secondsIn: number): PadHostView {
    const running = startClock(initClock(period, 0), T0);
    return { ...timedViewFor(sport, cfg, state), clockAt: stampOf(running, T0 + secondsIn * 1000) };
  }

  function boxValue(view: PadHostView): string | undefined {
    return sport.factory(T).scorebug(view).strip.find((i) => i.id === "box")?.value;
  }

  it("the SAME state, with no event stamped, shows a smaller number as the host clock advances", () => {
    const phase = firstPlayPhase(sport, cfg);
    const state = foldPeriod(sport.module, cfg, [
      ["core.start"],
      ["hockey.suspension.start", { by: "H", person: "H-p2", class: "green", at: { period: phase, elapsed: 60 } }],
    ]);
    const expiry = (state.suspensions as { expiresAt: { period: string; elapsed: number } }[])[0]!.expiresAt;
    expect(expiry.period, "the fixture straddles a whistle").toBe(phase);

    // One state object, three readings. Nothing is folded in between: this is
    // exactly the two minutes of play in which a scorer records nothing.
    expect(boxOf(viewAt(state, phase, 60))[0]!.remaining).toBe(expiry.elapsed - 60);
    expect(boxOf(viewAt(state, phase, 100))[0]!.remaining).toBe(expiry.elapsed - 100);
    expect(boxOf(viewAt(state, phase, 140))[0]!.remaining).toBe(expiry.elapsed - 140);

    const readings = [60, 100, 140].map((s) => boxValue(viewAt(state, phase, s)));
    expect(new Set(readings).size, `the band never moved: ${readings.join(" / ")}`).toBe(3);
    for (const reading of readings) expect(reading).toMatch(/^\d+:\d{2}$/);
    // …and it is strictly decreasing, not merely different.
    expect(boxOf(viewAt(state, phase, 100))[0]!.remaining!).toBeLessThan(boxOf(viewAt(state, phase, 60))[0]!.remaining!);
  });

  it("reaches 0:00 while the ENGINE still holds the suspension — the lazy sweep is not to be `fixed` from here", () => {
    const phase = firstPlayPhase(sport, cfg);
    const state = foldPeriod(sport.module, cfg, [
      ["core.start"],
      ["hockey.suspension.start", { by: "H", person: "H-p2", class: "green", at: { period: phase, elapsed: 60 } }],
    ]);
    const expiry = (state.suspensions as { expiresAt: { elapsed: number } }[])[0]!.expiresAt;
    const past = viewAt(state, phase, expiry.elapsed + 45);
    expect(boxOf(past)[0]!.remaining, "the countdown went negative").toBe(0);
    expect(boxValue(past)).toBe("0:00");
    // The fold has NOT released them — release is swept at the next stamped
    // event (kernel.ts:842-843). The display and the state disagreeing here is
    // the documented behaviour, not a bug to close by writing back.
    expect(state.suspensions).toHaveLength(1);
  });

  it("a live clock in ANOTHER period is not subtracted across the whistle", () => {
    const first = firstPlayPhase(sport, cfg);
    const carded: Spec[] = [
      ["core.start"],
      ["hockey.suspension.start", { by: "H", person: "H-p2", class: "green", at: { period: first, elapsed: 840 } }],
    ];
    const beforeWhistle = foldPeriod(sport.module, cfg, carded);
    const next = nextAdvanceOf(sport.module, beforeWhistle)!;
    const afterWhistle = foldPeriod(sport.module, cfg, [...carded, ["hockey.period.advance", { to: next }]]);
    const expiry = (afterWhistle.suspensions as { expiresAt: { period: string } }[])[0]!.expiresAt;

    // The scorer has restarted the clock in the CLOSED period's successor…
    const inFirstAgain = viewAt(afterWhistle, first, 30);
    expect(expiry.period, "the fixture no longer straddles a whistle").not.toBe(first);
    expect(boxOf(inFirstAgain)[0]!.remaining, "subtracted two different clocks").toBeNull();
    // …and once the live clock IS in the expiry's own period, the number is back.
    expect(boxOf(viewAt(afterWhistle, expiry.period, 10))[0]!.remaining).not.toBeNull();
  });

  it("falls back to the fold's own stamp when the host offers no live clock", () => {
    // A pad nobody has started and whose fold left no stamp in this period is a
    // clock that has never been told the time (`PadClock.known`), and the host
    // says nothing rather than offering its placeholder zero. The match does use
    // a clock: without one there is no number at all (`suspension-stamp.test.ts`).
    const phase = firstPlayPhase(sport, cfg);
    const state = foldPeriod(sport.module, cfg, [
      ["core.start"],
      ["hockey.suspension.start", { by: "H", person: "H-p2", class: "green", at: { period: phase, elapsed: 60 } }],
    ]);
    expect(stampOf(initClock(phase), T0 + 90_000), "an unknown clock spoke").toBeUndefined();
    const view = { ...timedViewFor(sport, cfg, state), clockAt: stampOf(initClock(phase), T0 + 90_000) };
    const expiry = (state.suspensions as { expiresAt: { elapsed: number } }[])[0]!.expiresAt;
    // `state.asOf` is the card's own stamp, 60s in — the pre-fix reading.
    expect(boxOf(view)[0]!.remaining).toBe(expiry.elapsed - 60);
  });
});

describe("R6 fix pass 4, finding 3 — a PAUSED clock must not out-rank a LATER fold stamp", () => {
  // `view.clockAt ?? state.asOf` used to prefer the pad clock even while
  // PAUSED, and `reseatClock` only re-seeds on a period change — so a pad
  // mounted mid-period, paused, never started, could sit on a stale reading
  // forever while ANOTHER device kept recording. The fix (`laterAsOf`,
  // ../skins/period-shared.ts) takes whichever of the two is LATER within
  // the same period, so a stale paused reading can only ever be corrected
  // UP, never trusted past what the fold already knows happened.
  const sport = SPORTS[0]!; // hockey
  const cfg = periodCfg(sport.module);
  const T0 = 1_700_000_555_000;

  it("takes the LATER fold stamp over a stale PAUSED clock — the reported scenario, verbatim", () => {
    // Mount mid-period paused, never start it — a yellow card (5-minute
    // nominal) started at 0:10 expires at 5:10 (310s), so both readings
    // below stay inside its active window and the lazy sweep does not
    // release it out from under the assertion.
    const phase = firstPlayPhase(sport, cfg);
    const paused = initClock(phase, 100);
    const staleClockAt = stampOf(paused, T0)!;
    expect(staleClockAt).toEqual({ period: phase, elapsed: 100 });

    // …let ANOTHER device push `state.asOf` forward, past the stale clock's
    // own reading, by recording a goal — hockey's yellow class carries no
    // `releaseOnGoal`, so the goal cannot itself change the suspension's
    // `expiresAt`; only `asOf` moves.
    const state = foldPeriod(sport.module, cfg, [
      ["core.start"],
      ["hockey.suspension.start", { by: "H", person: "H-p2", class: "yellow", at: { period: phase, elapsed: 10 } }],
      ["hockey.goal", { by: "A", at: { period: phase, elapsed: 250 } }],
    ]);
    expect((state.asOf as { elapsed: number }).elapsed, "the fold's own stamp must be the later one").toBe(250);
    expect(state.suspensions, "the sweep released it before the assertion could run").toHaveLength(1);

    const view = { ...timedViewFor(sport, cfg, state), clockAt: staleClockAt };
    const expiry = (state.suspensions as { expiresAt: { elapsed: number } }[])[0]!.expiresAt;
    // Measured against the FRESHER stamp (250s), not the stale paused clock
    // (100s): the pre-fix reading would have been `expiry.elapsed - 100`,
    // 150s MORE box time than the kernel will actually serve.
    const wrongPreFixReading = expiry.elapsed - 100;
    const remaining = boxOf(view)[0]!.remaining;
    expect(remaining, "reported MORE box time than the kernel will serve").toBe(Math.max(0, expiry.elapsed - 250));
    expect(remaining, "regressed to the stale pre-fix reading").not.toBe(wrongPreFixReading);
  });

  it("still prefers the LIVE clock while it is genuinely ahead of the fold — the running case is unchanged", () => {
    const phase = firstPlayPhase(sport, cfg);
    const state = foldPeriod(sport.module, cfg, [
      ["core.start"],
      ["hockey.suspension.start", { by: "H", person: "H-p2", class: "green", at: { period: phase, elapsed: 60 } }],
    ]);
    const running = startClock(initClock(phase, 60), T0);
    const clockAt = stampOf(running, T0 + 40_000)!; // 100s — ahead of the fold's own 60s stamp
    expect(clockAt.elapsed).toBe(100);
    const view = { ...timedViewFor(sport, cfg, state), clockAt };
    const expiry = (state.suspensions as { expiresAt: { elapsed: number } }[])[0]!.expiresAt;
    expect(boxOf(view)[0]!.remaining).toBe(expiry.elapsed - 100);
  });

  it("a cross-period mismatch still prefers clockAt, unchanged from before this fix", () => {
    // laterAsOf only compares WITHIN a period; a different period is not
    // "earlier or later", it is incomparable, and boxOf's own
    // `expires.period !== asOf.period` guard already turns that into `null`.
    const phase = firstPlayPhase(sport, cfg);
    const state = foldPeriod(sport.module, cfg, [
      ["core.start"],
      ["hockey.suspension.start", { by: "H", person: "H-p2", class: "green", at: { period: phase, elapsed: 60 } }],
    ]);
    const clockAt = { period: "SOME-OTHER-PHASE", elapsed: 5 };
    const view = { ...timedViewFor(sport, cfg, state), clockAt };
    // Neither reading names the suspension's own period, so there is no
    // countdown either way — the assertion is that this does not throw and
    // resolves to the same `null` the pre-fix code already gave it.
    expect(boxOf(view)[0]!.remaining).toBeNull();
  });
});

describe("nobody serving a suspension is ever missing from the strip", () => {
  // R6 fix pass 2, gap 3. A box occupant the pad cannot count down for used to
  // be dropped from the band ENTIRELY, so a scorer read `Q2 · 5v4` with nothing
  // to say who was off — while somebody was actually serving. Carrying over is
  // the NORMAL case for a card late in a period, and an unstamped card never
  // gets an expiry at all, so both are ordinary rather than exotic.
  //
  // The item carries the class WORD, never a number: minutes across a whistle
  // are arithmetic on two clocks (`sweepThroughPhase` is the kernel's), and a
  // card with no expiry has no arithmetic to do at all.
  const sport = SPORTS[0]!; // hockey — the green card carries over cleanly
  const cfg = periodCfg(sport.module);

  it("a card whose time runs into the NEXT period still names itself, with no number", () => {
    const first = firstPlayPhase(sport, cfg);
    const carded: Spec[] = [
      ["core.start"],
      ["hockey.suspension.start", { by: "H", person: "H-p2", class: "green", at: { period: first, elapsed: 840 } }],
    ];
    const beforeWhistle = foldPeriod(sport.module, cfg, carded);
    const expiry = (beforeWhistle.suspensions as { expiresAt: { period: string } }[])[0]!.expiresAt;
    expect(expiry.period, "the fixture no longer straddles a whistle").not.toBe(first);

    const next = nextAdvanceOf(sport.module, beforeWhistle)!;
    const afterWhistle = foldPeriod(sport.module, cfg, [...carded, ["hockey.period.advance", { to: next }]]);
    expect(afterWhistle.suspensions, "the whistle swept a card that had not run out").toHaveLength(1);

    const strip = sport.factory(T).scorebug(timedViewFor(sport, cfg, afterWhistle)).strip;
    // The strength chip says a side is short…
    expect(strip.find((i) => i.id === "strength")?.value).toBe("10v11");
    // …so the box row must say who, and must not invent a countdown.
    const box = strip.find((i) => i.id === "box");
    expect(box, "somebody is serving and the band says nothing about it").toBeDefined();
    expect(box!.value).toBe("pad.hockey.class.green");
    expect(box!.value).not.toMatch(/\d+:\d{2}/);
    expect(box!.tone).toBe("led");
  });

  it("an UNSTAMPED card names itself too — it has no expiry, so it never gets a number at all", () => {
    const unstamped = foldPeriod(sport.module, cfg, [
      ["core.start"],
      ["hockey.suspension.start", { by: "H", person: "H-p2", class: "yellow" }],
    ]);
    expect((unstamped.suspensions as { expiresAt?: unknown }[])[0]!.expiresAt).toBeUndefined();
    const box = sport.factory(T).scorebug(timedViewFor(sport, cfg, unstamped)).strip.find((i) => i.id === "box");
    expect(box, "an unstamped card left the band silent").toBeDefined();
    expect(box!.value).toBe("pad.hockey.class.yellow");
    expect(box!.value).not.toMatch(/\d+:\d{2}/);
  });

  it("a countdown, where one exists, still wins over the word", () => {
    // The three arms in priority order: a real countdown beats the rest-of-match
    // word, which beats the bare class word.
    const phase = firstPlayPhase(sport, cfg);
    const state = foldPeriod(sport.module, cfg, [
      ["core.start"],
      ["hockey.suspension.start", { by: "H", person: "H-p2", class: "green", at: { period: phase, elapsed: 30 } }],
      ["hockey.suspension.start", { by: "A", person: "A-p2", class: "yellow" }],
    ]);
    expect(boxOf(timedViewFor(sport, cfg, state))).toHaveLength(2);
    const box = sport.factory(T).scorebug(timedViewFor(sport, cfg, state)).strip.find((i) => i.id === "box");
    expect(box!.value).toMatch(/^\d+:\d{2}$/);
  });
});

describe("the release sheet ends the suspension the scorer actually picked", () => {
  it("names the CARDED side, not a default — the fold refuses an end event aimed at the wrong entrant", () => {
    const sport = SPORTS[1]!;
    const cfg = periodCfg(sport.module);
    // AWAY only, deliberately: a payload that fell back to the home entrant
    // would fold on a home-carded fixture and hide itself.
    const carded: Spec[] = [
      ["core.start"],
      ["icehockey.suspension.start", { by: "A", person: "A-p2", class: "minor" }],
    ];
    const state = foldPeriod(sport.module, cfg, carded);
    const view = viewFor(sport, cfg, state);
    const sheet = sport.factory(T).sheets!(view)[SHEET_RELEASE] as GuidedSheetSpec;
    const option = (sheet.steps[0] as { options: { id: string }[] }).options[0]!;
    const payload = sheet.buildPayload({ target: option.id });
    expect(payload.by).toBe((state.entrants as { away: string }).away);
    expect(payload.person).toBe("A-p2");
    expect(payload.class).toBe("minor");
    expect(phaseVerdict(sport.module, state, sheet.event, payload)).toBe("accepted");
    // …and the wrong side really is refused, which is what makes the line above
    // an assertion rather than a coincidence.
    expect(
      phaseVerdict(sport.module, state, sheet.event, { by: (state.entrants as { home: string }).home }),
    ).not.toBe("accepted");
  });
});

describe("the shoot-out tile disables the side whose turn it is not", () => {
  it("follows the kernel's own alternation, which refuses an out-of-turn attempt outright", () => {
    const sport = SPORTS[1]!;
    const cfg = periodCfg(sport.module);
    const specs: Spec[] = [["core.start"]];
    for (let i = 0; i < 8; i += 1) {
      const s = foldPeriod(sport.module, cfg, specs);
      if (s.phase === "SHOOTOUT") break;
      const next = nextAdvanceOf(sport.module, s);
      if (next === null) break;
      specs.push(["icehockey.period.advance", { to: next }]);
    }
    const check = (state: PeriodStateLike, expected: "home" | "away") => {
      const view = viewFor(sport, cfg, state);
      const tiles = sport.factory(T).tiles(view);
      const other = expected === "home" ? "away" : "home";
      expect(tiles.find((t2) => t2.id === `attempt-${expected}`)?.disabled).toBeUndefined();
      expect(tiles.find((t2) => t2.id === `attempt-${other}`)?.disabled, `${other} should be disabled`).toBe(true);
      // The disabled side is not merely greyed: the fold would refuse it.
      const sheet = sport.factory(T).sheets!(view)[`attempt-${other}`] as GuidedSheetSpec;
      expect(phaseVerdict(sport.module, state, sheet.event, sheet.buildPayload({ outcome: "scored" }))).toBe("other");
    };
    // AT THE START, NEITHER IS DISABLED — and that is the engine's rule, not a
    // gap. `expectedKicker([])` returns null ("either side may start",
    // `period/shootout.ts:80-81`) and `applyShootoutAttempt` only refuses once
    // an order exists, so a pad that greyed one side here would be inventing an
    // alternation the kernel does not have.
    const opening = foldPeriod(sport.module, cfg, specs);
    const openingView = viewFor(sport, cfg, opening);
    for (const side of ["home", "away"] as const) {
      expect(sport.factory(T).tiles(openingView).find((t2) => t2.id === `attempt-${side}`)?.disabled).toBeUndefined();
      const sheet = sport.factory(T).sheets!(openingView)[`attempt-${side}`] as GuidedSheetSpec;
      expect(phaseVerdict(sport.module, opening, sheet.event, sheet.buildPayload({ outcome: "scored" })), side).toBe(
        "accepted",
      );
    }
    // Once the first attempt fixes the order, the pad follows it — both ways.
    check(foldPeriod(sport.module, cfg, [...specs, ["icehockey.shootout.attempt", { by: "H", scored: true }]]), "away");
    check(
      foldPeriod(sport.module, cfg, [
        ...specs,
        ["icehockey.shootout.attempt", { by: "A", scored: true }],
      ]),
      "home",
    );
  });
});

describe("the swap slot is offered only where a line change is recordable", () => {
  for (const sport of SPORTS) {
    it(`${sport.key}: band 2 and a play phase, and nothing else`, () => {
      const cfg = periodCfg(sport.module);
      const live = livePhaseState(sport, cfg);

      for (const band of [0, 1] as const) {
        const view = viewFor(sport, cfg, live, band);
        expect(sport.factory(T).swap!(view), `band ${band} offers a slot`).toEqual([]);
        expect(sport.factory(T).tiles(view).map((t2) => t2.id)).not.toContain("sub-home");
      }
      const ok = viewFor(sport, cfg, live, 2);
      // Sub and (W2e M12b) retirement, a pair per side, under the one gate.
      expect(sport.factory(T).swap!(ok)).toHaveLength(4);
      expect(sport.factory(T).tiles(ok).map((t2) => t2.id)).toContain("sub-home");

      // Before the first whistle, and after the last, there is no line to change.
      const pre = viewFor(sport, cfg, foldPeriod(sport.module, cfg, []), 3);
      expect(sport.factory(T).swap!(pre)).toEqual([]);
      const done = foldedPhases(sport.module).find((row) => row.phase === "done")!;
      expect(sport.factory(T).swap!(viewFor(sport, done.cfg, done.state, 3))).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// 6b. The swap sheet's rows say WHO — WS-L (R8 sweep)
// ---------------------------------------------------------------------------

/**
 * WS-L. The R7 `CandidateMeta` mechanism (types.ts, drawn by context-strip.tsx's
 * `renderCandidateRow`) puts a position badge and a role chip on a picker row
 * when the skin supplies one. Volleyball's `liberoCandidateMeta` was the first
 * populator; this pair supplied none, so ice hockey's SIX on-ice rows rendered
 * as six wrapping names with nothing to tell them apart — the exact symptom the
 * owner ruling of 2026-08-30 minted the mechanism for.
 *
 * The badge leads with the SHIRT NUMBER and falls back to the position code
 * (owner ruling 2026-09-01, superseding the position-led wording of 08-30) —
 * ice hockey is the reason: six skaters on the ice across three position groups
 * means a position-led badge leaves three forwards identical, which is the
 * complaint itself. This fixture's catalog lineup declares no numbers, so the
 * cases below split into a fallback half (guarded, so they cannot silently
 * re-interpret themselves) and a numbered half.
 *
 * Every assertion below runs against a REAL fold (`livePhaseState` ->
 * `viewFor`), and the EXPECTED value comes from `lineupsFor`'s team sheet — the
 * lineup the fold was fed — rather than from a table typed into this file or
 * from `view.squads`, which is the same object the builder reads. A drift in
 * `memberFromSlot`'s "a bench slot's position is a preference, not an
 * occupancy" rule therefore moves this test rather than leaving it agreeing
 * with itself.
 *
 * Both sports are swept because they are two `PeriodSkinSpec` instances over
 * ONE builder: a per-sport regression (a key table missing an entry, a badge
 * sourced from the wrong side) is invisible from one of them.
 */
describe("the swap sheet distinguishes its candidate rows by position and role", () => {
  for (const sport of SPORTS) {
    describe(sport.key, () => {
      const cfg = periodCfg(sport.module);

      function slotsNow(): SwapSlot[] {
        return sport.factory(T).swap!(viewFor(sport, cfg, livePhaseState(sport, cfg))) as SwapSlot[];
      }

      /** What the HOME team sheet declared for each person — the independent
       *  source. `undefined` for the two bench players, who are declared with
       *  neither a position nor a squad number. */
      function declaredPosition(): Map<string, string | undefined> {
        const declared = new Map<string, string | undefined>();
        for (const slot of lineupsFor(sport.module, cfg).home.slots) declared.set(slot.personId, slot.positionKey);
        return declared;
      }

      /** The badge rule is `lead = squadNumber ?? positionKey` (owner ruling
       *  2026-09-01). This fixture's team sheet comes from `lineupFromCatalog`,
       *  which declares NO squad numbers — so every assertion in the two cases
       *  below is exercising the POSITION FALLBACK, and would quietly stop
       *  doing so if numbers ever appeared in the catalog fixture. Hence the
       *  guard: it fails loudly instead of the tests re-interpreting themselves.
       *  The number-led branch is asserted separately, below. */
      function assertFixtureDeclaresNoNumbers(): void {
        for (const slot of lineupsFor(sport.module, cfg).home.slots) {
          expect(slot.squadNumber, `${slot.personId} now declares a number — these cases test the FALLBACK`).toBeUndefined();
        }
      }

      it("falls back to the position their own team sheet declared, for players the sheet left unnumbered", () => {
        assertFixtureDeclaresNoNumbers();
        const slot = slotsNow()[0]!;
        const declared = declaredPosition();
        expect(slot.offCandidates!.length, "the OFF pool is too small to be identical rows").toBeGreaterThan(1);
        for (const id of slot.offCandidates!) {
          expect(slot.candidateMeta?.[id]?.lead, id).toBe(declared.get(id));
        }
      });

      /** The same live view, but with the home team sheet NUMBERED — the
       *  arrangement a real fixture console produces (`entrant_members.
       *  squad_number` is a populated column). `initSquads` is the engine's own
       *  fold-entry, applied to the engine's own catalog lineup, which is
       *  exactly what `viewFor` does in its fallback branch. */
      function numberedSlot(): SwapSlot {
        const lineups = lineupsFor(sport.module, cfg);
        const numbered = {
          ...lineups,
          home: {
            ...lineups.home,
            slots: lineups.home.slots.map((s, i) => ({ ...s, squadNumber: (i + 1) * 3 })),
          },
        };
        const base = viewFor(sport, cfg, livePhaseState(sport, cfg));
        const view: PadHostView = { ...base, squads: initSquads(numbered) as PadHostView["squads"] };
        return (sport.factory(T).swap!(view) as SwapSlot[])[0]!;
      }

      it("leads with the SHIRT NUMBER once the sheet declares one, overriding the position code", () => {
        const slot = numberedSlot();
        const lineups = lineupsFor(sport.module, cfg);
        const expected = new Map(lineups.home.slots.map((s, i) => [s.personId, String((i + 1) * 3)]));
        expect(slot.offCandidates!.length).toBeGreaterThan(1);
        for (const id of slot.offCandidates!) {
          expect(slot.candidateMeta?.[id]?.lead, id).toBe(expected.get(id));
        }
      });

      it("gives EVERY on-field player a distinct badge once numbered — which the position catalogue alone cannot do", () => {
        const slot = numberedSlot();
        const off = slot.offCandidates!;
        const declared = declaredPosition();
        // The point of the ruling, stated as the comparison that motivated it:
        // more players on the field than the sheet has distinct position codes
        // for them (ice hockey: six skaters, three groups). Numbers separate
        // all of them; positions provably cannot.
        const positions = new Set(off.map((id) => declared.get(id)));
        const badges = new Set(off.map((id) => slot.candidateMeta?.[id]?.lead));
        expect(badges.size).toBe(off.length);
        expect(badges.size).toBeGreaterThanOrEqual(positions.size);
      });

      it("renders as many DISTINCT badges as the sheet declares positions — a builder stamping ONE meta on every row must fail this", () => {
        assertFixtureDeclaresNoNumbers();
        const slot = slotsNow()[0]!;
        const declared = declaredPosition();
        const expected = new Set(slot.offCandidates!.map((id) => declared.get(id)));
        const actual = new Set(slot.offCandidates!.map((id) => slot.candidateMeta?.[id]?.lead));
        expect(expected.size, "this sport's on-field catalogue is one position wide").toBeGreaterThan(1);
        expect(actual).toEqual(expected);

        // …and named explicitly, the way a scorer meets it: two teammates on the
        // ice/pitch at the same moment, declared at different positions, whose
        // rows must not read the same.
        const first = slot.offCandidates![0]!;
        const other = slot.offCandidates!.find((id) => declared.get(id) !== declared.get(first))!;
        expect(other, "no two on-field candidates differ in declared position").toBeDefined();
        expect(slot.candidateMeta?.[first]?.lead).not.toBe(slot.candidateMeta?.[other]?.lead);
      });

      it("tags the captain — the one role BOTH federations declare, which a position code cannot say — and nobody else", () => {
        // The skin restates the engine's role vocabulary, so it owes the check
        // every mirror in this chassis owes: the key it uses is one the real
        // catalogue declares.
        const catalog = resolvePositions(sport.module, cfg);
        expect((catalog.roles ?? []).map((role) => role.key)).toContain(CAPTAIN_ROLE);

        const slot = slotsNow()[0]!;
        const captain = lineupsFor(sport.module, cfg).home.slots.find((s) => s.roles?.includes(CAPTAIN_ROLE))!;
        expect(captain, "the fixture team sheet names no captain").toBeDefined();
        expect(slot.candidateMeta?.[captain.personId]?.tag).toBe(`pad.${sport.key}.swap.captainTag`);
        for (const id of slot.offCandidates!) {
          if (id !== captain.personId) expect(slot.candidateMeta?.[id]?.tag, id).toBeUndefined();
        }
      });

      it("decorates NOTHING for a bench candidate the sheet gave neither position nor number — the documented empty contract, not a gap", () => {
        const slot = slotsNow()[0]!;
        const declared = declaredPosition();
        const bare = slot.candidates!.filter((id) => declared.get(id) === undefined);
        expect(bare.length, "no undeclared bench player in the fixture").toBeGreaterThan(0);
        for (const id of bare) expect(slot.candidateMeta?.[id], id).toBeUndefined();
      });

      it("keys the AWAY slot's table off the away squad, never the home one", () => {
        const away = slotsNow()[1]!;
        const ids = Object.keys(away.candidateMeta ?? {});
        expect(ids.length, "the away slot carries no decoration at all").toBeGreaterThan(1);
        for (const id of ids) expect(id.startsWith("A-"), `${id} is not an away person`).toBe(true);
      });
    });
  }
});

// ---------------------------------------------------------------------------
// 7. Tiles offer nothing the fold refuses, at every band
// ---------------------------------------------------------------------------

describe("no tile is ever drawn for something the fold would refuse", () => {
  for (const sport of SPORTS) {
    it(`${sport.key}: every band, every reachable phase`, () => {
      for (const row of foldedPhases(sport.module)) {
        for (const band of [0, 1, 2, 3] as const) {
          const view = viewFor(sport, row.cfg, row.state, band);
          const skin = sport.factory(T);
          const bands = bandsOf(sport.spec);
          for (const tile of skin.tiles(view)) {
            if (tile.disabled === true) continue;
            if (!("event" in tile.action)) continue;
            const type = tile.action.event.type;
            expect(bands[type], `${row.label}/b${band}: ${type} above band`).toBeLessThanOrEqual(band);
            for (const sent of padSends(sport, view, type, tile.action.event.payload as Record<string, unknown>)) {
              expect(phaseVerdict(sport.module, row.state, type, sent), `${row.label}/b${band}: tile ${tile.id}`).toBe(
                "accepted",
              );
            }
          }
        }
      }
    });

    it(`${sport.key}: the release tile appears only while somebody is releasable`, () => {
      const cfg = periodCfg(sport.module);
      const state = livePhaseState(sport, cfg);
      const empty = sport.factory(T).tiles(viewFor(sport, cfg, state));
      expect(empty.map((t2) => t2.id)).not.toContain("release");

      const classKey = Object.keys(
        (cfg as { suspensions: { classes: Record<string, SuspensionClassLike> } }).suspensions.classes,
      ).find(
        (k) =>
          (cfg as { suspensions: { classes: Record<string, SuspensionClassLike> } }).suspensions.classes[k]!
            .permanent !== true,
      )!;
      const carded = foldPeriod(sport.module, cfg, [
        ["core.start"],
        [`${sport.key}.suspension.start`, { by: "H", person: "H-p2", class: classKey }],
      ]);
      expect(sport.factory(T).tiles(viewFor(sport, cfg, carded)).map((t2) => t2.id)).toContain("release");

      // A PERMANENT card is not releasable — `applySuspensionEnd` skips it — so
      // the tile must stay away.
      const permanentKey = Object.keys(
        (cfg as { suspensions: { classes: Record<string, SuspensionClassLike> } }).suspensions.classes,
      ).find(
        (k) =>
          (cfg as { suspensions: { classes: Record<string, SuspensionClassLike> } }).suspensions.classes[k]!
            .permanent === true,
      );
      if (permanentKey !== undefined) {
        const sentOff = foldPeriod(sport.module, cfg, [
          ["core.start"],
          [`${sport.key}.suspension.start`, { by: "H", person: "H-p3", class: permanentKey }],
        ]);
        const view = viewFor(sport, cfg, sentOff);
        expect(releasableBox(view)).toHaveLength(0);
        expect(sport.factory(T).tiles(view).map((t2) => t2.id)).not.toContain("release");
      }
    });
  }
});

interface SuspensionClassLike {
  permanent?: boolean;
}

// ---------------------------------------------------------------------------
// 8. Copy — every key these skins emit ships in all four locales
// ---------------------------------------------------------------------------

describe("every dictionary key the two skins can emit exists in all four locales", () => {
  const LOCALES = ["en", "es", "fr", "nl"] as const;
  const dicts = Object.fromEntries(
    LOCALES.map((locale) => [
      locale,
      JSON.parse(readFileSync(join(process.cwd(), `src/dictionaries/${locale}/ui.json`), "utf8")) as Record<
        string,
        string
      >,
    ]),
  ) as Record<(typeof LOCALES)[number], Record<string, string>>;

  /** Collect every key the skin actually passes to `t`, by handing it a
   *  recording translator and driving every builder over every folded phase. */
  function keysEmittedBy(sport: Sport): Set<string> {
    const keys = new Set<string>();
    const rec = (key: string, vars?: Record<string, string | number>): string => {
      keys.add(key);
      return vars === undefined ? key : `${key}!`;
    };
    for (const row of foldedPhases(sport.module)) {
      for (const band of [0, 2, 3] as const) {
        const view = viewFor(sport, row.cfg, row.state, band);
        const skin = sport.factory(rec as typeof T);
        skin.scorebug(view);
        const tiles = skin.tiles(view);
        for (const tile of tiles) {
          keys.add(tile.label);
          if (tile.sublabel !== undefined) keys.add(tile.sublabel);
        }
        const sheets = skin.sheets!(view);
        for (const sheet of Object.values(sheets)) {
          for (const step of sheet.steps) {
            keys.add(step.title);
            if (step.kind === "choice") for (const option of step.options) keys.add(option.label);
          }
        }
        for (const slot of skin.swap!(view)) {
          keys.add(slot.offLabel);
          keys.add(slot.onLabel);
        }
        for (const type of Object.keys(bandsOf(sport.spec))) {
          const dock = skin.dock(type, view, { by: (row.state.entrants as { home: string }).home });
          for (const chip of dock?.chips ?? []) keys.add(chip.label);
          const named = skin.dock(type, view, {
            by: (row.state.entrants as { home: string }).home,
            person: view.squads.home.members[0]?.personId,
          });
          for (const chip of named?.chips ?? []) keys.add(chip.label);
        }
      }
    }
    return keys;
  }

  for (const sport of SPORTS) {
    it(`${sport.key}: no key is missing, in any locale`, () => {
      const keys = [...keysEmittedBy(sport)].filter((k) => !k.includes("!"));
      expect(keys.length, "the collector visited nothing").toBeGreaterThan(20);
      for (const locale of LOCALES) {
        const missing = keys.filter((key) => dicts[locale][key] === undefined);
        expect(missing, `${locale} is missing ${missing.length} key(s)`).toEqual([]);
      }
    });

    it(`${sport.key}: its ribbon keys are registered in PAD_LABEL_KEYS, or the ribbon stays on the generic fallback`, async () => {
      const { PAD_LABEL_KEYS } = await import("@/lib/scoring-vocab");
      const { ribbonKeyFor } = await import("../ribbon");
      for (const type of Object.keys(bandsOf(sport.spec))) {
        const key = ribbonKeyFor(type);
        expect(PAD_LABEL_KEYS as readonly string[], `${type} -> ${key}`).toContain(key);
        for (const locale of LOCALES) expect(dicts[locale][key], `${locale}: ${key}`).toBeDefined();
      }
    });
  }
});

// ---------------------------------------------------------------------------
// 9. Registry — both sports flip to the v3 lane in the same change
// ---------------------------------------------------------------------------

describe("the registry flip", () => {
  it("both keys resolve to a v3 skin, from a FACTORY the registry never calls itself", async () => {
    const { V3_SKINS, resolvePad } = await import("../registry");
    for (const sport of SPORTS) {
      expect(typeof V3_SKINS[sport.key], `${sport.key} is not a factory`).toBe("function");
      const resolved = resolvePad(sport.key, T);
      expect(resolved.key).toBe(sport.key);
    }
  });

  it("both modules still exist in the engine under those exact keys", () => {
    expect(PERIOD_MODULES.map((m) => m.module.key)).toEqual(["hockey", "icehockey"]);
  });
});

// ---------------------------------------------------------------------------
// 10. The last line and the list of entries: which team, and what was recorded
// ---------------------------------------------------------------------------

describe("the last line names the team and says what was recorded", () => {
  const LOCALES = ["en", "es", "fr", "nl"] as const;
  type Locale = (typeof LOCALES)[number];
  const words = (locale: Locale) =>
    JSON.parse(readFileSync(join(process.cwd(), `src/dictionaries/${locale}/ui.json`), "utf8")) as Record<string, string>;
  const DICTS = Object.fromEntries(LOCALES.map((locale) => [locale, words(locale)])) as Record<Locale, Record<string, string>>;
  /** A real dictionary, and a key it does not have is an error, never a word on the screen. */
  const say = (locale: Locale) => (key: string, vars?: Record<string, string | number>): string => {
    const text = DICTS[locale][key];
    if (text === undefined) throw new Error(`${locale} has no "${key}"`);
    return interpolate(text, vars);
  };
  /** The dash of today's line. */
  const D = " \u2014 ";
  const PEOPLE: Record<string, string> = { silva: "Silva", hughes: "Hughes", park: "Park", costa: "Costa", reid: "Reid", "H-p2": "Moss", "H-b1": "Kaya" };

  /** The pad's last line for the newest of `events`, as `pad-host.tsx` builds it: the skin's own words after the chassis's, and each
   *  side called by its team. */
  function lastLine(sport: Sport, cfg: unknown, state: PeriodStateLike, events: readonly Spec[], locale: Locale = "en"): string {
    const t = withSideWords(say(locale), { home: "Westbrook", away: "Eastfield" });
    const skin = sport.factory(t as typeof T);
    const rows = events.map(([type, payload], seq) => ({ id: `e-${seq}`, seq, type, payload: payload ?? {}, voids: null }));
    const ribbon = buildTopRibbon(rows, (id) => PEOPLE[id] ?? id, t, (eventType, payload, history) =>
      skin.activityDetail!({ t, eventType, payload, history, cfg, state, personNames: PEOPLE }),
    );
    expect(ribbon, "premise: something was recorded").not.toBeNull();
    return ribbon!.text;
  }

  const STARTED: readonly Spec[] = [["core.start"]];

  interface Line {
    /** What stands before it. */
    readonly after?: readonly Spec[];
    readonly entry: Spec;
    readonly reads: string;
  }

  /** The same for both sports: the squads' own entry, and no team's name in it but the side's. */
  const SUBSTITUTION: Spec = [SWAP_TYPE, { side: "H", off: "H-p2", on: { personId: "H-b1", slot: "starting", orderNo: 12 } }];

  /** A quarter, a half, a period and overtime, each with the right gender. */
  const ENDED: Record<Locale, Record<string, string>> = {
    en: { Q1: "1st quarter ended", Q2: "2nd quarter ended", Q3: "3rd quarter ended", Q4: "4th quarter ended", H1: "1st half ended", H2: "2nd half ended", P1: "1st period ended", P2: "2nd period ended", P3: "3rd period ended", OT: "Overtime ended" },
    es: {
      ...{ Q1: "1.er cuarto finalizado", Q2: "2.º cuarto finalizado", Q3: "3.er cuarto finalizado", Q4: "4.º cuarto finalizado", H1: "1.ª parte finalizada", H2: "2.ª parte finalizada" },
      ...{ P1: "1.er periodo finalizado", P2: "2.º periodo finalizado", P3: "3.er periodo finalizado", OT: "Prórroga finalizada" },
    },
    fr: {
      ...{ Q1: "Fin du 1er quart", Q2: "Fin du 2e quart", Q3: "Fin du 3e quart", Q4: "Fin du 4e quart", H1: "Fin de la 1re mi-temps", H2: "Fin de la 2e mi-temps" },
      ...{ P1: "Fin de la 1re période", P2: "Fin de la 2e période", P3: "Fin de la 3e période", OT: "Fin de la prolongation" },
    },
    nl: {
      ...{ Q1: "1e kwart afgelopen", Q2: "2e kwart afgelopen", Q3: "3e kwart afgelopen", Q4: "4e kwart afgelopen", H1: "1e helft afgelopen", H2: "2e helft afgelopen" },
      ...{ P1: "1e periode afgelopen", P2: "2e periode afgelopen", P3: "3e periode afgelopen", OT: "Verlenging afgelopen" },
    },
  };

  const upTo = (sport: Sport, ...labels: string[]): Spec[] => [["core.start"], ...labels.map((to): Spec => [`${sport.key}.period.advance`, { to }])];
  /** By whistles alone, level, into the shoot-out. */
  function toShootout(sport: Sport, cfg: unknown): Spec[] {
    const specs: Spec[] = [["core.start"]];
    for (let step = 0; step < 12; step += 1) {
      const next = nextAdvanceOf(sport.module, foldPeriod(sport.module, cfg, specs));
      if (next === null) break;
      specs.push([`${sport.key}.period.advance`, { to: next }]);
    }
    expect(foldPeriod(sport.module, cfg, specs).phase, "premise").toBe("SHOOTOUT");
    return specs;
  }
  const at = (period: string, elapsed: number) => ({ at: { period, elapsed } });

  /** Every line written out from the design, section 7 and builder's calls B14, B17, B29 and B34. H is Westbrook, A is Eastfield. */
  function linesOf(sport: Sport, cfg: unknown): Line[] {
    const shootout = toShootout(sport, cfg);
    if (sport.key === "hockey") {
      return [
        { entry: ["hockey.goal", { by: "H", person: "silva", kind: "pc" }], reads: "Goal recorded" + D + "Westbrook · Silva · Penalty corner" },
        { entry: ["hockey.goal", { by: "H", person: "silva", kind: "fg" }], reads: "Goal recorded" + D + "Westbrook · Silva" },
        { entry: ["hockey.goal", { by: "A", kind: "stroke" }], reads: "Goal recorded" + D + "Eastfield · Penalty stroke" },
        // The team that HAS the goal, not the one whose player put it in.
        { entry: ["hockey.goal", { by: "A", person: "costa", kind: "og" }], reads: "Goal recorded" + D + "Westbrook · Costa · Own goal" },
        { entry: ["hockey.suspension.start", { by: "A", class: "green", person: "reid" }], reads: "Card recorded" + D + "Eastfield · Green card · Reid" },
        { entry: ["hockey.suspension.start", { by: "H", class: "red" }], reads: "Card recorded" + D + "Westbrook · Red card" },
        { entry: ["hockey.suspension.start", { by: "A", class: "yellow", person: "reid", reason: "dissent" }], reads: "Card recorded" + D + "Eastfield · Yellow card · Reid · Dissent" },
        {
          after: [...STARTED, ["hockey.suspension.start", { by: "A", class: "green", person: "reid" }]],
          entry: ["hockey.suspension.end", { by: "A", class: "green", person: "reid" }],
          reads: "Card ended" + D + "Eastfield · Green card · Reid",
        },
        { entry: ["hockey.set_piece", { by: "H", kind: "stroke", outcome: "scored" }], reads: "Set piece recorded" + D + "Westbrook · Penalty stroke · Scored" },
        { entry: ["hockey.set_piece", { by: "H", kind: "pc" }], reads: "Set piece recorded" + D + "Westbrook · Penalty corner" },
        { entry: ["hockey.shot", { by: "H", outcome: "saved", person: "park" }], reads: "Shot recorded" + D + "Westbrook · Saved · Park" },
        { after: shootout, entry: ["hockey.shootout.attempt", { by: "H", scored: true, person: "silva" }], reads: "Attempt recorded" + D + "Westbrook · Scored · Silva" },
        { after: shootout, entry: ["hockey.shootout.attempt", { by: "A", scored: false }], reads: "Attempt recorded" + D + "Eastfield · Missed" },
        // A retake is no miss.
        { after: shootout, entry: ["hockey.shootout.attempt", { by: "H", scored: false, void: true }], reads: "Attempt recorded" + D + "Westbrook · Retake" },
        { entry: SUBSTITUTION, reads: "Substitution recorded" + D + "Westbrook · Kaya for Moss" },
        // The period that ended, not the one that comes.
        { after: upTo(sport, "Q2"), entry: ["hockey.period.advance", { to: "Q3", ...at("Q2", 900) }], reads: "2nd quarter ended" },
        { after: upTo(sport, "Q2"), entry: ["hockey.period.advance", { to: "Q3" }], reads: "2nd quarter ended" },
        { entry: ["hockey.period.advance", { to: "Q2" }], reads: "1st quarter ended" },
        // The end of the last one, with what comes next: the score is level, and this format goes to the shoot-out.
        { after: upTo(sport, "Q2", "Q3", "Q4"), entry: ["hockey.period.advance", { to: "FT", ...at("Q4", 900) }], reads: "4th quarter ended" + D + "Shoot-out" },
        { after: upTo(sport, "Q2", "Q3", "Q4"), entry: ["hockey.period.advance", { to: "FT" }], reads: "4th quarter ended" + D + "Shoot-out" },
      ];
    }
    return [
      { entry: ["icehockey.goal", { by: "H", person: "silva", assists: ["hughes"], kind: "pp" }], reads: "Goal recorded" + D + "Westbrook · Silva · assists Hughes · Power play" },
      { entry: ["icehockey.goal", { by: "A" }], reads: "Goal recorded" + D + "Eastfield" },
      { entry: ["icehockey.goal", { by: "H", person: "silva", emptyNet: true }], reads: "Goal recorded" + D + "Westbrook · Silva · Empty net" },
      { entry: ["icehockey.goal", { by: "A", person: "costa", kind: "og" }], reads: "Goal recorded" + D + "Westbrook · Costa · Own goal" },
      { entry: ["icehockey.suspension.start", { by: "A", class: "minor", person: "reid" }], reads: "Penalty recorded" + D + "Eastfield · Minor · Reid" },
      { entry: ["icehockey.suspension.start", { by: "A", class: "minor", person: "reid", reason: "hooking" }], reads: "Penalty recorded" + D + "Eastfield · Minor · Reid · Hooking" },
      {
        after: [...STARTED, ["icehockey.suspension.start", { by: "A", class: "minor", person: "reid" }]],
        entry: ["icehockey.suspension.end", { by: "A", class: "minor", person: "reid" }],
        reads: "Penalty ended" + D + "Eastfield · Minor · Reid",
      },
      // Its line says "Penalty shot" already.
      { entry: ["icehockey.set_piece", { by: "H", kind: "ps", outcome: "saved", person: "park" }], reads: "Penalty shot recorded" + D + "Westbrook · Saved · Park" },
      { entry: ["icehockey.set_piece", { by: "A", kind: "ps" }], reads: "Penalty shot recorded" + D + "Eastfield" },
      { entry: ["icehockey.shot", { by: "H", outcome: "saved", person: "park" }], reads: "Shot recorded" + D + "Westbrook · Saved · Park" },
      { after: shootout, entry: ["icehockey.shootout.attempt", { by: "H", scored: true, person: "silva" }], reads: "Attempt recorded" + D + "Westbrook · Scored · Silva" },
      { after: shootout, entry: ["icehockey.shootout.attempt", { by: "A", scored: false }], reads: "Attempt recorded" + D + "Eastfield · Missed" },
      { after: shootout, entry: ["icehockey.shootout.attempt", { by: "H", scored: false, void: true }], reads: "Attempt recorded" + D + "Westbrook · Retake" },
      { entry: SUBSTITUTION, reads: "Substitution recorded" + D + "Westbrook · Kaya for Moss" },
      { entry: ["icehockey.period.advance", { to: "P2", ...at("P1", 1200) }], reads: "1st period ended" },
      { entry: ["icehockey.period.advance", { to: "P2" }], reads: "1st period ended" },
      { after: upTo(sport, "P2"), entry: ["icehockey.period.advance", { to: "P3" }], reads: "2nd period ended" },
      // Level: the third period and overtime end with the same key, and each line says which one it was and what comes next.
      { after: upTo(sport, "P2", "P3"), entry: ["icehockey.period.advance", { to: "FT", ...at("P3", 1200) }], reads: "3rd period ended" + D + "Overtime" },
      { after: upTo(sport, "P2", "P3"), entry: ["icehockey.period.advance", { to: "FT" }], reads: "3rd period ended" + D + "Overtime" },
      { after: upTo(sport, "P2", "P3", "FT"), entry: ["icehockey.period.advance", { to: "FT", ...at("OT", 300) }], reads: "Overtime ended" + D + "Game-winning shots" },
      { after: upTo(sport, "P2", "P3", "FT"), entry: ["icehockey.period.advance", { to: "FT" }], reads: "Overtime ended" + D + "Game-winning shots" },
    ];
  }

  it("each entry, in English, for both sports: the engine takes it, and the line reads as the design has it", () => {
    const checked: Record<string, number> = {};
    for (const sport of SPORTS) {
      const { cfg } = shootoutCfgOf(sport.module);
      const seen = new Set<string>();
      for (const { after = STARTED, entry, reads } of linesOf(sport, cfg)) {
        expect(appendVerdict(sport.module, cfg, after, entry), `premise: the engine takes ${JSON.stringify(entry)}`).toBe("accepted");
        const ledger = [...after, entry];
        expect(lastLine(sport, cfg, foldPeriod(sport.module, cfg, ledger), ledger)).toBe(reads);
        seen.add(entry[0]);
        checked[sport.key] = (checked[sport.key] ?? 0) + 1;
      }
      // Every kind of entry the sport has a level for is in the table, and the substitution; the clock's own line has nothing to add.
      expect([...seen].sort(), sport.key).toEqual([SWAP_TYPE, ...Object.keys(bandsOf(sport.spec)).filter((type) => type !== `${sport.key}.clock`)].sort());
    }
    console.info(`[period-pair] last lines read: ${JSON.stringify(checked)}`);
    expect(checked).toEqual({ hockey: 20, icehockey: 21 });
  });

  // What follows the end of play is the format's: a level score goes to overtime if there is one, then to the shoot-out if there is one, and else
  // it is a draw. A team ahead has won, and overtime played to its end is won the same way.
  const TIMED = { kind: "periods", count: 1, minutes: 10 };
  const FIVE = { attempts: 5 };
  const LEVEL = "level";
  const AHEAD = "ahead";
  /** `rules`: what the format has after the last period. `ends`: the score at each whistle that ends play, and what its line says. */
  const AFTER_PLAY: readonly { readonly rules: Record<string, unknown>; readonly ends: readonly (readonly [score: string, next: "extra" | "shootout" | "over"])[] }[] = [
    { rules: { overtime: TIMED, shootout: FIVE }, ends: [[LEVEL, "extra"], [LEVEL, "shootout"]] },
    { rules: { overtime: TIMED, shootout: FIVE }, ends: [[LEVEL, "extra"], [AHEAD, "over"]] },
    { rules: { overtime: TIMED, shootout: FIVE }, ends: [[AHEAD, "over"]] },
    { rules: { overtime: TIMED, shootout: null }, ends: [[LEVEL, "extra"], [LEVEL, "over"]] },
    { rules: { overtime: null, shootout: FIVE }, ends: [[LEVEL, "shootout"]] },
    { rules: { overtime: null, shootout: FIVE }, ends: [[AHEAD, "over"]] },
    { rules: { overtime: null, shootout: null }, ends: [[LEVEL, "over"]] },
    { rules: { overtime: null, shootout: null }, ends: [[AHEAD, "over"]] },
  ];
  const NEXT: Record<Locale, Record<"hockey" | "icehockey", Record<"extra" | "shootout" | "over", string>>> = {
    en: { hockey: { extra: "Extra time", shootout: "Shoot-out", over: "Full time" }, icehockey: { extra: "Overtime", shootout: "Game-winning shots", over: "Full time" } },
    es: { hockey: { extra: "Prórroga", shootout: "Shoot-out", over: "Final del partido" }, icehockey: { extra: "Prórroga", shootout: "Tanda de penaltis", over: "Final del partido" } },
    fr: { hockey: { extra: "Prolongation", shootout: "Shoot-out", over: "Fin du match" }, icehockey: { extra: "Prolongation", shootout: "Tirs au but", over: "Fin du match" } },
    nl: { hockey: { extra: "Verlenging", shootout: "Shoot-out", over: "Einde wedstrijd" }, icehockey: { extra: "Verlenging", shootout: "Beslissende shots", over: "Einde wedstrijd" } },
  };

  it("the end of play names what comes next, and says full time only when the match is over, for every format of both sports in the four languages", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const key = sport.key as "hockey" | "icehockey";
      const before = key === "hockey" ? ["Q2", "Q3", "Q4"] : ["P2", "P3"];
      for (const { rules, ends } of AFTER_PLAY) {
        const cfg = periodCfg(sport.module, rules);
        const ledger: Spec[] = upTo(sport, ...before);
        const lines: { readonly upTo: number; readonly ended: string; readonly next: "extra" | "shootout" | "over" }[] = [];
        ends.forEach(([score, next], i) => {
          if (score === AHEAD) ledger.push([`${key}.goal`, { by: "H", ...(key === "hockey" ? { kind: "fg" } : {}) }]);
          ledger.push([`${key}.period.advance`, { to: "FT" }]);
          lines.push({ upTo: ledger.length, ended: i === 0 ? before.at(-1)! : "OT", next });
          // The newest entry, and those before it in the list of entries: play has moved on, and they still read right.
          const state = foldPeriod(sport.module, cfg, ledger);
          for (const line of lines) {
            for (const locale of LOCALES) {
              const says = lastLine(sport, cfg, state, ledger.slice(0, line.upTo), locale);
              expect(says, `${locale} ${key} ${JSON.stringify(rules)} ${JSON.stringify(ends)}`).toBe(ENDED[locale][line.ended] + D + NEXT[locale][key][line.next]);
              checked += 1;
            }
          }
        });
      }
    }
    // Eight formats: five of one whistle (one line each), three of two (one line, then two).
    expect(checked).toBe(2 * (5 + 3 * 3) * 4);
  });

  it("the end of play while it is not in the match: taken back, or not there yet, nothing is said to come", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const [before, line] = sport.key === "hockey" ? [["Q2", "Q3", "Q4"], "4th quarter ended"] : [["P2", "P3"], "3rd period ended"];
      const cfg = periodCfg(sport.module, { overtime: TIMED, shootout: FIVE });
      const played = upTo(sport, ...before);
      const inPlay = foldPeriod(sport.module, cfg, played);
      expect(lastLine(sport, cfg, inPlay, [...played, [`${sport.key}.period.advance`, { to: "FT" }]]), sport.key).toBe(line);
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it("a period end without a time, asked without the entries before it: no period is named, and nothing breaks", () => {
    const t = say("en");
    let checked = 0;
    for (const sport of SPORTS) {
      const { cfg } = shootoutCfgOf(sport.module);
      const state = foldPeriod(sport.module, cfg, upTo(sport, ...(sport.key === "hockey" ? ["Q2"] : ["P2"])));
      const read = (payload: Record<string, unknown>, history?: readonly []) =>
        (sport.key === "hockey" ? hockeySkinV3 : icehockeySkinV3)(t).activityDetail!({ t, eventType: `${sport.key}.period.advance`, payload, cfg, state, personNames: {}, ...(history === undefined ? {} : { history }) });
      const [first, next] = sport.key === "hockey" ? ["Q1", "Q2"] : ["P1", "P2"];
      expect(read({ to: next }), sport.key).toBeUndefined();
      expect(read({ to: "FT" }), sport.key).toBeUndefined();
      // The pairs: a time names it, and so do the entries before it. Then it is a sentence, which stands in the place of "Period ended".
      const line = sport.key === "hockey" ? "1st quarter ended" : "1st period ended";
      expect(read({ to: next, ...at(first, 60) }), sport.key).toEqual({ line });
      expect(read({ to: next }, []), sport.key).toEqual({ line });
      // One the pad has no name for.
      expect(read({ to: next, ...at("OT2", 60) }), sport.key).toBe("OT2");
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it("the end of a card and the end of the match, in the four languages", () => {
    const EXPECTED: Record<Locale, { hockey: readonly [string, string]; icehockey: readonly [string, string] }> = {
      en: { hockey: ["Card ended", "Full time"], icehockey: ["Penalty ended", "Full time"] },
      es: { hockey: ["Tarjeta terminada", "Final del partido"], icehockey: ["Sanción terminada", "Final del partido"] },
      fr: { hockey: ["Carton terminé", "Fin du match"], icehockey: ["Pénalité terminée", "Fin du match"] },
      nl: { hockey: ["Kaart beëindigd", "Einde wedstrijd"], icehockey: ["Straf beëindigd", "Einde wedstrijd"] },
    };
    let checked = 0;
    for (const sport of SPORTS) {
      const { cfg } = shootoutCfgOf(sport.module);
      const [last, before, card] = sport.key === "hockey" ? ["Q4", ["Q2", "Q3", "Q4"], "green"] : ["P3", ["P2", "P3"], "minor"];
      for (const locale of LOCALES) {
        const [cardEnded, matchEnded] = EXPECTED[locale][sport.key as "hockey" | "icehockey"];
        const ended: Spec[] = [...STARTED, [`${sport.key}.suspension.start`, { by: "A", class: card }], [`${sport.key}.suspension.end`, { by: "A", class: card }]];
        expect(lastLine(sport, cfg, foldPeriod(sport.module, cfg, ended), ended, locale).split(D)[0], `${locale} ${sport.key}`).toBe(cardEnded);
        const won: Spec = [`${sport.key}.goal`, { by: "H", ...(sport.key === "hockey" ? { kind: "fg" } : {}) }];
        const over: Spec[] = [...upTo(sport, ...before), won, [`${sport.key}.period.advance`, { to: "FT" }]];
        expect(lastLine(sport, cfg, foldPeriod(sport.module, cfg, over), over, locale), `${locale} ${sport.key}`).toBe(ENDED[locale][last] + D + matchEnded);
        checked += 1;
      }
    }
    expect(checked).toBe(8);
  });

  it("every period a match of either sport can have, in the four languages: which one ended", () => {
    const checked: string[] = [];
    // Halves are a setting of the organiser's, so no variant has them. They go without the rule about a match abandoned in the fourth quarter.
    for (const [sport, periods, labels] of [[SPORTS[0]!, 4, ["Q1", "Q2", "Q3", "Q4"]], [SPORTS[0]!, 2, ["H1", "H2"]], [SPORTS[1]!, 3, ["P1", "P2", "P3", "OT"]]] as const) {
      const { cfg: usual } = shootoutCfgOf(sport.module);
      const cfg = periodCfg(sport.module, { ...(usual as object), periods: { ...(usual as { periods: object }).periods, count: periods }, ...(periods === 2 ? { abandonPolicy: "replay" } : {}) });
      const ledger: Spec[] = [["core.start"]];
      for (const label of labels) {
        const state = foldPeriod(sport.module, cfg, ledger);
        expect(state.phase, "premise").toBe(label);
        ledger.push([`${sport.key}.period.advance`, { to: nextAdvanceOf(sport.module, state) }]);
        for (const locale of LOCALES) {
          expect(lastLine(sport, cfg, foldPeriod(sport.module, cfg, ledger), ledger, locale).split(D)[0], `${locale} ${label}`).toBe(ENDED[locale][label]);
          checked.push(`${locale} ${label}`);
        }
      }
    }
    expect(new Set(checked).size).toBe(10 * 4);
  });

  it("a substitution, in the four languages: who comes on stands first", () => {
    const EXPECTED: Record<Locale, string> = { en: "Kaya for Moss", es: "Kaya por Moss", fr: "Kaya pour Moss", nl: "Kaya voor Moss" };
    let checked = 0;
    for (const sport of SPORTS) {
      const { cfg } = shootoutCfgOf(sport.module);
      const ledger = [...STARTED, SUBSTITUTION];
      for (const locale of LOCALES) {
        expect(lastLine(sport, cfg, foldPeriod(sport.module, cfg, ledger), ledger, locale).split(D)[1], `${locale} ${sport.key}`).toBe(`Westbrook · ${EXPECTED[locale]}`);
        checked += 1;
      }
    }
    expect(checked).toBe(8);
  });

  it("no word is missing in the four languages, and the team stands in every line that has one", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const { cfg } = shootoutCfgOf(sport.module);
      for (const { after = STARTED, entry } of linesOf(sport, cfg)) {
        const ledger = [...after, entry];
        const state = foldPeriod(sport.module, cfg, ledger);
        for (const locale of LOCALES) {
          const line = lastLine(sport, cfg, state, ledger, locale);
          expect(line, `${locale} ${entry[0]}`).not.toMatch(/pad\.|\{|undefined/);
          expect(/Westbrook|Eastfield/.test(line), `${locale} ${line}`).toBe(entry[0] !== `${sport.key}.period.advance`);
          checked += 1;
        }
      }
    }
    expect(checked).toBe((20 + 21) * 4);
  });

  it("the empty case: an entry whose side is not known, and one with nothing to add, name no team and no raw id", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const cfg = periodCfg(sport.module);
      const state = livePhaseState(sport, cfg);
      const read = (type: string, payload: unknown) => lastLine(sport, cfg, state, [[`${sport.key}.${type}`, payload]]);
      expect(read("shot", { by: "someone-else", outcome: "saved" }), sport.key).toBe("Shot recorded" + D + "Saved");
      expect(read("shot", {}), sport.key).toBe("Shot recorded");
      expect(read("goal", { by: "someone-else" }), sport.key).toBe("Goal recorded");
      expect(read("period.advance", {}), sport.key).toBe("Period ended");
      expect(read("clock", { running: true, ...at(firstPlayPhase(sport, cfg), 0) }), sport.key).toBe("Clock updated");
      checked += 5;
    }
    expect(checked).toBe(10);
  });
});
