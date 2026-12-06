// `momentsFor` — the overlay's recent window → the slabs that fire (stream
// overlay W2, spec "Step two — moments").
//
// PURE and CLIENT-SAFE: no import from `@/server/**`, which in this app is a
// BUILD FAILURE rather than a warning. It reads `RecentEvent`s the server
// projected (`server/overlay/recent.ts`) and decides which of them are worth
// interrupting a broadcast for.
//
// THE ALLOWLIST IS THE POINT. A sport with no entry renders nothing, by
// construction rather than by a guard — so a twelfth sport arriving in the
// registry cannot start throwing slabs on air because its event names happen
// to look like football's. Rules are FUNCTIONS, not a type→tone map: a
// `cricket.ball` is a six, a four, a wicket or nothing at all depending on its
// payload, and only the payload can say which.
//
// KEYS ARE PLAIN STRINGS, not the generated union. `MsgFn`'s key type is
// `keyof typeof ui.json` and would reject every `overlay.*` key, which live in
// the `public` namespace — W1 hit this first and answered it with `OverlayMsg`
// (`lib/overlay-model.ts`), reused here rather than forked. The union's safety
// is bought back by `MOMENT_KEYS` plus the test that holds it against the
// English dictionary: a mistyped key is a red test rather than a red compile.
//
// EVERY DICTIONARY KEY IS A LITERAL, never a template. The dictionary gate
// (`lib/__tests__/overlay-dict-coverage.test.ts`) scans for key literals, and a
// `` `overlay.moment.${x}` `` would register the PREFIX as dynamic and excuse
// every key under it from the orphan check — turning the gate off for exactly
// the keys it exists to hold. `DISCIPLINE_LABEL_KEYS` states the same rule for
// the same reason.
import { GAME_UNIT_SPORTS, disciplineLabel } from "@/lib/public-site";
import { drawnName, sideName } from "@/components/overlay/designs/shared/names";
import type { OverlayMoment as W1OverlayMoment, OverlayMsg, OverlaySideKind } from "@/lib/overlay-model";
import type { OverlaySource } from "@/components/public-site/live-score-data";
import type { RecentEvent } from "@/lib/overlay-recent-types";
import type { SponsorPlan, SponsorStyle } from "@/lib/sponsor-plan";
import { SPONSOR_MOMENT_KIND_PREFIX, isSponsorMomentId, sponsorMomentId, sponsorMomentKind } from "@/lib/sponsor-moment-id";

/** R4 S6 (spec 2026-10-27 §3.4): the queue's one ordering rule. A score moment always outranks a sponsor moment. */
export type MomentPriority = "score" | "sponsor";

/**
 * Per-sport overlay T3 (R40 rule 2): the producers whose moments carry a SYNTHETIC seq — a position a redo re-derives
 * unchanged (an over's `endOfOverSeq`, a batter's arrival, the toss's 0) rather than the ledger seq that raised them.
 * Only these ids are ever forgotten by the queue, and only when the producer's live position falls below them. Each
 * member registers ONE arm in `POSITION_OF` (lib/overlay-incoming.ts), which tsc holds complete.
 */
export type PositionProducer = "endOfOver" | "batterCard" | "toss" | "carromBoard";

/**
 * Spec "Step two", plus `seq` — the React key and the queue's identity.
 *
 * EXTENDS W1's declaration rather than restating it. `overlay-model.ts` typed
 * the shape a wave early so its components could leave room for the slab, and
 * two independent copies of `{ kind, headline, line?, tone }` would be free to
 * drift — its `tone` is already the wider `SportTone | "led"`, which is the one
 * this wave wants (hockey's green card is reachable through it).
 */
