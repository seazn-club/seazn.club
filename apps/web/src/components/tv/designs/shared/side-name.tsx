// A side's name on a TV screen: its words, and for a pair each player as a line of its own, so the sheet can break between them and
// nowhere else. The separator stands on the first player's line but outside the box that takes the ellipsis: a cut pair still reads as
// two people. The sizing is the sheet's (`generic.css`), from the width the CALLER puts on the row (`widthStyle`), so the two sides
// of a row are one size. Draw-only and hookless, as every design is.
import { Fragment, type CSSProperties, type ReactElement } from "react";
import { playerLines } from "./names";

/** `--tv-name-em`: the width, in em, of the widest name sharing a size. */
export const widthStyle = (em: number): CSSProperties => ({ "--tv-name-em": em }) as CSSProperties;

/** `lead` is a word drawn in front of the name and kept on its first line (the wall's "v"). */
export function SideName({
  name,
  className,
  lead,
  as: Tag = "span",
  style,
  role,
}: {
  name: string;
  className: string;
  lead?: string;
  as?: "span" | "b";
  style?: CSSProperties;
  role?: string;
}): ReactElement {
  const players = playerLines(name);
  const pair = players.length > 1;
  const led = (line: string, i: number): string => (i === 0 && lead !== undefined ? `${lead} ${line}` : line);
  // Every line but the last ends in its separator and the space before it (`playerLines`).
  const sep = (i: number): number => (i < players.length - 1 ? 2 : 0);
  return (
    <Tag className={pair ? `${className} tv-name-pair` : className} style={style} role={role}>
      {pair
        ? players.map((line, i) => (
            <Fragment key={i}>
              {i > 0 ? " " : null}
              <span className="tv-name-line">
                <span className="tv-name-part">{led(line.slice(0, line.length - sep(i)), i)}</span>
                {sep(i) > 0 ? <span className="tv-name-sep">{line.slice(-sep(i))}</span> : null}
              </span>
            </Fragment>
          ))
        : led(name, 0)}
    </Tag>
  );
}
