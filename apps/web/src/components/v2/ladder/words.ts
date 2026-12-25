// What the organiser's ladder says in more than one place (W7b T6). Everything here is read from the server's answer (`OrganiserLadder`): no
// ladder rule is worked out in the browser.
import type { useMsg } from "@/components/i18n/dict-provider";
import type { Locale } from "@/lib/i18n-constants";
import { ladderErrorMessage } from "@/lib/ladder-error";
import { formatPublicDay, formatPublicInstant, intlLocaleFor } from "@/lib/public-date-locale";
import type { LadderBlock, OrganiserLadder, OrganiserLadderRung } from "@/server/usecases/ladder";

export type Msg = ReturnType<typeof useMsg>;

/** The words, the language and the division's time zone. */
export interface Speech {
  msg: Msg;
  locale: Locale;
  tz: string;
}

export const dayOf = ({ locale, tz }: Speech, iso: string): string => formatPublicDay(locale, tz, iso) ?? "";

/** Why this challenge is not possible now: short, because the two names stand right beside it. */
export function challengeWhy(block: LadderBlock, view: OrganiserLadder, pair: { challenger: string; opponent: string }, speech: Speech): string {
  const { msg, locale, tz } = speech;
  const joined = (names: (string | null)[]) => new Intl.ListFormat(intlLocaleFor(locale)).format(names.filter((name) => name !== null));
  switch (block.code) {
    case "LADDER_CHALLENGER_AWAY":
      return msg("ladder.why.challengerAway");
    case "LADDER_OPPONENT_AWAY":
      return msg("ladder.why.away");
    case "LADDER_CHALLENGE_ALREADY_OPEN":
      return msg("ladder.why.pair");
    case "LADDER_CHALLENGE_SENT_LIMIT":
      return msg("ladder.why.sent", { names: joined(view.challenges.filter((c) => c.challenger.entrant_id === pair.challenger).map((c) => c.opponent.name)) });
    case "LADDER_CHALLENGE_RECEIVED_LIMIT":
      return msg("ladder.why.received", { names: joined(view.challenges.filter((c) => c.opponent.entrant_id === pair.opponent).map((c) => c.challenger.name)) });
    case "LADDER_REMATCH_COOLDOWN": {
      const until = typeof block.extra?.until === "string" ? block.extra.until : null;
      const when = formatPublicInstant(locale, tz, until, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
      if (when !== null) return msg("ladder.why.rematch", { when });
    }
  }
  return ladderErrorMessage(locale, block.code, block.extra ?? undefined, msg("ladder.why.other"));
}

/** Why the organiser may not move this player to another rung now. */
export function placeWhy(block: LadderBlock, { msg, locale }: Speech): string {
  if (block.code === "LADDER_PLACE_PLAYED") return msg("ladder.why.played");
  if (block.code === "LADDER_PLACE_OPEN_CHALLENGE") return msg("ladder.why.cancelFirst");
  return ladderErrorMessage(locale, block.code, block.extra ?? undefined, msg("ladder.why.other"));
}

/** The reason that is the challenger's own, and so stops them whoever they pick; null when it depends on the opponent. */
export const ownBlock = (from: OrganiserLadderRung): LadderBlock | null => from.reach.find((r) => r.blocked?.side === "challenger")?.blocked ?? null;

/** A number typed into a box, or null while it is not a whole one within the bounds. */
export function wholeNumber(text: string, { min, max }: { min: number; max: number }): number | null {
  const n = /^\d+$/.test(text.trim()) ? Number(text) : Number.NaN;
  return n >= min && n <= max ? n : null;
}
