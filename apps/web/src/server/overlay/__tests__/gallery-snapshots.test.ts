// The gallery's snapshots (R2007 step 5.2 and 5.3; decision 6): engine events folded through the REAL `foldFrom` and
// projected through the REAL `projectOverlayLiveData` — no DB, no hand-built `OverlayLiveData`. Each is then run
// through the overlay's own model and `slateStateOf` (the card layer's authority), so a snapshot that does not show
// the state its kind names fails here, not on a staff member's screen.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { overlayModel, type OverlayMsg } from "@/lib/overlay-model";
import { MOMENT_RULES } from "@/lib/overlay-moments";
import { t } from "@/lib/i18n-runtime";
import { forfeitCopyOf } from "@/lib/forfeit-tag";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { FIXTURE_STATUSES } from "@/lib/fixture-status";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { OVERLAY_SPORT_KEYS } from "@/components/overlay/overlay-tokens";
import { slateStateOf } from "@/components/overlay/overlay-slate";
import { GALLERY_CARD_KINDS, GALLERY_CARD_SAMPLES, GALLERY_RESULT_VARIANT_SPORTS, GALLERY_SNAPSHOT_KINDS, GALLERY_STATE_SAMPLES, GROUP12_SPORTS, GROUP3_SPORTS, stateSnapshotKind, type CardSample } from "@/components/overlay/gallery-matrix";
import { carromFactsOf, chessFactsOf } from "@/lib/overlay-board-facts";
import { DECISIVE_METHODS, DRAWN_METHODS } from "@seazn/engine/sports/boardgame";
import { declaresToss } from "@/lib/overlay-openers";
import { overlayTossOf } from "@/lib/overlay-toss";
import { galleryCardMoment } from "@/components/overlay/gallery-cards";
import { designFor } from "@/components/overlay/designs";
import { OTHER_BREAK_CARDS } from "@/components/overlay/designs/other/break-cards";
import { SET_BREAK_CARDS } from "@/components/overlay/designs/set/break-cards";
import { onAirKindOf } from "@/lib/overlay-incoming";
import type { AnySportModule } from "@seazn/engine/sport";
import { CORE_EVENT_SCHEMAS, isKernelOwnedEventType, kernelOwnsEvent } from "@seazn/engine/core";
import { defaultLineupPair } from "@seazn/engine/testkit";
import { resolvePositions } from "@seazn/engine/sport";
import { resolveLatestModule } from "@/server/engine-db/registry";
import { GALLERY_SIDES, galleryCardSnapshots, galleryPreviewStates, galleryResultVariants, galleryStateSnapshots, gallerySnapshots, walkToDecision, wholeOverSampleFor } from "../gallery-snapshots";
import { matchWonMoment } from "@/lib/overlay-match-won";
import { scoreLevels } from "@/lib/score/levels";
import { tennisPadRules } from "@seazn/engine/pad";
import { builtinModules } from "@seazn/engine/sports";
import { CarromCfg } from "@seazn/engine/sports/carrom";
import { SHIP1_TIME_CONTROLS } from "@/server/external-play/time-controls";

const HERE = dirname(fileURLToPath(import.meta.url));
const DICT: Record<string, string> = JSON.parse(readFileSync(join(HERE, "../../../dictionaries/en/public.json"), "utf8"));
const msg: OverlayMsg = (key, vars) => t(DICT, key, vars);

const modelOf = (sportKey: string, data: OverlayLiveData) =>
  overlayModel({
    sportKey,
    data,
    sides: [...GALLERY_SIDES] as [(typeof GALLERY_SIDES)[0], (typeof GALLERY_SIDES)[1]],
    startLabel: null,
    clockLabel: null,
    msg,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    forfeitCopy: forfeitCopyOf((key) => DICT[key] ?? key),
  });

describe("gallerySnapshots — every sport, every kind, each showing the state it names", () => {
  const snapshots = gallerySnapshots();

  it("11 sports × 3 kinds, and slateStateOf(model) is the kind's own name", () => {
    let n = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      for (const kind of GALLERY_SNAPSHOT_KINDS) {
        const data = snapshots[sport]?.[kind];
        expect(data, `${sport}/${kind} missing`).toBeDefined();
        expect(slateStateOf(modelOf(sport, data!)), `${sport}/${kind}`).toBe(kind);
        n++;
      }
    }
    console.log(`snapshots: ${n}`);
    expect(n, "anti-vacuity").toBeGreaterThan(0);
    expect(n).toBe(33);
    expect(Object.keys(snapshots).sort()).toEqual([...OVERLAY_SPORT_KEYS].sort());
  });

  it("every ended snapshot carries a verdict decided by PLAY — an outcome, decided, and never an award", () => {
    let n = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      const ended = snapshots[sport]!.ended;
      expect(ended.outcome, sport).not.toBeNull();
      expect(ended.status, sport).toBe("decided");
      expect((ended.outcome as { kind?: string }).kind, `${sport}: an award is not play`).not.toBe("award");
      expect(modelOf(sport, ended).decided, sport).toBe(true);
      n++;
    }
    console.log(`ended checked: ${n}`);
    expect(n).toBe(11);
  });

  it("every warming snapshot is a scheduled fixture with nothing folded", () => {
    for (const sport of OVERLAY_SPORT_KEYS) {
      const warming = snapshots[sport]!.warming;
      expect(warming.status, sport).toBe("scheduled");
      expect(warming.summary, sport).toBeNull();
      expect(warming.outcome, sport).toBeNull();
    }
  });

  it("live: a scoring sport has a running score; every sport carries both GALLERY_SIDES names", () => {
    // A sport with a moment rule scores as it goes, EXCEPT the sports named here, each with the measured reason its LIVE FRAME
    // shows no number. The exclusion is itself witnessed below (the frame carries no digit): a sport whose frame starts to show
    // one fails the witness, so a stale name is a finding, never a quiet pass.
    const NO_NUMBER_ON_LIVE_FRAME: Readonly<Record<string, string>> = {
      boardgame: "chess's moment rule is its RESULT (a win, a draw): the frame has no running number, its sides read blank until decided",
      generic: "the seed-7 walk decides generic in ONE scoring event, so the longest undecided prefix is the bare start (no press yet)",
    };
    const ruled = Object.entries(MOMENT_RULES)
      .filter(([, rules]) => Object.keys(rules).length > 0)
      .map(([sport]) => sport);
    expect(
      Object.keys(NO_NUMBER_ON_LIVE_FRAME).filter((sport) => ruled.includes(sport)).sort(),
      "every named exclusion is a sport the registry rules (a stale name is a finding)",
    ).toEqual(Object.keys(NO_NUMBER_ON_LIVE_FRAME).sort());
    const scoring = ruled.filter((sport) => NO_NUMBER_ON_LIVE_FRAME[sport] === undefined);
    let scoreChecked = 0;
    let nameChecked = 0;
    let excludedWitnessed = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      const live = snapshots[sport]!.live;
      expect(live.status, sport).toBe("in_play");
      const model = modelOf(sport, live);
      if (scoring.includes(sport)) {
        const scored = model.sides.some((s) => /[1-9]/.test(s.big));
        expect(scored, `${sport}: live shows ${model.sides.map((s) => s.big).join(" / ")}`).toBe(true);
        scoreChecked++;
      }
      if (NO_NUMBER_ON_LIVE_FRAME[sport] !== undefined) {
        // …and the reason holds: the frame shows no number at all, so the exclusion is a fact and not a dodge
        expect(model.sides.some((s) => /[0-9]/.test(s.big)), `${sport}: ${NO_NUMBER_ON_LIVE_FRAME[sport]}`).toBe(false);
        excludedWitnessed++;
      }
      expect(model.sides.map((s) => s.name), sport).toEqual(GALLERY_SIDES.map((s) => s.name));
      nameChecked++;
    }
    console.log(`live samples score-checked: ${scoreChecked}, name-checked: ${nameChecked}`);
    expect(scoreChecked, "anti-vacuity").toBeGreaterThan(0);
    expect(excludedWitnessed, "every named exclusion was witnessed").toBe(Object.keys(NO_NUMBER_ON_LIVE_FRAME).length);
    expect(nameChecked).toBe(11);
  });

  // Groups 1-2, G1: the gallery projects a snapshot exactly as the loader would (`wireScoringStarted`). A live frame is a
  // match with points on the board — play has begun by definition — so a toss sport that is not cricket (whose bundle answers
  // for itself) reads `scoringStarted: true` on it; before G1 it read EMPTY_CRICKET's `false`, which would let a widened toss
  // card air over a live frame. The warming snapshot has nothing folded, so it never says started.
  it("G1: the live snapshot of every non-cricket toss sport says play has begun; the warming one never does (counted)", () => {
    const tossSports = OVERLAY_SPORT_KEYS.filter((k) => k !== "cricket" && declaresToss(k));
    expect(tossSports.length, "premise: the registry has non-cricket toss sports (tennis, carrom)").toBeGreaterThan(0);
    let checked = 0;
    for (const sport of tossSports) {
      expect(snapshots[sport]!.live.scoringStarted, `${sport}: live has points played`).toBe(true);
      expect(snapshots[sport]!.warming.scoringStarted === true, `${sport}: warming has nothing folded`).toBe(false);
      checked++;
    }
    expect(checked).toBe(tossSports.length);
  });

  it("GALLERY_SIDES: the second name is the 43-character one that exposed the truncate defect", () => {
    expect(GALLERY_SIDES.map((s) => s.id)).toEqual(["home", "away"]);
    expect(GALLERY_SIDES[1].name).toHaveLength(43);
  });
});

