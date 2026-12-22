// Final places (Option A, owner 2026-12-02): the words and the shape of the "Final places" card, built from the server's ONE read
// (`finalPlacesOf`, engine-db/competition/final-places.ts) - never a place computed here. Pure and client-safe: the page (public, ISR, the
// org's locale; or the console) resolves the copy and hands the card a plain, serialisable `FinalPlacesView`, so the same card mounts from a
// server component and from a client island without a dictionary of its own.
//
// Two audiences, one rule: the staff line ("Out in losers' round 2") is built ONLY when the copy carries an `exit` namer, and only the
// console's copy does. The public copy has none, and the public read has had its exits stripped (`withoutExits`) - two doors on one rule.
import { ordinalText } from "@/lib/bestnth-basis-note";
import { roundRoleLabel } from "@/lib/round-role-label";
import { t, type TKey } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";
import type { FinalPlacesRead, PlaceExit } from "@/server/engine-db/competition/final-places";

export interface FinalPlacesCopy {
  title: string;
  /** The title of a PLATE stage's card (`read.plate`): "Plate places" (owner ruling 2026-12-02). */
  titlePlate: string;
  count: (entrants: number) => string;
  /** "5th" / "5th, shared": the ONE chip over a place's names. */
  place: (rank: number, shared: boolean) => string;
  noteDoubleElim: string;
  noteKnockoutShared: string;
  noteKnockoutPlayOff: string;
  noteVacant: string;
  vacantLabel: string;
  vacantReason: string;
  /** The console's staff line for one placed entrant. Null on a public surface: it is never built there. */
  exit: ((kind: FinalPlacesRead["kind"], exit: PlaceExit) => string) | null;
}

export interface FinalPlacesHolderView {
  entrantId: string;
  name: string;
  /** The staff line, or null (no copy for it, or nothing honest to say). */
  sub: string | null;
}

export interface FinalPlacesGroupView {
  rank: number;
  shared: boolean;
  chip: string;
  holders: FinalPlacesHolderView[];
}

export interface FinalPlacesView {
  kind: FinalPlacesRead["kind"];
  complete: boolean;
  title: string;
  count: string;
  /** The title is vacant (RB6-R8): the card opens with a dashed "Title vacant" cell in 1st's place. */
  vacant: { label: string; reason: string } | null;
  groups: FinalPlacesGroupView[];
  note: string | null;
}

/** The card for one stage's read, or null while no place is final (the card is absent, not empty). */
export function finalPlacesView(read: FinalPlacesRead, nameOf: (entrantId: string) => string, copy: FinalPlacesCopy): FinalPlacesView | null {
  if (read.groups.length === 0) return null;
  const groups: FinalPlacesGroupView[] = read.groups.map((g) => ({
    rank: g.rank,
    shared: g.shared,
    chip: copy.place(g.rank, g.shared),
    holders: g.holders.map((h) => ({
      entrantId: h.entrantId,
      name: nameOf(h.entrantId),
      sub: copy.exit !== null && h.exit !== null ? copy.exit(read.kind, h.exit) : null,
    })),
  }));
  const thirdShared = read.groups.some((g) => g.rank === 3 && g.shared);
  let note: string | null;
  if (read.vacantTitle) note = copy.noteVacant;
  else if (read.kind === "double_elim") note = copy.noteDoubleElim;
  else if (read.entrants <= 2) note = null; // a two-entrant final has no semi-finals to explain
  else note = thirdShared ? copy.noteKnockoutShared : copy.noteKnockoutPlayOff;
  return {
    kind: read.kind,
    complete: read.complete,
    title: read.plate ? copy.titlePlate : copy.title,
    count: copy.count(read.entrants),
    vacant: read.vacantTitle ? { label: copy.vacantLabel, reason: copy.vacantReason } : null,
    groups,
    note,
  };
}

// --- the public pages' words (public.json; the org's locale, resolved by the ISR page) -------------------------------------------------

const PUBLIC_ORDINALS = {
  one: "table.ordinal.one",
  two: "table.ordinal.two",
  few: "table.ordinal.few",
  other: "table.ordinal.other",
} as const;

export function publicFinalPlacesCopy(dict: Dict, locale: string): FinalPlacesCopy {
  const say = (key: TKey, vars?: Record<string, string | number>): string => t(dict, key, vars);
  return {
    title: say("division.finalPlaces.title"),
    titlePlate: say("division.finalPlaces.titlePlate"),
    count: (n) => say("division.finalPlaces.count", { n }),
    place: (rank, shared) => {
      const ordinal = ordinalText(rank, locale, say, PUBLIC_ORDINALS);
      return shared ? say("division.finalPlaces.shared", { place: ordinal }) : ordinal;
    },
    noteDoubleElim: say("division.finalPlaces.noteDoubleElim"),
    noteKnockoutShared: say("division.finalPlaces.noteKnockoutShared"),
    noteKnockoutPlayOff: say("division.finalPlaces.noteKnockoutPlayOff"),
    noteVacant: say("division.finalPlaces.noteVacant"),
    vacantLabel: say("title.vacant"),
    vacantReason: say("title.vacantReason"),
    exit: null,
  };
}

// --- the console's words (ui.json; `msg`/`msgFor`) ------------------------------------------------------------------------------------

type Msg = (key: MessageKey, vars?: Record<string, string | number>) => string;

const CONSOLE_ORDINALS = {
  one: "templates.detail.take.ordinal.one",
  two: "templates.detail.take.ordinal.two",
  few: "templates.detail.take.ordinal.few",
  other: "templates.detail.take.ordinal.other",
} as const;

export function consoleFinalPlacesCopy(msg: Msg, locale: string): FinalPlacesCopy {
  const say = (key: string, vars?: Record<string, string | number>): string => msg(key as MessageKey, vars);
  return {
    title: msg("finalPlaces.title"),
    titlePlate: msg("finalPlaces.titlePlate"),
    count: (n) => msg("finalPlaces.count", { n }),
    place: (rank, shared) => {
      const ordinal = ordinalText(rank, locale, say, CONSOLE_ORDINALS);
      return shared ? msg("finalPlaces.shared", { place: ordinal }) : ordinal;
    },
    noteDoubleElim: msg("finalPlaces.noteDoubleElim"),
    noteKnockoutShared: msg("finalPlaces.noteKnockoutShared"),
    noteKnockoutPlayOff: msg("finalPlaces.noteKnockoutPlayOff"),
    noteVacant: msg("finalPlaces.noteVacant"),
    vacantLabel: msg("bracket.titleVacant"),
    vacantReason: msg("finalPlaces.vacantReason"),
    exit: (kind, exit) => {
      const grand = kind === "double_elim";
      switch (exit.kind) {
        case "won_final":
          return msg(grand ? "finalPlaces.exit.wonGrandFinal" : "finalPlaces.exit.wonFinal");
        case "lost_final":
          return msg(grand ? "finalPlaces.exit.lostGrandFinal" : "finalPlaces.exit.lostFinal");
        case "lost_reset":
          return msg("finalPlaces.exit.lostGrandFinalReset");
        case "withdrew":
          return msg("finalPlaces.exit.withdrew");
        case "won_third":
          return msg("finalPlaces.exit.wonThird");
        case "lost_third":
          return msg("finalPlaces.exit.lostThird");
        case "out":
          return msg("finalPlaces.exit.outIn", { round: roundRoleLabel(msg, exit.role).toLocaleLowerCase(locale) });
      }
    },
  };
}
