// The rules of a ladder as its public page words them: on that page, and in the organiser's settings, which show what a change will make it say.
import type { Dict, Locale } from "@/lib/i18n-constants";
import { plural, t } from "@/lib/i18n-runtime";
import type { LadderSettings } from "@/lib/ladder/settings";

/** `dict` holds the PUBLIC dictionary's `ladder.how.*`; `draws` is whether a match of this ladder can end level (`canEndLevel`). */
export function publicRulesLine(dict: Dict, locale: Locale, { challengeRange, rematchCooldownDays }: LadderSettings, draws: boolean): string {
  return [
    plural(dict, "ladder.how.range", challengeRange, locale),
    t(dict, draws ? "ladder.how.loseOrDraw" : "ladder.how.lose"),
    ...(rematchCooldownDays > 0 ? [plural(dict, "ladder.how.rematch", rematchCooldownDays, locale)] : []),
    t(dict, "ladder.how.ask"),
  ].join(" ");
}