describe("gallerySnapshots — the group 1 data a frame carries is the loader's own shape (G2, R18/R59 a)", () => {
  type Frame = Record<string, unknown>;
  const snapshots = gallerySnapshots() as unknown as Record<string, Record<string, Frame>>;
  /** The group 1 keys by sport, as the wire declares them (the types in `live-score-data.ts`): football adds the card tally,
   *  the two period sports add PIM and the clock stamp, and all three carry the interval, the shoot-out, the scorers and the
   *  plan. Everything else carries none of them. */
  const SHARED = ["intermission", "shootout", "scorers", "periodPlan"] as const;
  const BY_SPORT: Record<string, readonly string[]> = {
    football: [...SHARED, "footballCards"],
    hockey: [...SHARED, "penaltyMinutes", "clockAsOf"],
    icehockey: [...SHARED, "penaltyMinutes", "clockAsOf"],
  };
  const ALL_GROUP1 = ["intermission", "shootout", "scorers", "periodPlan", "footballCards", "penaltyMinutes", "clockAsOf"];

  it("a sport carries exactly its own group 1 keys on a live and an ended frame, and the warming frame none (counted)", () => {
    let checked = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      const own = BY_SPORT[sport] ?? [];
      for (const kind of GALLERY_SNAPSHOT_KINDS) {
        const frame = snapshots[sport]![kind]!;
        const present = ALL_GROUP1.filter((k) => k in frame).sort();
        expect(present, `${sport}/${kind}`).toEqual(kind === "warming" ? [] : [...own].sort());
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every sport x kind").toBe(OVERLAY_SPORT_KEYS.length * GALLERY_SNAPSHOT_KINDS.length);
    expect(Object.keys(BY_SPORT).length, "premise: the three group 1 sports are overlay sports").toBe(Object.keys(BY_SPORT).filter((k) => OVERLAY_SPORT_KEYS.includes(k)).length);
  });

  it("every sport answers `decidedSeq` / `decidedType`: null until decided, then the deciding event's own seq and type", () => {
    let decided = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      for (const kind of GALLERY_SNAPSHOT_KINDS) {
        const frame = snapshots[sport]![kind]!;
        if (kind === "ended") {
          expect(typeof frame.decidedSeq, `${sport}/ended: decided`).toBe("number");
          expect(frame.decidedSeq as number, `${sport}/ended: a seq inside the ledger`).toBeLessThanOrEqual(frame.lastSeq as number);
          expect(typeof frame.decidedType, `${sport}/ended`).toBe("string");
          decided++;
        } else if (kind === "live") {
          expect(frame.decidedSeq, `${sport}/live`).toBeNull();
          expect(frame.decidedType, `${sport}/live`).toBeNull();
        }
      }
    }
    expect(decided, "anti-vacuity: one ended frame per sport").toBe(OVERLAY_SPORT_KEYS.length);
  });

  it("the scorers a frame carries are named and carry no person id (R38, R59 a); the football frame names its scorer", () => {
    const scorers = (snapshots.football!.ended!.scorers ?? []) as { side: string; person: Record<string, unknown>; minute?: string }[];
    expect(scorers.length, "premise: the football sample scores").toBeGreaterThan(0);
    for (const sport of Object.keys(BY_SPORT)) {
      for (const kind of ["live", "ended"] as const) {
        for (const row of (snapshots[sport]![kind]!.scorers ?? []) as typeof scorers) {
          expect(Object.keys(row).sort(), `${sport}/${kind}`).toEqual(expect.arrayContaining(["person", "side"]));
          expect(Object.keys(row.person).sort(), `${sport}/${kind}: a name and its masked flag, never an id`).toEqual(["masked", "name"]);
        }
      }
    }
  });
});