export interface OverlayMoment extends W1OverlayMoment {
  seq: number;
  /**
   * How this graphic renders. Default / absent = W2 moment slab.
   * `endOfOver` and `toss` are structured cards (2026-09-12 design).
   */
  graphic?: "slab" | "endOfOver" | "toss" | "sponsor" | "inningsCard" | "batterCard" | "breakCard" | "matchWon" | "matchDrawn";
  /** Per-item hold override (toss uses 8s). Absent → queue default (`OVERLAY_MOMENT_HOLD_MS`). */
  holdMs?: number;
  /** Payload for `graphic: "endOfOver"`. */
  endOfOver?: import("@/lib/overlay-cricket").OverlayClosedOver;
  /** Groups 1-2 (G1): the payload for `graphic: "breakCard"` — the engine's own break (`naturalBreaks` kind and size) the
   *  card marks; the design words and draws it. The producer is G3's. `closedPhase` / `nextPhase` (batch A review I-1) are the
   *  period kernel's phases the opening event closed and opened — the card titles itself from THESE and never from the live
   *  `intermission` / `periodPlan`, which move on (the second half starts; a fold falls back) while the card is still held. */
  breakCard?: { kind: string; size: "minor" | "major"; closedPhase?: string; nextPhase?: string };
  /** Groups 1-2 (G1): the side a toss names (the one that won it, serves first or breaks first), set by EVERY toss arm. A
   *  design names that side from `frame.model.sides` (R37), never from the headline string. */
  tossSide?: 0 | 1;
  /** Per-sport overlay T6b (the out panel, T6a carry): a wicket's facts exactly as the wire carries them — the dismissed
   *  batter's consent-resolved name and figures (the replay's), the ENGINE's dismissal kind, and the bowler (only where
   *  the engine credits one) and fielder the wicket names. The cricket design draws its two lines from these and
   *  re-derives nothing; `line` stays the legacy slab's sentence. Absent on every moment that is not a dismissal.
   *  Each person is the wire's own `RecentPerson`, so the consent layer's `masked` marker rides with the name and a
   *  design that shortens names leaves a masked one as it came (T6a review I2). */
  out?: {
    how: string;
    batter?: import("@/lib/overlay-recent-types").RecentPerson;
    runs?: number;
    balls?: number;
    bowler?: import("@/lib/overlay-recent-types").RecentPerson;
    fielder?: import("@/lib/overlay-recent-types").RecentPerson;
  };
  /** Per-sport overlay T5 (r4-m3): the payload for `graphic: "batterCard"` — the arriving batter's batting ORDER; the
   *  design draws that batter's line off the stage's cricket face (`cricketLive.batters`, by `order`). Never a person id. */
  batterOrder?: number;
  /** R4 S6: what the queue ranks this moment as. ABSENT = "score": every moment built before sponsors existed (slabs,
   *  the end-of-over card, the toss) is a score moment without saying so. Only `sponsorMoments` writes "sponsor". */
  priority?: MomentPriority;
  /** Payload for `graphic: "sponsor"` — the plan's card (`SponsorPlan.cards` by id), its style and its break. */
  sponsor?: { cardId: string; style: SponsorStyle; breakKind: string; openedSeq?: number };
  /** Per-sport overlay T3 (R40 rule 2). PRESENT = position-keyed: `seq` is the producer's synthetic position, and the
   *  queue forgets this id once that producer's live position falls below it (an undo). ABSENT = ledger-keyed (a score
   *  slab, a break sponsor, the innings card): `seq` is the ledger seq that raised it, which a void never returns and a
   *  redo never reuses, so the id is NEVER forgotten (rule 1). */
  retractBy?: PositionProducer;
  /** Per-sport overlay T3 (R40 rule 4): the loader source this moment is derived from. ABSENT = "window" (the `priority`
   *  precedent above): every slab. The over card, the toss and the innings and batter cards are "cricket"; sponsors are
   *  "plan". The queue pulls an absent id only on a read where ITS source is known. */
  source?: OverlaySource;
  /** Per-sport overlay T3 (R58): the moment's FAMILY, stable when a correction changes its kind (a FOUR corrected to a
   *  SIX stays `ball`). `momentsFor` stamps it from the rule's declared slot (`momentRule`); `.bis` / `.<i>` on an
   *  event's later elements. ABSENT on sponsor, over-card, toss, innings and batter moments, whose id keeps its kind.
   *  The queue's id is `${seq}:${slot ?? kind}` (`momentIdOf`). */
  slot?: string;
  /** Group 3 (H5): the figure a slab carries beside its headline — a board's `+points`, a game's games tally, an adjustment's signed
   *  delta, a generic press's `+points`. A STRING the rule composed (a sign, a tally's en dash); the design draws it as it came. */
  value?: string;
  /** Group 3 (H5, K6): a carrom board whose queen counted. `true` or ABSENT, never `false`. */
  queen?: true;
  /** Group 3 (H5 rule 2, R58): the id of the moment THIS EVENT would have raised in the other key space, stamped only on the replacement
   *  of a corrected event (it carries a `rootSeq`) whose correction can change the moment's KIND across the two keyings — carrom's
   *  BOARD n (a position id) and GAME n WON (a ledger id on the root's seq). A replaced event raises one OR the other, so a moment whose
   *  twin the page already holds is the SAME moment under its corrected kind: it airs nothing new (finished), its face swaps in place
   *  (on air), and it airs once as the new kind (queued). ABSENT on every other moment, and always on a plain event (a redo is a new
   *  event, never a correction), so no id is ever aliased by accident. */
  twin?: string;
}

/** The sponsor moment's kind prefix and queue-id test: the grammar's one authority is lib/sponsor-moment-id.ts. */
export { SPONSOR_MOMENT_KIND_PREFIX, isSponsorMomentId };

/**
 * R4 S6 (spec 2026-10-27 §3.4): the served sponsor plan's airings → moments for the SAME queue (scenario rule 1: "a
 * sponsor card is just another moment kind"; no second pipeline).
 *
 * The kind is `sponsor.${breakKind}`, so the queue's `momentIdOf` (`${seq}:${kind}`) IS S4's `sponsorMomentId` — the
 * id S7's proof-of-play lines carry and S8 joins to `sponsor_assignments` on. Each airing keeps its own `holdMs` (the
 * size's declared hold), which the queue's per-item override already honours.
 *
 * TWO REFUSALS, each costing one card rather than the overlay: an airing whose card the plan does not carry has
 * nothing to show, and an airing whose `momentId` is not the queue id would air under an id nothing can join to. The
 * planner produces neither; the answer crosses the wire, so the page does not take that on trust.
 *
 * Order is the plan's (ascending seq — the planner's input contract). The stage owes the mount filter: like
 * `momentsFor`'s `sinceSeq`, a page opened mid-stream must not air a card for a break it never saw (S7).
 */
export function sponsorMoments(plan: SponsorPlan): OverlayMoment[] {
  if (plan === null) return [];
  const cardById = new Map(plan.cards.map((c) => [c.id, c]));
  const out: OverlayMoment[] = [];
  for (const a of plan.airings) {
    const card = cardById.get(a.cardId);
    if (card === undefined) continue;
    if (a.momentId !== sponsorMomentId(a.seq, a.breakKind)) continue;
    out.push({
      seq: a.seq,
      kind: sponsorMomentKind(a.breakKind),
      graphic: "sponsor",
      priority: "sponsor",
      source: "plan",
      // The W1 shape requires a headline and a tone; the sponsor card (S7) renders its own face, so these are the
      // card's name and the neutral slab tone, never painted as a slab.
      headline: card.name,
      tone: "led",
      holdMs: a.holdMs,
      sponsor: { cardId: a.cardId, style: a.style, breakKind: a.breakKind, ...(a.openedSeq === undefined ? {} : { openedSeq: a.openedSeq }) },
    });
  }
  return out;
}

/** One rule's body: an event → the moment(s) it raises, or none. */
export type MomentRuleFn = (
  ev: RecentEvent,
  ctx: { msg: OverlayMsg; sportKey: string; sides: readonly [string, string]; labels?: readonly [MomentSideLabel, MomentSideLabel] },
) => OverlayMoment | readonly OverlayMoment[] | null;

