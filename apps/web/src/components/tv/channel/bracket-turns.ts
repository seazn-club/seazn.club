// A knockout stage on the hall TV channel (design §5, Review Focus 5): the bracket slide split into the screens it takes so
// that every name stays readable at 1280x720. Pure and structural: the split reads rounds and match counts only, never a name
// or a score, so a result arriving never moves the rotation's turns. The shapes are the engine's own layouts.
import { doubleElimBracket, pagePlayoffBracket, twoSidedBracket } from "@seazn/engine/scheduling/bracket-layout";
import type { BracketSlide, BracketSlideFixture } from "./types";

export type { BracketSlide };

/** The smallest a bracket name is drawn, in px of a 1280x720 screen. */
export const BRACKET_NAME_FLOOR_PX = 16;

export interface BracketTurn {
  key: string;
  lane: "all" | "winners" | "losers";
  stageKind: NonNullable<BracketSlide["stageKind"]>;
  fixtures: BracketSlideFixture[];
  /** The stage's name, the scene's heading. */
  title: string;
  /** The first and last `round_no` of the lane (of the whole stage for `all`), which the column headings count from: a part of
   *  a bracket cannot tell its own quarter-finals from its round of 32. */
  rounds: { first: number; last: number };
}

/** A knockout screen is two sides facing each other: two rounds a side and the final, and eight matches down a side. */
const KNOCKOUT = { across: 3, down: 16 } as const;
/** One lane of a double elimination, drawn left to right: six columns (four rounds, the grand final, its reset) and eight down. */
const LANE = { across: 6, down: 8 } as const;
/** Winners over losers on one screen: only while five columns and four matches down hold both, each name on two lines. */
const TREE = { across: 5, down: 4 } as const;
/** Rungs of a stepladder on one screen, one above another. */
const RUNGS = 5;

type Columns = BracketSlideFixture[][];

/** The matches by round, each round in draw order. */
export function roundColumns(fixtures: readonly BracketSlideFixture[]): Columns {
  const rounds = new Map<number, BracketSlideFixture[]>();
  for (const f of fixtures) rounds.set(f.round_no, [...(rounds.get(f.round_no) ?? []), f]);
  return [...rounds.entries()].sort(([a], [b]) => a - b).map(([, list]) => list.sort((a, b) => a.seq_in_round - b.seq_in_round));
}

/** The screens a run of rounds takes, where one holds `across` columns and `down` matches in its first. The last screen is as
 *  much of the end as fits. The rounds before it go two at a time (the second may be one the last screen starts with, so a lone
 *  earlier round is shown beside what it feeds), a long round over several screens in draw order. */
function screens(columns: Columns, across: number, down: number): Columns[] {
  let start = columns.length - 1;
  while (start > 0 && columns.length - (start - 1) <= across && columns[start - 1]!.length <= down) start--;
  const earlier: Columns[] = [];
  for (let i = 0; i < start; i += 2) {
    const pair = columns.slice(i, i + 2);
    const parts = Math.ceil(pair[0]!.length / down);
    for (let p = 0; p < parts; p++) {
      earlier.push(pair.map((c) => c.slice(Math.floor((p * c.length) / parts), Math.floor(((p + 1) * c.length) / parts))));
    }
  }
  return [...earlier, columns.slice(start)];
}

const span = (fixtures: readonly BracketSlideFixture[]): BracketTurn["rounds"] => ({
  first: Math.min(...fixtures.map((f) => f.round_no)),
  last: Math.max(...fixtures.map((f) => f.round_no)),
});

/** The screens of a bracket slide, in the order they show. An unlaid or empty bracket has none. */
export function bracketTurns(slide: BracketSlide): BracketTurn[] {
  const stageKind = slide.stageKind ?? "knockout";
  const { fixtures } = slide;
  if (fixtures.length === 0) return [];
  /** One turn a part, under the slide's key plus `name`; the parts of a split are numbered. */
  const turns = (lane: BracketTurn["lane"], name: string, parts: readonly BracketSlideFixture[][], rounds: BracketTurn["rounds"]): BracketTurn[] =>
    parts.map((part, i) => ({
      key: [slide.key, name, parts.length > 1 ? String(i + 1) : ""].filter((s) => s !== "").join(":"),
      lane,
      stageKind,
      fixtures: part,
      title: slide.title,
      rounds,
    }));
  const split = (columns: Columns, limit: { across: number; down: number }) => screens(columns, limit.across, limit.down).map((c) => c.flat());

  switch (stageKind) {
    case "knockout":
      return twoSidedBracket(fixtures).ok ? turns("all", "", split(roundColumns(fixtures), KNOCKOUT), span(fixtures)) : [];
    case "double_elim": {
      const laid = doubleElimBracket(fixtures);
      if (!laid.ok) return [];
      const { k, lbCols, wbRows, lbRows, resetId, nodes } = laid.layout;
      const across = Math.max(k, lbCols) + (resetId === undefined ? 1 : 2);
      if (across <= TREE.across && wbRows + lbRows <= TREE.down) return turns("all", "", [fixtures], span(fixtures));
      const laneOf = new Map(nodes.map((n) => [n.fixtureId, n.lane]));
      const inLane = (...lanes: string[]) => fixtures.filter((f) => lanes.includes(laneOf.get(f.id)!));
      // The grand final and its reset go with the winners: their columns follow the winners' final.
      return [
        ...turns("winners", "winners", split(roundColumns(inLane("WB", "GF")), LANE), span(inLane("WB"))),
        ...(lbCols === 0 ? [] : turns("losers", "losers", split(roundColumns(inLane("LB")), LANE), span(inLane("LB")))),
      ];
    }
    case "stepladder": {
      const rungs = roundColumns(fixtures).flat();
      const top = Math.max(0, rungs.length - RUNGS);
      const lower = Array.from({ length: Math.ceil(top / RUNGS) }, (_, i) => rungs.slice(i * RUNGS, Math.min(top, (i + 1) * RUNGS)));
      return turns("all", "", [...lower, rungs.slice(top)], span(fixtures));
    }
    case "page_playoff":
      return pagePlayoffBracket(fixtures).ok ? turns("all", "", [fixtures], span(fixtures)) : [];
  }
}
