// The channel's frame (design §8): the competition's bug naming the division on screen, the rail of that division's scenes with
// the current one filling and counting down, the clock, the sponsors along the foot, and the floor behind whatever scene is
// handed in. Draw-only and hookless: the screen owns the timer, the clock and the feed.
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { sportThemeStyle } from "@/components/v2/scorepad/v3/sport-theme";
import { HealthMarker } from "../core/tv-stage";
import { BadmintonCourt } from "../designs/badminton/court";
import { CourtGlyph } from "../designs/generic/court-glyph";
import type { RailItem, Turn } from "./playlist";
import type { ChannelData, ChannelWords, TvHealth } from "./types";

/** What the strip holds at a size a hall can read. */
const SPONSORS_SHOWN = 6;

const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => [...word][0]!.toLocaleUpperCase())
    .join("");

/** The current segment's seconds, counting down by itself: a stack of numbers stepped by CSS, so the screen re-renders once a
 *  turn and never once a second. */
function Countdown({ ms }: { ms: number }): ReactElement {
  const seconds = Math.ceil(ms / 1000);
  return (
    <span className="tvc-countdown" data-testid="tvc-countdown" aria-hidden="true">
      <span className="tvc-countdown-window">
        <span className="tvc-countdown-stack" style={{ animationDuration: `${ms}ms`, animationTimingFunction: `steps(${seconds})` }}>
          {Array.from({ length: seconds }, (_, i) => (
            <span key={i}>{seconds - i}</span>
          ))}
        </span>
      </span>
      <span>s</span>
    </span>
  );
}

function Rail({ turn, rail, words, reducedMotion }: { turn: Turn; rail: readonly RailItem[]; words: ChannelWords; reducedMotion: boolean }) {
  const at = rail.findIndex((item) => item.current);
  return (
    <ol className="tvc-rail">
      {rail.map((item, i) => {
        // A live turn is not part of the division's run: nothing before it counts as done.
        const state = item.current ? "on" : turn.kind !== "live" && i < at ? "done" : "to";
        const label =
          item.kind === "champion" ? words.champion : item.kind === "holding" ? "" : words.scene[item.kind];
        return (
          <li key={item.kind} className="tvc-rail-item" data-testid="tvc-rail-item" data-kind={item.kind} data-state={state}>
            {item.kind === "live" && <i className="tvc-live-dot" aria-hidden="true" />}
            <span>{label}</span>
            {item.count !== null && (
              <span>{words.liveOf.replace("{index}", String(item.count.index)).replace("{of}", String(item.count.of))}</span>
            )}
            {item.current && (
              // Keyed on the turn, so each one fills from empty.
              <span key={turn.key} className="contents">
                <span className="tvc-rail-fill" style={{ animationDuration: `${turn.ms}ms` }} aria-hidden="true" />
                {!reducedMotion && <Countdown ms={turn.ms} />}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function ChannelFrame({
  data,
  turn,
  rail,
  words,
  clock,
  health,
  reducedMotion,
  children,
}: {
  data: ChannelData;
  turn: Turn;
  rail: readonly RailItem[];
  words: ChannelWords;
  /** The time as the screen writes it, or none before it has one. */
  clock: string | null;
  health: TvHealth;
  reducedMotion: boolean;
  children: ReactNode;
}): ReactElement {
  const deck = data.divisions.find((d) => d.divisionId === turn.divisionId);
  const live = turn.kind === "live" ? data.live.find((l) => `live:${l.match.fixtureId}` === turn.key) : undefined;
  const sportKey = live?.sportKey ?? deck?.sportKey ?? data.divisions[0]?.sportKey ?? "generic";
  const division = deck?.divisionName ?? live?.divisionName;
  const sponsors = data.sponsors.slice(0, SPONSORS_SHOWN);
  const Court = sportKey === "badminton" ? BadmintonCourt : CourtGlyph;
  return (
    <div
      className="tvc"
      data-testid="tvc-frame"
      data-kind={turn.kind}
      data-motion={reducedMotion ? "off" : "on"}
      data-strip={sponsors.length > 0 ? "on" : "off"}
      style={{ ...data.themeStyle, ...sportThemeStyle(sportKey) } as CSSProperties}
    >
      <div className="tvc-floor" aria-hidden="true" />
      <Court className="tvc-ghost" />
      <header className="tvc-bar">
        <div className="tvc-bug">
          {data.crestUrl === null ? (
            <span className="tvc-crest tvc-initials" aria-hidden="true">
              {initialsOf(data.competitionName)}
            </span>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="tvc-crest" src={data.crestUrl} alt="" />
          )}
          <span className="tvc-names">
            <span className="tvc-competition">{data.competitionName}</span>
            {division !== undefined && (
              <span className="tvc-division" data-testid="tvc-division">
                {division}
              </span>
            )}
          </span>
        </div>
        <Rail turn={turn} rail={rail} words={words} reducedMotion={reducedMotion} />
        {clock === null ? (
          <span className="tvc-clock-room" />
        ) : (
          <time className="tvc-clock" data-testid="tvc-clock">
            {clock}
          </time>
        )}
      </header>
      <main className="tvc-scene">{children}</main>
      {sponsors.length > 0 && (
        <footer className="tvc-strip" data-testid="tvc-strip">
          <span className="tvc-strip-label">{words.sponsors}</span>
          {sponsors.map((sponsor) =>
            sponsor.logo === null ? (
              <span key={sponsor.id} className="tvc-sponsor">
                {sponsor.name}
              </span>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={sponsor.id} className="tvc-sponsor-logo" src={sponsor.logo} alt={sponsor.name} />
            ),
          )}
        </footer>
      )}
      <HealthMarker health={health} labels={words} />
    </div>
  );
}
