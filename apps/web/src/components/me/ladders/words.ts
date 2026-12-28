"use client";
// How the Ladders tab says a date and a refusal. Dates are days on the clock of the club the ladder is played in, whatever clock the reader has:
// a deadline is the end of that day there.
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { ApiV1Error } from "@/lib/client-v1";
import { ladderErrorMessage } from "@/lib/ladder-error";
import type { FinalScoreForm } from "@/lib/ladder/final-score";
import type { SelfServeRefusalCode } from "@/lib/ladder/self-serve";
import { formatPublicInstant, intlLocaleFor } from "@/lib/public-date-locale";
import { SCHEDULE_LOCKED_CODE } from "@/lib/schedule-lock";
import type { MyLadderBlock } from "@/server/usecases/ladder-selfserve";

const CHANGE_LIMIT: SelfServeRefusalCode = "LADDER_REPORT_CHANGE_LIMIT";
const DAY: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" };
const MOMENT: Intl.DateTimeFormatOptions = { ...DAY, hour: "2-digit", minute: "2-digit" };

export type LadderWords = ReturnType<typeof useLadderWords>;

export function useLadderWords(tz: string) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const day = (iso: string) => formatPublicInstant(locale, tz, iso, DAY) ?? "";
  const moment = (iso: string) => formatPublicInstant(locale, tz, iso, MOMENT) ?? "";
  return {
    msg,
    plural,
    locale,
    tz,
    /** "Wed 30 Dec". */
    day,
    /** "Tue 29 Dec, 10:15". */
    moment,
    /** Why a score that waits offers no change any more: the words the write refuses one with. */
    changeLimit: ladderErrorMessage(locale, CHANGE_LIMIT, undefined, msg("ladder.failed")),

    /** Why a write was refused. `form`: the score form it answered, so a refused score names its game. */
    refusal(err: unknown, form?: FinalScoreForm): string {
      if (!(err instanceof ApiV1Error)) return msg("ladder.failed");
      if (err.status === 429) return msg("register.status.action.rateLimited");
      if (err.code === SCHEDULE_LOCKED_CODE) return msg("me.ladder.locked");
      const why = ladderErrorMessage(locale, err.code, err.extra, err.message);
      const at = typeof err.extra.at === "number" ? err.extra.at + 1 : null;
      if (at === null || (form?.kind !== "sets" && form?.kind !== "innings")) return why;
      const unit = form.kind === "innings" ? "ladder.score.innings" : form.unit === "game" ? "ladder.score.game" : "ladder.score.set";
      return msg("me.ladder.form.at", { where: msg(unit, { n: at }), why });
    },

    /** Why somebody in reach cannot be challenged now: short, it stands under their name. */
    blocked({ code, extra }: MyLadderBlock, challengedBy: readonly string[]): string {
      switch (code) {
        case "LADDER_OPPONENT_AWAY":
          return msg("ladder.why.away");
        case "LADDER_CHALLENGE_SENT_LIMIT":
          return msg("me.ladder.row.sentLimit");
        case "LADDER_CHALLENGE_RECEIVED_LIMIT":
          return msg("ladder.why.received", { names: new Intl.ListFormat(intlLocaleFor(locale)).format(challengedBy) });
        case "LADDER_REMATCH_COOLDOWN": {
          const when = formatPublicInstant(locale, tz, typeof extra?.until === "string" ? extra.until : null, MOMENT);
          if (when !== null) return msg("ladder.why.rematch", { when });
        }
      }
      return ladderErrorMessage(locale, code, extra ?? undefined, msg("ladder.why.other"));
    },
  };
}