/** Group 3 (H5, C7 / R44): what a rule needs to NAME a side the way every design does — `OverlaySide`'s name, entrant kind and masking
 *  decision, which `sideName` (`designs/shared/names.ts`) reads. Optional on `momentsFor`: a caller with no entrant (the staff gallery's
 *  samples, an old test) leaves it out and a side reads as its short code, never a guess at a person's name. */
export type MomentSideLabel = { name: string; masked?: boolean; kind?: OverlaySideKind };

/** Per-sport overlay T3 (R58): a rule and the SLOT it declares — the moment family its output belongs to, whatever
 *  kind the payload makes it. A correction that turns a FOUR into a SIX keeps the slot (`ball`), so the queue's id
 *  (`${seq}:${slot}`) is the same moment and never re-airs. */
export interface MomentRule {
  readonly slot: string;
  readonly fn: MomentRuleFn;
}

/** Declares a rule's slot next to the rule (R58). */
export function momentRule(slot: string, fn: MomentRuleFn): MomentRule {
  return { slot, fn };
}

/** The person on the event, drawn the way every overlay surface draws a PERSON (R22, `shared/names.ts`'s ONE rule): initial + surname,
 *  a masked name (a youth division's "Kit M.", an opted-out player) as it came, a blank one - nobody. This is the line a design airs
 *  when the event has left the recent window and it can only fall back on the producer's own text. */
const name = (ev: RecentEvent): string | undefined => drawnName(ev.payload.person) || undefined;

/** Every `CricketWicket.kind` member. Stated rather than templated (see the
 *  header); the test holds this table against the engine's own enum, so a
 *  new mode of dismissal is a missing key here rather than an English word on
 *  a French broadcast. */
const WICKET_KEYS: Readonly<Record<string, string>> = {
  bowled: "overlay.moment.wicket.bowled",
  caught: "overlay.moment.wicket.caught",
  lbw: "overlay.moment.wicket.lbw",
  runout: "overlay.moment.wicket.runout",
  stumped: "overlay.moment.wicket.stumped",
  hitwicket: "overlay.moment.wicket.hitwicket",
  retired: "overlay.moment.wicket.retired",
  obstructed: "overlay.moment.wicket.obstructed",
  timedout: "overlay.moment.wicket.timedout",
  hitballtwice: "overlay.moment.wicket.hitballtwice",
};

/**
 * `cricket.ball` and its super-over twin — ONE rule, because the two share one
 * payload schema in the engine (`CRICKET_EVENT_SCHEMAS` points both keys at the
 * same object).
 *
 * The wicket is checked FIRST: a ball can be both a boundary and a dismissal
 * (a catch on the rope), and the dismissal is the moment.
 *
 * FOUR / SIX / OUT / GOAL / cards each play TWICE on air (2s + 2s with the
 * shared hold ≈ 5s wall time including folds). The second beat uses kind
 * `${kind}.bis` so the queue's seq:kind dedupe still lets both through (same
 * pattern as tennis setWon + match point on one seq).
 *
 * Exported: `overlay-end-of-over.ts` reuses it for the end-of-over card (the
 * same two-beat treatment SIX/FOUR/OUT/GOAL get), with its own `holdMs`
 * spread into the base moment before calling this — both beats inherit it.
 */
export const doubleBeat = (moment: OverlayMoment): readonly [OverlayMoment, OverlayMoment] => [
  moment,
  { ...moment, kind: `${moment.kind}.bis` },
];

const ball: MomentRuleFn = (ev, { msg }) => {
  const p = ev.payload;
  if (p.wicketKind !== undefined) {
    const key = WICKET_KEYS[p.wicketKind];
    // A kind the engine grew and this table has not: still a dismissal, and
    // still announced — losing the moment entirely would be worse than losing
    // its one-word suffix.
    const kind = key ? msg(key) : undefined;
    const figures = ev.derived?.batter;
    const who = name(ev);
    // The full line only when BOTH halves exist. `kind ?? ""` rendered a
    // trailing "· " for a dismissal kind the table does not yet name, which is
    // exactly the case the fallback above exists to survive gracefully.
    const line =
      who !== undefined && figures !== undefined && kind !== undefined
        ? msg("overlay.moment.batterLine", {
            name: who,
            runs: figures.runs,
            balls: figures.balls,
            kind,
          })
        : who !== undefined && figures !== undefined
          ? `${who} ${figures.runs} (${figures.balls})`
          : (kind ?? who);
    const out: NonNullable<OverlayMoment["out"]> = {
      how: p.wicketKind,
      ...(p.person === undefined ? {} : { batter: p.person }),
      ...(figures === undefined ? {} : { runs: figures.runs, balls: figures.balls }),
      ...(p.bowler === undefined ? {} : { bowler: p.bowler }),
      ...(p.fielder === undefined ? {} : { fielder: p.fielder }),
    };
    return doubleBeat({
      kind: "wicket",
      headline: msg("overlay.moment.out"),
      ...(line === undefined ? {} : { line }),
      out,
      tone: "dismissal",
      seq: ev.seq,
    });
  }
  if (p.boundary === 6 || p.boundary === 4) {
    return doubleBeat({
      kind: p.boundary === 6 ? "six" : "four",
      headline: msg(p.boundary === 6 ? "overlay.moment.six" : "overlay.moment.four"),
      ...(name(ev) === undefined ? {} : { line: name(ev)! }),
      tone: "led",
      seq: ev.seq,
    });
  }
  return null;
};

/**
 * How a goal was scored, where the sport says — ONE table for both families.
 *
 * The two express it differently and neither can be read as the other:
 * football's `FootballGoal` has a boolean `penalty` and NO `kind` at all, while
 * the period kernel's `PeriodGoal` (`sports/period/kernel.ts`) has no `penalty`
 * field and carries a `kind` validated against `cfg.goalKinds`. `recent.ts`
 * already projects both (`kind` and `penalty`), so the mapping is the only
 * thing that was missing — and until it existed a hockey penalty stroke, the
 * exact counterpart of the football penalty the line names, reached air as a
 * bare scorer's name.
 *
 * `"penalty"` is football's boolean, read as a pseudo-kind so the line composes
 * in ONE place. No period sport declares a goal kind of that name, so the two
 * cannot collide.
 *
 * `fg` and `og` are ABSENT BY DESIGN: a plain goal has nothing to add, and an
 * own goal is the HEADLINE (`overlay.moment.ownGoal`), not a suffix. The test
 * holds this table against hockey's and ice hockey's own declared `goalKinds`
 * minus that pair, so a federation sheet growing a kind reds here rather than
 * putting a goal on air with its set piece silently dropped.
 */
