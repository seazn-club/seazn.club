// Per-sport overlay group 3 H8 - R41 and R59e: chess shows NO CLOCK and NO MATCH TIMER anywhere, online or over the board. The time control is a LABEL ("RAPID 15+10"); an
// elapsed "41:01" reads as a chess clock, so the page's match timer is on no chess frame. The only time-shaped text a chess frame may carry is the Starting soon scene's own
// start time (and, from H11, its countdown), in that scene alone.
//
// ONE scan, two sports: `clockTextsIn(markup, allowed)` returns every `\d+:\d{2}` text in a design's WHOLE render - the box, every slab, the match tag, the lockup, every card
// and scene the design draws - and in the core's on-air root, other than the strings in `allowed`. `allowed` is EMPTY for every frame except Starting soon; there it holds exactly
// what the scene's own formatter produces from `scheduledAtMs` (the page's `overlayStartLabel`), never a typed string. The control label ("10+5", "90 d30") is not time-shaped, so
// it never matches. The POSITIVE pair is football's in-play frame (a clock sport: its cell draws `frame.clock`) and the stage's match timer on carrom (whose strip draws it): the
// scan can see a clock where one is drawn, so a `[]` for chess is no blindness.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SHIP1_TIME_CONTROLS } from "@/server/external-play/time-controls";
import { overlayStartLabel } from "@/lib/overlay-model";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import dictEn from "@/dictionaries/en/public.json";
import { GALLERY_SPONSOR_CARDS } from "../../../gallery-matrix";
import { OverlayStage, type OverlayStageProps } from "../../../overlay-stage";
import { sceneFor, type SceneCard } from "../../../overlay-scene";
import { slateStateOf } from "../../../overlay-slate";
import { CLOCK_GOAL_FOOTBALL } from "../../clock-goal/clock-goal-design";
import { group1Frame } from "../../clock-goal/__tests__/_group1-frames";
import { AWAY, HOME, drawOf, setFrame, tipOf, withMoment, type FrameOpts } from "./_other-frames";
import { OTHER_CARROM, OTHER_CHESS } from "../other-design";
import type { OverlayFrame } from "../../types";
import type { ProgrammePhaseWire } from "@/lib/relay-phase";

const CLOCK_SHAPED = /\d+:\d{2}/g;
const decode = (s: string): string => s.replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<");
/** Every clock-shaped text in the markup's TEXT (tags stripped), other than those in `allowed`. */
export function clockTextsIn(markup: string, allowed: readonly string[] = []): string[] {
  const text = decode(markup.replace(/<[^>]*>/g, " "));
  return [...text.matchAll(CLOCK_SHAPED)].map((m) => m[0]).filter((t) => !allowed.includes(t));
}
/** The clock-shaped texts of a string (a start label), the way `clockTextsIn` reads markup. */
const shapedIn = (text: string): string[] => [...text.matchAll(CLOCK_SHAPED)].map((m) => m[0]);

const PLAYERS: NonNullable<FrameOpts["sides"]> = [
  { id: HOME, name: "Mirela Dostal", kind: "person", masked: false },
  { id: AWAY, name: "Anselm Rooke", kind: "person", masked: false },
];
/** The page's match timer, as the core would hand it to a design: set on EVERY frame here, so a design that drew it would show. */
const TIMER = "41:01";
/** The scheduled start, and the page's own label for it (the real formatter). */
const SCHEDULED_AT_MS = Date.UTC(2026, 11, 6, 18, 30);
const START_LABEL = overlayStartLabel(new Date(SCHEDULED_AT_MS).toISOString(), "en", "UTC");

const rigWith = (cfg: Record<string, unknown>, play: (rig: LedgerRig) => void, start = true): LedgerRig => {
  const rig = newLedger("boardgame", { cfg });
  if (start) rig.add("core.start", {});
  play(rig);
  return rig;
};

/** The scene a phase puts up for a frame: the core's own table. */
function withScene(frame: OverlayFrame, phase: ProgrammePhaseWire | null): OverlayFrame {
  return { ...frame, scene: sceneFor(phase, slateStateOf(frame.model)) };
}

interface Case {
  name: string;
  frame: OverlayFrame;
  /** The scene's own start time, where the case is the Starting soon scene. */
  allowed: string[];
  startingSoon: boolean;
}

