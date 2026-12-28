// A reported ladder result as a small table, a row a side: on the player's own page, where they confirm it, and in the organiser's queue, where
// they decide about it. It draws what was typed (`FinalScoreInput`, home the challenger). A result that is only "who won" has no table: the
// sentence beside it says it.
import type { ReactNode } from "react";
import type { Msg } from "@/components/v2/ladder/words";
import type { FinalScoreInput, Side } from "@/lib/ladder/final-score";

interface Column {
  key: string;
  /** Null: one number needs no title. */
  title: ReactNode;
  cell: (side: Side) => ReactNode;
  /** The side this column went to. */
  won?: Side | null;
}

const ahead = (score: { home: number; away: number }): Side | null => (score.home === score.away ? null : score.home > score.away ? "home" : "away");

function columnsOf(score: Exclude<FinalScoreInput, { kind: "winner" }>, msg: Msg, unit?: "game" | "set", ballsPerOver?: number): Column[] {
  switch (score.kind) {
    case "totals": {
      const { shootout } = score;
      return [
        { key: "total", title: null, cell: (side) => score[side], won: ahead(score) },
        ...(shootout ? [{ key: "shootout", title: msg("ladder.score.shootout"), cell: (side: Side) => shootout[side], won: ahead(shootout) }] : []),
      ];
    }
    case "sets":
      return score.sets.map((set, i) => {
        const named = unit && msg(unit === "game" ? "ladder.score.game" : "ladder.score.set", { n: i + 1 });
        return {
          key: String(i),
          // Up to three stand under their name; a longer match has room for the numbers only.
          title: named === undefined ? i + 1 : score.sets.length <= 3 ? named : <><span className="sr-only">{named}</span><span aria-hidden="true">{i + 1}</span></>,
          cell: (side) => (
            <>
              {set[side]}
              {set.tiebreak && (
                <sup className="ml-0.5 text-[10px] font-medium">
                  <span className="sr-only">{msg("ladder.score.tiebreak")} </span>
                  {set.tiebreak[side]}
                </sup>
              )}
            </>
          ),
          won: ahead(set),
        };
      });
    case "innings": {
      const of = (side: Side) => score.innings[side === score.battedFirst ? 0 : 1];
      const overs = (balls: number) => (ballsPerOver === undefined ? balls : `${Math.floor(balls / ballsPerOver)}.${balls % ballsPerOver}`);
      return [
        { key: "runs", title: msg("stat.cricket.runs"), cell: (side) => of(side).runs, won: ahead({ home: of("home").runs, away: of("away").runs }) },
        { key: "wickets", title: msg("stat.cricket.wickets"), cell: (side) => of(side).wickets },
        { key: "overs", title: msg(ballsPerOver === undefined ? "ladder.score.balls" : "scorepad.skin.cricket.header.overs"), cell: (side) => overs(of(side).balls) },
      ];
    }
  }
}

export function ScoreTable({
  score,
  names,
  first,
  msg,
  unit,
  ballsPerOver,
}: {
  score: FinalScoreInput;
  names: Readonly<Record<Side, string>>;
  /** The side on the upper row. */
  first: Side;
  msg: Msg;
  /** What the games of the match are called, and how many balls an over has, where the screen knows the sport's form. */
  unit?: "game" | "set";
  ballsPerOver?: number;
}) {
  if (score.kind === "winner") return null;
  const columns = columnsOf(score, msg, unit, ballsPerOver);
  const rows: Side[] = first === "home" ? ["home", "away"] : ["away", "home"];
  return (
    <div className="relative w-full overflow-hidden rounded-lg border border-slate-200 bg-white sm:max-w-md">
      <table data-testid="ladder-score" className="w-full text-sm">
        {columns.some((c) => c.title !== null) && (
          <thead>
            <tr>
              <td />
              {columns.map((c) => (
                <th key={c.key} scope="col" className="px-1 pt-2 text-center align-bottom text-xs font-medium text-slate-600">
                  {c.title}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((side) => (
            <tr key={side} className="border-t border-slate-100 first:border-t-0">
              <th scope="row" className="py-2 pl-3 pr-1 text-left font-medium leading-snug text-slate-800 [overflow-wrap:anywhere]">
                {names[side]}
              </th>
              {columns.map((c) => (
                <td key={c.key} className={`min-w-7 whitespace-nowrap px-1 py-2 text-center text-lg leading-none tabular-nums last:pr-3 ${c.won === undefined || c.won === side ? "font-bold text-slate-900" : "font-medium text-slate-600"}`}>
                  {c.cell(side)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
