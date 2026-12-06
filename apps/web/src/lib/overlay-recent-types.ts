// The overlay's `recent` window — the shape that crosses the wire on
// `OverlayLiveData` (stream overlay W2, design §3.2). PURE: no server import of
// any kind, because the moment layer (`lib/overlay-moments.ts`, W2 Task 2) is a
// CLIENT module and in this app a client component importing anything under
// `@/server/**` is a BUILD FAILURE, not a warning — the same reason
// `lib/timeline-keys.ts` exists apart from `server/public-site/timeline.ts`.
//
// WHY A STRUCTURED PAYLOAD RATHER THAN THE TIMELINE'S LINES. The spectator
// surface already ships a consent-resolved, void-resolved ledger projection
// (`buildTimeline`), and it was measured against this need before this file was
// written: `TimelineLine` is `{ seq, at, marker, sideIndex, text: Msg,
// emphasis }` — it carries NO raw event type, `TIMELINE_KEY_FOR` is
// deliberately many-to-one (all three set-based sports share
// `timeline.setbased.rally`; both hockeys share `timeline.periodsport.goal`) so
// the key cannot be inverted back to a type, and cricket has no entry in that
// table at all. A moment has to know a six from a four and a caught from a
// run-out, so it needs the payload, not the sentence.
//
// Everything here is OPTIONAL except `seq`/`type`/`at`. A band-0 ledger records
// a goal with nothing but the side; the projection must degrade to that rather
// than invent a person.

/** A person named on a moment line. Consent-resolved SERVER-SIDE — never the
 *  stored `full_name`, and never a raw `persons.id`: an id is a stable
 *  cross-division identifier for exactly the people who withheld their name
 *  (the defect `makePersonOf` documents at `match-centre.ts`), and the overlay
 *  has no use for one. */
export interface RecentPerson {
  name: string;
  /** The policy's DECISION (`isPersonNameMasked`, via `readPublicLineups`) — never "the string changed": a one-word name
   *  masks to itself and reads `true`, and a stored "Arun K." in a `full` division reads `false` (R37, groups 1-2 G2). A
   *  masked person must not be re-joined to a fuller name, nor re-initialled ("A. K."), by a downstream surface. */
  masked: boolean;
}