/** The chess corpus: every catalogue control (and a delay clock, and none) x every state a chess frame can be in x every scene, with the page's timer set. */
function corpus(): Case[] {
  const cases: Case[] = [];
  const controls: Record<string, unknown>[] = [
    ...SHIP1_TIME_CONTROLS.map((tc) => ({ variant: "rapid", clock: { base: tc.limitSeconds, increment: tc.incrementSeconds } })),
    { variant: "classical", clock: { base: 5400, delay: 30 } },
    { variant: "classical" },
  ];
  for (const cfg of controls) {
    const tiebreakCfg = { ...cfg, tiebreak: true };
    const rigs: [string, LedgerRig, string][] = [
      ["not started", rigWith(cfg, (r) => r.add("boardgame.pairing", { white: HOME, board: 3 }), false), "scheduled"],
      ["in play", rigWith(cfg, (r) => r.add("boardgame.pairing", { white: AWAY, board: 3 })), "in_play"],
      ["won", rigWith(cfg, (r) => r.add("boardgame.result", { winner: HOME, method: "checkmate" })), "finalized"],
      ["won, no method", rigWith(cfg, (r) => r.add("boardgame.result", { winner: AWAY })), "finalized"],
      ["drawn", rigWith(cfg, (r) => r.add("boardgame.result", { winner: null, method: "repetition" })), "finalized"],
      ["drawn to a tie-break", rigWith(tiebreakCfg, (r) => r.add("boardgame.result", { winner: null, method: "agreement" })), "in_play"],
      ["tie-break decided", rigWith(tiebreakCfg, (r) => { r.add("boardgame.result", { winner: null, method: "agreement" }); r.add("boardgame.tiebreak", { rung: "blitz", winner: AWAY }); }), "finalized"],
      ["abandoned", rigWith(cfg, (r) => r.add("core.abandon", { reason: "rain" })), "abandoned"],
    ];
    for (const [state, rig, status] of rigs) {
      const live = { ...setFrame(rig, { sides: PLAYERS, status, matchElapsed: TIMER }).live, scheduledAtMs: SCHEDULED_AT_MS };
      const base: OverlayFrame = {
        ...setFrame(rig, { sides: PLAYERS, status, matchElapsed: TIMER, over: { matchTag: { text: "Club Open, Round 3 - Mirela Dostal v Anselm Rooke", visible: true }, titleSponsor: GALLERY_SPONSOR_CARDS[0]! } }),
        live,
      };
      // The page's start label is the model's header context while scheduled (the model reads it, never a design): set it through the real formatter.
      const frame: OverlayFrame = status === "scheduled" ? { ...base, model: { ...base.model, header: { ...base.model.header, context: START_LABEL ?? base.model.header.context } } } : base;
      cases.push({ name: `${state}: the box`, frame, allowed: [], startingSoon: false });
      // A slab on air: every moment the real rules raise for the ledger's last event.
      const last = rig.events.at(-1)?.seq;
      if (last !== undefined) {
        const tip = tipOf(rig, last, { sides: PLAYERS, status, matchElapsed: TIMER });
        for (const m of tip.moments) cases.push({ name: `${state}: slab ${m.kind}`, frame: { ...withMoment({ ...tip.frame, live }, m) }, allowed: [], startingSoon: false });
      }
      // A sponsor card on air.
      cases.push({ name: `${state}: sponsor`, frame: { ...frame, onAir: { kind: "sponsor", momentId: "41:sponsor.break", card: GALLERY_SPONSOR_CARDS[0]!, style: "banner" }, phase: "hold" }, allowed: [], startingSoon: false });
      // Every scene the core can put up, on every host's phase: Starting soon (waiting), Reconnecting, final (Result / Stream ended).
      for (const phase of [null, "live", "waiting", "reconnecting", "final"] as const) {
        const scened = withScene(frame, phase);
        // Starting soon is the `upcoming` CARD: the compositor's `waiting` scene shows it, and so does a host with no phase (the card layer's own rule, `sceneFor`).
        const startingSoon = scened.scene.card === ("upcoming" satisfies SceneCard);
        cases.push({ name: `${state}: scene ${phase ?? "none"} (${scened.scene.card ?? "no card"})`, frame: scened, allowed: startingSoon ? shapedIn(START_LABEL ?? "") : [], startingSoon });
      }
    }
  }
  return cases;
}