export const GOAL_KIND_KEYS: Readonly<Record<string, string>> = {
  penalty: "overlay.moment.goalKind.penalty", // football — `penalty: true`
  stroke: "overlay.moment.goalKind.stroke", // hockey — penalty stroke
  pc: "overlay.moment.goalKind.penaltyCorner", // hockey — penalty corner
  ps: "overlay.moment.goalKind.penaltyShot", // ice hockey — penalty shot
  pp: "overlay.moment.goalKind.powerPlay", // ice hockey — power play
  sh: "overlay.moment.goalKind.shortHanded", // ice hockey — short-handed
};

/**
 * Football's goal and the period kernel's, which the server already projects
 * through one shape.
 *
 * A GOAL NAMES ITS SCORER **AND** SAYS HOW IT WAS SCORED (owner ruling,
 * 2026-09-11, extended to the period sports 2026-09-11). The first build read
 * `penalty` as a REPLACEMENT for the name and put "Penalty" on the line alone —
 * so the one goal a crowd most wants a name against was the only goal that
 * never carried one. Both halves now go on the line together, and each half
 * survives alone for the cases where the other is genuinely missing: a scorer
 * the visibility rules masked away, or a goal the pad recorded with no person
 * at all (`scorer`/`person` are optional in both schemas).
 *
 * ONE COMPOSITION, not one per sport. `overlay.moment.goalKindLine` is a
 * template so a locale can reorder the two halves; a `[label, who].join(" · ")`
 * here would freeze the order in code for every language at once.
 */
const goal: MomentRuleFn = (ev, { msg }) => {
  const who = name(ev);
  const kind = ev.payload.penalty === true ? "penalty" : ev.payload.kind;
  const key = typeof kind === "string" ? GOAL_KIND_KEYS[kind] : undefined;
  const label = key === undefined ? undefined : msg(key);
  const line =
    label === undefined
      ? who
      : who === undefined
        ? label
        : msg("overlay.moment.goalKindLine", { name: who, kind: label });
  return doubleBeat({
    kind: "goal",
    tone: "led",
    seq: ev.seq,
    headline: msg(ev.payload.ownGoal ? "overlay.moment.ownGoal" : "overlay.moment.goal"),
    ...(line === undefined ? {} : { line }),
  });
};

/** ONE table, key and tone together. Two parallel records let a colour exist
 *  in one and not the other — an unreachable state that a guard has to cover
 *  and no test can witness, which is decoration. Here the pair arrives or
 *  neither does.
 *
 *  Tone is a PRODUCT decision, not an engine fact — the engine's nearest
 *  analogue, `permanent`, does not map (ice hockey's `match` is a dismissal on
 *  air and is not permanent). So the tones are declared here, and the test
 *  holds the KEY SET against each module's own declared classes: a federation
 *  sheet adding a class reds rather than rendering it toneless. */
const CARDS: Readonly<Record<string, { key: string; tone: OverlayMoment["tone"] }>> = {
  green: { key: "overlay.moment.card.green", tone: "caution" },
  yellow: { key: "overlay.moment.card.yellow", tone: "caution" },
  red: { key: "overlay.moment.card.red", tone: "dismissal" },
  second_yellow: { key: "overlay.moment.card.secondYellow", tone: "dismissal" },
};

/** Football reads `colour`; the period kernel reads `class`. Same slab. */
const card =
  (field: "colour" | "class"): MomentRuleFn =>
  (ev, { msg }) => {
    const value = ev.payload[field];
    if (value === undefined) return null;
    const card = CARDS[value];
    // A colour or class this table does not name renders NOTHING. Better a
    // missing slab than one whose tone is a guess — tone is the colour of the
    // thing on air.
    if (card === undefined) return null;
    return doubleBeat({
      kind: `card.${value}`,
      headline: msg(card.key),
      ...(name(ev) === undefined ? {} : { line: name(ev)! }),
      tone: card.tone,
      seq: ev.seq,
    });
  };

/** Ice hockey has one headline and seven classes, so the class rides on the
 *  LINE — and through `disciplineLabel`, which is W1's existing resolver for
 *  exactly these words. A second copy of "Bench minor" in four languages is
 *  how the chip and the slab come to disagree. */
const PENALTY_TONE: Readonly<Record<string, OverlayMoment["tone"]>> = {
  minor: "caution",
  bench_minor: "caution",
  double_minor: "caution",
  major: "caution",
  misconduct: "caution",
  game_misconduct: "dismissal",
  match: "dismissal",
};
const penalty: MomentRuleFn = (ev, { msg }) => {
  const cls = ev.payload.class;
  if (cls === undefined) return null;
  const tone = PENALTY_TONE[cls];
  if (tone === undefined) return null;
  const label = disciplineLabel(cls, (key) => msg(key));
  return doubleBeat({
    kind: `penalty.${cls}`,
    headline: msg("overlay.moment.penaltyHeadline"),
    line: [label, name(ev)].filter((part) => part !== undefined).join(" · "),
    tone,
    seq: ev.seq,
  });
};

/** The one tennis point worth a slab on its own. `meta.kind` is the SHOT type,
 *  which the server projects to `payload.kind`. */
const ace: MomentRuleFn = (ev, { msg }) =>
  ev.payload.kind === "ace"
    ? {
        kind: "ace",
        headline: msg("overlay.moment.ace"),
        ...(name(ev) === undefined ? {} : { line: name(ev)! }),
        tone: "led",
        seq: ev.seq,
      }
    : null;

