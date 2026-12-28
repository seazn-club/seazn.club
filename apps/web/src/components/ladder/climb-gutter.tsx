// The lines in the gutter of a ladder, one from each challenger up to the rung they want (owner's option A "the climb", RB7-D27). The public page and
// the player's own page draw the same ones. Decoration, hidden from a screen reader: the words of each row say it all. The row is `relative`, and
// `--gutter` on something around it is the gutter's width. No imports but the pieces' type, so an island can draw it.
import type { ClimbPiece } from "@/lib/ladder/climb-lines";

/** Where each lane's upright stands in the gutter, the inner lane nearest the rungs. */
const LANE = ["left-5 md:left-8", "left-3 md:left-[18px]", "left-1"] as const;
/** The head at the rung's side of an end, on the horizontal stroke: the arrow on the player challenged, the dot on the challenger. */
const HEAD = {
  arrow: { top: "after:-top-1.5", bottom: "after:-bottom-1.5", shape: "right-[7px] after:-right-[7px] after:border-y-[5px] after:border-l-8 after:border-y-transparent after:border-l-accent" },
  dot: { top: "after:-top-[5px]", bottom: "after:-bottom-[5px]", shape: "right-[3px] after:-right-0.5 after:h-2 after:w-2 after:rounded-full after:bg-accent" },
} as const;

/** One rung's pieces of the lines. An end sits level with the name; a rung where one line ends and another starts parts the two. */
export function ClimbGutter({ pieces }: { pieces: readonly ClimbPiece[] }) {
  if (pieces.length === 0) return null;
  const both = pieces.some((p) => p.at === "top") && pieces.some((p) => p.at === "bottom");
  return (
    <span aria-hidden="true" data-testid="ladder-line" className="absolute -top-px bottom-0 left-0 isolate w-[var(--gutter)]">
      {pieces.map(({ at, lane, head }) => {
        const key = `${at}-${lane}-${head}`;
        if (at === "past" || head === null) return <span key={key} className={`absolute inset-y-0 z-[1] border-l-2 border-accent ${LANE[lane]}`} />;
        const { shape, ...edge } = HEAD[head];
        const stroke = `absolute z-[3] border-l-2 border-accent after:absolute after:content-[''] ${LANE[lane]} ${shape} ${edge[at]}`;
        // An end of an outer lane crosses the inner lines running past: a gap in them there keeps the crossing from reading as a joint.
        const crosses = pieces.some((p) => p.at === "past" && p.lane < lane);
        return (
          <span key={key} className="contents">
            {crosses ? <span className={`absolute right-2 z-[2] ml-0.5 h-2.5 bg-surface ${LANE[lane]} ${at === "top" ? (both ? "top-8" : "top-6") : both ? "top-3.5" : "top-[22px]"}`} /> : null}
            {at === "top" ? (
              <span className={`${stroke} bottom-0 rounded-tl-[9px] border-t-2 ${both ? "top-9" : "top-7"}`} />
            ) : (
              <span className={`${stroke} top-0 rounded-bl-[9px] border-b-2 ${both ? "h-5" : "h-7"}`} />
            )}
          </span>
        );
      })}
    </span>
  );
}
