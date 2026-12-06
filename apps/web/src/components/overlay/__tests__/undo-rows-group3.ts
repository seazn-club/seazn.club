// Per-sport overlay group 3 H5u — the R40 matrix's LEDGER-keyed rows for chess, carrom and generic as DATA (a non-test module, the
// `_ledgers.ts` convention), the group 3 sibling of `undo-rows.ts`. A `Row3` is a `Row` whose group is 3: the same four verbs
// (`make` / `neighbour` / `rec` / `after` / `other` / `filler`), so the same generic row bodies drive it. Every payload is written
// through the engine's own schemas and the write path's strict gate (`newLedger.add`), and a row's expected moments are read back
// from the MOMENT RULES over the route's own window, never typed.
//
// What is NOT a `Row3`: carrom's BOARD n (position-keyed, R52 - its ids are `<game*1000+board>:board`, so a "seq of the event" count
// cannot see it: its rows are `BN1..BN11` in `overlay-stage-undo-group3.test.tsx`) and chess's result (the match-deciding event: no
// moment can queue ahead of it or behind it, so the four-timing bodies that need a neighbour do not apply: its rows are `CH*`).
import { CarromBoardSummary } from "@seazn/engine/sports/carrom";
import type { FoldEnvelope } from "@/server/engine-db/fold";
import { AWAY, HOME, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { adjust, bankBoard, carromRig, type CarromSide } from "@/server/overlay/__tests__/_carrom-rig";
import type { Row } from "./undo-rows";

export type Row3 = Omit<Row, "group"> & { group: 3 };

/** The schema's own bound: the most coin points one board can bank. With `gameTo` = this, ONE maximum board closes a game. */
export const COINS_MAX = CarromBoardSummary.shape.opponentCoinsLeft.maxValue!;

/** Started, with 10 on each side before the page mounts: a deduction (a filler press, a Correct to -3) needs a side with points to take
 *  them from, and the engine refuses one that would take a side below zero. */
const BASELINE_POINTS = 10;
const genericStarted = (): LedgerRig => {
  const rig = newLedger("generic", { variant: "score" });
  rig.add("core.start", {});
  rig.add("generic.score", { by: HOME, points: BASELINE_POINTS });
  rig.add("generic.score", { by: AWAY, points: BASELINE_POINTS });
  return rig;
};
const press = (by: string, points: number) => (rig: LedgerRig): FoldEnvelope => rig.add("generic.score", { by, points });

/** A carrom cfg under which every maximum board closes its game (`queenCapAt` may not exceed `gameTo`). Best of 3, the default. */
export const ONE_BOARD_GAMES = { gameTo: COINS_MAX, queenCapAt: COINS_MAX } as const;
const gameCloser = (winner: CarromSide) => (rig: LedgerRig): FoldEnvelope => bankBoard(rig, winner, COINS_MAX);

export function rows3(): Row3[] {
  return [
    {
      matrix: "generic | SCORE (generic.score)",
      sport: "generic",
      kind: "score",
      rule: "generic.score",
      group: 3,
      make: genericStarted,
      neighbour: press(HOME, 2),
      rec: press(AWAY, 3),
      after: press(HOME, 1),
      other: press(HOME, 4),
      // a press the SIGN rule airs nothing for (a deduction, C6): it counts toward the 8-event window and raises no moment
      filler: press(HOME, -1),
    },
    {
      matrix: "carrom | FOUL (carrom.game.adjust)",
      sport: "carrom",
      kind: "foul",
      rule: "carrom.game.adjust",
      group: 3,
      make: () => carromRig(),
      neighbour: (rig) => adjust(rig, HOME, 2, { reason: "foul", offendingEntrantId: AWAY }),
      rec: (rig) => adjust(rig, AWAY, 1, { reason: "foul", offendingEntrantId: HOME }),
      after: (rig) => adjust(rig, HOME, 1, { reason: "due_coins", person: "H-p1" }),
      other: (rig) => adjust(rig, AWAY, 2, { reason: "due_coins" }),
      // `other` is a scorer's correction (R45): it moves the cell and airs nothing, so it fills the window silently
      filler: (rig) => adjust(rig, HOME, 1, { reason: "other" }),
    },
    {
      matrix: "carrom | GAME n WON (derived.carromGame)",
      sport: "carrom",
      kind: "game",
      rule: "derived.carromGame",
      group: 3,
      // `lead` = mount BEFORE game 1's closer (a slab ahead in the queue); without it game 1 is banked and the next `rec` IS the subject.
      make: (lead) => {
        const rig = carromRig(ONE_BOARD_GAMES);
        if (lead !== true) gameCloser(HOME)(rig);
        return rig;
      },
      neighbour: gameCloser(HOME),
      rec: gameCloser(AWAY),
      // game 3's closer would decide the match (no rule slab: the outcome slab is H8u's), so there is no `after`
      other: (rig) => adjust(rig, HOME, 1, { reason: "foul", offendingEntrantId: AWAY }),
    },
  ];
}