/**
 * Break, set and match point — off the server's engine probe, never re-derived
 * here.
 *
 * `fresh` is the whole guard. A deuce fought out over ten points is ONE match
 * point arriving, not ten slabs.
 */
const pointState: MomentRuleFn = (ev, { msg, sportKey }) => {
  const ps = ev.derived?.pointState;
  if (ps === undefined || !ps.fresh) return null;
  const key =
    ps.kind === "match"
      ? "overlay.moment.matchPoint"
      : ps.kind === "break"
        ? "overlay.moment.breakPoint"
        : GAME_UNIT_SPORTS.has(sportKey)
          ? "overlay.moment.gamePoint"
          : "overlay.moment.setPoint";
  return { kind: `point.${ps.kind}`, headline: msg(key), tone: "led", seq: ev.seq };
};

const setWon: MomentRuleFn = (ev, { msg, sportKey, sides }) => {
  const s = ev.derived?.setWon;
  if (s === undefined) return null;
  const unitIsGame = GAME_UNIT_SPORTS.has(sportKey);
  return {
    kind: "setWon",
    headline: msg(unitIsGame ? "overlay.moment.gameWon" : "overlay.moment.setWon", { n: s.set }),
    line: msg("overlay.moment.setWonLine", {
      short: sides[s.winner],
      home: s.home,
      away: s.away,
    }),
    tone: "led",
    seq: ev.seq,
  };
};

/**
 * Groups 1-2 G3 — the words of an attempt's OUTCOME, one literal per token of the engine's `AttemptOutcome`
 * (`scored` / `saved` / `missed` / `post`): a hockey set piece's outcome is any of them, and football's open-play penalty
 * (`PenaltyOutcome`) the same minus `scored` (a scored penalty is a goal, C8). Literals, never `overlay.outcome.${o}` — the
 * dictionary gate. The test holds this table against `AttemptOutcome.options`. A token the engine grows and this lacks
 * leaves the line without its outcome word, never a guess.
 */
const OUTCOME_KEYS: Readonly<Record<string, string>> = {
  scored: "overlay.outcome.scored",
  saved: "overlay.outcome.saved",
  missed: "overlay.outcome.missed",
  post: "overlay.outcome.post",
};

/** A set piece's headline per kind the period sports declare (`PeriodSetPiece.kind`: FIH `pc` / `stroke`, IIHF `ps`). A kind
 *  outside these three raises NOTHING, by name — the headline would be a guess, and a slab with the wrong name is worse than none. */
const SET_PIECE_KEYS: Readonly<Record<string, string>> = {
  pc: "overlay.moment.setPiece.pc",
  stroke: "overlay.moment.setPiece.stroke",
  ps: "overlay.moment.setPiece.ps",
};

/** The taker and the outcome's word, composed in ONE place (a locale reorders them through the template): both, either, or
 *  neither — each half survives alone, as a goal's line does (a taker the visibility rules masked away, an outcome the scorer
 *  never recorded). */
const attemptLine = (ev: RecentEvent, msg: OverlayMsg): string | undefined => {
  const who = name(ev);
  const outcome = ev.payload.outcome;
  const key = outcome !== undefined && Object.hasOwn(OUTCOME_KEYS, outcome) ? OUTCOME_KEYS[outcome] : undefined;
  const word = key === undefined ? undefined : msg(key);
  if (who !== undefined && word !== undefined) return msg("overlay.moment.outcomeLine", { name: who, outcome: word });
  return who ?? word;
};

/** `football.penalty` — an open-play penalty that was NOT scored (saved / missed / hit the post). One beat: the goal's two
 *  are its own. The headline is the kick; the line is its taker and how it ended. */
const penaltyKick: MomentRuleFn = (ev, { msg }) => {
  const line = attemptLine(ev, msg);
  return {
    kind: "penaltyKick",
    headline: msg("overlay.moment.penalty"),
    ...(line === undefined ? {} : { line }),
    tone: "led",
    seq: ev.seq,
  };
};

/** `football.shootout.kick` and `<key>.shootout.attempt` — one kick of the decider: SCORED or NO GOAL, naming the taker. A
 *  `void` attempt (a defender's foul sends it to a RETAKE — the period kernel's own flag, which its tally ignores) airs
 *  nothing: no result stands. A kick the wire gives no `scored` for airs nothing rather than a guess. */
const shootoutKick: MomentRuleFn = (ev, { msg }) => {
  if (ev.payload.void === true) return null;
  const scored = ev.payload.scored;
  if (scored === undefined) return null;
  const who = name(ev);
  return {
    kind: "shootoutKick",
    headline: msg(scored ? "overlay.moment.shootoutScored" : "overlay.moment.noGoal"),
    ...(who === undefined ? {} : { line: who }),
    tone: "led",
    seq: ev.seq,
  };
};

/** `<key>.set_piece` — a penalty corner, stroke or shot AWARDED, converted or not (hockey, ice hockey): the kind's headline
 *  over the taker and the outcome (`scored` included — the pad's "PEN. STROKE … SCORED"). The goal itself is its own event and
 *  airs its own slab. */
const setPiece: MomentRuleFn = (ev, { msg }) => {
  const kind = ev.payload.setPiece;
  if (kind === undefined || !Object.hasOwn(SET_PIECE_KEYS, kind)) return null;
  const line = attemptLine(ev, msg);
  return {
    kind: "setPiece",
    headline: msg(SET_PIECE_KEYS[kind]!),
    ...(line === undefined ? {} : { line }),
    tone: "led",
    seq: ev.seq,
  };
};

// ---------------------------------------------------------------------------------------------------------------------------
// Group 3 (H5): chess's result, carrom's boards, games and adjustments, generic's scoring press (R30's order, C3-C5, C13, C14).
// ---------------------------------------------------------------------------------------------------------------------------

/** A side named the way every design names one (C7, R44, `sideName`: a team in full, a person or a pair initial + surname, a masked
 *  name whole). With no label (a caller that carries no entrant) or a blank one it is the producer's short code — never a guess. */
