// Up next: the matches to be ready for, with the two things a player looks for as the two big figures, when and which court.
// A match with no time or court yet says so ("TBC", the word the desk tells the organiser this screen shows).
import type { CSSProperties, ReactElement } from "react";
import { formatPublicInstant } from "@/lib/public-date-locale";
import { SideName, widthStyle } from "../designs/shared/side-name";
import { nameEm } from "../designs/shared/names";
import type { ChannelWords, FixtureSlideItem, FixturesSlide } from "./types";

/** A numbered court ("Court 4", "Pitch 12A") is read by its number; any other court by its name. */
const NUMBERED = /^(.*?)\s*(\d+[A-Za-z]?)$/;

function Court({ court, tbc }: { court: string | undefined; tbc: string }): ReactElement {
  const numbered = court === undefined ? null : NUMBERED.exec(court);
  return (
    <span className="tvc-up-court" data-testid="tvc-up-court" data-tbc={court === undefined || undefined} data-plain={(court !== undefined && numbered === null) || undefined}>
      {numbered === null ? (
        <span>{court ?? tbc}</span>
      ) : (
        <>
          {numbered[1] !== "" && <span>{numbered[1]}</span>}
          <b>{numbered[2]}</b>
        </>
      )}
    </span>
  );
}

/** The sides' column, in cqw, beside the time, the court and the round (the sheet's own widths). */
const SIDES_CQW = { courts: 52, none: 64 } as const;

function Sides({ item, vs, courts }: { item: FixtureSlideItem; vs: string; courts: boolean }): ReactElement {
  // One size for both: the longer name's, with each given half the column while the two share a line.
  const em = Math.max(nameEm(item.home), nameEm(item.away));
  const room = `${(courts ? SIDES_CQW.courts : SIDES_CQW.none) / 2 - 2}cqw`;
  return (
    <span className="tvc-up-sides" style={{ "--tvc-room": room } as CSSProperties}>
      <SideName name={item.home} className="tvc-name" style={widthStyle(em)} />
      {/* "vs" goes with the second side, so a stacked pair never leaves it hanging at the end of the first line. */}
      <span className="tvc-up-away">
        <span className="tvc-vs">{vs}</span>
        <SideName name={item.away} className="tvc-name" style={widthStyle(em)} />
      </span>
    </span>
  );
}

export function UpNextScene({
  slide,
  words,
  locale,
  timeZone,
}: {
  slide: FixturesSlide;
  words: ChannelWords;
  locale: string;
  /** The venue's zone: a hall reads its own clock. */
  timeZone: string;
}): ReactElement {
  const courts = slide.items.some((i) => i.court !== undefined);
  const dayOf = (at: string) => formatPublicInstant(locale, timeZone, at, { year: "numeric", month: "2-digit", day: "2-digit" });
  const manyDays = new Set(slide.items.flatMap((i) => (i.at === undefined ? [] : [dayOf(i.at)]))).size > 1;
  return (
    <section className="tvc-body tvc-up" data-testid="tvc-up" data-courts={courts ? "on" : "off"}>
      <div className="tvc-head">
        <h2 className="tvc-title">{slide.title}</h2>
      </div>
      {slide.items.map((item, i) => {
        const time = item.at === undefined ? null : formatPublicInstant(locale, timeZone, item.at, { hour: "2-digit", minute: "2-digit" });
        const round = item.roundName ?? words.round.replace("{round}", String(item.round));
        return (
          <div key={i} className="tvc-up-row" data-testid="tvc-up-row">
            <span className="tvc-up-time" data-testid="tvc-up-time" data-tbc={time === null || undefined}>
              <span>{time ?? words.tbc}</span>
              {time !== null && manyDays && (
                <span className="tvc-day">{formatPublicInstant(locale, timeZone, item.at!, { weekday: "short" })}</span>
              )}
            </span>
            {courts && <Court court={item.court} tbc={words.tbc} />}
            {item.ifNeeded === true ? (
              <span className="tvc-if-needed" data-testid="slide-row-if-needed">
                {words.ifNeeded}
              </span>
            ) : (
              <Sides item={item} vs={words.vs} courts={courts} />
            )}
            <span className="tvc-up-round tvc-meta">{round}</span>
          </div>
        );
      })}
    </section>
  );
}
