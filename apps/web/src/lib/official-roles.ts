// Per-sport officials crews — v6/00 §4 (ITF App VII, IIHF 4-official system,
// FIH tournament crew). The officials panel seeds its add-form role and a
// quick "add crew" hint from these; everything stays free-form strings on
// top of the existing role_keys machinery.
import { fmtList } from "@/lib/format";
import { t } from "@/lib/i18n-runtime";
import type { Dict, Locale } from "@/lib/i18n-constants";

export interface RolePreset {
  /** The role preselected in the add-official form. */
  defaultRole: string;
  /** A full match crew, in add order (duplicates = two of that role). */
  crew: string[];
}

const PRESETS: Record<string, RolePreset> = {
  tennis: {
    defaultRole: "chair_umpire",
    crew: ["referee", "chair_umpire", "line_umpire"],
  },
  icehockey: {
    defaultRole: "referee",
    crew: ["referee", "referee", "linesman", "linesman", "scorekeeper", "timekeeper"],
  },
  hockey: {
    defaultRole: "umpire",
    crew: ["umpire", "umpire", "technical_officer", "reserve_umpire"],
  },
};

const FALLBACK: RolePreset = { defaultRole: "referee", crew: ["referee"] };

export function officialRolePreset(sportKey?: string | null): RolePreset {
  return PRESETS[(sportKey ?? "").toLowerCase()] ?? FALLBACK;
}

/**
 * Role chip suggestions for the org-wide Directory add-form (v11.1): the
 * Directory has no division/sport context to seed a single preset, so this
 * is the union of every sport's crew role keys (deduped, first-seen order),
 * plus "judge" and "scorer" — common generic roles no preset names. A custom
 * role stays free-text via the picker's own "add" input.
 */
export const ALL_OFFICIAL_ROLES: string[] = (() => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const preset of Object.values(PRESETS)) {
    for (const role of preset.crew) {
      if (!seen.has(role)) {
        seen.add(role);
        out.push(role);
      }
    }
  }
  for (const role of ["judge", "scorer"]) {
    if (!seen.has(role)) {
      seen.add(role);
      out.push(role);
    }
  }
  return out;
})();

/** The roles an organisation can give: the suggestions above, then the ones of its own that an official already has (`held`). */
export function usableOfficialRoles(held: readonly string[]): string[] {
  return [...new Set([...ALL_OFFICIAL_ROLES, ...held])];
}

/** A role key as words, in no language: "chair_umpire" is "Chair Umpire". For a list that also holds an organisation's own roles;
 *  a reader's language is `officialRoleLabel` below. */
export function officialRoleKeyWords(role: string): string {
  return role.replace(/_/g, " ").replace(/(^|\s)\p{L}/gu, (start) => start.toUpperCase());
}

/** The most officials one request changes the roles of. A page of the list is at most this long, so a whole page can be ticked. */
export const OFFICIALS_ROLES_MAX = 100;
/** The most officials one request invites: each one is an email. */
export const OFFICIALS_INVITE_MAX = 50;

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
export function officialRoleLabel(roleKey: string, dict: Dict): string {
  const key = ROLE_LABEL_KEY.get(roleKey);
  return key !== undefined ? t(dict, key) : roleKey;
}

/** Several roles as one phrase, each name said once: "Umpire and scorer", "Árbitro y anotador". A referee and an umpire are one
 *  name in some languages. Our own words after the first are common nouns, so they lose their capital; a role an organiser typed
 *  keeps the one it has. */
export function officialRolesText(roleKeys: readonly string[], dict: Dict, locale: Locale): string {
  const ours = new Map<string, boolean>();
  for (const role of roleKeys) {
    const label = officialRoleLabel(role, dict);
    if (!ours.has(label)) ours.set(label, ROLE_LABEL_KEY.has(role));
  }
  const names = [...ours].map(([label, isOurs], i) =>
    i > 0 && isOurs ? label.charAt(0).toLocaleLowerCase(locale) + label.slice(1) : label,
  );
  return fmtList(locale, names);
}
