// Results: the newest as a headline, the four before it beside it. Each is the slideshow's own scoreboard (one line a side, the
// match figure, a column a set or game, `v2/slideshow-score.tsx`), never one score string; the winner's name stands on a plate.
// A result with nothing to score says how it ended.
import type { CSSProperties, ReactElement } from "react";
import { LineCells, ScoreTag, ScoreWords, scoreTracks, type ScoreTracks } from "@/components/v2/slideshow-score";
import { SideName, widthStyle } from "../designs/shared/side-name";
import { nameEm } from "../designs/shared/names";
import type { ChannelWords, FixtureSlideItem, FixturesSlide } from "./types";

const BESIDE = 4;

/** One block's measure: its width and its score's text size, in cqw, the range a name is drawn in before it wraps, its figure
 *  and set tracks as a share of the slideshow's own (the sheet draws the headline's figures and sets larger), the gap between
 *  them in em, and whether the figure takes just what it needs (one grid alone) or a fixed track (rows that must line up). */
interface Measure {
  width: number;
  size: number;
  name: readonly [min: number, max: number];
  figure: number;
  set: number;
  gap: number;
  fitFigure: boolean;
}

const HEADLINE: Measure = { width: 50, size: 3.3, name: [1.7, 3.1], figure: 2 / 1.2, set: 1.2, gap: 0.35, fitFigure: true };
const LISTED: Measure = { width: 37, size: 2.1, name: [1.5, 2.1], figure: 1, set: 0.85, gap: 0.3, fitFigure: false };
/** More than three sets draw smaller and closer, so the names keep their room. */
const LONG_HEADLINE: Measure = { ...HEADLINE, size: 2.6, name: [1.5, 3.1], set: 1, gap: 0.25 };
const LONG_LISTED: Measure = { ...LISTED, size: 1.8, gap: 0.2 };
const MANY_SETS = 3;

const round2 = (n: number): number => Math.round(n * 100) / 100;

function Score({ item, tracks, measure, words }: { item: FixtureSlideItem; tracks: ScoreTracks; measure: Measure; words: ChannelWords }) {
  const board = item.score?.kind === "board" ? item.score : null;
  const figure = round2(tracks.figure * measure.figure);
  const set = round2(tracks.set * measure.set);
  const sets = tracks.sets > 0 ? ` repeat(${tracks.sets},${set}em)` : "";
  // The figure, the sets and the gaps between the tracks.
  const taken = (figure + tracks.sets * set + (tracks.sets + 1) * measure.gap) * measure.size;
  const room = Math.max(10, measure.width - taken - measure.size);
  const em = Math.max(nameEm(item.home), nameEm(item.away));
  const across: CSSProperties = { gridColumn: `2 / span ${1 + tracks.sets}`, gridRow: "1 / span 2" };
  const status = item.statusTag?.word ?? (words.status as Record<string, string | undefined>)[item.status] ?? item.status;
  return (
    <div
      className="tvc-score"
      style={
        {
          gridTemplateColumns: `minmax(0,1fr) ${measure.fitFigure ? "auto" : `${figure}em`}${sets}`,
          columnGap: `${measure.gap}em`,
          fontSize: `${measure.size}cqw`,
          "--tvc-room": `${round2(room)}cqw`,
          "--tvc-name-min": `${measure.name[0]}cqw`,
          "--tvc-name-max": `${measure.name[1]}cqw`,
        } as CSSProperties
      }
    >
      {([0, 1] as const).map((side) => (
        <div key={side} className="contents">
          <span
            className="tvc-side"
            data-testid="tvc-side-name"
            data-won={item.winner === side ? "true" : undefined}
            data-lost={item.winner !== undefined && item.winner !== side ? "true" : undefined}
            style={{ gridColumn: 1, gridRow: side + 1 }}
          >
            <SideName name={side === 0 ? item.home : item.away} className="tvc-name" style={widthStyle(em)} />
          </span>
          <LineCells score={item.score} side={side} winner={item.winner} first={2} />
        </div>
      ))}
      {board === null &&
        (item.score !== null ? (
          <ScoreWords score={item.score} place={across} />
        ) : (
          <span className="tvc-score-words" data-testid="tvc-score-words" style={across}>
            {item.tag ?? status}
          </span>
        ))}
    </div>
  );
}

/** Where and when in the competition, and the match's own word on how it ended ("OT", a tie-break's rung, "ret."). */
function Meta({ item, words }: { item: FixtureSlideItem; words: ChannelWords }) {
  const round = item.roundName ?? words.round.replace("{round}", String(item.round));
  return (
    <div className="tvc-result-meta tvc-meta">
      {item.court !== undefined && <span>{item.court}</span>}
      {round !== "" && <span>{round}</span>}
      <ScoreTag score={item.score} className="font-bold" />
      {item.statusTag !== undefined && item.score !== null && (
        <span role="img" aria-label={item.statusTag.full} title={item.statusTag.full}>
          {item.statusTag.word}
        </span>
      )}
    </div>
  );
}

export function ResultsScene({ slide, words }: { slide: FixturesSlide; words: ChannelWords }): ReactElement {
  const [newest, ...before] = slide.items;
  const beside = before.slice(0, BESIDE);
  const headline = newest === undefined ? null : scoreTracks([newest]);
  // The list's columns are shared, so its figures stand under one another.
  const listed = scoreTracks(beside);
  const long = headline !== null && headline.sets > MANY_SETS;
  return (
    <section className="tvc-body" data-testid="tvc-results">
      <div className="tvc-head">
        <h2 className="tvc-title">{slide.title}</h2>
      </div>
      <div className="tvc-results">
        {newest !== undefined && headline !== null && (
          <div className="tvc-headline" data-testid="tvc-headline" data-long={long || undefined}>
            <Meta item={newest} words={words} />
            <Score item={newest} tracks={headline} measure={long ? LONG_HEADLINE : HEADLINE} words={words} />
          </div>
        )}
        <ul className="tvc-list">
          {beside.map((item, i) => (
            <li key={i} className="tvc-result" data-testid="tvc-result">
              <Meta item={item} words={words} />
              <Score item={item} tracks={listed} measure={listed.sets > MANY_SETS ? LONG_LISTED : LISTED} words={words} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