const sideLine = (ctx: { sides: readonly [string, string]; labels?: readonly [MomentSideLabel, MomentSideLabel] }, side: 0 | 1 | undefined): string | undefined => {
  if (side === undefined) return undefined;
  const label = ctx.labels?.[side];
  const named = label === undefined ? "" : sideName(label);
  return named !== "" ? named : ctx.sides[side];
};

/** Every `BoardgameMethod` member (the engine's closed list). Stated, never templated (the header's dictionary rule); the test holds the
 *  table against `BoardgameMethod.options`, so a method the engine grows is a missing key here and its slab falls back to the engine's own
 *  score text rather than to an English word on a French broadcast. */
export const CHESS_METHOD_KEYS: Readonly<Record<string, string>> = {
  checkmate: "overlay.chess.method.checkmate",
  resign: "overlay.chess.method.resign",
  time: "overlay.chess.method.time",
  stalemate: "overlay.chess.method.stalemate",
  agreement: "overlay.chess.method.agreement",
  insufficient: "overlay.chess.method.insufficient",
  adjudication: "overlay.chess.method.adjudication",
  forfeit: "overlay.chess.method.forfeit",
  double_forfeit: "overlay.chess.method.double_forfeit",
  repetition: "overlay.chess.method.repetition",
  fifty_move: "overlay.chess.method.fifty_move",
  dead_position: "overlay.chess.method.dead_position",
  illegal_move: "overlay.chess.method.illegal_move",
};

/** `boardgame.result` (C3): how the game ended. A WIN's headline is the method's word (its line the winner) — or, with no method the table
 *  names (a win recorded as `regulation`, a method the engine grew), the ENGINE's own score text after this event (`derived.resultHeadline`,
 *  never MATCH WON, which is the outcome producer's). A DRAW — one sent to the tie-break included (R46: the tie-break is a later event and
 *  raises nothing) — is DRAW over the method's word. A forfeit and a double forfeit raise nothing (named: legacy-only, P21 — the append guard
 *  refuses both on write), and an event with no `outcome` (a double walkover, an unclassified row) none either. */
const chessResult: MomentRuleFn = (ev, ctx) => {
  const { outcome, method, side } = ev.payload;
  if (outcome === undefined || method === "forfeit" || method === "double_forfeit") return null;
  const word = method !== undefined && Object.hasOwn(CHESS_METHOD_KEYS, method) ? CHESS_METHOD_KEYS[method] : undefined;
  if (outcome === "draw") {
    return {
      kind: "result",
      headline: ctx.msg("overlay.moment.draw"),
      ...(word === undefined ? {} : { line: ctx.msg(word) }),
      tone: "caution",
      seq: ev.seq,
    };
  }
  if (outcome !== "win") return null;
  const headline = word !== undefined ? ctx.msg(word) : ev.derived?.resultHeadline;
  if (headline === undefined) return null;
  const who = sideLine(ctx, side);
  return { kind: "result", headline, ...(who === undefined ? {} : { line: who }), tone: "led", seq: ev.seq };
};

/** The slots of carrom's two score moments (R58): the second half of their ids (`momentIdOf`), named once so a rule's `twin` can name the
 *  OTHER one's id without a second copy of the string. */
const CARROM_BOARD_SLOT = "board";
const CARROM_GAME_SLOT = "gameWon";

/** A group 3 sport's engine key space for BOARD n (R52, C14): the id `game × stride + board` — the over card's form (`endOfOverSeq`). */
export const CARROM_BOARD_KEY_STRIDE = 1000;

/**
 * The BOARD n key (R52, P26, C14): the board's game and its number in that game, so game 2's BOARD 1 is `2001`, never game 1's `1001`. A
 * pair that is no key — a game or board that is not a positive whole number, or a `board` at or past the stride (which would collide with
 * the next game's keys) — answers `null` and is LOGGED BY NAME: the slab it would have been is not staged (a wrong id is worse than none).
 * The engine bounds `maxBoards` only from below and a tied game adds sudden-death boards, so the stride is reachable in principle.
 */
export function carromBoardKey(game: number, board: number): number | null {
  if (Number.isInteger(game) && Number.isInteger(board) && game >= 1 && board >= 1 && board < CARROM_BOARD_KEY_STRIDE) {
    return game * CARROM_BOARD_KEY_STRIDE + board;
  }
  warnUnkeyableOnce(game, board);
  return null;
}

/** `momentsFor` runs on every poll for every recent event, so a stuck unkeyable board would log on each one (and the browser SDK forwards
 *  `console.warn` as a structured log). One line per (game, board) per page load: the same finding is not news twice. */
const UNKEYABLE_LOGGED = new Set<string>();
function warnUnkeyableOnce(game: number, board: number): void {
  const at = `${game}:${board}`;
  if (UNKEYABLE_LOGGED.has(at)) return;
  UNKEYABLE_LOGGED.add(at);
  console.warn(`carromBoardKey: no key for game ${game} board ${board} (a board must be 1..${CARROM_BOARD_KEY_STRIDE - 1}); the BOARD slab is not staged`);
}

/** `derived.carromBoard` (C4): the board THIS event banked, when it left its game open — a board that closed its game stages GAME n WON
 *  alone (`derived.carromGame` is on the same event). POSITION-keyed (R52): `seq` is the (game, board) key, `retractBy` the producer whose
 *  live position a take-back lowers, `source` the loader source the slab is staged from. The mount filter in `momentsFor` still reads the
 *  EVENT's root, never this key. */
const carromBoard: MomentRuleFn = (ev, ctx) => {
  const b = ev.derived?.carromBoard;
  if (b === undefined || ev.derived?.carromGame !== undefined) return null;
  const key = carromBoardKey(b.game, b.board);
  if (key === null) return null;
  const who = sideLine(ctx, b.side);
  return {
    kind: "board",
    headline: ctx.msg("overlay.moment.board", { n: b.board }),
    ...(who === undefined ? {} : { line: who }),
    value: `+${b.points}`,
    ...(b.queenScored ? { queen: true as const } : {}),
    tone: "led",
    seq: key,
    retractBy: "carromBoard",
    source: "window",
    // R58 (H5 rule 2): a CORRECTED event stamps its root, so the page can tell this board from the game it used to close. GAME n WON's id
    // is the ROOT event's seq (`ev.seq` is already the root's) in the game rule's slot.
    ...(ev.rootSeq === undefined ? {} : { twin: `${ev.seq}:${CARROM_GAME_SLOT}` }),
  };
};