describe("gallerySnapshots — the chess frame carries a time control (group 3 H2, R18/R47)", () => {
  type Frame = Record<string, unknown>;
  const snapshots = gallerySnapshots() as unknown as Record<string, Record<string, Frame>>;

  it("only the boardgame sport carries `chess`, on every folded frame, and the warming frame (no events folded) none (counted)", () => {
    let checked = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      for (const kind of GALLERY_SNAPSHOT_KINDS) {
        const has = "chess" in snapshots[sport]![kind]!;
        expect(has, `${sport}/${kind}`).toBe(sport === "boardgame" && kind !== "warming");
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every sport x kind").toBe(OVERLAY_SPORT_KEYS.length * GALLERY_SNAPSHOT_KINDS.length);
  });

  it("the live and ended chess samples carry a control the catalogue names (the sample is a rapid 15+10 game)", () => {
    const control = SHIP1_TIME_CONTROLS.find((c) => c.key === "15+10")!;
    for (const kind of ["live", "ended"] as const) {
      const frame = snapshots.boardgame![kind]!;
      expect(frame.chess, kind).toEqual({
        variant: "rapid",
        control: { base: control.limitSeconds, increment: control.incrementSeconds },
        controlKey: control.key,
      });
    }
  });
});

describe("gallerySnapshots — the carrom frame carries its match numbers and its board facts (group 3 H3, R18)", () => {
  type Frame = Record<string, unknown>;
  const snapshots = gallerySnapshots() as unknown as Record<string, Record<string, Frame>>;

  it("only the carrom sport carries `carrom`, on every folded frame, and the warming frame (no events folded) none (counted)", () => {
    let checked = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      for (const kind of GALLERY_SNAPSHOT_KINDS) {
        const has = "carrom" in snapshots[sport]![kind]!;
        expect(has, `${sport}/${kind}`).toBe(sport === "carrom" && kind !== "warming");
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every sport x kind").toBe(OVERLAY_SPORT_KEYS.length * GALLERY_SNAPSHOT_KINDS.length);
  });

  it("the live and ended carrom samples carry the module's own default numbers, and their board events carry the derived pair (the same replay the loader runs)", () => {
    const cfg = CarromCfg.parse({});
    for (const kind of ["live", "ended"] as const) {
      const frame = snapshots.carrom![kind]! as unknown as OverlayLiveData;
      expect(frame.carrom, kind).toEqual({ gameTo: cfg.gameTo, maxBoards: cfg.maxBoards, bestOf: cfg.bestOf });
    }
    const ended = snapshots.carrom!.ended! as unknown as OverlayLiveData;
    const boards = (ended.recent ?? []).filter((e) => e.derived?.carromBoard !== undefined);
    expect(boards.length, "anti-vacuity: the sample window holds banked boards").toBeGreaterThan(0);
  });
});

describe("gallerySnapshots — a sport with a clock shows one on its live sample (owner 2026-11-18)", () => {
  // The on-air clock is anchored on the sport's own clock event and on nothing else (`project.ts` `clockOf`), so a
  // sample stream without one drew hockey and ice hockey with no clock at all on the staff gallery.
  const NOW = Date.parse("2026-11-18T12:00:00.000Z");
  const snaps = gallerySnapshots(NOW);
  const clockSports = OVERLAY_SPORT_KEYS.filter(
    (key) => (resolveLatestModule(key).eventSchemas as Record<string, unknown> | undefined)?.[`${key}.clock`] !== undefined,
  );
  it("the engine declares at least one clock sport, and every one of them is checked", () => {
    expect(clockSports.length).toBeGreaterThan(0);
  });
  it.each([...clockSports])("%s: the live sample carries a clock in the phase it is in, held", (sportKey) => {
    const clock = snaps[sportKey]!.live.clock;
    expect(clock, `${sportKey} live sample has no clock`).toBeDefined();
    expect(clock!.running, "held, so every frame of the gallery reads the same").toBe(false);
    expect(clock!.anchorAtWallMs).toBe(NOW);
    expect(Number.isFinite(clock!.anchorSeconds) && clock!.anchorSeconds >= 0).toBe(true);
  });
  it("a sport without a clock event still shows none, and neither does a finished or unstarted sample", () => {
    let checked = 0;
    for (const sportKey of OVERLAY_SPORT_KEYS) {
      if (!clockSports.includes(sportKey)) {
        expect(snaps[sportKey]!.live.clock, sportKey).toBeUndefined();
        checked++;
      }
      expect(snaps[sportKey]!.warming.clock, `${sportKey} warming`).toBeUndefined();
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe("galleryResultVariants — every status whose Result card is not 'decided by play' (review m11)", () => {
  // The expected status set comes from the status UNION and the card layer's own authority, never from the producer:
  // a fixture in that status, with no verdict, shows the ended card.
  const expectedStatuses = FIXTURE_STATUSES.filter(
    (status) =>
      status !== "decided" &&
      slateStateOf(
        modelOf("badminton", { status, summary: null, outcome: null, lastSeq: 1, venueTz: "UTC" } as OverlayLiveData),
      ) === "ended",
  );

  it("premise: the status union yields the ended statuses the brief expects at pin, and any more it grew", () => {
    for (const s of ["cancelled", "forfeited", "abandoned", "needs_decision"]) expect(expectedStatuses).toContain(s);
  });

  it("one variant per (sport, status), each produced through the real producers, each showing the ended card", () => {
    const variants = galleryResultVariants();
    for (const sport of GALLERY_RESULT_VARIANT_SPORTS) {
      const statuses = variants.filter((v) => v.variant.sportKey === sport).map((v) => v.variant.status);
      expect([...statuses].sort(), sport).toEqual([...expectedStatuses].sort());
    }
    let n = 0;
    for (const { variant, snapshot } of variants) {
      expect(snapshot.status, `${variant.sportKey}/${variant.status}`).toBe(variant.status);
      expect(slateStateOf(modelOf(variant.sportKey, snapshot)), `${variant.sportKey}/${variant.status}`).toBe("ended");
      n++;
    }
    console.log(`result variants: ${n} (statuses: ${expectedStatuses.join(", ")})`);
    expect(n, "anti-vacuity").toBeGreaterThan(0);
    expect(n).toBe(GALLERY_RESULT_VARIANT_SPORTS.length * expectedStatuses.length);
  });

  it("the walkover is an AWARD folded from the engine's forfeit — a real verdict, not a row with a word on it", () => {
    for (const { variant, snapshot } of galleryResultVariants()) {
      if (variant.status !== "forfeited") continue;
      expect(snapshot.outcome, variant.sportKey).not.toBeNull();
      expect(modelOf(variant.sportKey, snapshot).decided, variant.sportKey).toBe(true);
    }
  });
});

// Review I-1's rule (outcome-readers.test.ts) as a guard, not a comment: the sample walk records PLAY, so it never hands
// a module an event the kernel folds itself (suspend, resume, settle, the lineup family) or one that ends the match by
// something other than play. It redraws such an event, and a generator that yields nothing else is refused by name.
// ONE predicate does it (review, PR #974): "a sport event or the start". Every type `kernelOwnsEvent` can claim is a
// `core.*` type other than the start, so the walk asked it nothing `isPlay` had not already answered — the sweep below
// holds that from the kernel's own declarations, which is why the walk carries no second, dead check.
describe("walkToDecision — the sample walk only ever applies play", () => {
  const stuckOn = (type: string): AnySportModule =>
    ({
      init: () => ({}),
      apply: () => {
        throw new Error(`the walk applied ${type}`);
      },
      outcome: () => null,
      arbitraryEvent: () => ({ type, payload: {} }),
    }) as unknown as AnySportModule;

  it.each(["core.settle", "core.suspend", "core.resume", "core.forfeit", "core.abandon"])(
    "a generator that only yields %s is refused by name, never applied",
    (type) => {
      expect(() => walkToDecision("probe", stuckOn(type), {}, {} as never)).toThrow(
        new RegExp(`probe's generator kept yielding ${type.replace(".", "\\.")}`),
      );
    },
  );

  it("every core type the kernel declares, bar the start, is redrawn — which is every type kernelOwnsEvent can claim", () => {
    const declared = Object.keys(CORE_EVENT_SCHEMAS);
    // The ones the kernel can claim: always-owned, plus forfeit and finalize (its two conditional members).
    const claimable = declared.filter((t) => isKernelOwnedEventType(t) || t === "core.forfeit" || t === "core.finalize");
    let refused = 0;
    for (const type of declared.filter((t) => t !== "core.start")) {
      expect(() => walkToDecision("probe", stuckOn(type), {}, {} as never), type).toThrow(/generator kept yielding/);
      refused++;
    }
    console.log(`core types declared: ${declared.length}, kernel-claimable: ${claimable.length}, refused by the walk: ${refused}`);
    expect(refused).toBe(declared.length - 1);
    expect(claimable.length, "anti-vacuity: the kernel claims nothing").toBeGreaterThan(0);
    // The structural premise: nothing the kernel claims is the start, and nothing outside `core.*` is claimed.
    expect(claimable.filter((t) => t === "core.start" || !t.startsWith("core."))).toEqual([]);
    const probe = { outcome: () => null };
    expect(kernelOwnsEvent(probe, { type: "probe.point", payload: {} }, { state: {}, settled: true, timeCalled: true }), "a sport event").toBe(false);
    expect(kernelOwnsEvent(probe, { type: "core.start", payload: {} }, { state: {}, settled: true, timeCalled: true }), "the start").toBe(false);
  });

  it("the positive pair: a kernel-owned draw is REDRAWN, and only the play event that follows is applied", () => {
    let draws = 0;
    const applied: string[] = [];
    const redrawn = {
      init: () => ({ decided: false }),
      apply: (_s: unknown, ev: { type: string }) => {
        applied.push(ev.type);
        return { decided: true };
      },
      outcome: (st: { decided: boolean }) => (st.decided ? { kind: "draw" } : null),
      arbitraryEvent: () => (++draws <= 3 ? { type: "core.settle", payload: {} } : { type: "probe.point", payload: {} }),
    } as unknown as AnySportModule;
    const played = walkToDecision("probe", redrawn, {}, {} as never);
    expect(draws, "three settles drawn, then the point").toBe(4);
    expect(applied).toEqual(["probe.point"]);
    expect(played.map((e) => e.type)).toEqual(["probe.point"]);
  });
});

describe("walkToDecision — a match-ending sanction is redrawn like the forfeit it calls for (W2e X-SE-1, Task 3 review M2)", () => {
  // W2e spec §5.2: a badminton disqualification and a tennis default end the match. The generator follows such a card with
  // its forfeit (X-SE-1), so a walk that took the card would draw nothing but core.forfeit next and throw "kept yielding".
  // The levels are read from each module's own declaration, never typed here.
  const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
  const declaring = OVERLAY_SPORT_KEYS.filter((k) => (resolveLatestModule(k).sanctionEnding?.endLevels.length ?? 0) > 0);

  it("premise: the overlay sports that declare a match-ending level are spec §5.2's two", () => {
    expect([...declaring].sort()).toEqual(["badminton", "tennis"]);
  });

  // The sports come from `declaring` (the modules' own declarations); the premise above pins it non-empty, so the sweep
  // below cannot silently run over no sport.
  it.each(declaring)(
    "%s: every seeded walk decides by play with no ending card in it, and some walk was OFFERED one (anti-vacuity)",
    (sportKey) => {
      const real = resolveLatestModule(sportKey);
      const decl = real.sanctionEnding!;
      const isEnding = (e: { type: string; payload: unknown }) =>
        e.type === decl.eventType && decl.endLevels.includes((e.payload as { level?: string }).level ?? "");
      let offered = 0;
      let walksOffered = 0;
      let walks = 0;
      for (const seed of SEEDS) {
        const before = offered;
        // The same module, whose generator is counted: Object.create keeps every other method and its `this`.
        const counted = Object.create(real, {
          arbitraryEvent: {
            value: (state: unknown, rng: () => number) => {
              const e = real.arbitraryEvent!(state as never, rng);
              if (e !== null && isEnding(e)) offered++;
              return e;
            },
          },
        }) as AnySportModule;
        const cfg = real.configSchema.parse({});
        const lineups = defaultLineupPair(resolvePositions(real, cfg));
        const played = walkToDecision(sportKey, counted, cfg, lineups, seed);
        walks++;
        if (offered > before) walksOffered++;
        expect(played.filter(isEnding), `${sportKey} seed ${seed}: an ending card was applied`).toEqual([]);
        expect(played.filter((e) => e.type.startsWith("core.") && e.type !== "core.start"), `${sportKey} seed ${seed}`).toEqual([]);
      }
      expect(walks).toBe(SEEDS.length);
      expect(walksOffered, `${sportKey}: no seed drew a ${decl.endLevels.join("/")} card — the sweep proved nothing`).toBeGreaterThan(0);
    },
  );
});

// Per-sport overlay T8: the gallery's card cells (over, batter and innings cards, the toss) are drawn from the states their
// PRODUCERS read, folded from the same seeded walk. Each is raised by the stage's own producer (`galleryCardMoment` calls
// `endOfOverMoment` / `batterCardMoment` / `inningsCardMoment` / `tossMoment`), so a snapshot that does not hold the state
// its card needs fails here, not as a blank cell on a staff member's screen.
describe("galleryCardSnapshots (T8) — every card sample's state, raised by the real producer", () => {
  const NOW = 1_800_000_000_000;
  const cards = galleryCardSnapshots(NOW);
  const sideNames = [GALLERY_SIDES[0].name, GALLERY_SIDES[1].name] as const;

  it("one snapshot per card sample, and the card's own producer raises exactly the on-air kind the sample names", () => {
    let raised = 0;
    for (const sample of GALLERY_CARD_SAMPLES) {
      const snapshot = cards[sample.id];
      expect(snapshot, `${sample.id}: no snapshot`).toBeDefined();
      const moment = galleryCardMoment(sample, snapshot!, { msg, sideNames, overCard: designFor(sample.sportKey).overCard, breakCards: designFor(sample.sportKey).breakCards });
      expect(moment, `${sample.id}: its producer raised nothing`).not.toBeNull();
      expect(onAirKindOf(moment!), sample.id).toBe(sample.kind);
      // G7: a break sample's card is the card of THAT break kind, at the match's last whistle — never another break of the same walk.
      if (sample.breakKind !== undefined) expect(moment!.breakCard?.kind, `${sample.id}: the card is the ${sample.breakKind} break's`).toBe(sample.breakKind);
      raised++;
    }
    console.log(`card samples raised: ${raised}`);
    expect(raised, "anti-vacuity").toBe(GALLERY_CARD_SAMPLES.length);
    expect(raised).toBeGreaterThan(0);
    expect(Object.keys(cards).sort(), "no snapshot for a sample that is not declared").toEqual(GALLERY_CARD_SAMPLES.map((s) => s.id).sort());
  });

  it("each state is the state it names: live is the live sample, toss has a toss and no ball, innings-break is a closed innings and no crease", () => {
    const live = gallerySnapshots(NOW, ["cricket"]).cricket!.live;
    let checked = 0;
    for (const sample of GALLERY_CARD_SAMPLES) {
      const snapshot = cards[sample.id]!;
      if (sample.state === "live") {
        expect(snapshot, sample.id).toEqual(live);
      } else if (sample.state === "toss") {
        // Cricket's toss rides `cricketToss`; tennis's (G7, TN-TS-1) is the loader's own `tennisToss` — either way the stage's union reader finds it.
        expect(overlayTossOf(snapshot), `${sample.id}: the toss is recorded`).not.toBeNull();
        expect(snapshot.scoringStarted, `${sample.id}: no ball bowled yet`).toBe(false);
        expect(snapshot.status, sample.id).toBe("in_play");
      } else if (sample.state === "break") {
        // G4b: the match at its FIRST break its design cards — an engine break open on the wire, in play, and the window holds the
        // whistle that opened a carded kind (the producer raising the card is asserted above; here the OTHER half of the state).
        // A timed interval (`intermission`) exists for the clocked sports only; a set sport's break is a rally boundary with none (its card reads
        // the window's `breaksOpened`, asserted below for every carded sport).
        // Carrom's breaks (H9: a board end, a game end) are boundaries too, with no timed interval.
        if (Object.hasOwn(SET_BREAK_CARDS, sample.sportKey) || Object.hasOwn(OTHER_BREAK_CARDS, sample.sportKey)) expect(snapshot.intermission ?? null, `${sample.id}: a set or board sport has no timed interval`).toBeNull();
        else expect(snapshot.intermission, `${sample.id}: the engine's break is open`).toBeTruthy();
        expect(snapshot.status, sample.id).toBe("in_play");
        const opened = (snapshot.recent ?? []).flatMap((e) => e.derived?.breaksOpened ?? []).map((b) => b.kind);
        expect(opened.some((k) => designFor(sample.sportKey).breakCards.includes(k)), `${sample.id}: the window opened a carded break (${opened.join(",")})`).toBe(true);
        if (sample.breakKind !== undefined) {
          // G7: a sample that names its break kind stands AT that break — the window's LAST event is the whistle that opened it, whatever
          // earlier breaks the match has been through (football's shoot-out break follows half time).
          const lastOpened = (snapshot.recent ?? []).at(-1)?.derived?.breaksOpened?.map((b) => b.kind) ?? [];
          expect(lastOpened, `${sample.id}: the last whistle opens ${sample.breakKind}`).toContain(sample.breakKind);
        } else {
          // The FIRST such break: the walk is cut at the earliest prefix that shows it, so it holds exactly one carded opening.
          expect(opened.filter((k) => designFor(sample.sportKey).breakCards.includes(k)), `${sample.id}: the first carded break only`).toHaveLength(1);
        }
      } else {
        expect(snapshot.cricketInningsBreak, `${sample.id}: the interval between innings`).toBeTruthy();
        expect(snapshot.cricketLive ?? null, `${sample.id}: nobody at the crease at the break`).toBeNull();
        expect(snapshot.status, sample.id).toBe("in_play");
      }
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(GALLERY_CARD_SAMPLES.length);
    // The states are distinct: no two samples share a snapshot by accident (a toss that is the live frame proves nothing).
    const states = new Set(GALLERY_CARD_SAMPLES.map((s) => s.state));
    expect(states.size, "premise: the samples cover four different states").toBe(4);
    const frames = [...states].map((st) => JSON.stringify(cards[GALLERY_CARD_SAMPLES.find((s) => s.state === st)!.id]));
    expect(new Set(frames).size).toBe(4);
  });

  it("the live and ended samples of every sport carry no innings break — the break is its own state, never a leak into them", () => {
    const all = gallerySnapshots(NOW);
    let checked = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      for (const kind of GALLERY_SNAPSHOT_KINDS) {
        expect(all[sport]![kind].cricketInningsBreak ?? null, `${sport}/${kind}`).toBeNull();
        checked++;
      }
    }
    expect(checked).toBe(OVERLAY_SPORT_KEYS.length * GALLERY_SNAPSHOT_KINDS.length);
  });

  it("the empty case: no samples, no snapshots; a sample for a sport the overlay does not render is refused by name", () => {
    expect(galleryCardSnapshots(NOW, [])).toEqual({});
    expect(() => galleryCardSnapshots(NOW, [{ id: "x", sportKey: "chess", kind: "toss", state: "toss" }])).toThrow(/chess is not an overlay sport/);
  });

  it("a walk that never reaches the state a sample names is refused by name, never drawn from the wrong frame", () => {
    // Badminton has no toss and tennis no innings break: no prefix of their walks shows either, so the scan runs out and must refuse. The
    // premise is checked, not assumed — both ARE overlay sports (a different refusal would otherwise satisfy the throw), and badminton's engine
    // declares no toss event (tennis's does, which is why G7 scripts its toss rather than scanning for one).
    expect(OVERLAY_SPORT_KEYS, "premise: tennis and badminton are overlay sports").toEqual(expect.arrayContaining(["tennis", "badminton"]));
    expect(declaresToss("badminton"), "premise: badminton declares no toss").toBe(false);
    expect(() => galleryCardSnapshots(NOW, [{ id: "t", sportKey: "badminton", kind: "toss", state: "toss" }])).toThrow(/never reaches the toss state for t/);
    expect(() => galleryCardSnapshots(NOW, [{ id: "i", sportKey: "tennis", kind: "innings-card", state: "innings-break" }])).toThrow(
      /never reaches the innings-break state for i/,
    );
    // The positive pair: the same two states ARE reached by the sport whose walk shows them (cricket, in the samples above).
    const reached = galleryCardSnapshots(NOW, [
      { id: "t", sportKey: "cricket", kind: "toss", state: "toss" },
      { id: "i", sportKey: "cricket", kind: "innings-card", state: "innings-break" },
    ]);
    expect(Object.keys(reached).sort()).toEqual(["i", "t"]);
  });

  it("reverse guard: every card a sport's design DRAWS and the stage can raise for that sport has a sample — a design that draws a card never gets a silently missing cell", () => {
    // Which (sport, card) pairs the stage can raise is read off the REAL path, not typed here: the sport's own seeded walk
    // folded to the state the card is drawn from (`galleryCardSnapshots`, which refuses by name when the walk never gets
    // there) and then the card's own producer over it. `declaresToss` alone cannot say it: tennis and carrom declare a toss
    // event, but the overlay's bundle carries only cricket's, so no producer raises a toss for them (the refusal above).
    expect(declaresToss("tennis") && declaresToss("carrom") && declaresToss("cricket"), "premise: the declaration alone over-promises").toBe(true);
    const cardKinds: readonly string[] = GALLERY_CARD_KINDS;
    let pairs = 0;
    let raisable = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      for (const kind of designFor(sport).draws) {
        if (kind === "moment" || kind === "sponsor") continue;
        expect(cardKinds, `${sport}: its design draws "${kind}", a card the gallery has no kind for`).toContain(kind);
        pairs++;
        const state = GALLERY_CARD_SAMPLES.find((s) => s.kind === kind)?.state;
        expect(state, `no sample names the state a "${kind}" card is drawn from`).toBeDefined();
        // `kind` is a gallery kind: the `toContain` above refused by name any design that draws a card the gallery has none for.
        const probe: CardSample = { id: `probe-${sport}-${kind}`, sportKey: sport, kind: kind as CardSample["kind"], state: state! };
        let snapshot: OverlayLiveData;
        try {
          snapshot = galleryCardSnapshots(NOW, [probe])[probe.id]!;
        } catch (e) {
          if (/never reaches the/.test(String(e))) continue; // the walk never shows the state: the stage cannot raise this card here
          throw e;
        }
        const moment = galleryCardMoment(probe, snapshot, { msg, sideNames, overCard: designFor(sport).overCard, breakCards: designFor(sport).breakCards });
        if (moment === null) continue;
        raisable++;
        expect(
          GALLERY_CARD_SAMPLES.some((s) => s.sportKey === sport && s.kind === kind),
          `${sport}: its design draws a ${kind} card and the stage raises one from its walk, but no gallery sample draws it`,
        ).toBe(true);
      }
    }
    console.log(`design card draws checked: ${pairs} (sport, card) pairs, ${raisable} raisable`);
    expect(pairs, "anti-vacuity: the designs draw cards").toBeGreaterThan(0);
    expect(raisable, "anti-vacuity: at least cricket's cards are raisable").toBeGreaterThan(0);
  });

  it("deterministic: the same instant draws the same states", () => {
    expect(galleryCardSnapshots(NOW)).toEqual(cards);
  });
});

// Task 38: the Streaming page's club preview draws only the sports a club has — `gallerySnapshots(now, sportKeys)` walks just those.
describe("gallerySnapshots(now, sportKeys): the walk narrows to the named sports", () => {
  it("named sports only, each identical to its entry in the full walk; the default walks every overlay sport; a key the overlay does not render is refused by name", () => {
    const NOW = 1_800_000_000_000;
    const all = gallerySnapshots(NOW);
    expect(Object.keys(all).sort(), "the default is every overlay sport").toEqual([...OVERLAY_SPORT_KEYS].sort());
    const some = gallerySnapshots(NOW, ["football", "generic"]);
    expect(Object.keys(some).sort()).toEqual(["football", "generic"]);
    expect(some.football, "the same snapshot the full walk holds").toEqual(all.football);
    expect(some.generic).toEqual(all.generic);
    expect(() => gallerySnapshots(NOW, ["chess"])).toThrow(/chess is not an overlay sport/);
    expect(Object.keys(gallerySnapshots(NOW, [])), "an empty list is an empty walk, not 'all'").toEqual([]);
  });
});

// WBR I2 + m5: the Overlay preview card's states. The gallery's three plus ABANDONED (the Stream ended chip draws a state every
// host can reach: on a phone or a browser source `final` is only ever reached once the match is DECIDED or ABANDONED, mock cms29c01
// section 5), and cricket's Result sample closes its first innings on a WHOLE over so the N.0 path is on the card.
describe("galleryPreviewStates — the card's five states, in every overlay sport", () => {
  const NOW = 1_800_000_000_000;
  const states = galleryPreviewStates(NOW);

  it("every overlay sport carries warming, live, ended, abandoned AND break, each the state it names (counted)", () => {
    let checked = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      const s = states[sport];
      expect(Object.keys(s ?? {}).sort(), sport).toEqual(["abandoned", "break", "ended", "live", "warming"]);
      const abandoned = s!.abandoned;
      const model = modelOf(sport, abandoned);
      // The model's own reading (the card layer's authority): an ENDED fixture with NO verdict. It is not "decided" - a decided one
      // draws the Result card with a ladder, which is the Result chip's picture.
      expect(slateStateOf(model), `${sport}: abandoned is an ended slate`).toBe("ended");
      expect(model.voided, `${sport}: abandoned is void`).toBe(true);
      expect(model.decided, `${sport}: abandoned has no verdict`).toBe(false);
      expect(abandoned.status, sport).toBe("abandoned");
      checked++;
    }
    console.log(`preview states checked: ${checked}`);
    expect(checked, "anti-vacuity: every overlay sport").toBe(OVERLAY_SPORT_KEYS.length);
  });

  it("warming and live are the gallery's own; ended is too, except cricket's (m5, below)", () => {
    const gallery = gallerySnapshots(NOW);
    let checked = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      expect(states[sport]!.warming, `${sport}: warming`).toEqual(gallery[sport]!.warming);
      expect(states[sport]!.live, `${sport}: live`).toEqual(gallery[sport]!.live);
      if (sport !== "cricket") expect(states[sport]!.ended, `${sport}: ended`).toEqual(gallery[sport]!.ended);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(OVERLAY_SPORT_KEYS.length);
  });

  it("a named sport walks alone, identical to its entry in the full walk; an unknown key is refused by name; an empty list is an empty walk", () => {
    expect(galleryPreviewStates(NOW, ["football"]).football).toEqual(states.football);
    expect(Object.keys(galleryPreviewStates(NOW, ["football"]))).toEqual(["football"]);
    expect(() => galleryPreviewStates(NOW, ["chess"])).toThrow(/chess is not an overlay sport/);
    expect(Object.keys(galleryPreviewStates(NOW, []))).toEqual([]);
  });

  it("m5: cricket's Result sample is decided by play and its first innings closes on a WHOLE over (the engine's own ball count), the chase on a part over", () => {
    const ended = states.cricket!.ended;
    expect(ended.status).toBe("decided");
    expect((ended.outcome as { kind?: string }).kind, "decided by play, never an award").not.toBe("award");
    expect(modelOf("cricket", ended).decided).toBe(true);
    // The fold's own ball counts (`live.cricket.innings`), against the format's own balls per over - never read off the line's text.
    const cricketModule = resolveLatestModule("cricket");
    const cfg = cricketModule.configSchema.parse(cricketModule.variants["t20"] ?? {}) as { ballsPerOver?: number };
    const perOver = cfg.ballsPerOver ?? 6;
    const [first, chase] = ended.cricket!.innings;
    expect(first!.legalBalls, "premise: the first innings was bowled").toBeGreaterThan(0);
    expect(first!.legalBalls % perOver, "the first innings ended on an over boundary: its overs are N.0").toBe(0);
    expect(chase!.legalBalls % perOver, "the chase ended part-way through an over: its overs are N.r").not.toBe(0);
    // And the module's own line writes the whole over BARE, which is the surface the N.0 rule exists for.
    expect(modelOf("cricket", ended).sides[0]!.sub, "the model's line is the bare form").toMatch(/^\(\d+\)$/);
  });

  it("m5 guard: a search allowed no seed is refused by name, never answered with the part-over sample", () => {
    expect(() => wholeOverSampleFor("cricket", 0)).toThrow(/no seed in 1\.\.0 gives cricket a whole-over first innings and a part-over chase/);
    expect(wholeOverSampleFor("cricket").played.length, "the default search finds one").toBeGreaterThan(0);
  });
});

// Groups 1-2 G7 — the scripted states. Each snapshot is the sport's own ledger folded through the loader's projection; every claim below is read
// off the WIRE (what a viewer's page receives) or the engine's own declarations, never off the script that made it.
describe("galleryStateSnapshots (G7) — every state sample is the state it names", () => {
  const NOW = 1_800_000_000_000;
  const states = galleryStateSnapshots(NOW);
  const sampleOf = (kind: string, sport: string) => GALLERY_STATE_SAMPLES.filter((x) => x.kind === kind && x.sportKey === sport);

  it("one snapshot per sample, none undeclared, and the sweep counts what it checked", () => {
    expect(Object.keys(states).sort()).toEqual(GALLERY_STATE_SAMPLES.map((x) => x.id).sort());
    expect(GALLERY_STATE_SAMPLES.length, "anti-vacuity").toBeGreaterThan(0);
    console.log(`state samples: ${GALLERY_STATE_SAMPLES.length}`);
  });

  it("shoot-outs: running has kicks and a next taker, sudden death runs past the declared attempts, decided has a winner by shoot-out and no next", () => {
    let checked = 0;
    for (const sport of ["football", "hockey", "icehockey"]) {
      const running = states[`${sport}-shootout-running`]!.shootout!;
      expect(running.kicks.length, `${sport} running`).toBeGreaterThan(0);
      expect(running.next, `${sport} running: someone is up`).not.toBeNull();
      expect(running.kicks.length, `${sport} running: inside the declared attempts`).toBeLessThan(running.attempts * 2);
      const sudden = states[`${sport}-shootout-sudden-death`]!.shootout!;
      expect(sudden.kicks.length, `${sport} sudden death`).toBeGreaterThan(sudden.attempts * 2);
      expect(sudden.next, `${sport} sudden death: still level, someone is up`).not.toBeNull();
      for (const id of [`${sport}-shootout-decided`, `${sport}-match-won-shootout`]) {
        const d = states[id]!;
        expect(d.shootout!.next, `${id}: nobody is up`).toBeNull();
        expect(d.outcome, id).toMatchObject({ kind: "win", method: "shootout" });
      }
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(3);
  });

  it("a break-card sample names ITS break: over a window holding two carded breaks, the producer raises the named kind's card, not the other's", () => {
    // Football's shoot-out break follows half time, so its break state's window holds BOTH carded openings.
    const window = states["football-interval-shootout_break"]!;
    const opened = (window.recent ?? []).flatMap((e) => e.derived?.breaksOpened ?? []).map((b) => b.kind);
    expect(opened, "premise: the window holds half time and the shoot-out break").toEqual(expect.arrayContaining(["half_time", "shootout_break"]));
    const sideNames = [GALLERY_SIDES[0].name, GALLERY_SIDES[1].name] as const;
    const input = { msg, sideNames, overCard: designFor("football").overCard, breakCards: designFor("football").breakCards };
    for (const kind of ["half_time", "shootout_break"]) {
      const sample: CardSample = { id: `p-${kind}`, sportKey: "football", kind: "break-card", state: "break", breakKind: kind };
      expect(galleryCardMoment(sample, window, input)?.breakCard?.kind, kind).toBe(kind);
    }
  });

  it("interval: the last whistle opens exactly the break kind the sample names", () => {
    let checked = 0;
    for (const sample of GALLERY_STATE_SAMPLES.filter((x) => x.kind === "interval")) {
      const last = states[sample.id]!.recent!.at(-1)!;
      expect(last.derived?.breaksOpened?.map((b) => b.kind), sample.id).toContain(sample.breakKind);
      expect(states[sample.id]!.status, sample.id).toBe("in_play");
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(GALLERY_STATE_SAMPLES.filter((x) => x.kind === "interval").length);
    expect(checked).toBeGreaterThan(0);
  });

  it("MATCH WON: the stage's own producer raises the slab for the right side, over a decided match — and the home and away samples differ", () => {
    let checked = 0;
    for (const sample of GALLERY_STATE_SAMPLES.filter((x) => x.kind.startsWith("match-won"))) {
      const live = states[sample.id]!;
      expect(live.outcome, sample.id).toMatchObject({ kind: "win" });
      const moment = matchWonMoment({ live, baselineSeq: 0, departed: false, msg });
      expect(moment, `${sample.id}: the producer raises MATCH WON`).not.toBeNull();
      const winner = sample.kind === "match-won-away" ? "away" : "home";
      expect(moment!.slot, sample.id).toBe(`matchWon:${winner}`);
      checked++;
    }
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
    for (const sport of [...GROUP12_SPORTS, "carrom", "generic"]) {
      const home = states[`${sport}-match-won`]!;
      const away = states[`${sport}-match-won-away`]!;
      expect(home.outcome, sport).not.toEqual(away.outcome);
    }
  });

  it("suspension and power play: the ledger holds the suspensions the state names, on the wire's recent window", () => {
    const count = (id: string) => (states[id]!.recent ?? []).filter((e) => e.type.endsWith(".suspension.start")).length;
    expect(count("hockey-suspension")).toBe(2);
    expect(count("icehockey-power-play")).toBe(1);
  });

  it("tennis's level states differ from each other and from a plain live frame (a state that is the live sample proves nothing)", () => {
    const frames = ["tiebreak", "deuce", "advantage"].map((k) => JSON.stringify(states[`tennis-${k}`]));
    expect(new Set(frames).size).toBe(3);
    expect(frames).not.toContain(JSON.stringify(gallerySnapshots(NOW, ["tennis"]).tennis!.live));
  });

  it("tennis's level states ARE the levels they name: the engine's own summary of each cell, against the engine's declared calls and tie-break trigger (I-3)", () => {
    // The engine's declarations, never a score typed here: the last call of a standard game (`tennisPadRules.pointCalls`: 0, 15, 30, 40), and the
    // set score at which its own rules open the tie-break (the lowest level score g whose next game, g+1 to g, `setScoreTakesTiebreak` calls a tie-break set).
    const top = tennisPadRules.pointCalls.at(-1)!;
    expect(top, "premise: the engine's calls end in 40").toBe("40");
    const tiebreakAt = Array.from({ length: 30 }, (_, g) => g).find((g) => tennisPadRules.setScoreTakesTiebreak({}, {}, g + 1, g));
    expect(tiebreakAt, "premise: the engine's set rules name a tie-break score").toBeDefined();
    type Detail = { game: string; gameKind: string; games: { home: number; away: number }; serving: string | null; sets: { home: number; away: number; closed: boolean }[] };
    const detailOf = (kind: string): Detail => (states[`tennis-${kind}`]!.summary as unknown as { detail: Detail }).detail;
    const levelOf = (kind: string) => scoreLevels(states[`tennis-${kind}`]!.summary as never)?.live ?? null;

    const deuce = detailOf("deuce");
    expect([deuce.gameKind, deuce.game], "deuce: a standard game level on the top call").toEqual(["standard", `${top}–${top}`]);
    expect(levelOf("deuce")?.kind, "deuce is read as a game level").toBe("game");

    const advantage = detailOf("advantage");
    expect(advantage.gameKind, "advantage: a standard game").toBe("standard");
    expect(advantage.game, "advantage: one side on Ad, the other on the top call").toMatch(new RegExp(`^(Ad–${top}|${top}–Ad)$`));
    expect(levelOf("advantage")?.kind, "advantage is read as a game level").toBe("game");

    const tiebreak = detailOf("tiebreak");
    expect(tiebreak.gameKind, "tiebreak: the engine says a tie-break is being played").toBe("tiebreak");
    expect(tiebreak.games, "tiebreak: the games are level at the engine's trigger").toEqual({ home: tiebreakAt, away: tiebreakAt });
    expect(tiebreak.game, "tiebreak: the engine's own tie-break line").toMatch(/^TB \d+–\d+$/);
    expect(levelOf("tiebreak")?.kind, "the tie-break is read as a tie-break level").toBe("tiebreak");

    // The three differ on the engine's own line, and each names a server (a cell with no server shows no serve marker).
    expect(new Set([deuce.game, advantage.game, tiebreak.game]).size).toBe(3);
    let checked = 0;
    for (const d of [deuce, advantage, tiebreak]) {
      expect(["home", "away"], `${d.game}: the engine names the server`).toContain(d.serving);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(3);
  });

  it("each state cell's snapshot kind follows the engine's own status for its ledger: ended iff the match is no longer in play (M2)", () => {
    // The cell's `snapshot` is what the slate and the Result card key on, so a decided / credited / drawn state labelled `live` would draw the
    // wrong screen. Expected from the fold's own status, never from `stateSnapshotKind`'s table.
    let ended = 0;
    let live = 0;
    const endedKinds = new Set<string>();
    for (const sample of GALLERY_STATE_SAMPLES) {
      const inPlay = states[sample.id]!.status === "in_play";
      expect(stateSnapshotKind(sample.kind), `${sample.id} (${states[sample.id]!.status})`).toBe(inPlay ? "live" : "ended");
      if (inPlay) live++;
      else {
        ended++;
        endedKinds.add(sample.kind);
      }
    }
    expect(ended + live, "anti-vacuity: every sample was read").toBe(GALLERY_STATE_SAMPLES.length);
    expect(live, "anti-vacuity").toBeGreaterThan(0);
    // The ended side carries every kind that ends a match: MATCH WON (both ways), the shoot-out's decision, a draw, a credited result.
    // Group 3 H12 adds the "other" design's decided states: a chess game by a method (or none), the tie-break's decision, generic's win/loss result.
    expect([...endedKinds].sort()).toEqual([
      "credited",
      "draw",
      "match-won",
      "match-won-away",
      "match-won-shootout",
      "method-decisive",
      "method-drawn",
      "method-none",
      "shootout-decided",
      "tiebreak-decided",
      "win-loss-decided",
    ]);
  });

  it("draw: a league match the engine lets end level is a draw; credited: a forfeit after play, the score on the board", () => {
    let draws = 0;
    for (const sport of ["football", "hockey", "icehockey"]) {
      const mod = builtinModules.find((m) => m.key === sport)!;
      const cfg = mod.configSchema.parse({});
      const samples = sampleOf("draw", sport);
      expect(samples.length > 0, `${sport}: a draw sample iff the engine can end level (${(mod.canEndLevel as (c: unknown) => boolean)(cfg)})`).toBe((mod.canEndLevel as (c: unknown) => boolean)(cfg));
      for (const x of samples) {
        expect(states[x.id]!.outcome, x.id).toMatchObject({ kind: "draw" });
        draws++;
      }
    }
    expect(draws, "anti-vacuity").toBeGreaterThan(0);
    let credited = 0;
    for (const sport of [...GROUP12_SPORTS, ...GROUP3_SPORTS]) {
      const d = states[`${sport}-credited`]!;
      expect(d.outcome, sport).toMatchObject({ kind: "award", winner: "home" });
      expect(d.scoringStarted, `${sport}: credited AFTER play`).toBe(true);
      expect(d.status, sport).toBe("forfeited");
      credited++;
    }
    expect(credited).toBe(GROUP12_SPORTS.length + GROUP3_SPORTS.length);
  });

  // Group 3 H12 - the "other" design's states, each read off the WIRE the page receives (the engine's own detail, lines and outcome), never off the script.
  it("chess: Black at home differs from White at home, read off the engine's own colour; a method win, a drawn method and a method-less win each say so on the wire", () => {
    const colour = (id: string) => chessFactsOf(states[id]!.summary, states[id]!.outcome).colourOfHome;
    expect(colour("boardgame-black-home"), "Black on the home board").toBe("B");
    expect(colour("boardgame-method-decisive"), "the positive pair: White on the home board").toBe("W");
    const method = (id: string) => chessFactsOf(states[id]!.summary, states[id]!.outcome).method;
    expect(DECISIVE_METHODS.length + DRAWN_METHODS.length, "anti-vacuity: the engine declares methods").toBeGreaterThan(0);
    expect(method("boardgame-method-decisive")).toBe(DECISIVE_METHODS[0]);
    expect(states["boardgame-method-decisive"]!.outcome).toMatchObject({ kind: "win", winner: "home" });
    expect(method("boardgame-method-drawn")).toBe(DRAWN_METHODS[0]);
    expect(states["boardgame-method-drawn"]!.outcome).toMatchObject({ kind: "draw" });
    expect(method("boardgame-method-none"), "a win with no method recorded").toBeNull();
    expect(states["boardgame-method-none"]!.outcome).toMatchObject({ kind: "win", winner: "home" });
    expect(method("boardgame-draw"), "a level result with no method recorded").toBeNull();
    expect(states["boardgame-draw"]!.outcome).toMatchObject({ kind: "draw" });
  });

  it("chess tie-break: a drawn game OWES one (in play, a draw on the ledger, no verdict), and the settled one is decided by the rung for the away side", () => {
    const pending = states["boardgame-tiebreak-pending"]!;
    expect(pending.status).toBe("in_play");
    expect(pending.outcome ?? null, "no verdict yet").toBeNull();
    expect((pending.recent ?? []).some((e) => e.type === "boardgame.result"), "the drawn game is on the window").toBe(true);
    const decided = states["boardgame-tiebreak-decided"]!;
    expect(decided.outcome).toMatchObject({ kind: "win", winner: "away" });
    const facts = chessFactsOf(decided.summary, decided.outcome);
    expect(facts.tiebreakDecided, "the engine says the tie-break decided it").toBe(true);
    expect(facts.tiebreak?.rung, "the rung is the engine's").toBe("rapid");
    expect(chessFactsOf(pending.summary, pending.outcome).tiebreakDecided, "the positive pair: the pending one is not decided").toBe(false);
  });

  it("carrom: the extra board is open past the cap the wire states, and the plain live frame has none; the tie-board draw is a draw", () => {
    const extra = states["carrom-extra-board"]!;
    expect(extra.status).toBe("in_play");
    const facts = carromFactsOf(extra.summary, extra);
    expect(facts.extraBoard, "past the boards the cfg allows").toBe(true);
    expect(facts.board, "the board number is past the wire's own cap").toBeGreaterThan(extra.carrom!.maxBoards);
    const live = gallerySnapshots(NOW, ["carrom"]).carrom!.live;
    expect(carromFactsOf(live.summary, live).extraBoard, "the positive pair: the seeded live frame is on a regular board").toBe(false);
    expect(states["carrom-draw"]!.outcome).toMatchObject({ kind: "draw" });
  });

  it("generic: the tally is the presses the wire's own window holds, win/loss reads the em dash before a result and a letter after, and a draw is level", () => {
    const lines = (id: string) => (states[id]!.summary?.perSide ?? []).map((p) => p.line);
    // Independent of the script: the sum of each side's recorded presses, read off the recent window the loader built.
    const presses = (side: 0 | 1) =>
      (states["generic-tally"]!.recent ?? []).filter((e) => e.type === "generic.score" && (e.payload as { side?: number }).side === side).reduce((n, e) => n + Number((e.payload as { points?: number }).points ?? 0), 0);
    expect(presses(0) + presses(1), "anti-vacuity: presses were recorded").toBeGreaterThan(0);
    expect(lines("generic-tally")).toEqual([String(presses(0)), String(presses(1))]);
    expect(lines("generic-win-loss"), "before any press or result").toEqual(["—", "—"]);
    expect(states["generic-win-loss"]!.status).toBe("in_play");
    expect(lines("generic-win-loss-decided")[0], "the home side's result letter").toMatch(/^W/);
    expect(lines("generic-win-loss-decided")[1], "the away side's result letter").toMatch(/^L/);
    expect(states["generic-win-loss-decided"]!.outcome).toMatchObject({ kind: "win", winner: "home" });
    expect(states["generic-draw"]!.outcome).toMatchObject({ kind: "draw" });
  });

  it("carrom's toss card state: the toss is taken by the AWAY side and no board is banked (the card's own producer reads it)", () => {
    const toss = galleryCardSnapshots(NOW, GALLERY_CARD_SAMPLES.filter((c) => c.id === "carrom-toss"))["carrom-toss"]!;
    expect(overlayTossOf(toss)).toMatchObject({ sport: "carrom", toss: { firstBreakSide: 1 } });
    expect(toss.scoringStarted).toBe(false);
    expect(toss.status).toBe("in_play");
    // A sample for a sport that scripts no such state is refused by name.
    expect(() => galleryStateSnapshots(NOW, [{ id: "x", sportKey: "football", kind: "tally" }])).toThrow(/football scripts no tally state/);
    expect(() => galleryStateSnapshots(NOW, [{ id: "y", sportKey: "carrom", kind: "black-home" }])).toThrow(/carrom scripts no black-home state/);
  });

  it("the empty case, a non-overlay sport and a script the engine cannot reach are refused by name", () => {
    expect(galleryStateSnapshots(NOW, [])).toEqual({});
    expect(() => galleryStateSnapshots(NOW, [{ id: "x", sportKey: "chess", kind: "deuce" }])).toThrow(/chess is not an overlay sport/);
    // Hockey never opens a set_end break, and ice hockey's league play never ends level: each is refused, never drawn from the wrong frame.
    expect(() => galleryStateSnapshots(NOW, [{ id: "a", sportKey: "hockey", kind: "interval", breakKind: "set_end" }])).toThrow(/never opened a set_end break/);
    expect(() => galleryStateSnapshots(NOW, [{ id: "b", sportKey: "icehockey", kind: "draw" }])).toThrow(/b: folds to in_play, expected decided/);
    // Badminton has no suspension events: the script cannot even start.
    expect(() => galleryStateSnapshots(NOW, [{ id: "c", sportKey: "badminton", kind: "suspension" }])).toThrow();
  });
});