export interface RecentPayload {
  /**
   * Index into `[home, away]` of the side the payload NAMES — `by`, or `wonBy`
   * for a rally.
   *
   * NOT always the side CREDITED, and the difference is one event: on an own
   * goal, `FootballGoal.by` / `PeriodGoal.by` is the side whose player struck
   * it, and the goal counts for the opponent (football.ts:213,
   * period/kernel.ts:224). Read `ownGoal` alongside this rather than treating
   * `side` as the scoring team; the raw fact is carried here so a consumer can
   * decide, and nothing in W2 captions a side from it.
   *
   * ABSENT when the payload names neither side — cricket's ball is the live
   * case: it records a striker, not an entrant.
   */
  side?: 0 | 1;
  person?: RecentPerson;
  /** Cricket: runs off the bat (`runs.bat`). */
  runs?: number;
  boundary?: 4 | 6;
  /** A `CricketWicket.kind` member. */
  wicketKind?: string;
  /** Per-sport overlay T6b (the out panel): a dismissal's bowler — the ball's `bowler`, carried ONLY where the engine
   *  credits him (`wicket.bowlerCredited`, which the engine holds to the Laws' credited modes: bowled, caught, lbw,
   *  stumped, hit wicket). Consent-resolved, like `person`. Absent on every ball that is not a wicket. */
  bowler?: RecentPerson;
  /** Per-sport overlay T6b: the fielder the engine's wicket names (`wicket.fielder` — the catcher, the keeper, the run
   *  out's thrower). Consent-resolved. */
  fielder?: RecentPerson;
  /** A `FootballCard.color` member. */
  colour?: string;
  /** A period-sport suspension class key (`PeriodSuspensionStart.class`). */
  class?: string;
  /** A period-sport goal kind (`PeriodGoal.kind`) or a tennis point's shot type
   *  (`NestedPointMeta.kind` — "ace", "double_fault", "winner", "ue"). */
  kind?: string;
  ownGoal?: boolean;
  penalty?: boolean;
  /** Groups 1-2 G2 (R18): a suspension's reason as recorded (`<key>.suspension.start`'s free text — "tripping"). Absent
   *  when the scorer wrote none. Group 3 H3: on a carrom `carrom.game.adjust` it is the umpire's reason as recorded (`foul`,
   *  `due_coins`, `other` from the pad; the schema takes any non-empty text). */
  reason?: string;
  /** Groups 1-2 G2: a football penalty's / a set piece's / a shoot-out attempt's outcome token as recorded — the engine's own
   *  (`saved` / `missed` / `post`, a set piece's also `scored`). Absent when not recorded (a set piece's outcome is optional).
   *  Group 3 H2: on a chess `boardgame.result` it is `"win"` or `"draw"` — the engine's own rule (`decideResult`): a named winner
   *  is a win; no winner is a draw (a drawn game sent to the tie-break included); a double forfeit (a double walkover) carries none. */
  outcome?: string;
  /** Groups 1-2 G2: a period sport's set piece kind as recorded (`pc` | `stroke` | `ps`). */
  setPiece?: string;
  /** Groups 1-2 G2: a shoot-out kick / attempt: did it score. Absent on every other event. */
  scored?: boolean;
  /** Group 3 H2 (R18): how a chess game ended, as the engine's `BoardgameMethod` records it (`checkmate`, `agreement`, ...). Absent
   *  when the result named none. */
  method?: string;
  /** Group 3 H4 (R18): a generic `generic.score` press — the SIGNED size of the press, as recorded (a +3 press is 3, a -2
   *  correction is -2, never its magnitude; the engine's schema refuses zero). `side` is the side that pressed (`by`) and
   *  `person` the credited player, present only when the consent resolver names one (generic's `person` is a free string, so a
   *  string that is no line-up person is absent). Absent on every other event. */
  points?: number;
  /** Group 3 H3 (R18): a carrom `carrom.game.adjust` — the SIGNED change to `side`'s game score, as recorded (never zero: the
   *  engine's schema refuses it). Absent on every other event. */
  delta?: number;
  /** Group 3 H3 (R18): a carrom `carrom.game.adjust` — the OFFENDER's side, which is not always `side` (the side whose score
   *  moved): the scorer's `offendingEntrantId` when recorded, else the docked side for a deduction (`delta < 0`), else the
   *  OTHER side of the fixture (a credit to a side is the opponent's offence). Group 3 H3 reads the fixture's own two sides, so
   *  unlike the engine's `discipline.extractCards` it never falls back to the side that moved. Absent when no side resolves. */
  offender?: 0 | 1;
  /** Groups 1-2 G3: a period sport's shoot-out attempt the scorer recorded as a RETAKE (`void: true`, a defender's foul — the
   *  kernel's own flag, which its tally ignores). `true` or ABSENT, never `false`: only a retake carries it. The moment layer
   *  airs nothing for one. */
  void?: true;
}

/**
 * Facts the ledger does NOT record, derived server-side by replaying the module.
 *
 * Both are engine answers, never re-typed rules. "Set point" is not a stored
 * event at any fidelity band anyone streams at (W2-F4): the only way to know
 * whether the next point wins a set is to ASK the module what would happen, so
 * that is what the server does — it applies a synthetic point for each side and
 * reads the result. No set rule, tiebreak length or deciding-set variation
 * appears anywhere in this codebase as a consequence.
 */
