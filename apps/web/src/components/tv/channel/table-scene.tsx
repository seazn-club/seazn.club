// A table scene: one table, or one page of a long one. No boxes and no stripes; one heavy court line where qualification ends,
// and what is below it stands back. Every column the slide carries is drawn (tie-breaks only on a 1536px stage, by the sheet).
// A level table (nothing counted yet) marks no leader, and a table that holds places only draws the places only.
import type { CSSProperties, ReactElement } from "react";
import { SideName, widthStyle } from "../designs/shared/side-name";
import { nameEm } from "../designs/shared/names";
import type { ChannelWords, StandingsSlide } from "./types";

/** The columns' widths, in cqw; the name takes the rest. */
const W = { rank: 5, result: 4.5, points: 7, ratio: 9, tiebreak: 11.5, gap: 1, pad: 3.5 } as const;

const columnsOf = (numbers: readonly number[]): string => [`${W.rank}cqw`, "minmax(0,1fr)", ...numbers.map((w) => `${w}cqw`)].join(" ");
/** What is left for a name beside those columns. */
const roomOf = (numbers: readonly number[]): string => {
  const used = numbers.reduce((sum, w) => sum + w, 2 * W.pad + W.rank + W.gap * (numbers.length + 1));
  return `${Math.round((100 - used) * 100) / 100}cqw`;
};

export function TableScene({ slide, words }: { slide: StandingsSlide; words: ChannelWords }): ReactElement {
  const places = slide.placesOnly === true;
  const results = places ? [] : slide.columns;
  const ratio = !places && slide.rows.some((r) => r.pointRatio !== undefined);
  const tiebreaks = places ? [] : (slide.tiebreakColumns ?? []);
  // The rows of this page above the line: 0 on a page past it, which draws no line but stands wholly back.
  const cut = slide.cut !== undefined && slide.cut >= 0 && slide.cut <= slide.rows.length ? slide.cut : null;
  const line = cut !== null && cut > 0 ? cut : null;
  const leader = !slide.level && (slide.page?.n ?? 1) === 1;
  const numbers: number[] = [...results.map(() => W.result), ...(places ? [] : [W.points]), ...(ratio ? [W.ratio] : [])];
  const wide = [...numbers, ...tiebreaks.map(() => W.tiebreak)];
  return (
    <section className="tvc-body" data-testid="tvc-table">
      <div className="tvc-head">
        <h2 className="tvc-title">{slide.caption}</h2>
        {slide.page !== undefined && (
          <span className="tvc-page" data-testid="slide-page">
            {slide.page.n}/{slide.page.of}
          </span>
        )}
        {line !== null && <span className="tvc-legend tvc-meta">{words.cut}</span>}
      </div>
      <div
        role="table"
        aria-label={slide.caption}
        style={
          {
            "--tvc-cols": columnsOf(numbers),
            "--tvc-cols-wide": columnsOf(wide),
            "--tvc-room": roomOf(numbers),
            "--tvc-room-wide": roomOf(wide),
          } as CSSProperties
        }
      >
        <div className="tvc-colhead" role="row" data-testid="tvc-colhead">
          <span role="columnheader" className="tvc-rank-head">
            #
          </span>
          <span role="columnheader">{words.entrant}</span>
          {results.map((column) => (
            <span key={column.key} role="columnheader" className="tvc-num">
              {words[column.key]}
            </span>
          ))}
          {!places && (
            <span role="columnheader" className="tvc-num">
              {words.points}
            </span>
          )}
          {ratio && (
            <span role="columnheader" className="tvc-num">
              {words.pointRatio}
            </span>
          )}
          {tiebreaks.map((column) => (
            <span key={column.key} role="columnheader" className="tvc-num tvc-tb">
              {column.header}
            </span>
          ))}
        </div>
        {slide.rows.map((row, i) => (
          <div
            key={i}
            role="row"
            className="tvc-row"
            data-testid="tvc-row"
            data-leads={leader && i === 0 ? "true" : undefined}
            data-cut={line === i ? "above" : line === slide.rows.length && i === line - 1 ? "under" : undefined}
            data-out={cut !== null && i >= cut ? "true" : undefined}
          >
            <span role="cell" className="tvc-rank">
              {row.rank}
            </span>
            <span role="cell" className="tvc-who">
              <SideName name={row.name} className="tvc-name" style={widthStyle(nameEm(row.name))} />
            </span>
            {!places &&
              row.results.map((value, j) => (
                <span key={j} role="cell" className="tvc-num">
                  {value}
                </span>
              ))}
            {!places && (
              <span role="cell" className="tvc-num tvc-points">
                {row.points}
              </span>
            )}
            {ratio && (
              <span role="cell" className="tvc-num">
                {row.pointRatio}
              </span>
            )}
            {tiebreaks.map((column, j) => (
              <span key={column.key} role="cell" className="tvc-num tvc-tb">
                {row.tiebreaks?.[j]}
              </span>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
