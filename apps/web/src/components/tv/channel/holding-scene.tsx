// The holding screen, before anything has started: the competition's name and, where it is known, when play begins.
import type { ReactElement } from "react";
import { formatPublicInstant } from "@/lib/public-date-locale";
import { widthStyle } from "../designs/shared/side-name";
import { nameEm } from "../designs/shared/names";
import type { ChannelWords } from "./types";

export function HoldingScene({
  competitionName,
  startsAt,
  words,
  locale,
  timeZone,
}: {
  competitionName: string;
  /** The first start (ISO), or none: the line is then left out, never guessed. */
  startsAt: string | null;
  words: ChannelWords;
  locale: string;
  timeZone: string;
}): ReactElement {
  const time = startsAt === null ? null : formatPublicInstant(locale, timeZone, startsAt, { hour: "2-digit", minute: "2-digit" });
  return (
    <section className="tvc-holding" data-testid="tvc-holding">
      <h2 className="tvc-holding-name" style={widthStyle(nameEm(competitionName))}>
        {competitionName}
      </h2>
      {time !== null && (
        <p className="tvc-holding-start">
          <span className="tvc-holding-label">{words.startsAt}</span>
          <span className="tvc-holding-time">{time}</span>
          <span className="tvc-holding-date">
            {formatPublicInstant(locale, timeZone, startsAt, { weekday: "long", day: "numeric", month: "long" })}
          </span>
        </p>
      )}
    </section>
  );
}
