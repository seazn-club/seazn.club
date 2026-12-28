// How somebody on a ladder last did, and how it moved them, as the public page and the player's own page say it. The words are the PUBLIC
// dictionary's `ladder.last.*` and `ladder.moved.*`; the caller hands them over with the language and the club's time zone.
import { ArrowDown, ArrowUp } from "lucide-react";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { formatPublicDay } from "@/lib/public-date-locale";
import type { ShownLastResult } from "@/server/usecases/ladder/public-view";

/** The part of the public dictionary these two read. */
export const LAST_RESULT_WORDS = ["ladder.last.", "ladder.moved."] as const;

/** A score or a date inside a sentence: it moves to the next line whole, and breaks only when it is longer than a line by itself. */
const Whole = ({ children }: { children: string }) => <span className="inline-block max-w-full">{children}</span>;

export function LastResult({ last, words, locale, tz }: { last: ShownLastResult; words: Dict; locale: Locale; tz: string }) {
  const { result, walkover, opponent, score, at } = last;
  const key = `ladder.last.${result}${walkover ? "Walkover" : ""}` as const;
  const met = opponent === null ? t(words, `${key}Unnamed`) : t(words, key, { name: opponent.name });
  // With its year when that is not this one: a ladder can run for more than a year.
  const day = formatPublicDay(locale, tz, at);
  const comma = day === null ? "" : ",";
  return (
    <>
      {score === null ? `${met}${comma}` : <>{met} <Whole>{`${score}${comma}`}</Whole></>}
      {day === null ? null : <> <Whole>{day}</Whole></>}
    </>
  );
}

/** How many rungs that result took them: 3 is up 3. */
export function Moved({ by, words }: { by: number; words: Dict }) {
  if (by === 0) return <span className="whitespace-nowrap text-xs leading-6 text-ink-muted">{t(words, "ladder.moved.none")}</span>;
  const Arrow = by > 0 ? ArrowUp : ArrowDown;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 text-xs font-medium leading-6 ${by > 0 ? "bg-emerald-50 text-emerald-700" : "bg-zinc-100 text-zinc-600"}`}>
      <Arrow aria-hidden className="h-3 w-3" />
      {t(words, by > 0 ? "ladder.moved.up" : "ladder.moved.down", { n: Math.abs(by) })}
    </span>
  );
}