/** The umpire's reasons a slab is drawn for (R45). `other` is a scorer's correction and airs nothing; the test holds this table against
 *  the adjust reasons the module's `padSpec` offers. */
export const CARROM_REASON_KEYS: Readonly<Record<string, string>> = {
  foul: "overlay.carrom.reason.foul",
  due_coins: "overlay.carrom.reason.due_coins",
};

/** `carrom.game.adjust` (C5): a foul or coins due. Only when this event closed no game (`derived.carromGame` absent): an adjustment that
 *  closes a game airs GAME n WON alone, and one that closes the match the outcome slab alone (C4, review-2 I4). The line is the OFFENDER —
 *  the person the adjustment names, else the offending side (H3's `offender`, the fixture's own two sides); the value the signed delta. */
const carromAdjust: MomentRuleFn = (ev, ctx) => {
  if (ev.derived?.carromGame !== undefined) return null;
  const { reason, delta, offender } = ev.payload;
  if (reason === undefined || !Object.hasOwn(CARROM_REASON_KEYS, reason) || delta === undefined) return null;
  const who = name(ev) ?? sideLine(ctx, offender);
  return {
    kind: "adjust",
    headline: ctx.msg(CARROM_REASON_KEYS[reason]!),
    ...(who === undefined ? {} : { line: who }),
    value: delta > 0 ? `+${delta}` : `${delta}`,
    tone: "caution",
    seq: ev.seq,
  };
};

/** `derived.carromGame` (C13, K8): the game THIS event closed. The match-deciding close is the outcome producer's (C4), so `matchOver`
 *  raises nothing. A won game is GAME n WON over the winner and the GAMES tally after it ("1 – 0", never the game's points); a drawn
 *  game (`tieBoard: "draw"`) is the existing "GAME n" over DRAW with the tally unchanged. */
const carromGame: MomentRuleFn = (ev, ctx) => {
  const g = ev.derived?.carromGame;
  if (g === undefined || g.matchOver) return null;
  const value = `${g.games[0]} \u2013 ${g.games[1]}`;
  // R58: the BOARD n this event would have raised had it not closed the game (a CORRECTED event only - see `OverlayMoment.twin`). A board
  // that closes a game is the last of that game's boards, so its position key is the closer's own (game, board). An umpire adjustment
  // that closes a game banks no board, so it has no twin.
  const b = ev.derived?.carromBoard;
  const boardKey = ev.rootSeq === undefined || b === undefined ? null : carromBoardKey(b.game, b.board);
  const twin = boardKey === null ? {} : { twin: `${boardKey}:${CARROM_BOARD_SLOT}` };
  if (g.result === "draw") {
    return { kind: "gameWon", headline: ctx.msg("overlay.moment.gameWon", { n: g.game }), line: ctx.msg("overlay.moment.draw"), value, tone: "caution", seq: ev.seq, ...twin };
  }
  const who = sideLine(ctx, g.result);
  return {
    kind: "gameWon",
    headline: ctx.msg("overlay.carrom.gameWon", { n: g.game }),
    ...(who === undefined ? {} : { line: who }),
    value,
    tone: "led",
    seq: ev.seq,
    ...twin,
  };
};

/** `generic.score` — one scoring press. A press that ADDS is SCORE over `+points`, the credited person (initial + surname) else the side
 *  that pressed; a correction (`points < 0`) airs nothing. */
const genericScore: MomentRuleFn = (ev, ctx) => {
  const points = ev.payload.points;
  if (points === undefined || points <= 0) return null;
  const who = name(ev) ?? sideLine(ctx, ev.payload.side);
  return {
    kind: "score",
    headline: ctx.msg("overlay.moment.score"),
    ...(who === undefined ? {} : { line: who }),
    value: `+${points}`,
    tone: "led",
    seq: ev.seq,
  };
};

/**
 * sportKey → (engine event type | "derived.setWon" | "derived.pointState") → rule.
 *
 * Volleyball takes the SAME `pointState` probe as the racket sports (owner
 * answer 21 / Q10, 2026-09-06). It is not in `GAME_UNIT_SPORTS`, so it picks
 * SET POINT and SET {n} with no per-sport branch anywhere — which is the whole
 * reason the unit lives in one shared set.
 */
// R58: each rule's slot, declared once here and shared wherever the rule is (a FOUR, a SIX and a wicket are all `ball`).
const BALL = momentRule("ball", ball);
const GOAL = momentRule("goal", goal);
const SET_WON = momentRule("setWon", setWon);
const POINT_STATE = momentRule("pointState", pointState);
const PENALTY_KICK = momentRule("penaltyKick", penaltyKick);
const SHOOTOUT_KICK = momentRule("shootoutKick", shootoutKick);
const SET_PIECE = momentRule("setPiece", setPiece);
const CHESS_RESULT = momentRule("result", chessResult);
const CARROM_BOARD = momentRule(CARROM_BOARD_SLOT, carromBoard);
const CARROM_ADJUST = momentRule("adjust", carromAdjust);
const CARROM_GAME = momentRule(CARROM_GAME_SLOT, carromGame);
const GENERIC_SCORE = momentRule("score", genericScore);