describe("R41 / R59e: no clock and no match timer on any chess frame", () => {
  it("GUARD: every chess frame of the corpus - control set, the page's timer set, a slab, a card, a scene - draws no clock-shaped text outside the Starting soon scene's own (counted)", () => {
    const cases = corpus();
    let checked = 0;
    let withControl = 0;
    let withTimer = 0;
    let withSlab = 0;
    let withCard = 0;
    let withScene = 0;
    for (const c of cases) {
      expect(c.frame.matchElapsed, `${c.name}: premise - the page's timer is set`).toBe(TIMER);
      const html = drawOf(OTHER_CHESS, c.frame);
      expect(clockTextsIn(html, c.allowed), c.name).toEqual([]);
      expect(html, `${c.name}: the page's match timer is on no chess frame`).not.toContain(TIMER);
      checked++;
      if (c.frame.live.chess?.control != null) withControl++;
      if (c.frame.matchElapsed !== null) withTimer++;
      if (c.frame.onAir?.kind === "moment") withSlab++;
      if (c.frame.onAir?.kind === "sponsor" || c.frame.scene.card !== null) withCard++;
      if (c.frame.scene.scene !== null) withScene++;
    }
    expect(checked, "anti-vacuity: frames scanned").toBeGreaterThan(100);
    for (const [what, n] of [["control", withControl], ["timer", withTimer], ["slab", withSlab], ["card", withCard], ["scene", withScene]] as const) {
      expect(n, `anti-vacuity: some frame has a ${what}`).toBeGreaterThan(0);
    }
  });

  it("the control label is a label: it is drawn on every started chess frame that has a control, and it is not time-shaped", () => {
    let labelled = 0;
    for (const tc of SHIP1_TIME_CONTROLS) {
      const rig = rigWith({ variant: "rapid", clock: { base: tc.limitSeconds, increment: tc.incrementSeconds } }, () => undefined);
      const html = drawOf(OTHER_CHESS, setFrame(rig, { sides: PLAYERS, matchElapsed: TIMER }));
      expect(html, `${tc.key}: the label is on the strip`).toContain(tc.key);
      expect(clockTextsIn(html), tc.key).toEqual([]);
      labelled++;
    }
    expect(labelled, "catalogue controls checked").toBe(SHIP1_TIME_CONTROLS.length);
    expect(labelled).toBeGreaterThan(0);
  });

  it("SCOPE: the Starting soon frames with a start DO carry the scene's own start time (each found, so the exemption is not vacuous), and nothing else time-shaped; the same label on any other frame is not drawn", () => {
    const cases = corpus();
    let starting = 0;
    let elsewhereWithLabel = 0;
    for (const c of cases) {
      const html = drawOf(OTHER_CHESS, c.frame);
      if (c.startingSoon && c.frame.live.status === "scheduled") {
        const shaped = clockTextsIn(html);
        expect(shaped.length, `${c.name}: the start time is on the Starting soon card`).toBeGreaterThan(0);
        expect(clockTextsIn(html, c.allowed), `${c.name}: nothing but the start time`).toEqual([]);
        for (const t of c.allowed) expect(shaped, `${c.name}: ${t}`).toContain(t);
        starting++;
      } else if (c.frame.model.header.context === START_LABEL) {
        // The model holds the start label here, but this frame is not the Starting soon scene: the label is not drawn.
        expect(clockTextsIn(html), `${c.name}: the start label is drawn only by the Starting soon scene`).toEqual([]);
        elsewhereWithLabel++;
      }
    }
    expect(starting, "anti-vacuity: Starting soon frames with a start").toBeGreaterThan(0);
    expect(elsewhereWithLabel, "anti-vacuity: frames holding the label without drawing it").toBeGreaterThan(0);
  });

  it("the core's on-air root: the REAL stage with the page's match timer running draws none of it for chess, and draws it for carrom (the positive pair on the same path)", () => {
    const startedAt = Date.now() - 41 * 60_000 - 1000;
    const stage = (sportKey: string, cfg: Record<string, unknown>): string => {
      const rig = sportKey === "boardgame" ? rigWith(cfg, (r) => r.add("boardgame.pairing", { white: HOME, board: 3 })) : (() => { const r = newLedger(sportKey); r.add("core.start", {}); return r; })();
      const props: OverlayStageProps = {
        fixtureId: "f1",
        initial: { ...setFrame(rig, { sides: PLAYERS }).live, matchStartedAtMs: startedAt },
        realtime: false,
        sportKey,
        sides: [{ id: HOME, name: "Mirela Dostal" }, { id: AWAY, name: "Anselm Rooke" }],
        startLabel: null,
        dict: dictEn as Record<string, string>,
        decidedTemplates: decidedOutcomeTemplates((k) => k),
        snapshotOnly: true,
      };
      return renderToStaticMarkup(<OverlayStage {...props} />);
    };
    const tc = SHIP1_TIME_CONTROLS[0]!;
    const chess = stage("boardgame", { variant: "rapid", clock: { base: tc.limitSeconds, increment: tc.incrementSeconds } });
    expect(chess, "premise: chess drew its own design in the real stage").toContain('data-sport="boardgame"');
    expect(clockTextsIn(chess), "chess: no clock-shaped text in the whole on-air root").toEqual([]);
    const carrom = stage("carrom", {});
    expect(carrom, "premise: carrom drew its own design in the real stage").toContain('data-sport="carrom"');
    expect(clockTextsIn(carrom).length, "carrom: the match timer is on the strip (the scan sees a timer where one is drawn)").toBeGreaterThanOrEqual(1);
  });

  it("POSITIVE PAIR: football's in-play frames (a clock sport; its cell draws `frame.clock`) read at least one clock text each, counted", () => {
    let checked = 0;
    for (const after of [0, 754, 2701]) {
      const rig = newLedger("football");
      rig.add("core.start", {});
      rig.add("football.clock", { running: true, at: { period: "H1", elapsed: 0 } });
      const frame = group1Frame(rig, { clockAfterS: after });
      expect(frame.clock.label, `premise: the page's one timer has a reading ${after} s in`).not.toBeNull();
      const found = clockTextsIn(drawOf(CLOCK_GOAL_FOOTBALL, frame));
      expect(found.length, `football ${after} s in`).toBeGreaterThanOrEqual(1);
      checked++;
    }
    expect(checked).toBe(3);
    // And a design that draws the page's match timer is seen too: carrom's strip with the timer set.
    const carromRig = newLedger("carrom");
    carromRig.add("core.start", {});
    expect(clockTextsIn(drawOf(OTHER_CARROM, setFrame(carromRig, { matchElapsed: TIMER }))), "carrom's strip draws the timer").toEqual([TIMER]);
  });
});
