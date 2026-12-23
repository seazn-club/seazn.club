// The words of a public profile that the page and its chat image both say (components/player-profile/profile-page.tsx,
// app/p/[slug]/card.png). Pure.
import { plural, t } from "@/lib/i18n-runtime";
import type { Dict, Locale } from "@/lib/i18n-constants";
import type { SportHeadline } from "@/server/player-headline";
import type { PublicPlayerProfile } from "@/server/usecases/player-profile";

/** As many sports as the card and the image lead with; any others are in the card's list. */
export const LEADING_SPORTS = 4;

/** "22 matches, 3 clubs", or null where nothing counts yet. */
export function playedLine(profile: PublicPlayerProfile, ui: Dict, locale: Locale): string | null {
  if (profile.matches === 0) return null;
  return [plural(ui, "career.matches", profile.matches, locale), plural(ui, "me.header.clubs", profile.clubs, locale)].join(", ");
}

/** A sport's one number, and what it counts. */
export function headlineWords(headline: SportHeadline, ui: Dict, locale: Locale): { value: string; caption: string } {
  const count = (n: number) => n.toLocaleString(locale);
  /** Without the parts the sport has no figure for. */
  const score = (...parts: (number | null)[]) => parts.filter((n) => n !== null).map(count).join("–");
  switch (headline.kind) {
    case "results": {
      const { won, drawn, lost } = headline;
      const caption = lost === null ? "playerProfile.headline.wins" : drawn === null ? "playerProfile.headline.results" : "playerProfile.headline.resultsDrawn";
      return { value: score(won, drawn, lost), caption: t(ui, caption) };
    }
    case "games":
      return { value: score(headline.won, headline.lost), caption: t(ui, "playerProfile.headline.games") };
    case "sets":
      return { value: score(headline.won, headline.lost), caption: t(ui, "playerProfile.headline.sets") };
    case "stat":
      return { value: count(headline.value), caption: headline.label };
    case "matches":
      return { value: count(headline.value), caption: t(ui, "playerProfile.headline.matches") };
  }
}