export const MOMENT_RULES: Readonly<Record<string, Readonly<Record<string, MomentRule>>>> = {
  cricket: { "cricket.ball": BALL, "cricket.superover.ball": BALL },
  football: {
    "football.goal": GOAL,
    "football.card": momentRule("card", card("colour")),
    "football.penalty": PENALTY_KICK,
    "football.shootout.kick": SHOOTOUT_KICK,
  },
  hockey: {
    "hockey.goal": GOAL,
    "hockey.suspension.start": momentRule("card", card("class")),
    "hockey.shootout.attempt": SHOOTOUT_KICK,
    "hockey.set_piece": SET_PIECE,
  },
  icehockey: {
    "icehockey.goal": GOAL,
    "icehockey.suspension.start": momentRule("penalty", penalty),
    "icehockey.shootout.attempt": SHOOTOUT_KICK,
    "icehockey.set_piece": SET_PIECE,
  },
  tennis: {
    "tennis.point": momentRule("ace", ace),
    "derived.setWon": SET_WON,
    "derived.pointState": POINT_STATE,
  },
  badminton: { "derived.setWon": SET_WON, "derived.pointState": POINT_STATE },
  tabletennis: { "derived.setWon": SET_WON, "derived.pointState": POINT_STATE },
  volleyball: { "derived.setWon": SET_WON, "derived.pointState": POINT_STATE },
  boardgame: { "boardgame.result": CHESS_RESULT },
  carrom: { "carrom.game.adjust": CARROM_ADJUST, "derived.carromBoard": CARROM_BOARD, "derived.carromGame": CARROM_GAME },
  generic: { "generic.score": GENERIC_SCORE },
};

/** Every dictionary key a rule can emit — the coverage gate's input. */
export const MOMENT_KEYS: readonly string[] = [
  "overlay.moment.six",
  "overlay.moment.four",
  "overlay.moment.out",
  "overlay.moment.batterLine",
  ...Object.values(WICKET_KEYS),
  "overlay.moment.goal",
  "overlay.moment.ownGoal",
  "overlay.moment.goalKindLine",
  ...Object.values(GOAL_KIND_KEYS),
  ...Object.values(CARDS).map((c) => c.key),
  "overlay.moment.penaltyHeadline",
  "overlay.moment.ace",
  "overlay.moment.breakPoint",
  "overlay.moment.setPoint",
  "overlay.moment.gamePoint",
  "overlay.moment.matchPoint",
  "overlay.moment.setWon",
  "overlay.moment.gameWon",
  "overlay.moment.setWonLine",
  // Groups 1-2 G3: the penalty, the shoot-out kick, the set piece and the outcome words they share.
  "overlay.moment.penalty",
  "overlay.moment.shootoutScored",
  "overlay.moment.noGoal",
  ...Object.values(SET_PIECE_KEYS),
  "overlay.moment.outcomeLine",
  ...Object.values(OUTCOME_KEYS),
  // Group 3 H5: chess's result, carrom's boards, games and adjustments, generic's press.
  ...Object.values(CHESS_METHOD_KEYS),
  "overlay.moment.board",
  "overlay.moment.score",
  "overlay.moment.draw",
  "overlay.carrom.gameWon",
  ...Object.values(CARROM_REASON_KEYS),
];

/** The highest sequence a window carries — the stage's mount mark, so OBS
 *  opening mid-stream replays nothing. 0 for an absent or empty window, which
 *  is below every real `seq` (the ledger is 1-based and gapless). */
export function maxSeq(recent: readonly RecentEvent[] | undefined): number {
  let max = 0;
  for (const ev of recent ?? []) if (ev.seq > max) max = ev.seq;
  return max;
}

/**
 * The moments in `recent` newer than `sinceSeq`, oldest first.
 *
 * `sinceSeq` is EXCLUSIVE: the stage passes the highest seq it has already
 * shown, and passing the tip must yield nothing.
 *
 * Order WITHIN one event is recorded fact, then the set it closed, then the
 * point it opened — a set-winning point announces the set before the match
 * point it creates, which is the order a commentator says them in.
 */
export function momentsFor(
  sportKey: string,
  recent: readonly RecentEvent[],
  sinceSeq: number,
  msg: OverlayMsg,
  sides: readonly [string, string],
  labels?: readonly [MomentSideLabel, MomentSideLabel],
): OverlayMoment[] {
  const rules = MOMENT_RULES[sportKey];
  if (rules === undefined) return [];
  const ctx = { msg, sportKey, sides, ...(labels === undefined ? {} : { labels }) };
  const out: OverlayMoment[] = [];
  for (const recorded of [...recent].sort((a, b) => a.seq - b.seq)) {
    // R56: a corrected event is the SAME moment as the one it replaced — every rule reads it at its ROOT's seq, and the
    // mount filter compares the root too, so the correction of an event the page mounted past stages nothing.
    const ev = recorded.rootSeq === undefined ? recorded : { ...recorded, seq: recorded.rootSeq };
    if (ev.seq <= sinceSeq) continue;
    const candidates = [
      rules[ev.type],
      ev.derived?.setWon === undefined ? undefined : rules["derived.setWon"],
      ev.derived?.pointState === undefined ? undefined : rules["derived.pointState"],
      // Group 3 (H5): a carrom board THIS event banked, then the game it closed — recorded fact first, the set it closed after.
      ev.derived?.carromBoard === undefined ? undefined : rules["derived.carromBoard"],
      ev.derived?.carromGame === undefined ? undefined : rules["derived.carromGame"],
    ];
    for (const rule of candidates) {
      const raised = rule?.fn(ev, ctx);
      if (raised === null || raised === undefined) continue;
      // `Array.isArray` does not exclude `readonly T[]` from `T | readonly T[]`
      // in the else branch — narrow via explicit branch assignment.
      const list: readonly OverlayMoment[] = Array.isArray(raised) ? raised : [raised as OverlayMoment];
      // R58: the rule's slot on its first element; a `doubleBeat`'s second beat is `${slot}.bis`, any other later
      // element `${slot}.${i}` — so one event's moments keep distinct ids, and each keeps its id across a kind change.
      list.forEach((m, i) => {
        const slot = i === 0 ? rule!.slot : m.kind.endsWith(".bis") ? `${rule!.slot}.bis` : `${rule!.slot}.${i}`;
        out.push({ ...m, slot });
      });
    }
  }
  return out;
}