export interface RecentDerived {
  /** The event CLOSED a set. `set` is 1-based; `home`/`away` are that set's
   *  final scores. */
  setWon?: { set: number; winner: 0 | 1; home: number; away: number };
  /**
   * The DISMISSED batter's final figures, for a cricket wicket ball. Derived,
   * not recorded: the ball payload names who is out, never what they had made,
   * and a moment line that says "OUT" without the score is not worth reading.
   *
   * ABSENT for a COARSE innings (fidelity bands 0 and 1 keep no per-batter
   * tally), which is the honest answer rather than a pair of zeroes.
   */
  batter?: { runs: number; balls: number };
  /**
   * After this event, ONE more point by `side` would break serve, win the set,
   * or win the match.
   *
   * `fresh` is false when the previous event was already at the same state for
   * the same side — a deuce fought out over ten points is ONE match point
   * arriving, not ten. The slab fires on `fresh`.
   */
  pointState?: { kind: "break" | "set" | "match"; side: 0 | 1; fresh: boolean };
  /**
   * Groups 1-2 G2 (R33, R39) — the event's own time, football and field hockey: the minute the design draws with a `'`
   * (`"38"`, `"45+2"`, hockey's cumulative `"28"`). Football's is the on-screen clock's minute (`matchClock`); hockey's the
   * match minute over the plan's periods. Absent for any other sport, and for an event that carries no `at`.
   */
  minute?: string;
  /** Groups 1-2 G2 (R39) — ice hockey: the event's own `at` (period + seconds into it), drawn `P2 07:23`. Absent for any
   *  other sport, and for an event that carries no `at`. */
  periodTime?: { period: string; elapsed: number };
  /** Groups 1-2 G2 (M4) — a suspension's minutes: the record's AWARDED minutes ?? the resolved cfg's class minutes (the
   *  engine's own precedence), `null` for a rest-of-match class. Absent on every other event. */
  suspensionMinutes?: number | null;
  /** Group 3 H2 (R18, review m13) — a chess `boardgame.result` only: the engine's score text AFTER THIS event ("1 — 0", "½ — ½",
   *  `summary().headline`). Event-accurate, unlike a page-global headline that a later withdrawal over a held draw rewrites. Absent
   *  on every other event and every other sport. */
  resultHeadline?: string;
  /** Group 3 H3 (R18, R52, P26) — a carrom board THIS event banked: `game` is the 1-based game whose boards gained it (never
   *  `games.length` after a board that closed its game, which `bankGame` has already advanced), `board` that game's `boards.length`
   *  right after it banked (so a later game restarts at 1 and the PAIR never repeats), `side` the board's winner, `points` the
   *  engine's own points for it (coin points plus the queen bonus the cap allowed) and `queenScored` whether the bonus was
   *  credited. Absent on every other event and every other sport. */
  carromBoard?: { game: number; board: number; side: 0 | 1; points: number; queenScored: boolean };
  /** Group 3 H3 (R18, C13) — the carrom game THIS event closed (a board, or an umpire adjustment that settled it): `game`
   *  1-based, `result` the winning side or `"draw"` (the `tieBoard: "draw"` house rule), `score` the game's final points
   *  [home, away], `games` the games WON per side after it (a drawn game counts for neither) and `matchOver` whether this close
   *  decided the match. Absent on every event that closed no game. */
  carromGame?: { game: number; result: 0 | 1 | "draw"; score: [number, number]; games: [number, number]; matchOver: boolean };
  /** Groups 1-2 G2 — the natural breaks THIS event opened (`naturalBreaks.opensAt`, each sized by the sport's own
   *  declaration), every sport that declares breaks. Absent on an event that opened none — never `[]`. */
  breaksOpened?: RecentBreakOpened[];
}

/** One natural break an event opened: the engine's kind, its declared size and — so a card can title itself from the card alone
 *  (batch A review I-1) — the period kernel's phase the opener CLOSED and the one it OPENED (`state.phase` either side of the
 *  event: football `H1` → `H2`, hockey `Q2` → `Q3`, ice hockey `P3` → `OT`). Both are absent for a sport whose state carries no
 *  phase; a set sport's is `live` → `live`. Never read from the live fold's `intermission` or `periodPlan`, which move on. */
export interface RecentBreakOpened {
  kind: string;
  size: "minor" | "major";
  closedPhase?: string;
  nextPhase?: string;
}

/** One surviving ledger event, projected. `type` is the ENGINE'S OWN recorded
 *  type string, unmapped — the moment allowlist keys on it. */
export interface RecentEvent {
  seq: number;
  type: string;
  /** ISO, the envelope's `recordedAt`. */
  at: string;
  payload: RecentPayload;
  /** ABSENT when the replay derived nothing for this event, and absent for
   *  every sport that is not set-based. Never an empty object. */
  derived?: RecentDerived;
  /** Per-sport overlay T3 (R56): the seq of the ORIGINAL event this one corrects, following `replaces_event_id` to an
   *  event that replaces nothing (`correctionRootOf`, server/overlay/recent.ts). ABSENT when it equals `seq` — every
   *  event that is not an atomic Correct's replacement. `momentsFor` keys moments by it, so a corrected event is the
   *  SAME moment as the one it replaced. */
  rootSeq?: number;
}

/** How many surviving module events the overlay carries. Eight is the slab's
 *  own backlog bound: a viewer joining mid-match must not have the last hour
 *  replayed at them, and the queue drains one moment at a time. */
export const OVERLAY_RECENT_WINDOW = 8;
