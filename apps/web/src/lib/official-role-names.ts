// An officiating role in the reader's language, for the mails and the player's own page. Apart from `official-roles.ts`, which the
// API schemas import and the scripts program therefore compiles: that file imports nothing from the app.
import { fmtList } from "@/lib/format";
import { t } from "@/lib/i18n-runtime";
import type { Dict, Locale } from "@/lib/i18n-constants";

// Static map, not a template literal: the repo's i18n convention keeps message keys enumerable. The preset crews' roles
// (ALL_OFFICIAL_ROLES above), in the mails' dictionary and in the page's.
const ROLE_LABEL_KEY = new Map<string, string>([
  ["referee", "officialRole.referee"],
  ["chair_umpire", "officialRole.chair_umpire"],
  ["line_umpire", "officialRole.line_umpire"],
  ["linesman", "officialRole.linesman"],
  ["scorekeeper", "officialRole.scorekeeper"],
  ["timekeeper", "officialRole.timekeeper"],
  ["umpire", "officialRole.umpire"],
  ["technical_officer", "officialRole.technical_officer"],
  ["reserve_umpire", "officialRole.reserve_umpire"],
  ["judge", "officialRole.judge"],
  ["scorer", "officialRole.scorer"],
]);

/** An officiating role in the reader's language: a preset role from the dictionary, a custom one as the organiser typed it. */
export function officialRoleName(roleKey: string, dict: Dict): string {
  const key = ROLE_LABEL_KEY.get(roleKey);
  return key !== undefined ? t(dict, key) : roleKey;
}

/** Several roles as one phrase, each name said once: "Umpire and scorer", "Árbitro y anotador". A referee and an umpire are one
 *  name in some languages. Our own words after the first are common nouns, so they lose their capital; a role an organiser typed
 *  keeps the one it has. */
export function officialRolesText(roleKeys: readonly string[], dict: Dict, locale: Locale): string {
  const ours = new Map<string, boolean>();
  for (const role of roleKeys) {
    const label = officialRoleName(role, dict);
    if (!ours.has(label)) ours.set(label, ROLE_LABEL_KEY.has(role));
  }
  const names = [...ours].map(([label, isOurs], i) =>
    i > 0 && isOurs ? label.charAt(0).toLocaleLowerCase(locale) + label.slice(1) : label,
  );
  return fmtList(locale, names);
}
