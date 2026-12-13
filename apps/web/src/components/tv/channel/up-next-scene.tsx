// Up next: the matches to be ready for, with the two things a player looks for as the two big figures, when and which court.
// A match with no time or court yet says so ("TBC", the word the desk tells the organiser this screen shows).
import type { CSSProperties, ReactElement } from "react";
import { formatPublicInstant } from "@/lib/public-date-locale";
import { SideName, widthStyle } from "../designs/shared/side-name";
import { nameEm } from "../designs/shared/names";
import type { ChannelWords, FixtureSlideItem, FixturesSlide } from "./types";

/** A numbered court is read by its number, set apart from its word ("Court 4", "Pitch 12A"). */
const NUMBERED = /^(?:(.*\S)\s+)?(\d+[A-Za-z]?)$/;
/** A short code with a digit in it ("A1", "T20") is the court's whole name, and is read as big as a number. */
const CODE = /^(?=\S*\d)\S{1,4}$/;

function numberedCourt(court: string): { word: string | undefined; figure: string } | null {
  const numbered = NUMBERED.exec(court);
  if (numbered !== null) return { word: numbered[1], figure: numbered[2]! };
  return CODE.test(court) ? { word: undefined, figure: court } : null;
}

/** The widest word, in em: what the sheet sizes a court's words by, so none of them is cut into another word. */
const widestWord = (words: string): number => Math.max(...words.split(/\s+/).map(nameEm));

function Court({ court, tbc }: { court: string | undefined; tbc: string }): ReactElement {
  const numbered = court === undefined ? null : numberedCourt(court);
  const words = (text: string) => <span style={widthStyle(widestWord(text))}>{text}</span>;
  return (
    <span className="tvc-up-court" data-testid="tvc-up-court" data-tbc={court === undefined || undefined} data-plain={(court !== undefined && numbered === null) || undefined}>
      {numbered === null ? (
        words(court ?? tbc)
      ) : (
        <>
          {numbered.word !== undefined && words(numbered.word)}
          <b>{numbered.figure}</b>
        </>
      )}
    </span>
  );
}

/** The sides' column, in cqw, beside the time, the court and the round (the sheet's own widths). */
const SIDES_CQW = { courts: 49, none: 63 } as const;
/** The sheet's smallest name, in cqw, and the room "vs" and its gaps take, in em. */
const SMALLEST_CQW = 1.7;
const VS_EM = 2;

function Sides({ item, vs, courts }: { item: FixtureSlideItem; vs: string; courts: boolean }): ReactElement {
  const room = courts ? SIDES_CQW.courts : SIDES_CQW.none;
  const [home, away] = [nameEm(item.home), nameEm(item.away)];
  // One line while both fit it; else a line each, never more: a row is two lines tall. One size for the two.
  const stacked = (home + away + VS_EM) * SMALLEST_CQW > room;
  const em = stacked ? Math.max(home, away) + VS_EM : home + away + VS_EM;
  return (
    <span className="tvc-up-sides" data-stacked={stacked || undefined} style={{ "--tvc-room": `${room}cqw`, ...widthStyle(Math.round(em * 100) / 100) } as CSSProperties}>
      <SideName name={item.home} className="tvc-name" />
      {/* "vs" goes with the second side, so a stacked pair never leaves it hanging at the end of the first line. */}
      <span className="tvc-up-away">
        <span className="tvc-vs">{vs}</span>
        <SideName name={item.away} className="tvc-name" />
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
        {/* The rail's own name for this scene: one screen, one name. */}
        <h2 className="tvc-title">{words.scene.upnext}</h2>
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
